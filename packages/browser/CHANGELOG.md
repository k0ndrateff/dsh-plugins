# dsh-browser-plugin

## 0.6.0

### Minor Changes

- Updated packages to DSH v0.3.0

## 0.5.0

### Minor Changes

- Support DSH 0.3.0-rc.3. Every bundle now declares the new `engines.dsh` and
  dependency versions; client bundles use the `/client` specifiers and
  `meta.stylesheets` of the dynamic client packages. Atlassian, Sentry and Figma
  use the managed MCP stack and show their account on the Plugins page; GitLab
  added a connector account. The bundles carry localized metadata and detail
  previews for English, Russian and Chinese.

## 0.4.0

### Minor Changes

- Improve the browser plugin's interface: its settings form moves from the read-only
  Settings → Built-in plugins section to the sidebar Plugins page, under the bundle's
  own row (`plugins.row.config`), which is where the harness configures a bundle; the
  card above the composer is redrawn as a single-row stock card (centred by the
  composer's own variables, same menu material as the Goal and TODO cards) instead of
  a left-shifted pill; and every browser tool now renders a useful one-line row
  (`browser_snapshot`, `browser_act`, `browser_read`, `browser_run`,
  `browser_screenshot`, `browser_close`) from a recorded `presentationMeta`, the way
  the Atlassian rows do.

## 0.3.0

### Minor Changes

- UX/AX improvements.

### Patch Changes

- Fix the UX/AX audit: human errors and states, install fallback for single
  bundles, OAuth cancellation and callback copy, GitLab reply/approval context and
  limits, Figma connection copy and zoom, browser states/retry/screenshot/close,
  digest preview and atomic save, correlation branches/caps, checks severity and
  line-aware actions, and model-facing output budgets. English UI stays an explicit
  decision; tool names are unchanged.

## 0.2.2

### Patch Changes

- Close the P2 UX and reliability findings: human GitLab state/status labels, a
  readable Sentry assignee menu, the Atlassian site on its settings card, a
  schedule-aware digest title, a cached lazy panel opener, a bounded browser chip
  poll, long-session fingerprints, a truthful `browser_read` count, the browser
  namespace, Figma numeric entities, and the removal of unused Atlassian meta text
  and the GitLab MCP client dependency.

## 0.2.1

### Patch Changes

- Add `dsh-integration-host/shape`, a small declarative reader for the JSON the
  two halves exchange, and use it for every card and panel validator instead of
  per-package `asString`/`isRecord` helpers. Optional fields stay absent, lists
  drop malformed items, and Jira-style booleans and defaults keep their old
  meaning.

## 0.2.0

### Minor Changes

- Fixed many bugs and security issues.

### Patch Changes

- 8cd5a95: Fix the P0/P1 findings from the 23.10.2026 audit: the write-route client
  guard, digest clock/settings storage, the browser settings injection, OAuth
  token and endpoint checks, empty search results, Atlassian MCP result parsing,
  GitLab diff/pagination/auth, Figma bridge lifetime, browser isolation and
  input, and a CI that runs the offline checks.

## 0.1.3

### Patch Changes

- Added interactivity and fixed some bugs.

## 0.1.2

### Patch Changes

- Fixed browser panel issues.

## 0.1.1

### Patch Changes

- Added host and client with sidebar browser panel.
