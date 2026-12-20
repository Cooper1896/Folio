---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00105
title: Ink & Switch — Local-First
tags:
  - literature
  - local-first
  - synced
status: Reviewed
priority: High
progress: 100
pinned: false
due: "{{today-5}}"
created: "{{today-30}}T09:00:00Z"
updated: "{{today-3}}T18:20:00Z"
relations:
  - "[[CRDT Merge Notes]]"
  - "[[Local-First PKM Architecture]]"
ai_summary: "Seven ideals for offline CRDT ownership, instant interactivity, and long-term data durability."
---

# Ink & Switch — Local-First

The seminal essay argues that users should own their creative work directly on local disk while still enjoying multi-device collaboration.

## Seven Ideals Applied to Folio

- **No spinners**: Local SQLite FTS5 indexing responds in milliseconds.
- **Your work is not trapped on one device**: Plain Markdown files sync cleanly via OneDrive, iCloud, Dropbox, or Git.
- **The network is optional**: All editing, linking, graph exploration, and BM25 search work offline without an API key.
- **Security and privacy by default**: Optional private folder exclusions prevent sensitive notes from reaching cloud AI providers.

Connects directly to [[CRDT Merge Notes]] and [[Local-First PKM Architecture]].
