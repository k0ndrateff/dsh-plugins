/**
 * dsh-atlassian — Jira and Confluence for DeepSeek Harness.
 *
 * The plugin is a bundle: this host half owns what is Atlassian's — the site
 * facts, the card extractor, the panel data, and the `/atlassian` command's own
 * wording — while the harness's MCP manager owns the connection to Atlassian's
 * remote MCP server, and `dsh-integration-host` owns the shell every integration
 * shares. `lib/client.js` contributes the settings card, the result cards, and
 * the side panel to the Web Client.
 *
 * This module is the composition root: it builds one of each collaborator and
 * hands them to the surfaces that need them.
 */

import type { Context } from "@deepseek-ai/cordis";
// Each of these brings a service declaration into this program: `ctx.tools`,
// `ctx.credentials`, `ctx.commands`, and `ctx.mcpManager` are declared by the
// packages that own them, not by cordis itself.
import type {} from "@deepseek-ai/dsh-commands";
import { parseCredentialKey } from "@deepseek-ai/dsh-credentials";
import type { McpAccountCopy } from "@deepseek-ai/dsh-mcp-account";
import type {} from "@deepseek-ai/dsh-mcp-manager";
import type {} from "@deepseek-ai/dsh-tools";
import {
	decorateManagedTools,
	type IntegrationAuthFace,
	ManagedMcp,
	ManagedMcpAuth,
	mountIntegrationRoute,
	RuntimeState,
} from "dsh-integration-host";
import { credentialKeyOf, GrantStore, loggerOf } from "dsh-mcp-oauth";
import type { AtlassianStatus } from "../shared/status";
import { atlassianAuthSpec } from "./auth";
import {
	atlassianProfile,
	type ConfigInput,
	PLUGIN_NAME,
	resolveConfig,
} from "./config";
import { PanelApi } from "./panels/panel";
import { extractor } from "./presentation/extract";
import type { SiteFacts } from "./store/site";
import { COMMAND_NAME, createCommandHandler } from "./surface/command";
import { createApiHandler, ROUTE_PREFIX } from "./surface/http";
import { presentTool } from "./tools/present";
import { withWriteInstruction } from "./tools/write-instruction";

export const name = PLUGIN_NAME;

/** The manager key and tool namespace of Atlassian's MCP server. */
const SERVER_NAME = "atlassian";

/** The credential record the managed OAuth grant lives in. */
const OAUTH_KEY = parseCredentialKey("mcp-client/atlassian");

/** Services this plugin needs before it can activate. */
export const inject = ["tools", "credentials", "commands", "mcpManager"];

/** A copy string in the three languages this bundle ships. */
const copyText = (en: string, ru: string, zh: string) => ({ en, ru, zh });

/** The account section shown on the Plugins page for this bundle. */
const ACCOUNT_COPY: McpAccountCopy = {
	title: copyText("Atlassian account", "Аккаунт Atlassian", "Atlassian 账户"),
	connect: copyText(
		"Connect Atlassian",
		"Подключить Atlassian",
		"连接 Atlassian",
	),
	activation: {
		title: copyText(
			"Connect Atlassian",
			"Подключить Atlassian",
			"连接 Atlassian",
		),
		body: copyText(
			"Sign in so the agent can search and update Jira issues and Confluence pages.",
			"Войдите, чтобы агент мог искать и изменять задачи Jira и страницы Confluence.",
			"登录后，智能体可以搜索和更新 Jira 问题及 Confluence 页面。",
		),
	},
	detail: {
		disconnected: copyText(
			"Connect Atlassian to read and update Jira and Confluence.",
			"Подключите Atlassian, чтобы читать и изменять Jira и Confluence.",
			"连接 Atlassian 以读取和更新 Jira 与 Confluence。",
		),
		waitingBrowser: copyText(
			"Finish signing in to Atlassian in your browser.",
			"Завершите вход в Atlassian в браузере.",
			"请在浏览器中完成 Atlassian 登录。",
		),
		authorizing: copyText(
			"Signing in to Atlassian…",
			"Выполняется вход в Atlassian…",
			"正在登录 Atlassian…",
		),
		connecting: copyText(
			"Reconnecting to Atlassian…",
			"Переподключение к Atlassian…",
			"正在重新连接 Atlassian…",
		),
		connected: copyText(
			"Connected to Atlassian.",
			"Atlassian подключён.",
			"已连接 Atlassian。",
		),
		rejected: copyText(
			"Atlassian rejected the saved sign-in. Reconnect to continue.",
			"Atlassian отклонил сохранённый вход. Подключитесь снова, чтобы продолжить.",
			"Atlassian 拒绝了已保存的登录。请重新连接以继续。",
		),
		scope: copyText(
			"The saved Atlassian sign-in lacks a required permission. Reconnect to continue.",
			"Сохранённому входу Atlassian не хватает разрешения. Подключитесь снова, чтобы продолжить.",
			"已保存的 Atlassian 登录缺少所需权限。请重新连接以继续。",
		),
	},
	signOut: {
		title: copyText(
			"Sign out of Atlassian?",
			"Выйти из Atlassian?",
			"退出 Atlassian？",
		),
		body: copyText(
			"The saved Atlassian sign-in is removed and the integration's tools stop working until you sign in again.",
			"Сохранённый вход Atlassian будет удалён, и инструменты интеграции перестанут работать до нового входа.",
			"将删除已保存的 Atlassian 登录，集成工具会停止工作，直到您重新登录。",
		),
	},
	notice: {
		connected: copyText(
			"Atlassian connected.",
			"Atlassian подключён.",
			"已连接 Atlassian。",
		),
		signedOut: copyText(
			"Signed out of Atlassian.",
			"Выход из Atlassian выполнен.",
			"已退出 Atlassian。",
		),
	},
};

/**
 * @param ctx - host context carrying tools, credentials, commands, and the MCP manager.
 * @param configInput - `endpoint`, `redirectPort`, and `debug` from the bundle patch.
 */
export function apply(ctx: Context, configInput?: ConfigInput): void {
	const config = resolveConfig(configInput);
	const profile = atlassianProfile(config);

	const state = new RuntimeState<SiteFacts>();
	const logger = loggerOf(ctx);

	const factsStore = new GrantStore(ctx, credentialKeyOf(profile));
	const mcp = new ManagedMcp(ctx, SERVER_NAME, profile.toolNamespace);
	const auth: IntegrationAuthFace<AtlassianStatus> = new ManagedMcpAuth<
		AtlassianStatus,
		SiteFacts
	>({
		ctx,
		config,
		state,
		facts: factsStore,
		mcp,
		spec: atlassianAuthSpec,
		credentialKey: OAUTH_KEY,
	});

	mcp.register({
		transport: "streamable-http",
		url: config.endpoint,
		oauth: { credentialKey: OAUTH_KEY },
	});

	ctx.inject(["mcpAccounts"], (scoped) => {
		scoped.effect(
			() =>
				scoped.mcpAccounts.register({
					server: SERVER_NAME,
					packageName: "dsh-atlassian-plugin",
					copy: ACCOUNT_COPY,
				}),
			"atlassian: connector account",
		);
	});

	// The durable UI channel: the Web Client reads this back as `result.meta`.
	// A write tool also carries the sentence that makes the agent report back.
	decorateManagedTools(ctx, profile.toolNamespace, (definition, rawName) => {
		const decorated = withWriteInstruction(definition, rawName);

		if (decorated.description !== definition.description)
			Object.assign(definition, { description: decorated.description });

		Object.assign(definition.output, {
			presentationMeta: (args: unknown, value: unknown) =>
				extractor.extract({
					tool: rawName,
					args,
					value,
					siteUrl: state.facts?.siteUrl,
				}),
		});
	});

	const panel = new PanelApi({ mcp, state, store: factsStore });

	// The command registration belongs to this plugin's Cordis fiber, so it is
	// withdrawn with the plugin; only the resources that outlive a plain
	// registration need an explicit disposer.
	ctx.commands.register({
		name: COMMAND_NAME,
		description: "Jira and Confluence: status | login | logout | sync",
		input: { hint: "status | login | logout | sync" },
		handler: createCommandHandler(auth),
	});

	// The presentation tool is registered beside the MCP tools it resolves
	// through: it shows what they return as a card under the agent's answer.
	ctx.tools.register(presentTool.create({ ctx, mcp, state }));

	// The card's channel to the host: a named route is how a plugin serves the
	// page without a generated remote namespace.
	mountIntegrationRoute(ctx, {
		prefix: ROUTE_PREFIX,
		handler: createApiHandler({ auth, panel }),
	});

	// A signed-in user gets tools without a restart. A fresh install stays dormant
	// until someone runs `/atlassian login` or uses the settings card.
	void auth.connect().then((ready) => {
		if (!ready) {
			logger.info(
				"[atlassian] not signed in yet — use the Atlassian settings card or /atlassian login",
			);
		}
	});
}
