/**
 * The browser's row configuration on the Plugins page: one staged form over the
 * plugin's own Config, plus the row's one-liner fallback.
 *
 * The fields are the plugin's configuration and nothing else — the harness owns
 * where a write lands, and the form stages until Save, so what is on screen is
 * exactly what would be stored. Each control is one leaf of the schema: the
 * live view's own scale, the CLI's own switches, and the one policy this plugin
 * passes through to the CLI.
 */

import {
	Button,
	Checkbox,
	type SettingsFieldState,
	SettingsForm,
	SettingsFormModel,
	SettingsValueField,
	settingsNumberField,
	settingsTextField,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots/client";
import { isRecord } from "dsh-integration-host/shape";
import type { ReactNode } from "react";
import { useState } from "react";
import type { DoctorCheckView } from "../../shared/doctor";
import { doctorUrl } from "../../shared/panel";
import * as styles from "../styles/styles.css";
import { settingsListField, settingsSwitchField } from "./fields";

/**
 * The Loader entry this page configures, as the settings document names it.
 *
 * Two spellings, because both are real: a row a bundle patch inserts arrives in
 * an include group and keeps that group in its id, while a row written straight
 * into the profile patch is addressed by its own. The page asks the host which
 * one is served rather than guessing, and spells them here because the client
 * half must not depend on a host package.
 */
export const SETTINGS_NAMESPACES = ["include:browser", "browser"] as const;

/** The copy the page and its form frame render. */
const COPY = {
	summary:
		"The agent's browser: which CLI it runs, how it opens, and how its live view is encoded.",
	unavailable:
		"This browser plugin is not loaded, so it has no settings to show right now.",
	readOnly: "This deployment stores settings read-only.",
	saveFailed:
		"The deployment did not accept these values; they were left for you to correct.",
	save: "Save",
	saving: "Saving…",
	overridden: "Overridden",
	reset: "Reset to default",
	invalid: "Not a value this setting accepts",
	executable: "Executable",
	executableHint:
		"The agent-browser CLI to run: a name on PATH or an absolute path.",
	timeoutMs: "Command timeout (ms)",
	timeoutMsHint: "How long one command may take before it is stopped.",
	maxOutputBytes: "Answer limit (bytes)",
	maxOutputBytesHint:
		"How much of one answer the model may read; the rest is cut at a line boundary.",
	headed: "Show the window",
	headedHint:
		"Run a visible browser instead of headless. Applies the next time this conversation's browser starts.",
	chromeProfile: "Chrome profile",
	chromeProfileHint:
		"Reuse a real Chrome profile by name or path so the browser starts signed in. Empty means a throwaway profile. Applies the next time this conversation's browser starts.",
	chromeProfileRisk:
		"Risk: the agent can then see and change every site you are already signed in to, and a page it opens can act as you.",
	allowedDomains: "Allowed domains",
	allowedDomainsHint:
		"Comma-separated patterns the CLI itself allows, such as example.com or *.example.com. Empty means no restriction. Applies the next time this conversation's browser starts.",
	streamQuality: "Frame quality",
	streamQualityHint:
		"JPEG quality of the live view, 1 to 100. 60 is about 31 KB a frame at 1280 wide. Applies the next time this conversation's browser starts.",
	streamMaxWidth: "Frame width (px)",
	streamMaxWidthHint:
		"The widest frame the live view encodes. Applies the next time this conversation's browser starts.",
	streamMaxHeight: "Frame height (px)",
	streamMaxHeightHint:
		"The tallest frame the live view encodes. Applies the next time this conversation's browser starts.",
	streamMaxFps: "Frames per second",
	streamMaxFpsHint:
		"The most frames per second one open panel asks the screencast for. Applies the next time the panel connects.",
	check: "Check this machine",
	checking: "Checking…",
	checkFailed:
		"The check could not be made. Is the host half of the plugin loaded?",
} as const;

/** What the page reads: the form's shell plus every staged field. */
export interface BrowserSettingsSnapshot {
	readonly available: boolean;
	readonly writable: boolean;
	readonly dirty: boolean;
	readonly invalid: boolean;
	readonly saving: boolean;
	readonly failed: boolean;
	readonly executable: SettingsFieldState;
	readonly timeoutMs: SettingsFieldState;
	readonly maxOutputBytes: SettingsFieldState;
	readonly headed: SettingsFieldState;
	readonly chromeProfile: SettingsFieldState;
	readonly allowedDomains: SettingsFieldState;
	readonly streamQuality: SettingsFieldState;
	readonly streamMaxWidth: SettingsFieldState;
	readonly streamMaxHeight: SettingsFieldState;
	readonly streamMaxFps: SettingsFieldState;
}

/** The field names, in the order the page draws them. */
const FIELDS = [
	"executable",
	"timeoutMs",
	"maxOutputBytes",
	"headed",
	"chromeProfile",
	"allowedDomains",
	"streamQuality",
	"streamMaxWidth",
	"streamMaxHeight",
	"streamMaxFps",
] as const;

type Field = (typeof FIELDS)[number];

/** The label and the sentence under each control. */
const LABELS: Readonly<
	Record<Field, { readonly label: string; readonly hint: string }>
> = {
	executable: { label: COPY.executable, hint: COPY.executableHint },
	timeoutMs: { label: COPY.timeoutMs, hint: COPY.timeoutMsHint },
	maxOutputBytes: { label: COPY.maxOutputBytes, hint: COPY.maxOutputBytesHint },
	headed: { label: COPY.headed, hint: COPY.headedHint },
	chromeProfile: { label: COPY.chromeProfile, hint: COPY.chromeProfileHint },
	allowedDomains: {
		label: COPY.allowedDomains,
		hint: COPY.allowedDomainsHint,
	},
	streamQuality: { label: COPY.streamQuality, hint: COPY.streamQualityHint },
	streamMaxWidth: { label: COPY.streamMaxWidth, hint: COPY.streamMaxWidthHint },
	streamMaxHeight: {
		label: COPY.streamMaxHeight,
		hint: COPY.streamMaxHeightHint,
	},
	streamMaxFps: { label: COPY.streamMaxFps, hint: COPY.streamMaxFpsHint },
};

/** Bridges the plugin's settings namespace onto the page's staged form. */
export class BrowserSettingsForm {
	private readonly form: SettingsFormModel<unknown>;
	private readonly store: ReturnType<SettingsFormModel<unknown>["bind"]>;

	/** @param scope - the settings scope for this plugin's Loader entry. */
	constructor(scope: ConstructorParameters<typeof SettingsFormModel>[0]) {
		this.form = new SettingsFormModel(scope, [
			settingsTextField("executable"),
			settingsNumberField("timeoutMs"),
			settingsNumberField("maxOutputBytes"),
			settingsSwitchField("headed"),
			settingsTextField("chromeProfile"),
			settingsListField("allowedDomains"),
			settingsNumberField("streamQuality"),
			settingsNumberField("streamMaxWidth"),
			settingsNumberField("streamMaxHeight"),
			settingsNumberField("streamMaxFps"),
		]);
		this.store = this.form.bind(() => this.projection());
	}

	/**
	 * Build the face the page's slot registration injects.
	 * @returns the page's snapshot store and its form actions.
	 */
	inject() {
		return { hooks: { browserSettings: this.store }, ...this.form.actions() };
	}

	/** Release the form's subscription to accepted values. */
	dispose(): void {
		this.form.dispose();
	}

	private projection(): BrowserSettingsSnapshot {
		const fields = Object.fromEntries(
			FIELDS.map((name) => [name, this.form.field(name)]),
		) as Record<Field, SettingsFieldState>;

		return { ...this.form.shell(), ...fields };
	}
}

/** The injected face: the staged snapshot store and the form's actions. */
interface BrowserSettingsProps extends PropsRuntime<"plugins.row.config"> {
	readonly useBrowserSettings: <T>(
		select: (snapshot: BrowserSettingsSnapshot) => T,
	) => T;
	readonly save: () => void;
	readonly discard: () => void;
	readonly edit: (field: string, text: string) => void;
	readonly resetField: (field: string) => void;
}

/** One control: a two-valued switch, or a staged value field. */
const FieldControl = ({
	name,
	state,
	props,
}: {
	readonly name: Field;
	readonly state: BrowserSettingsSnapshot;
	readonly props: BrowserSettingsProps;
}): ReactNode => {
	const { label, hint } = LABELS[name];
	const field = state[name];
	const reset = (): void => props.resetField(name);
	const edit = (text: string): void => props.edit(name, text);

	if (name === "headed")
		return (
			<div className={styles.configRow}>
				<Checkbox
					checked={field.text === "true"}
					label={label}
					disabled={!state.writable}
					onChange={(next) => edit(next ? "true" : "false")}
				/>

				{field.overridden ? (
					<Button size="sm" variant="ghost" onClick={reset}>
						{COPY.reset}
					</Button>
				) : null}

				<span className={styles.configHint}>{hint}</span>
			</div>
		);

	const risky = name === "chromeProfile";
	const control = (
		<SettingsValueField
			id={`plugin-config-browser-${name}`}
			label={label}
			hint={hint}
			text={field.text}
			overridden={field.overridden}
			invalid={field.invalid}
			overriddenLabel={COPY.overridden}
			resetLabel={COPY.reset}
			invalidLabel={COPY.invalid}
			disabled={!state.writable}
			numeric={
				name !== "executable" &&
				name !== "chromeProfile" &&
				name !== "allowedDomains"
			}
			onEdit={edit}
			onReset={reset}
		/>
	);

	if (!risky) return control;

	return (
		<div className={styles.configRow}>
			{control}

			<p className={styles.configRiskText}>{COPY.chromeProfileRisk}</p>
		</div>
	);
};

/** How one check's status reads without a legend. */
const MARK: Readonly<Record<string, string>> = {
	pass: "✓",
	fail: "✗",
	warn: "!",
};

/** What the doctor route answered. */
interface DoctorAnswer {
	readonly ok: boolean;
	readonly version: string;
	readonly chrome: string;
	readonly checks: readonly DoctorCheckView[];
	readonly error: string | undefined;
}

/** Whether one item is a check this page can draw. */
const isCheckView = (value: unknown): value is DoctorCheckView =>
	isRecord(value) &&
	typeof value.label === "string" &&
	typeof value.status === "string" &&
	typeof value.message === "string";

/** One answer from the route, or nothing when it is not one. */
const asDoctorAnswer = (value: unknown): DoctorAnswer | undefined => {
	if (!isRecord(value)) return undefined;

	const checks = Array.isArray(value.checks)
		? value.checks.filter(isCheckView)
		: [];

	return {
		ok: value.ok === true,
		version: typeof value.version === "string" ? value.version : "",
		chrome: typeof value.chrome === "string" ? value.chrome : "",
		checks,
		error: typeof value.error === "string" ? value.error : undefined,
	};
};

/**
 * The machine check: is the CLI there, is Chrome there, what failed.
 *
 * The Executable field accepts any string, and without this the first answer a
 * person got was a failed tool call in the chat. This is the same `doctor` the
 * browser itself runs, asked on demand from the page that configures it.
 */
const MachineCheck = (): ReactNode => {
	const [checking, setChecking] = useState(false);
	const [answer, setAnswer] = useState<DoctorAnswer | undefined>(undefined);

	const run = (): void => {
		setChecking(true);

		fetch(doctorUrl(), { headers: { accept: "application/json" } })
			.then(async (response) => {
				const body = (await response.text()).trim();
				let parsed: unknown;

				try {
					parsed = JSON.parse(body) as unknown;
				} catch {
					parsed = undefined;
				}

				const read = asDoctorAnswer(parsed);

				setAnswer(
					read ?? {
						ok: false,
						version: "",
						chrome: "",
						checks: [],
						error: COPY.checkFailed,
					},
				);
			})
			.catch((error: unknown) =>
				setAnswer({
					ok: false,
					version: "",
					chrome: "",
					checks: [],
					error: error instanceof Error ? error.message : String(error),
				}),
			)
			.finally(() => setChecking(false));
	};

	return (
		<div className={styles.checkSection}>
			<Button size="sm" disabled={checking} onClick={run}>
				{checking ? COPY.checking : COPY.check}
			</Button>

			{answer === undefined ? null : answer.error !== undefined ? (
				<p className={`${styles.configHint} ${styles.answerError}`}>
					{answer.error}
				</p>
			) : (
				<>
					<span className={styles.configHint}>
						{answer.version === "" ? "" : `agent-browser ${answer.version}. `}
						{answer.chrome === "" ? "" : `Chrome: ${answer.chrome}.`}
					</span>

					<ul className={styles.checkList}>
						{answer.checks.map((check) => (
							<li key={check.id} className={styles.checkLine}>
								<span>{MARK[check.status] ?? "·"}</span>

								<strong>{check.label}</strong>

								<span>{check.message}</span>
							</li>
						))}
					</ul>
				</>
			)}
		</div>
	);
};

/** The form itself: one control per field and the save the form frame owns. */
const BrowserSettingsBody = (props: BrowserSettingsProps): ReactNode => {
	const state = props.useBrowserSettings((snapshot) => snapshot);

	return (
		<SettingsForm
			labels={{
				unavailable: COPY.unavailable,
				readOnly: COPY.readOnly,
				saveFailed: COPY.saveFailed,
				save: COPY.save,
				saving: COPY.saving,
			}}
			state={state}
			onSave={props.save}
			onDiscard={props.discard}
		>
			{FIELDS.map((name) => (
				<FieldControl key={name} name={name} state={state} props={props} />
			))}

			<MachineCheck />
		</SettingsForm>
	);
};

/**
 * The configuration of this bundle's row on the Plugins page.
 *
 * `page` is the staged form, opened from the row's Configure control. `summary`
 * is the row's one-liner, asked for only when the row has no description of its
 * own, so it says what is configured and draws no chrome: the page owns the
 * title, the icon, and the crumb, from the plugin's display metadata.
 */
export const BrowserSettingsPage = (
	props: PropsRuntime<"plugins.row.config">,
): ReactNode => {
	if (props.view === "summary") return COPY.summary;

	// The slot contract carries the owner's `view`/`form` only; the snapshot store
	// and the form actions are this registration's own injected face, declared
	// here rather than inferred from the registration site.
	return <BrowserSettingsBody {...(props as BrowserSettingsProps)} />;
};
