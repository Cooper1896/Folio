---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00107
title: Block UUID Cross-Note Drag & Drop
tags:
  - roadmap
  - architecture
status: In Progress
priority: Urgent
progress: 65
pinned: false
due: "{{today+2}}"
created: "{{today-9}}T15:00:00Z"
updated: "{{today}}T02:15:00Z"
relations:
  - "[[CRDT Merge Notes]]"
  - "[[Local-First PKM Architecture]]"
ai_summary: "Preserves backlinks and deterministic anchors across block moves and folder renames."
---

# Block UUID Cross-Note Drag & Drop

Moving a note between folders or refactoring blocks inside [[Local-First PKM Architecture]] updates inbound `[[wiki-links]]` atomically while preserving explicit `^anchor` references from [[CRDT Merge Notes]].

## Acceptance Criteria

- [x] Atomic file rename with link rewrite preview
- [ ] Cross-note paragraph drag handles preserving anchor metadata
- [ ] Zero self-trigger watcher echoes during batch rewrite
