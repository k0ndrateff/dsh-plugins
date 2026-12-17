/**
 * dsh-sentry — Sentry for DeepSeek Harness.
 *
 * The plugin is a bundle: this host half owns what is Sentry's — the
 * organization facts, the panel data, the card extractor, and the `/sentry`
 * command's own wording — while the harness's MCP manager owns the connection
 * to Sentry's remote MCP server, and `dsh-integration-host` owns the shell every
 * integration shares. `lib/client.js` contributes the settings card, the result
 * cards, and the side panel to the Web Client.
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
import type { SentryStatus } from "../shared/status";
import { sentryAuthSpec } from "./auth";
import { type ConfigInput, resolveConfig, sentryProfile } from "./config";
import { PanelApi } from "./panels/panel";
import type { OrganizationFacts } from "./store/organization";
import { COMMAND_NAME, createCommandHandler } from "./surface/command";
import { createApiHandler, ROUTE_PREFIX } from "./surface/http";
import { presentTool } from "./tools/present";
import { withWriteInstruction } from "./tools/write-instruction";

export const name = "dsh-sentry";

/** The manager key and tool namespace of Sentry's MCP server. */
const SERVER_NAME = "sentry";

/** The credential record the managed OAuth grant lives in. */
const OAUTH_KEY = parseCredentialKey("mcp-client/sentry");

/** Services this plugin needs before it can activate. */
export const inject = ["tools", "credentials", "commands", "mcpManager"];

/** A copy string in the three languages this bundle ships. */
const copyText = (en: string, ru: string, zh: string) => ({ en, ru, zh });

/** The account section shown on the Plugins page for this bundle. */
const ACCOUNT_COPY: McpAccountCopy = {
	title: copyText("Sentry account", "Аккаунт Sentry", "Sentry 账户"),
	connect: copyText("Connect Sentry", "Подключить Sentry", "连接 Sentry"),
	activation: {
		title: copyText("Connect Sentry", "Подключить Sentry", "连接 Sentry"),
		body: copyText(
			"Sign in so the agent can read and update your Sentry issues.",
			"Войдите, чтобы агент мог читать и изменять ваши задачи Sentry.",
			"登录后，智能体可以读取和更新您的 Sentry 问题。",
		),
	},
	detail: {
		disconnected: copyText(
			"Connect Sentry to read and update issues in your organizations.",
			"Подключите Sentry, чтобы читать и изменять задачи своих организаций.",
			"连接 Sentry 以读取和更新您组织中的问题。",
		),
		waitingBrowser: copyText(
			"Finish signing in to Sentry in your browser.",
			"Завершите вход в Sentry в браузере.",
			"请在浏览器中完成 Sentry 登录。",
		),
		authorizing: copyText(
			"Signing in to Sentry…",
			"Выполняется вход в Sentry…",
			"正在登录 Sentry…",
		),
		connecting: copyText(
			"Reconnecting to Sentry…",
			"Переподключение к Sentry…",
			"正在重新连接 Sentry…",
		),
		connected: copyText(
			"Connected to Sentry.",
			"Sentry подключён.",
			"已连接 Sentry。",
		),
		rejected: copyText(
			"Sentry rejected the saved sign-in. Reconnect to continue.",
			"Sentry отклонил сохранённый вход. Подключитесь снова, чтобы продолжить.",
			"Sentry 拒绝了已保存的登录。请重新连接以继续。",
		),
		scope: copyText(
			"The saved Sentry sign-in lacks a required permission. Reconnect to continue.",
			"Сохранённому входу Sentry не хватает разрешения. Подключитесь снова, чтобы продолжить.",
			"已保存的 Sentry 登录缺少所需权限。请重新连接以继续。",
		),
	},
	signOut: {
		title: copyText("Sign out of Sentry?", "Выйти из Sentry?", "退出 Sentry？"),
		body: copyText(
			"The saved Sentry sign-in is removed and the integration's tools stop working until you sign in again.",
			"Сохранённый вход Sentry будет удалён, и инструменты интеграции перестанут работать до нового входа.",
			"将删除已保存的 Sentry 登录，集成工具会停止工作，直到您重新登录。",
		),
	},
	notice: {
		connected: copyText(
			"Sentry connected.",
			"Sentry подключён.",
			"已连接 Sentry。",
		),
		signedOut: copyText(
			"Signed out of Sentry.",
			"Выход из Sentry выполнен.",
			"已退出 Sentry。",
		),
	},
};

/**
 * @param ctx - host context carrying tools, credentials, commands, and the MCP manager.
 * @param configInput - `endpoint`, `redirectPort`, and `debug` from the bundle patch.
 */
export function apply(ctx: Context, configInput?: ConfigInput): void {
	const config = resolveConfig(configInput);
	const profile = sentryProfile(config);
	const state = new RuntimeState<OrganizationFacts>();
	const logger = loggerOf(ctx);

	const factsStore = new GrantStore(ctx, credentialKeyOf(profile));
	const mcp = new ManagedMcp(ctx, SERVER_NAME, profile.toolNamespace);
	const auth: IntegrationAuthFace<SentryStatus> = new ManagedMcpAuth<
		SentryStatus,
		OrganizationFacts
	>({
		ctx,
		config,
		state,
		facts: factsStore,
		mcp,
		spec: sentryAuthSpec,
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
					packageName: "dsh-sentry-plugin",
					copy: ACCOUNT_COPY,
				}),
			"sentry: connector account",
		);
	});

	decorateManagedTools(ctx, profile.toolNamespace, (definition, rawName) => {
		const decorated = withWriteInstruction(definition, rawName);

		if (decorated.description !== definition.description)
			Object.assign(definition, { description: decorated.description });
	});

	const panel = new PanelApi({ mcp, state, store: factsStore });

	// The command registration belongs to this plugin's Cordis fiber, so it is
	// withdrawn with the plugin.
	ctx.commands.register({
		name: COMMAND_NAME,
		description: "Sentry: status | login | logout | sync",
		input: { hint: "status | login | logout | sync" },
		handler: createCommandHandler(auth),
	});

	// The presentation tool is registered beside the MCP tools it resolves
	// through: it shows what they return as a card under the agent's answer.
	ctx.tools.register(presentTool.create({ mcp, state }));

	// The card's and the panel's channel to the host: a named route is how a
	// plugin serves the page without a generated remote namespace.
	mountIntegrationRoute(ctx, {
		prefix: ROUTE_PREFIX,
		handler: createApiHandler({ auth, panel }),
	});

	// A signed-in user gets tools without a restart. A fresh install stays dormant
	// until someone runs `/sentry login`.
	void auth.connect().then((ready) => {
		if (!ready) logger.info("[sentry] not signed in yet — run /sentry login");
	});
}
