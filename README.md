# Folio

A local-first desktop personal knowledge management workspace — Markdown vaults, bidirectional
links, multi-view databases, a knowledge graph and native AI, stored as plain files on your disk.

> Status: early preview (`0.1.0`). The vault format is plain Markdown + YAML frontmatter, so your
> notes stay readable with any editor even if the app changes.

## Features

- **Markdown vaults** — open any folder as a vault; notes are `.md` files with YAML frontmatter,
  written atomically with CRLF/LF/BOM/trailing-newline preservation.
- **Editor** — TipTap 3 / ProseMirror based WYSIWYG editor with wiki-links (`[[Note]]`,
  `[[Note|alias]]`, `[[Note#Heading]]`), tags, callouts, task lists, tables, code blocks with
  lowlight highlighting, embeds (`![[note]]`, `![[image.png]]`, `![[Database.folio.yaml]]`) and
  raw HTML blocks/inline HTML preserving round-trips.
- **Links & knowledge graph** — deterministic block addressing (`^anchor`) for block references,
  backlinks, unresolved-link hints, and a force-directed graph view (`Ctrl/Cmd+G`).
- **Search** — SQLite FTS5 (trigram tokenizer, CJK aware) full-text search, tag index, and an
  optional local/remote vector index for semantic retrieval.
- **Databases** — `.folio.yaml` files define databases with table, kanban, calendar and gallery
  views, typed columns, inline editing, and AI-assisted autofill / auto-organize proposals.
- **Daily notes** — templated daily notes, synced tasks and an optional AI daily briefing (`Ctrl/Cmd+D`).
- **AI, bring your own key** — OpenAI-compatible, Gemini, Anthropic, and local Ollama providers.
  Ask Vault chat with citations, sentence-level "spotlight" inline edits, context AI (`Ctrl/Cmd+J`),
  streaming responses and an "instant answer" path. API keys are stored via Electron `safeStorage`
  when available; private folders can be excluded from cloud providers.
- **Workspace** — tabs, split view, keep-alive editor LRU, command palette (`Ctrl/Cmd+K`),
  focus mode, history navigation, workspace state persisted per vault.
- **Privacy first** — no account, no telemetry; the index lives in `.folio/index.db` inside the vault.

## Tech stack

| Layer | Choice |
| --- | --- |
| Shell | Electron 45 + electron-vite |
| UI | React 19, TypeScript 5.9, Tailwind CSS 3.4, zustand, floating-ui, d3-force |
| Editor | TipTap 3 / ProseMirror, unified / remark / mdast, lowlight |
| Storage | plain Markdown files, YAML frontmatter (`yaml`), SQLite (`better-sqlite3` ≥ 3.45 with FTS5 + JSON1) |
| Tests | Vitest (pure + native Electron project), Playwright E2E |
| Packaging | electron-builder (Windows NSIS x64, macOS dmg arm64/x64, Linux AppImage) |

## Getting started

Requirements: Node.js ≥ 22, npm, and a C++ toolchain for `better-sqlite3`
(Windows: VS 2022 Build Tools + Python 3.11+; macOS: `xcode-select --install`).

```bash
npm install          # installs deps, rebuilds native modules for Electron, verifies SQLite/FTS5
npm run dev          # launch the app in development mode
npm run build        # typecheck + electron-vite production build
npm run dist:win     # Windows NSIS installer
npm run dist:mac     # macOS dmg (x64 + arm64)
```

`postinstall` runs `electron-builder install-app-deps && node scripts/verify-native.mjs`.
If Electron header downloads are blocked behind a mirror, uncomment the `disturl` line in `.npmrc`.

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Electron + Vite dev server |
| `npm run build` | `tsc -b` then production bundle |
| `npm run typecheck` | TypeScript project references check |
| `npm run lint` | ESLint + no-emoji guard |
| `npm run test:pure` | Vitest unit tests (Node environment, no Electron) |
| `npm run test:native` | Vitest native tests inside Electron's Node ABI |
| `npm run test:e2e` | Build + Playwright E2E suite |
| `npm run docs:ipc` | Regenerate IPC channel docs and verify contract coverage |
| `npm run verify:native` | Check better-sqlite3 ABI, SQLite ≥ 3.45, FTS5 trigram, JSON1 |

## Project layout

```
electron/
  main/          # app lifecycle, vault manager, SQLite index + FTS/vector, DB engine, AI service, IPC
  preload/       # contextBridge API (typed invoke wrappers + event subscriptions)
src/
  shared/        # pure modules shared by main/renderer: markdown AST <-> PM, blocks, IPC contract, types
  renderer/      # React app: shell, sidebar, editor, database, graph, daily, spotlight, palette, settings
tests/
  unit/          # pure logic (markdown round-trip, block parity, anchors, search, ...)
  native/        # Electron-ABI tests for SQLite index, watcher, atomic writes
  e2e/           # Playwright flows against a temp vault
  fixtures/      # 41 golden round-trip Markdown fixtures
sample-vault/    # demo vault opened on first launch
docs/            # audit / engineering notes
```

### Architecture notes

- **Single source of truth on disk.** Notes are `.md`; a rename rewrites inbound wiki-links and
  syncs the frontmatter `title` to the new filename stem (Option A).
- **Typed IPC contract.** `src/shared/ipc/contract.ts` + `channels.ts` define 50 invoke channels
  and 8 event channels; preload exposes them through `window.folio`.
- **Deterministic block ids.** `src/shared/markdown/blocks.ts` computes stable block addresses
  from node type + normalized plain text (plus explicit `^anchor`), with mdast ↔ ProseMirror parity
  guarded by unit tests and golden fixtures.
- **Indexing.** A worker (`indexer.worker.ts`) maintains notes, links, tags, FTS5 and vector
  chunks in `.folio/index.db`; the renderer never touches SQLite directly.
- **AI safety.** Cloud AI scopes can be restricted to the current note or linked notes, private
  folders are filtered, and inline suggestions are applied only after an explicit accept.

## Testing

```bash
npm run test:pure       # 109 unit tests, no Electron needed
npm run test:native     # requires built Electron ABI (run after npm install)
npm run test:e2e        # Playwright; needs a display (e.g. xvfb on Linux)
```

## Known issues / decisions

- Renames treat the **filename as the source of truth** and sync `frontmatter.title` to the new stem
  (see `docs/audit-findings-2026-12-20.md`, D-1).
- Native module rebuild is wired into `postinstall`; on Windows avoid running it inside a synced
  OneDrive folder (`EPERM`/`EBUSY` while rebuilding `better-sqlite3`).
- Raw inline HTML now round-trips through a dedicated `htmlInline` node instead of being escaped.
- The app is a work in progress; expect rough edges around AI provider setup and packaging.

See `docs/` for the detailed audit trail.
