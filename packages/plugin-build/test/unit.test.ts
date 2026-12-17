/**
 * The shared build against this repository's own packages.
 *
 * The builder's whole risk is drift: a plugin importing a workspace library the
 * map does not alias would silently bundle that library's built `lib/` instead
 * of its source, and a plugin going back to injecting its own stylesheet would
 * bypass the module metadata the renderer now owns. Both are caught by reading
 * the packages here rather than by running a build, so this file needs no
 * toolchain.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { glob } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
	WORKSPACE_LIBRARY_SPECIFIERS,
	workspaceLibraries,
} from "../src/build.mjs";

/** The monorepo root, which every pattern below is relative to. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Read one repository-relative file. */
const read = (path: string): string => readFileSync(`${ROOT}${path}`, "utf8");

/** One specifier a source file imports, when it names a workspace library. */
const WORKSPACE_IMPORT = /(?:from\s+|import\(\s*|require\(\s*)"(dsh-[^"]+)"/gu;

/** Every `dsh-*` specifier the packages' sources import, and where. */
const importedSpecifiers = async (): Promise<Map<string, string[]>> => {
	const found = new Map<string, string[]>();

	for await (const path of glob("packages/*/src/**/*.{ts,tsx}", {
		cwd: ROOT,
	})) {
		for (const match of read(path).matchAll(WORKSPACE_IMPORT)) {
			const specifier = match[1];
			if (specifier === undefined) continue;

			found.set(specifier, [...(found.get(specifier) ?? []), path]);
		}
	}

	return found;
};

describe("workspace libraries", () => {
	// Any plugin's build.mjs anchors the same sibling libraries, so the check
	// reads the map exactly as a build does.
	const libraries = workspaceLibraries(
		new URL("../../atlassian/build.mjs", import.meta.url),
	);

	test("every offered specifier resolves to a source file", () => {
		const missing = WORKSPACE_LIBRARY_SPECIFIERS.filter((specifier) => {
			const path = libraries[specifier];

			return path === undefined || !existsSync(path);
		});

		expect(missing).toEqual([]);
	});

	test("the map offers nothing it does not document", () => {
		expect(WORKSPACE_LIBRARY_SPECIFIERS).toHaveLength(
			Object.keys(libraries).length,
		);
	});

	test("no package imports a workspace library the build cannot alias", async () => {
		const imported = await importedSpecifiers();
		const unknown = [...imported.keys()].filter(
			(specifier) => !WORKSPACE_LIBRARY_SPECIFIERS.includes(specifier),
		);

		expect(imported.size).toBeGreaterThan(0);
		expect(unknown).toEqual([]);
	});
});

describe("stylesheet metadata", () => {
	test("plugins no longer inject stylesheet elements themselves", async () => {
		const own = new Set<string>();

		for await (const path of glob("packages/*/src/**/*.{ts,tsx}", {
			cwd: ROOT,
		})) {
			const source = read(path);

			if (
				source.includes("installStyles(") ||
				source.includes("__DSH_STYLES__")
			)
				own.add(path);
		}

		expect([...own]).toEqual([]);
	});

	test("the client wrapper registers the compiled stylesheet as metadata", () => {
		const source = read("packages/plugin-build/src/build.mjs");

		expect(source).toContain("meta: () => ({ stylesheets:");
		expect(source).toContain("CLIENT_STYLESHEET_PATH");
	});
});
