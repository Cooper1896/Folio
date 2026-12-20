---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00101
title: Local-First PKM Architecture
aliases:
  - Local-First PKM
tags:
  - local-first
  - architecture
  - craft-ui
status: In Progress
priority: High
progress: 65
pinned: false
due: "{{today+4}}"
created: "{{today-18}}T09:00:00Z"
updated: "{{today}}T05:31:00Z"
relations:
  - "[[CRDT Merge Notes]]"
  - "[[Spatial Graph Spec]]"
ai_summary: "Pairs plain-text Markdown files on disk with deterministic block addressing and zero-latency backlinks."
---

# Local-First PKM Architecture

A calm knowledge studio pairs plain-text `Markdown` files on disk with structured block addressing. Every paragraph, task, and citation resolves deterministically across devices without a central lock-in server.

When two offline laptops edit the same research note, block-level CRDT state vectors merge structural moves independently from inline text diffs.

Tombstone garbage collection must wait until every peer acknowledges the vector clock, or deleted blocks may resurrect during late merges. Keeping tombstones lightweight ensures vault size stays predictable over years of daily writing.

In practice, compacting tombstones during idle indexing keeps cold-start hydration under 40ms even on vaults exceeding 5,000 linked notes.

## Block Anchors & Tasks

Each paragraph carries a deterministic content-addressed anchor so backlinks and AI discussions survive structural refactors without mutating raw Markdown files.

- [x] Finalize block UUID indexing for zero-latency backlinks
- [ ] Benchmark graph layout clustering at 1,500+ nodes
- [ ] Verify offline conflict merge behavior on Windows and macOS

## Linked Literature

Building on [[Evergreen Notes]] and [[Ink & Switch — Local-First]], the workspace stays responsive offline and treats disk files as the canonical source of truth.

![[Databases/Linked Literature.folio.yaml]]
