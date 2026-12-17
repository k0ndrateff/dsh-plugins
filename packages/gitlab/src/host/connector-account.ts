/**
 * The GitLab personal-access-token account on the Plugins page.
 *
 * GitLab is a REST integration, so its account is not an MCP server's; this
 * adapter maps the existing token auth face onto the connector account registry
 * the Plugins page renders.
 */

import { randomUUID } from "node:crypto";
import type {
	ConnectorAccountCopy,
	ConnectorAccountDisplay,
	ConnectorAccountSource,
	ConnectorAccountView,
	ConnectorOperationId,
	ConnectorOperationResult,
} from "@deepseek-ai/dsh-client-ui-connector-account/types";
import type { GitLabStatus } from "../shared/status";
import type { GitLabAuth } from "./auth";

/** A copy string in the three languages this bundle ships. */
const copyText = (en: string, ru: string, zh: string) => ({ en, ru, zh });

/** The account facts the Plugins page can show. */
export interface GitLabAccountState {
	readonly signedIn: boolean;
	readonly connected: boolean;
	readonly username: string | null;
	readonly error: string | null;
}

/** The operations the account section can start. */
export type GitLabAccountKind = "check" | "sign-out";

/** The phases an operation reports while it is running. */
export type GitLabAccountPhase = "checking" | "signing-out";

/** What the section and the activation prompt say. */
export const GITLAB_ACCOUNT_COPY: ConnectorAccountCopy = {
	title: copyText("GitLab account", "Аккаунт GitLab", "GitLab 账户"),
	hint: copyText(
		"The personal access token is stored in the harness credential store and shared by the agent's tools, cards, and panel.",
		"Личный токен доступа хранится в хранилище учётных данных харнесса и используется инструментами агента, карточками и панелью.",
		"个人访问令牌保存在 Harness 凭据存储中，智能体的工具、卡片和面板都会使用它。",
	),
	activation: {
		title: copyText("Connect GitLab", "Подключить GitLab", "连接 GitLab"),
		body: copyText(
			"Add a personal access token in Settings → Integrations to use GitLab.",
			"Добавьте личный токен доступа в разделе «Настройки → Интеграции», чтобы пользоваться GitLab.",
			"在“设置 → 集成”中添加个人访问令牌即可使用 GitLab。",
		),
		connect: copyText("Check connection", "Проверить соединение", "检查连接"),
	},
};

/** One account view read by `ConnectorAccounts`. */
export type GitLabAccountView = ConnectorAccountView<
	GitLabAccountState,
	GitLabAccountKind,
	GitLabAccountPhase,
	string
>;

/** The GitLab token account, backed by the existing `GitLabAuth`. */
export class GitLabAccountSource
	implements ConnectorAccountSource<GitLabAccountView>
{
	private account: GitLabAccountState = {
		signedIn: false,
		connected: false,
		username: null,
		error: null,
	};
	private operation:
		| {
				readonly id: ConnectorOperationId;
				readonly kind: GitLabAccountKind;
				readonly phase: GitLabAccountPhase;
		  }
		| undefined;
	private result:
		| ConnectorOperationResult<GitLabAccountKind, string>
		| undefined;
	private readonly listeners = new Set<() => void>();
	private watching: (() => void) | undefined;

	constructor(private readonly auth: GitLabAuth) {}

	/** @returns the account and the latest operation state. */
	snapshot(): GitLabAccountView {
		return {
			account: this.account,
			...(this.operation === undefined
				? {}
				: {
						operation: {
							...this.operation,
							cancellable: false,
						},
					}),
			...(this.result === undefined ? {} : { result: this.result }),
		};
	}

	/**
	 * Watch the page's lifetime and the token auth's changes.
	 * @param listener - called after each account or operation change.
	 * @returns a disposer that stops the observation.
	 */
	observe(listener: () => void): () => void {
		this.listeners.add(listener);
		this.watching ??= this.auth.watch(() => {
			void this.refresh();
		});

		return () => {
			this.listeners.delete(listener);

			if (this.listeners.size === 0) {
				this.watching?.();
				this.watching = undefined;
			}
		};
	}

	/** Re-read the status for a page that has just subscribed. */
	refresh(): void {
		void this.auth
			.getStatus()
			.then((status) => {
				this.setAccount(status);
				this.emit();
			})
			.catch((error: unknown) => {
				this.account = {
					...this.account,
					error: error instanceof Error ? error.message : String(error),
				};
				this.emit();
			});
	}

	/**
	 * Start one operation and report its settled result.
	 * @param kind - check the token, or sign out and clear it.
	 * @returns the operation identity the page can follow.
	 */
	async start(kind: GitLabAccountKind): Promise<ConnectorOperationId> {
		const id = randomUUID() as ConnectorOperationId;

		this.result = undefined;
		this.operation = {
			id,
			kind,
			phase: kind === "check" ? "checking" : "signing-out",
		};
		this.emit();

		try {
			if (kind === "check") {
				const connected = await this.auth.connect();
				const status = await this.auth.getStatus();

				this.setAccount(status);
				this.finish(
					id,
					kind,
					connected ? "succeeded" : "failed",
					connected
						? undefined
						: (status.error ??
								"No GitLab token is stored or the token was refused."),
				);
			} else {
				await this.auth.signOut();
				this.setAccount(await this.auth.getStatus());
				this.finish(id, kind, "succeeded");
			}
		} catch (error) {
			this.finish(
				id,
				kind,
				"failed",
				error instanceof Error ? error.message : String(error),
			);
		}

		return id;
	}

	/** There is no cancellable request behind these operations. */
	async cancel(_id: ConnectorOperationId): Promise<void> {}

	private setAccount(status: GitLabStatus): void {
		this.account = {
			signedIn: status.signedIn,
			connected: status.connected,
			username: status.username,
			error: status.error ?? null,
		};
	}

	private finish(
		id: ConnectorOperationId,
		kind: GitLabAccountKind,
		outcome: "succeeded" | "failed",
		failure?: string,
	): void {
		this.operation = undefined;
		this.result = {
			id,
			kind,
			outcome,
			...(failure === undefined ? {} : { failure }),
		};
		this.emit();
	}

	private emit(): void {
		for (const listener of [...this.listeners]) listener();
	}
}

/**
 * What the Plugins page shows for one GitLab account.
 * @param view - the current account and operation state.
 * @returns the display entry the registry renders.
 */
export const presentGitLabAccount = (
	view: GitLabAccountView,
): ConnectorAccountDisplay => {
	const account = view.account;

	if (view.operation !== undefined) {
		return {
			phase: "connecting",
			status:
				view.operation.kind === "check"
					? copyText("Checking GitLab…", "Проверка GitLab…", "正在检查 GitLab…")
					: copyText(
							"Signing out of GitLab…",
							"Выход из GitLab…",
							"正在退出 GitLab…",
						),
			badge: copyText("Working", "Выполняется", "处理中"),
			detail: undefined,
			buttons: [],
			notes: [],
		};
	}

	if (account.connected) {
		return {
			phase: "connected",
			status: copyText(
				"Connected to GitLab",
				"GitLab подключён",
				"已连接 GitLab",
			),
			badge: copyText("Connected", "Подключено", "已连接"),
			detail:
				account.username === null
					? copyText(
							"Connected to GitLab.",
							"GitLab подключён.",
							"已连接 GitLab。",
						)
					: copyText(
							`Connected as @${account.username}.`,
							`Вы вошли как @${account.username}.`,
							`已连接为 @${account.username}。`,
						),
			buttons: [
				{
					label: copyText("Sign out", "Выйти", "退出"),
					command: { kind: "start", operation: "sign-out" },
					confirm: {
						title: copyText(
							"Sign out of GitLab?",
							"Выйти из GitLab?",
							"退出 GitLab？",
						),
						body: copyText(
							"The stored token is removed and the integration's tools stop working until another one is saved.",
							"Сохранённый токен будет удалён, и инструменты интеграции перестанут работать до сохранения нового.",
							"将删除已保存的令牌，集成工具会停止工作，直到保存新令牌。",
						),
						label: copyText("Sign out", "Выйти", "退出"),
					},
				},
				{
					label: copyText("Check again", "Проверить снова", "重新检查"),
					command: { kind: "start", operation: "check" },
					variant: "ghost",
				},
			],
			notes: [],
		};
	}

	return {
		phase: "disconnected",
		status: copyText("Not signed in", "Вход не выполнен", "未登录"),
		detail:
			account.error ??
			copyText(
				"Paste a personal access token in Settings → Integrations.",
				"Вставьте личный токен доступа в разделе «Настройки → Интеграции».",
				"请在“设置 → 集成”中粘贴个人访问令牌。",
			),
		...(account.error === null ? {} : { failure: { text: account.error } }),
		buttons: [
			{
				label: copyText("Check again", "Проверить снова", "重新检查"),
				command: { kind: "start", operation: "check" },
			},
		],
		notes: [],
	};
};
