/**
 * Sign-in state for one OAuth server managed by the harness's MCP manager.
 *
 * The manager owns the authorization attempt, the grant, reconnection, and the
 * published tools. This class keeps the integration's existing sign-in face for
 * the settings card and the slash command, and remembers the provider's account
 * facts beside the managed grant.
 */

import type { Context } from "@deepseek-ai/cordis";
import type { CredentialKey } from "@deepseek-ai/dsh-credentials";
import type { McpManagedServerView } from "@deepseek-ai/dsh-mcp-manager";
import {
	errorText,
	Grant,
	type GrantStore,
	loggerOf,
	openBrowser,
} from "dsh-mcp-oauth";
import type { AuthSpec, IntegrationAuthFace } from "./auth";
import type { EndpointConfig } from "./config";
import type { AccountFacts } from "./facts";
import { failureOfStatus, type ManagedMcp } from "./managed-mcp";
import type { RuntimeState } from "./state";
import type { IntegrationStatus } from "./status";

/** The latest authorization attempt the manager exposes for one server. */
type Attempt = NonNullable<McpManagedServerView["authorization"]>;

/** Attempt phases in which the browser flow is still running. */
const isRunningPhase = (phase: Attempt["phase"]): boolean =>
	phase === "starting" ||
	phase === "waiting-browser" ||
	phase === "exchanging" ||
	phase === "committing";

/** Everything one OAuth integration needs to read the manager's state. */
export interface ManagedMcpAuthDeps<
	TStatus extends IntegrationStatus,
	TFacts extends AccountFacts,
> {
	readonly ctx: Context;
	readonly config: EndpointConfig;
	readonly state: RuntimeState<TFacts>;
	readonly facts: GrantStore;
	readonly mcp: ManagedMcp;
	readonly spec: AuthSpec<TStatus, TFacts>;
	/** The credential record the managed server's OAuth grant lives in. */
	readonly credentialKey: CredentialKey;
}

/** The shared sign-in face, backed by a server registered with `ctx.mcpManager`. */
export class ManagedMcpAuth<
	TStatus extends IntegrationStatus,
	TFacts extends AccountFacts,
> implements IntegrationAuthFace<TStatus>
{
	private attemptId: Attempt["id"] | undefined;
	private attemptPhase: Attempt["phase"] | undefined;
	private openedUrl: string | undefined;
	private restored: Promise<void> | undefined;
	private learning: Promise<void> | undefined;

	constructor(private readonly deps: ManagedMcpAuthDeps<TStatus, TFacts>) {
		deps.ctx.on("mcp-manager/status", (name) => {
			if (name !== deps.mcp.server) return;

			void this.observe();
		});
	}

	/** Start one browser authorization through the manager. */
	async signIn(): Promise<unknown> {
		const { ctx, state, mcp, spec } = this.deps;

		state.notice = undefined;
		state.error = undefined;

		try {
			const view = await ctx.mcpManager.startAuthorization(mcp.server);

			this.consumeAttempt(view);

			return view;
		} catch (error) {
			state.error = errorText(error);
			loggerOf(ctx).warn("%s sign-in failed: %s", spec.logTag, state.error);

			return { status: "failed" as const };
		}
	}

	/** Cancel the attempt the manager currently reports, when it is still running. */
	async cancel(): Promise<void> {
		const { ctx, mcp, state } = this.deps;
		const attempt = mcp.view?.authorization;

		if (attempt === undefined || !isRunningPhase(attempt.phase)) return;

		try {
			await ctx.mcpManager.cancelAuthorization(mcp.server, attempt.id);
		} catch (error) {
			state.error = errorText(error);
		}

		await this.observe();
	}

	/** Sign out through the manager and forget the provider's account facts. */
	async signOut(): Promise<void> {
		const { ctx, facts, mcp, state, spec } = this.deps;

		await this.cancel();
		await ctx.mcpManager.signOut(mcp.server);
		await facts.clear();

		state.notice = undefined;
		state.error = undefined;
		state.facts = undefined;
		this.attemptId = undefined;
		this.attemptPhase = undefined;
		this.openedUrl = undefined;
		loggerOf(ctx).info("%s signed out", spec.logTag);
	}

	/**
	 * Wait for the manager's first connection attempt, retrying a stopped one.
	 * @returns whether the server is connected when the attempt settles.
	 */
	async connect(): Promise<boolean> {
		await this.restoreFacts();

		const { ctx, mcp, state, spec } = this.deps;
		const status = mcp.status;

		if (status?.state === "connected") {
			state.error = undefined;
			await this.learn();

			return true;
		}

		if (status?.state === "failed") {
			try {
				await ctx.mcpManager.restart(mcp.server);
			} catch (error) {
				state.error = errorText(error);
				loggerOf(ctx).warn(
					"%s could not restart: %s",
					spec.logTag,
					state.error,
				);

				return false;
			}
		}

		if (
			status?.state === "connecting" ||
			status?.state === "reconnecting" ||
			status?.state === "failed"
		) {
			const connected = await this.waitForFirstAttempt();

			if (connected) {
				state.error = undefined;
				await this.learn();
			}

			state.error ??= failureOfStatus(mcp.status);

			return connected;
		}

		state.error ??= failureOfStatus(status);

		return false;
	}

	/** The current status document for the settings card and command. */
	async getStatus(): Promise<TStatus> {
		const { ctx, config, state, mcp, spec, credentialKey } = this.deps;
		const view = mcp.view;
		const status = view?.status;

		await this.restoreFacts();
		this.consumeAttempt(view?.authorization);

		if (status?.state === "connected") {
			state.error = undefined;
			await this.learn();
		}

		const signedIn =
			(await this.hasGrant(ctx, credentialKey)) ?? mcp.isConnected;

		return spec.status(
			{
				signedIn,
				inFlight:
					view?.authorization !== undefined &&
					isRunningPhase(view.authorization.phase),
				expiresAt: null,
				scope: null,
				notice: state.notice ?? null,
				error: state.error ?? failureOfStatus(status) ?? null,
				connected: mcp.isConnected,
				tools: [...mcp.toolNames],
				endpoint: config.endpoint,
			},
			state.facts,
		);
	}

	/** The line the command and any notice show for a sign-in in progress. */
	loginMessage(status: TStatus): string {
		if (status.notice?.url !== undefined)
			return (
				`${status.notice.message}\n` +
				`If your browser did not open, visit ${status.notice.url}`
			);

		return (
			status.notice?.message ??
			`Opening your browser to sign in to ${this.deps.spec.label}…`
		);
	}

	/** Wait briefly so a just-started attempt can publish its authorize URL. */
	async settleNotice(ms = 400): Promise<void> {
		await new Promise((resolve) => {
			setTimeout(resolve, ms);
		});
	}

	/** Read the provider facts once and retire the old grant's token fields. */
	private async restoreFacts(): Promise<void> {
		this.restored ??= this.loadFacts();
		await this.restored;
	}

	private async loadFacts(): Promise<void> {
		const { facts, state, spec, ctx } = this.deps;

		try {
			const stored = await facts.read();

			if (stored === undefined) return;

			state.facts ??= spec.facts.from(stored);

			if (
				stored.accessToken !== undefined ||
				stored.refreshToken !== undefined
			) {
				const extra = stored.extra;

				if (extra === undefined) await facts.clear();
				else
					await facts.mutate(async () =>
						Promise.resolve(new Grant({ version: 1, extra })),
					);
			}
		} catch (error) {
			loggerOf(ctx).warn(
				"%s could not read its account facts: %s",
				spec.logTag,
				errorText(error),
			);
		}
	}

	/** Merge the manager's attempt changes into the shared sign-in state. */
	private consumeAttempt(view: Attempt | undefined): void {
		if (view === undefined) return;

		const { ctx, state, spec } = this.deps;

		if (view.id !== this.attemptId) {
			this.attemptId = view.id;
			this.attemptPhase = undefined;
			this.openedUrl = undefined;
			state.error = undefined;
		}

		if (
			view.phase === "waiting-browser" &&
			view.authorizationUrl !== undefined &&
			view.authorizationUrl !== this.openedUrl
		) {
			this.openedUrl = view.authorizationUrl;
			state.notice = {
				message: `Continue signing in to ${spec.label} in your browser.`,
				url: view.authorizationUrl,
			};
			openBrowser(ctx, view.authorizationUrl);
		}

		if (view.phase === this.attemptPhase) return;

		this.attemptPhase = view.phase;

		if (view.phase === "authorized") {
			state.error = undefined;
			state.notice = { message: `Signed in to ${spec.label}.` };
			void this.learn();
		} else if (view.phase === "cancelled") {
			state.error = "Sign-in was cancelled.";
			state.notice = undefined;
		} else if (view.phase === "failed") {
			state.error = view.lastError ?? "Sign-in failed.";
			state.notice = undefined;
		}
	}

	/** Handle the manager's status event without letting a listener failure escape. */
	private async observe(): Promise<void> {
		try {
			await this.restoreFacts();
			this.consumeAttempt(this.deps.mcp.view?.authorization);

			if (this.deps.mcp.isConnected) {
				this.deps.state.error = undefined;
				await this.learn();
			}
		} catch (error) {
			this.deps.state.error = errorText(error);
		}
	}

	/** Read the account facts once the server has connected. */
	private async learn(): Promise<void> {
		const { state, mcp, spec, facts, ctx } = this.deps;

		if (state.facts?.isComplete === true) return;
		if (!mcp.toolNames.some((name) => name.endsWith(spec.facts.toolName)))
			return;
		if (this.learning !== undefined) return await this.learning;

		this.learning = (async () => {
			try {
				const learned = spec.facts.parse(
					await mcp.callTool(spec.facts.toolName, {}),
				);

				if (learned.isEmpty) return;

				const merged = spec.facts.merge(state.facts, learned);

				state.facts = merged;
				await facts.remember(spec.facts.remember(merged));
			} catch (error) {
				loggerOf(ctx).warn(
					"%s could not read the account facts: %s",
					spec.logTag,
					errorText(error),
				);
			} finally {
				this.learning = undefined;
			}
		})();

		await this.learning;
	}

	/** Whether the credential record still holds the manager's grant. */
	private async hasGrant(
		ctx: Context,
		key: CredentialKey,
	): Promise<boolean | undefined> {
		try {
			return (await ctx.credentials.readRecord(key)) !== undefined;
		} catch {
			return undefined;
		}
	}

	/** Wait for the current first connection attempt to leave its starting state. */
	private async waitForFirstAttempt(): Promise<boolean> {
		const deadline = Date.now() + 35_000;

		while (Date.now() < deadline) {
			const status = this.deps.mcp.status;

			if (status?.state === "connected") return true;
			if (status === undefined) return false;
			if (status.state === "connecting" && status.attempt === 0) {
				await new Promise((resolve) => {
					setTimeout(resolve, 100);
				});
				continue;
			}

			return false;
		}

		return this.deps.mcp.isConnected;
	}
}
