/**
 * The managed MCP connection one integration reads through.
 *
 * The harness owns the connection, its OAuth grant, and the agent-facing
 * tools. This is the small face a settings card and a panel need: the current
 * status, the published tool names, and a way to call one tool without
 * registering a second copy of it.
 */

import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import type { ToolCallId } from "@deepseek-ai/dsh-llm";
import type {
	McpManagedServerStatus,
	McpManagedServerView,
	McpServerRegistration,
} from "@deepseek-ai/dsh-mcp-manager";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import { publicToolName, toolPrefix } from "dsh-mcp-oauth";

/** One call into an MCP tool, using the server's own (unqualified) tool name. */
export interface McpCaller {
	callTool(
		name: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<unknown>;
}

/**
 * Apply an integration's decoration to the tool definitions the manager
 * publishes for its namespace.
 *
 * The managed client recreates definitions on every tool-list generation, so
 * the decorator runs once for each new definition; the current set is read
 * from the public registry after a change.
 * @param ctx - host context carrying `tools`.
 * @param namespace - the plugin's public tool-name namespace.
 * @param decorate - mutates one definition with its provider-specific view.
 */
export const decorateManagedTools = (
	ctx: Context,
	namespace: string,
	decorate: (definition: ToolDefinition, rawName: string) => void,
): void => {
	const prefix = toolPrefix(namespace);
	const seen = new WeakSet<ToolDefinition>();
	const apply = (): void => {
		let definitions: readonly ToolDefinition[];

		try {
			definitions = ctx.tools.getAll();
		} catch {
			return;
		}

		for (const definition of definitions) {
			if (!definition.name.startsWith(prefix) || seen.has(definition)) continue;

			seen.add(definition);
			decorate(definition, definition.name.slice(prefix.length));
		}
	};

	apply();
	ctx.on("tools/change", apply);
};

/**
 * The sentence a person can act on for a connection status, or undefined when
 * the state needs none. A first-time OAuth wait is not an error: the settings
 * card already says "Not signed in".
 */
export const failureOfStatus = (
	status: McpManagedServerStatus | undefined,
): string | undefined => {
	if (status === undefined) return undefined;

	switch (status.state) {
		case "connected":
		case "connecting":
		case "disabled":
			return undefined;
		case "waiting-credentials":
			return status.lastError;
		case "waiting-authorization":
			return status.reason === "missing" ? undefined : status.lastError;
		case "reconnecting":
			return status.lastError;
		case "failed":
			if (status.reason === "cleanup")
				return (
					status.result.cleanupError ??
					(status.result.closeConfirmed
						? undefined
						: "MCP connection closure was not confirmed.")
				);

			return (
				status.lastError ?? `The MCP server failed to start (${status.reason}).`
			);
		case "closed":
			return (
				status.result.cleanupError ??
				(status.result.closeConfirmed
					? "The MCP server is not connected."
					: "MCP connection closure was not confirmed.")
			);
	}
};

/** The connection and tool calls of one server registered with `ctx.mcpManager`. */
export class ManagedMcp implements McpCaller {
	private registration: (() => void) | undefined;
	private entry: McpServerRegistration | undefined;

	/**
	 * @param ctx - host context carrying `mcpManager` and `tools`.
	 * @param server - the server's key and tool namespace in the manager.
	 * @param namespace - the plugin's public tool-name namespace.
	 */
	constructor(
		private readonly ctx: Context,
		readonly server: string,
		private readonly namespace: string,
	) {}

	/**
	 * Register this server with the manager, replacing an earlier registration
	 * of the same server from this integration.
	 * @param entry - the server's transport and OAuth facts.
	 */
	register(entry: McpServerRegistration): void {
		this.registration?.();
		this.entry = entry;
		this.registration = this.ctx.mcpManager.register(this.server, entry);
	}

	/** Withdraw the server and its published tools from the manager. */
	unregister(): void {
		this.registration?.();
		this.registration = undefined;
	}

	/** Register the last entry again after {@link unregister}. */
	resume(): void {
		if (this.registration !== undefined || this.entry === undefined) return;

		this.registration = this.ctx.mcpManager.register(this.server, this.entry);
	}

	/** The manager's current view of this server, when it lists one. */
	get view(): McpManagedServerView | undefined {
		return this.ctx.mcpManager.list().find((view) => view.name === this.server);
	}

	/** The current connection state. */
	get status(): McpManagedServerStatus | undefined {
		return this.view?.status;
	}

	/** Whether the current connection can accept a call. */
	get isConnected(): boolean {
		return this.status?.state === "connected";
	}

	/** The reason the last connection attempt failed, as the manager reported it. */
	get lastFailure(): string | undefined {
		return failureOfStatus(this.status);
	}

	/** Public names of the MCP tools the harness currently publishes. */
	get toolNames(): readonly string[] {
		const prefix = toolPrefix(this.namespace);

		try {
			return this.ctx.tools
				.getAll()
				.map((definition) => definition.name)
				.filter((name) => name.startsWith(prefix));
		} catch {
			// Without a selected root there are no visible models tools to name.
			return [];
		}
	}

	/**
	 * Call one upstream MCP tool through the harness's own execution pipeline.
	 *
	 * The pipeline owns policy, cancellation, canonical results, and image
	 * projection; the caller receives the same canonical value a model sees,
	 * not a second protocol representation.
	 * @param name - the server's own tool name, without this namespace.
	 * @param args - JSON-serializable arguments for that tool.
	 * @param signal - caller cancellation; defaults to the old bridge's call budget.
	 */
	async callTool(
		name: string,
		args: Record<string, unknown>,
		signal: AbortSignal = AbortSignal.timeout(60_000),
	): Promise<unknown> {
		const batch = await this.ctx.tools.execute({
			calls: [
				{
					type: "tool-call",
					id: `dsh-plugin-${randomUUID()}` as ToolCallId,
					name: publicToolName(name, this.namespace),
					arguments: JSON.stringify(args),
				},
			],
			signal,
		});
		const result = batch.results[0]?.result;

		if (result === undefined)
			throw new Error(`the ${this.server} tool ${name} produced no result`);

		if (result.isError) throw new Error(result.error.message);

		return result.value;
	}
}
