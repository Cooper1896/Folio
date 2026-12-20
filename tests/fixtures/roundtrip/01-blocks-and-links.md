---
title: Architecture Blocks and Links
tags:
  - architecture
  - local-first
status: In Progress
progress: 65
---

# Architecture Blocks and Links

Standard paragraph with **bold**, *italic*, ~~strikethrough~~, ==highlight==, and `inline code`.

Links: [[CRDT Merge Notes]], [[Evergreen Notes|Evergreen]], and [[Spatial Graph Spec#Force Layout]].

Inline tags: #pkm and #sync-engine while ignoring #4F46E5.

## Nested Lists and Tasks

- Top bullet item
  - Nested bullet item
- Second bullet item

1. First ordered step
2. Second ordered step

- [x] Completed sync invariant
- [ ] Pending conflict test

```ts
export function mergeVectors(a: number[], b: number[]): number[] {
  return a.map((v, i) => v + (b[i] ?? 0));
}
```
