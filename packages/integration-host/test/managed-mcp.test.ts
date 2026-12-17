/**
 * The host-side adapter over the harness's MCP manager.
 *
 * The manager itself is DSH's; what these checks pin is the small face the
 * integrations build on it: the status-to-sentence mapping, the public tool
 * names the buttons and facts calls use, and the decoration that keeps the
 * provider's own tool rows working under the managed definitions.
 */

import { describe, expect, test } from "bun:test";
import type { Context } from "@deepseek-ai/cordis";
import type { McpManagedServerStatus } from "@deepseek-ai/dsh-mcp-manager";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import {
	decorateManagedTools,
	failureOfStatus,
	ManagedMcp,
} from "../src/managed-mcp";

/** A minimal context for one manager-backed server. */
function contextWith(status: McpManagedServerStatus): {
	readonly ctx: Context;
	readonly calls: unknown[];
} {
	const calls: unknown[] = [];
	const definition = {
		name: "mcp__atlassian__getJiraIssue",
		description: "get a Jira issue",
		parameters: { type: "object" },
		output: {
			schema: { type: "object" },
			render: () => [],
		},
		execute: async () => ({}),
	} as unknown as ToolDefinition;
	const ctx = {
		tools: {
			getAll: () => [definition],
			execute: async (input: unknown) => {
				calls.push(input);

				return {
					results: [
						{
							callId: "call",
							result: {
								isError: false,
								value: { content: [{ type: "text", text: "ok" }] },
								content: [],
							},
						},
					],
					additionalContexts: [],
					concluded: false,
				};
			},
		},
		mcpManager: {
			list: () => [{ name: "atlassian", configured: true, status }],
		},
		on: () => () => {},
	} as unknown as Context;

	return { ctx, calls };
}

describe("the managed MCP face", () => {
	test("turns connection states into sentences only where a person can act", () => {
		expect(failureOfStatus(undefined)).toBeUndefined();
		expect(
			failureOfStatus({ state: "connected", toolCount: 1, connectedAt: 1 }),
		).toBeUndefined();
		expect(
			failureOfStatus({
				state: "waiting-authorization",
				reason: "missing",
				lastError: "missing",
			}),
		).toBeUndefined();
		expect(
			failureOfStatus({
				state: "waiting-authorization",
				reason: "scope",
				lastError: "the server needs a scope",
			}),
		).toBe("the server needs a scope");
		expect(
			failureOfStatus({
				state: "reconnecting",
				attempt: 2,
				maxAttempts: 10,
				nextRetryAtMs: 1,
				lastError: "connection refused",
			}),
		).toBe("connection refused");
		expect(
			failureOfStatus({
				state: "failed",
				reason: "load",
				lastError: "bad config",
			}),
		).toBe("bad config");
	});

	test("reads the published names and calls through the tool pipeline", async () => {
		const { ctx, calls } = contextWith({
			state: "connected",
			toolCount: 1,
			connectedAt: 1,
		});
		const mcp = new ManagedMcp(ctx, "atlassian", "atlassian");

		expect(mcp.toolNames).toEqual(["mcp__atlassian__getJiraIssue"]);
		expect(mcp.isConnected).toBe(true);

		const result = await mcp.callTool("getJiraIssue", {
			issueIdOrKey: "DEV-1",
		});

		expect(result).toEqual({ content: [{ type: "text", text: "ok" }] });
		expect(calls).toHaveLength(1);
		const batch = calls[0] as {
			calls: { name: string; arguments: string }[];
		};

		expect(batch.calls[0]?.name).toBe("mcp__atlassian__getJiraIssue");
		expect(JSON.parse(batch.calls[0]?.arguments ?? "")).toEqual({
			issueIdOrKey: "DEV-1",
		});
	});

	test("decorates managed definitions and their replacements exactly once", () => {
		const definition = {
			name: "mcp__atlassian__getJiraIssue",
			description: "get a Jira issue",
			parameters: { type: "object" },
			output: {
				schema: { type: "object" },
				render: () => [],
			},
			execute: async () => ({}),
		} as unknown as ToolDefinition;
		let current: ToolDefinition[] = [definition];
		let changed: (() => void) | undefined;
		const ctx = {
			tools: { getAll: () => current },
			on: (event: string, listener: () => void) => {
				if (event === "tools/change") changed = listener;

				return () => {};
			},
		} as unknown as Context;
		const decorated: string[] = [];

		decorateManagedTools(ctx, "atlassian", (_definition, rawName) => {
			decorated.push(rawName);
		});

		expect(decorated).toEqual(["getJiraIssue"]);
		changed?.();
		expect(decorated).toEqual(["getJiraIssue"]);

		current = [
			{
				...definition,
				name: "mcp__atlassian__createJiraIssue",
			} as unknown as ToolDefinition,
		];
		changed?.();
		expect(decorated).toEqual(["getJiraIssue", "createJiraIssue"]);
	});
});
