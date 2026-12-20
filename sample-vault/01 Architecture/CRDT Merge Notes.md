---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00102
title: CRDT Merge Notes
tags:
  - crdt
  - local-first
  - architecture
status: In Progress
priority: High
progress: 50
pinned: false
due: "{{today+7}}"
created: "{{today-14}}T10:15:00Z"
updated: "{{today}}T04:12:00Z"
relations:
  - "[[Local-First PKM Architecture]]"
  - "[[Block UUID Cross-Note Drag & Drop]]"
ai_summary: "Deterministic state-based conflict resolution for offline Markdown blocks with 30-day epoch compaction."
---

# CRDT Merge Notes

State-based Conflict-Free Replicated Data Types allow independent Markdown vaults to converge without a coordinating server. Each paragraph block carries a stable Lamport timestamp and a deterministic `UUIDv7` anchor.

> [!quote] Local-First Principle
> Local-first software keeps the user's own disk as the primary source of truth, treating the network strictly as a synchronization transport.

## Key Invariants

- Commutative block moves: verified across concurrent reorder operations.
- Tombstone compaction: peers compact deleted block tombstones once every active peer acknowledges the vector clock, or after a **30-day epoch window** elapses so peers that remain offline indefinitely never stall garbage collection.
- Link stability: moving a heading or paragraph inside [[Local-First PKM Architecture]] never invalidates incoming references from [[Block UUID Cross-Note Drag & Drop]].
- [ ] Stress-test 30-day epoch clock skew across timezones
