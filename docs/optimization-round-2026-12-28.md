# Folio optimization round — 2026-12-28

Follow-up to `audit-findings-2026-12-20.md`: the three open findings (D-1, D-2, D-3) are
resolved, a README is added, a timezone bug in the Daily view is fixed, and the E2E suite is
green on Linux.

## D-1 — rename → title semantics (resolved, Option A)

Decision: **the filename is the source of truth**.

- `electron/main/vault/VaultManager.ts` — on a note rename, `frontmatter.title` is always synced
  to the new filename stem when frontmatter exists (previously only when the old title matched
  the old stem). YAML comments and other custom keys are preserved by `patchFrontmatterRaw`.
- `src/renderer/hooks/useVaultEvents.ts` — the in-memory document title and its
  `frontmatter.title` follow the rename immediately, including when the note has unsaved edits
  and is not reloaded.
- `tests/e2e/sync.spec.ts` — the previously `test.fixme` case is enabled: it opens the note first,
  renames it, and asserts the frontmatter title, tab label and sidebar label all show the new name.

## D-2 — better-sqlite3 Electron ABI rebuild (resolved)

- `package.json` `postinstall` now runs `electron-builder install-app-deps && node scripts/verify-native.mjs`.
- `electron-builder.yml`: `npmRebuild: true`.
- `.npmrc`: commented `disturl` escape hatch for restricted networks.
- Verified on Linux: `npx electron-builder install-app-deps` rebuilds `better-sqlite3` for the
  Electron ABI and `npm run verify:native` passes (SQLite 3.54.1, FTS5 trigram, JSON1).
- Reminder: on Windows, run the install from a local path (not inside a synced OneDrive folder).

## D-3 — inline HTML escaped on save (resolved)

Added a first-class `htmlInline` node end-to-end instead of routing inline HTML through text nodes:

- `src/renderer/components/editor/extensions/Callout.tsx` — `HtmlInlineExtension` (inline atomic
  node, `attrs.raw`), registered in `NoteEditor.tsx`.
- `src/shared/markdown/mdastToPm.ts` / `pmToMdast.ts` — map mdast `html` ⇄ `htmlInline`.
- `src/shared/markdown/plaintext.ts` — inline HTML contributes its raw markup; block-level
  `htmlBlock` still contributes empty plain text (`blocks.ts` keeps that branch explicitly).
- `src/renderer/components/editor/extensions/Plugins.ts` — the block index and inline diff
  segment map treat `htmlInline` as a non-text segment, preserving deterministic block ids.
- Tests: new unit case in `tests/unit/markdown.spec.ts` (raw nodes, no `&lt;` escaping,
  idempotent round-trip, mdast/PM block parity) and new golden fixture
  `tests/fixtures/roundtrip/41-inline-html.md` (fixture count 40 → 41).

## Additional fixes found during verification

- **Daily view UTC date fallback.** `openViewTab('daily')` left `tab.dailyDate` undefined and
  `AppShell` fell back to `new Date().toISOString().slice(0, 10)` (UTC), while the tab id,
  title and bundle used local `todayIso()`. In UTC+8 between 00:00 and 08:00 the Daily view
  showed the previous day. Now the tab stores the local `todayIso()` and `AppShell` uses the
  same helper. (This was why the daily E2E failed when run after midnight local time.)
- **E2E robustness.** `sync.spec.ts` polls for the asynchronously rewritten inbound wiki-link
  instead of reading the file immediately after the rename lands; `settings.spec.ts` waits for
  the dialog to be hidden (and matches `Preferences` exactly) instead of a fixed 200 ms sleep.

## README

Added `README.md`: features, tech stack, requirements, scripts, project layout, architecture
notes, testing commands and known decisions.

## Verification (Linux, Node 22.24, Electron 45.8.2)

| Check | Result |
| --- | --- |
| `npm run typecheck` (`tsc -b`) | 0 errors |
| `npm run lint` | 0 errors, 0 warnings, no-emoji guard OK |
| `npm run build` | ok |
| `npm run test:pure` | 15 files / 109 tests passed (was 107) |
| `npm run test:native` | 6 files / 10 tests passed |
| `npm run test:e2e` (xvfb) | 12 passed (was 11 passed / 1 skipped) |
| `npm run docs:ipc` | 50 invoke + 8 event channels, all typed |
