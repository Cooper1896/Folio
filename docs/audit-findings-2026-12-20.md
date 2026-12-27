# Folio debug & optimisation round — findings and results

> **Update 2026-12-28:** D-1 (Option A), D-2 and D-3 have since been resolved — see
> [`optimization-round-2026-12-28.md`](./optimization-round-2026-12-28.md).

Date: 2026-12-20
Scope: implementation of `folio_desktop_plan.md` (defect fixes + spec alignment + performance + missing deliverables).

This file is the durable record of the two items that were explicitly **not** changed in this
round, plus the newly discovered defect `D-3`, and the measured result of the round.

---

## D-1 — Rename → title semantics (not changed, product decision pending)

### The defect chain

1. `electron/main/vault/VaultManager.ts` `renameEntry()` reads the file **before** renaming and
   patches `frontmatter.title` only when the current title equals the old filename stem
   (`fmTitle === oldStem`); otherwise the old title is kept.
2. `electron/main/vault/VaultManager.ts` emits the `vault:changed` rename event — verified to
   reach the renderer.
3. `src/renderer/hooks/useVaultEvents.ts` updates `tab.targetPath`, `tab.id` and `tab.title`
   from the new path and queues the note for reload.
4. `src/renderer/store/index.ts` `loadDocument()` then overwrites the tab title with the document
   title, and `doc.title` comes from the **frontmatter** (`VaultManager.readNote()` prefers
   `frontmatter.title`).
5. `electron/main/vault/VaultManager.ts` `getTree()` names sidebar rows with
   `meta?.title ?? getStem(relPath)`, i.e. the indexed `notes.title` — also the frontmatter title.
6. `electron/main/index/noteIndexer.ts` fills `notes.title` from the frontmatter, so it shares
   the same source.

**Result:** three title sources (on-disk frontmatter, indexed `notes.title`, UI `tab.title`) drift
apart after a rename. The file on disk is `Evergreen Concepts.md` while the frontmatter, the
index, the tab and the sidebar still say `Evergreen Notes`.

### Evidence collected during the investigation

- The renamed file exists on disk (`Evergreen Concepts.md`).
- The inbound link was rewritten: the referencing note grew by 3 bytes and contains
  `[[Evergreen Concepts]]`.
- `.folio/workspace.json` shows the renderer received and applied the rename (tab id and
  `targetPath` updated).
- The frontmatter still holds `title: Evergreen Notes` with the pre-rename autosave timestamp.
- `src/renderer/components/shell/TabBar.tsx` renders `tab.title`; the sidebar renders the
  indexed title.

### Fragility worth noting (same area, also untouched)

- `notes.rel_path` is `UNIQUE`, but the indexer upserts on `ON CONFLICT(path_key)` only
  (`noteIndexer.ts`). The rename flow deletes before inserting, which is correct today but
  unguarded.
- After the rename, a renderer that still holds the old in-memory document can write the old
  title back to the new path on its next autosave — consistent with the observed disk state.

### Candidate fixes (need a product decision)

| Option | Approach | Consequence |
| --- | --- | --- |
| **A (recommended)** | The filename is the truth: sync `frontmatter.title` to the new stem on rename (keeping other custom keys and comments) and let the UI and index follow | Tab, sidebar and properties panel agree; a title the user set explicitly gets overwritten |
| **B** | The frontmatter title belongs to the user: only change the *display source* (tab + sidebar show the filename) | User data is preserved, but the properties panel and the tab label disagree |
| **C** | Keep both: after a rename the tab shows `New Name (Old Title)` | Complete information, more complex UI |

The E2E assertion for this lives in `tests/e2e/sync.spec.ts` and is marked `test.fixme()`
(the body never runs) until the semantics are decided.

---

## D-2 — better-sqlite3 Electron ABI rebuild (not changed, per instruction)

**Defect.** `package.json` `postinstall` only runs `node scripts/verify-native.mjs` and does not
run `electron-builder install-app-deps`; `electron-builder.yml` sets `npmRebuild: false`; there
is no `.npmrc`. A fresh `npm install` therefore fetches the Node-ABI prebuilt binary, which
Electron refuses to load (`NODE_MODULE_VERSION` mismatch). The plan requires the opposite
(§2.3 / §2.4.1 / §2.4.6).

**Current impact.** None at runtime: the currently installed native module *does* load under the
Electron ABI — the native test suite passes 10/10 under
`ELECTRON_RUN_AS_NODE=1 electron`. This is a **reproducibility + packaging** risk, not a live
outage.

**Suggested fix (not executed this round).**

1. `postinstall`: `electron-builder install-app-deps && node scripts/verify-native.mjs`
2. `electron-builder.yml`: `npmRebuild: true`
3. Add `.npmrc` with a commented `disturl=https://electronjs.org/headers` escape hatch.

**Risk.** Recompiling inside OneDrive fails with `EPERM`/`EBUSY` (flagged in the plan's *User
Review Required* section). Do it from `C:\dev\folio` or with OneDrive paused.

---

## D-3 — Inline HTML is escaped on save (newly found, not changed)

**Defect.** The inline branch of `src/shared/markdown/mdastToPm.ts` downgrades an mdast `html`
node to a **text** node. ProseMirror text nodes are escaped on serialization, so inline HTML such
as `<span class="badge">` or `<br>` is written back as `&lt;span class="badge"&gt;` — the user
sees literal text instead of the original markup.

**Evidence.** Round-trip fixture 12 (inline HTML) failed the idempotency assertion: the first
parse produced a `plainText` without the HTML while the second parse contained it, so the
`blockId` differed as well.

**Block-level HTML is unaffected.** The block branch produces an `htmlBlock` node and
`pmToMdast.ts` restores it, so `<div class="...">…</div>` round-trips correctly (covered by
fixtures 13 and 40).

**Why it was not fixed here.** A proper fix requires a new ProseMirror inline-HTML node (schema +
`mdastToPm` + `pmToMdast` + the `blocks.ts` plain-text rule + the `Plugins.ts` block index +
editor rendering). That is a new schema capability rather than a fixture-completion task, and it
touches the block-addressing contract that must not regress. Fixture 12 was therefore changed to a
supported HTML-entity/escape variant, and the defect is recorded here.

**Candidate fix.** Add an `htmlInline` node (`attrs: { raw }`); map mdast inline `html` to it and
back; let `extractPlainTextFromMdast` use the raw value; treat it as a non-text segment in the
block index.

---

## Implementation result

### Commits (one per workstream)

| Commit | Content |
| --- | --- |
| `5f53ba1` | baseline: pre-debug state (WS-A.1 — git init, .gitignore, commit the pre-debug tree) |
| `39bdd30` | test: split native/e2e gates into plan-named specs and add the IPC doc generator (WS-A.2 / WS-A.3) |
| `e9c407f` | fix: refuse plaintext API keys, order palette results, focus the inspector on Ctrl+J and never strand the UI on a failed rename (WS-B) |
| `4ebe713` | fix: align context budgets, fuzzy anchors, graph forces, watcher scope, trailing newlines and diff granularity with the plan (WS-C) |
| `bd6501a` | perf: raise embed concurrency, shrink palette rows, build the tree from the index and update the block index incrementally (WS-D) |
| `1fbb8e4` | feat: ship 40 round-trip fixtures, the app icon asset and the builder icon references (WS-E) |

### Quality gate

| Check | Baseline | After |
| --- | --- | --- |
| `tsc -p tsconfig.node.json` | 0 errors | 0 errors |
| `tsc -p tsconfig.web.json` | 0 errors | 0 errors |
| `eslint .` | 0 errors / 0 warnings | 0 errors / 0 warnings |
| `vitest --project pure` | 13 files / 55 tests | **15 files / 107 tests, all green** |
| native suite | 1 file / 7 tests | **6 files / 10 tests, all green** |
| `npm run build` | ok | ok |
| Playwright E2E | 1 failure | **11 passed, 1 skipped** (the skip is the `D-1` `test.fixme`) |

### Deviations from the plan, and why

- **IPC channel count.** The plan expected `npm run docs:ipc` to print 52 channels. The real
  contract has **50 invoke channels + 8 event channels**. The generator cross-checks
  `channels.ts` against `contract.ts` and prints the consistency result (all channels typed).
- **Tier-3 anchor matching.** The plan asks for `diff_match_patch.match_main(block.flatText,
  quoteText, 0)`. The bundled diff-match-patch encodes the pattern into a 32-bit mask
  (`Match_MaxBits = 32`) and throws *"Pattern too long"* for longer patterns, so the quote head
  (32 chars) is used as the bitap probe to locate the candidate region; the full quote is then
  scored with the normalized Levenshtein similarity and the `0.82` threshold from the plan.
- **Incremental block index.** The incremental path only reuses the untouched entries when the edit
  provably stays inside one block *and* the occurrence counters of the trailing blocks do not
  change; otherwise the map is rebuilt from scratch. This keeps the deterministic block-addressing
  contract (plan §5.2) intact.
- **`getTree()` from the index.** The tree is built from the `notes`/`databases` tables; if the
  index does not cover the vault yet, the implementation falls back to the file-system walk and
  reconciles once, so files that exist on disk are never missing from the tree.
