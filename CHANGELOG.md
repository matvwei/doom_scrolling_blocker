# Changelog

This file records user-visible changes for each application version. Entries are
added under the version being prepared, before its version bump is committed.

## [0.12.0]

- New global setting `sessionResetMinutes`: the session counter now resets after a configurable idle period instead of the hardcoded 10 minutes. The value is a whole number from `0` to `720` minutes (default `10`); `0` disables the idle reset so the session counter lives until local midnight. The settings page shows the field in a dedicated card above the per-service cards, with an inline validation error for values outside the allowed range. RU/EN strings were added for the card title, the field label, the hint and the validation error.
- The reset threshold is applied through `sessionResetThresholdMs()`; `rehydrateServiceState` and `tickServiceState` accept a `resetAfterMs` parameter. A `0` threshold keeps the session counter across inactivity, while the day change reset and the daily counter are unaffected.
- Existing configurations are normalized to the default `10` without a storage migration: the new field is added by `normalizeConfig` and `config.version` stays `2`. A damaged value is clamped to the `0..720` range, and a non-numeric value falls back to `10`.
- The background passes the configured threshold on restore and on every tick, so a changed value takes effect without reloading the extension.
- Test suite: 272 unit/component tests (Vitest) and 141 end-to-end assertions across 26 scenarios (Playwright) pass on the final state.

## [0.11.0]

- After an extension update, pages that are already open receive the new content script without a manual reload. On `runtime.onInstalled` with `reason === 'update'` the background re-injects the script into existing tabs of the built-in hosts — YouTube, Instagram and TikTok, both `www` and bare domains (`BUILTIN_CONTENT_SCRIPT_HOSTS`). Pages are never reloaded, so their state is kept; a fresh install injects nothing because it has no open tabs.
- The content script records its version in `data-dsb-content`. A tab that carries a different marker removes the previous Shorts style and overlay host and then initializes again; an identical marker exits immediately, so repeated injection stays idempotent and no listeners are duplicated.
- The Shorts `<style>` tag is rewritten when its CSS differs from the current build instead of being skipped because an element with that id already exists, so updated hide rules reach a page that still holds the tag from the previous version.
- Removing the previous overlay on a version change runs under the `data-dsb-resetting` flag. The orphaned watcher of the old script therefore does not treat the removal as tampering and does not show the false tamper question.
- The heartbeat and the tamper event report return early when the extension context is invalidated (`chrome.runtime.id` is gone), so an orphaned script no longer throws every 5 seconds until the page is reloaded.
- An `executeScript` failure for a single tab (closed tab, restricted page) is logged to the service-worker console and does not stop the loop over the remaining tabs.
- `runContentScript()` is split out of the WXT `main()` wrapper, which now only passes the manifest version, so tests can drive initialization with injected `setInterval`, overlay and config loader.
- Added tests for re-running with an identical marker, a changed marker, `reason === 'update'`, and a partial `executeScript` failure.

## [0.10.2]

- Fix hiding of the Shorts shelf on YouTube search result pages. Live measurement on `/results?search_query=…` (Chromium): the page had 34 `/shorts/` links but no `ytd-reel-shelf-renderer`, `ytd-rich-shelf-renderer`, `ytd-rich-item-renderer` or `ytd-rich-section-renderer`. The shelf is a `grid-shelf-view-model` element whose heading (`h2.ytShelfHeaderLayoutTitle`, «Shorts») sits inside the shelf itself and which contains zero `/watch` links. The new rule `grid-shelf-view-model:has(a[href*="/shorts/"])` hides the shelf together with its heading while regular videos in the same section stay visible.
- Add two fallback rules for the Shorts card itself: `ytm-shorts-lockup-view-model` and `ytm-shorts-lockup-view-model-v2`. They keep hiding the cards if the wrapper component is ever renamed.
- The rule set now contains 14 selectors. The existing 11 rules are unchanged, including `ytd-item-section-renderer:has(a[href*="/shorts/"]):not(:has(a[href*="/watch"]))`: on search pages both shelves live inside one section that also holds regular results, so that rule correctly matches nothing there and must not be relaxed.
- Correct the documentation of link form: in the live DOM `href` values are relative (`/shorts/<id>`), not absolute. `href*="/shorts/"` matches both forms, so no origin is written in the selectors.

## [0.10.1]

- Hide the Shorts tab on channel pages: the new rule `yt-tab-shape[tab-title="Shorts"]` matches the tab by its `tab-title` attribute. Verified on real markup — the attribute stays the English word `Shorts` even in the Russian locale, while sibling tabs are localized («Главная», «Видео», «Трансляции»). Text matching is deliberately not used.
- Hide the Shorts filter chip on search result pages: the new rule `ytd-search-filter-renderer:has(a[href*="search_query"]):not(:has(a[href*="sp="]))` identifies the chip by the absence of the `sp=` parameter in its `href`. Every other filter («Видео», «Каналов», «Плейлистов») carries `sp=`. Interface text is not used because it is localized.
- Narrow the list-section rule so mixed results are not hidden: `ytd-item-section-renderer:has(a[href*="/shorts/"]):not(:has(a[href*="/watch"]))`. Measured on a saved search page in Chromium 158: the old rule matched 11 sections and exactly 1 of them also contained `a[href*="/watch"]` links (regular videos). With the `:not()` clause 10 pure-Shorts sections are hidden; visible `/watch` links stayed at 1 before and after injection. Shorts results in the search feed are still hidden.
- The rule set now contains 11 selectors. The mechanism is unchanged: one `<style id="dsb-hide-shorts" data-dsb-owned>`, only `display: none !important`, no DOM nodes removed or modified.
- Known limitations: (1) once the user selects the Shorts filter himself, the URL gains `sp=`, the chip stops matching and becomes visible again — a deliberate trade-off that keeps every other filter working; (2) `tab-title="Shorts"` is an attribute, not text — if YouTube ever localizes it, the rule becomes a safe no-op instead of hiding the wrong tab; (3) `yt-tab-shape` is a 2025+ component — older builds used `paper-tab`, and no separate rule is added for those.

## [0.10.0]

- Implement hiding of YouTube Shorts elements: the existing `hideShorts` setting now injects a single `<style id="dsb-hide-shorts">` rule set. CSS only — no DOM nodes are removed or modified. It hides the Shorts shelf, Shorts cards in feeds and search results, the Shorts entry in the sidebar and mini-guide, and the Shorts filter chip.
- Hiding applies only when all conditions hold: host is `www.youtube.com` or `m.youtube.com`, the YouTube service is enabled, `youtubeScope` is `shorts`, and `hideShorts` is `true`. With `youtubeScope: 'all'` nothing is hidden, because the overlay already blocks the whole site. The single predicate is `shouldHideShorts()` in the new `core/shortsHiding.ts`, shared by content script and background so the decision never diverges.
- Background sends the new `dsb:shorts-hide` content message on config save and on `tabs.onUpdated` with `status='loading'`, so a freshly loaded page receives the state without waiting for a save. A missing content script is ignored; a fresh page reads the config itself during initialization.
- Selectors rely on `:has()` (Chrome 105+) and on `href*="/shorts/"`, because real YouTube links are absolute. The no-href sidebar, mini-guide, and chip rules are best-effort: when the markup differs the selector simply does not match and the page is unaffected.

## [0.9.0]

- Add the `hideShorts` setting: a “Hide Shorts elements” / «Скрывать элементы Shorts» switch in the YouTube section. The value is stored in `dsb:config` next to the other YouTube options, defaults to `true`, and non-boolean or missing values normalize back to the default. `config.version` stays `2`; no migration is required.
- This release adds only the configuration field and the UI control. Hiding Shorts elements on the page is not implemented yet.

## [0.8.0]

- Add a local-only Achievements screen with Today, All time, and By site views. Track blocked navigations, overlay bypass attempts, and day streaks in `dsb:achievements`; all labels are RU/EN.
- Add persistent popup navigation for Time, Achievements, and Pet; retain the existing time dashboard, provide honest placeholders without invented metrics or pet art, and allow Settings to return to the previously selected section. Add RU/EN labels and the “We are already purring” kitten-area message.

- E2E state preparation now verifies the applied config and state and retries reopen on mismatch, which fixes the scenario 17 flake. This does not change the /watch blocking behaviour.

## [0.7.0]

- Attach separate versioned Chrome and Edge extension ZIP archives to each successful GitHub Release. Archives contain only the respective production WXT output folder; instructions require extraction before loading unpacked and distinguish store installation.

## Versioning and release workflow

- Follow Semantic Versioning (`MAJOR.MINOR.PATCH`) for stable releases.
- **MAJOR**: incompatible behavior, configuration, storage, or public interface;
  document the breaking change and migration instructions before release.
- **MINOR**: backward-compatible user-facing functionality.
- **PATCH**: backward-compatible fixes, documentation, instructions, and
  refactoring without a public interface change.
- Every logical change, including documentation-only changes, requires a version
  bump and a changelog entry describing the change. Keep package files in sync
  with `npm version <version> --no-git-tag-version`.
- Use a Conventional Commit and push the verified commit to `origin main`. Each
  successful push to `main` publishes a GitHub Release after CI passes, tagged
  `v<package.json version>` with generated release notes. A version bump and
  matching changelog entry are mandatory for each meaningful change; CI rejects
  invalid versions, missing changelog headings, or an already-used tag. PRs do
  not publish releases. The release job needs the repository `GITHUB_TOKEN`
  permission `contents: write`; never manually create tags/releases for a routine
  change.

## [0.6.0]

- Publish a GitHub Release automatically after all checks pass for each push to `main`, using the bumped package version as a unique `vX.Y.Z` tag and GitHub-generated release notes. Reject missing changelog entries and reused tags; pull requests never publish.

## [0.4.2]

- Clarify SemVer and mandatory changelog workflow; document that commit/push do not publish a GitHub Release.
- Document graceful handling when no GitHub latest release is published and cover the API 404 case in popup tests.

## [0.4.1]

- Baseline current application version when this changelog was introduced.

## [0.5.0]

- Add GitHub Actions CI for pushes to `main` and pull requests: install locked npm dependencies and Playwright Chromium on the ephemeral runner, then run unit tests, type-checking, Chrome/Edge builds, and browser E2E.
- Keep Playwright browser binaries and system libraries confined to CI/test environments; they are not extension dependencies or packaged extension assets. No Docker configuration was added because the repository has no Docker build/test setup and GitHub-hosted runners provide the required isolated environment.

## [0.6.1]

- Upgrade GitHub Actions checkout and setup-node to v5, whose upstream action metadata declares the Node 24 runtime, removing the deprecated Node 20 runner warning.
- Document the safe-main roadmap and the required manual GitHub ruleset/branch-protection configuration: PR-only normal changes, required verify checks, no routine direct push or bypass, review, merge, and post-merge release verification. Clarify that workflow YAML alone cannot enforce branch protection and that flaky/post-merge failures need a PR-based fix, revert, or versioned hotfix.
