/**
 * Connection state and the operations that change it.
 *
 * The Figma Dev Mode MCP server runs inside the desktop app and answers whoever
 * is on the machine, so this integration has no credential: there is no browser
 * flow to start and nothing for the user to paste. The harness's MCP manager
 * owns the connection and its tools; this face keeps the operations the settings
 * card and `/figma` use over that managed server.
 */

import type { Context } from "@deepseek-ai/cordis";
import type {
	IntegrationAuthFace,
	ManagedMcp,
	RuntimeState,
} from "dsh-integration-host";
import { loggerOf } from "dsh-mcp-oauth";
import { CONNECTION_FAILURE, DEV_MODE_HELP } from "../shared/connection";
import type { FigmaStatus } from "../shared/status";
import type { FigmaConfig } from "./config";

/** The line the command and the card show when there is nothing to sign in to. */
const NO_SIGN_IN = `Figma's Dev Mode MCP server needs no sign-in. ${DEV_MODE_HELP}`;

/** Everything the auth needs, wired once at apply time. */
export interface AuthDeps {
	readonly ctx: Context;
	readonly config: FigmaConfig;
	readonly mcp: ManagedMcp;
	readonly state: RuntimeState;
}

export class FigmaAuth implements IntegrationAuthFace<FigmaStatus> {
	constructor(private readonly deps: AuthDeps) {}

	/**
	 * There is no browser flow to start.
	 *
	 * The settings card and `/figma login` both land here, and both answer with
	 * what the user has to start rather than pretending to open a page.
	 */
	async signIn(): Promise<unknown> {
		this.deps.state.notice = { message: NO_SIGN_IN };

		return { status: "unavailable" as const };
	}

	/** Disconnect: withdraw the managed tools until the next connect. */
	async signOut(): Promise<void> {
		const { mcp, state } = this.deps;

		mcp.unregister();

		state.notice = undefined;
		state.error = undefined;
	}

	/**
	 * Reach the Dev Mode server and publish its tools.
	 * @returns whether the connection is usable when the attempt settles.
	 */
	async connect(): Promise<boolean> {
		const { ctx, mcp, state } = this.deps;

		mcp.resume();

		if (mcp.status?.state === "failed") {
			try {
				await ctx.mcpManager.restart(mcp.server);
			} catch (error) {
				state.error = error instanceof Error ? error.message : String(error);
				loggerOf(ctx).warn("[figma] could not restart MCP: %s", state.error);

				return false;
			}
		}

		const deadline = Date.now() + 35_000;

		while (Date.now() < deadline) {
			const status = mcp.status;

			if (status?.state === "connected") {
				state.error = undefined;
				state.notice = undefined;

				return true;
			}

			if (status === undefined) break;
			if (status.state === "connecting" && status.attempt === 0) {
				await new Promise((resolve) => {
					setTimeout(resolve, 100);
				});
				continue;
			}

			break;
		}

		const ready = mcp.isConnected;

		// The transport's own words are for the log; the card says what the person
		// can act on, which is almost always "open the app".
		if (!ready && mcp.lastFailure !== undefined)
			loggerOf(ctx).warn(
				"[figma] Dev Mode MCP unavailable: %s",
				mcp.lastFailure,
			);

		state.error = ready ? undefined : CONNECTION_FAILURE;

		if (ready) state.notice = undefined;

		return ready;
	}

	/**
	 * Build the status document for one caller.
	 *
	 * There is no credential to report, so `signedIn` answers the only question
	 * this integration can be asked: whether the local server answered, which is
	 * exactly what makes its tools usable.
	 */
	async getStatus(): Promise<FigmaStatus> {
		const { state, config, mcp } = this.deps;
		const connected = mcp.isConnected;

		return {
			signedIn: connected,
			inFlight: false,
			expiresAt: null,
			scope: null,
			notice: state.notice ?? null,
			error: state.error ?? mcp.lastFailure ?? null,
			connected,
			tools: [...mcp.toolNames],
			endpoint: config.endpoint,
		};
	}

	/** The line a sign-in request answers with. */
	loginMessage(status: FigmaStatus): string {
		return status.notice?.message ?? NO_SIGN_IN;
	}

	/** Nothing is in flight without a browser flow, so nothing is waited for. */
	async settleNotice(): Promise<void> {}
}
