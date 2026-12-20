---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00103
title: Spatial Graph Spec
tags:
  - architecture
  - graph
  - craft-ui
status: Review
priority: Medium
progress: 70
pinned: false
due: "{{today+10}}"
created: "{{today-12}}T14:20:00Z"
updated: "{{today-1}}T16:40:00Z"
relations:
  - "[[Local-First PKM Architecture]]"
  - "[[Force-Directed Cluster Spacing]]"
ai_summary: "HiDPI Canvas 2D force graph pairing solid wiki-link edges with dashed semantic AI suggestions."
---

# Spatial Graph Spec

The global knowledge graph runs `d3-force` off the main thread inside a dedicated Web Worker, transferring node positions as `Float32Array` buffers at up to 60Hz until simulation alpha converges below `0.005`.

## Visual Encoding

- Solid neutral Bézier edges (`#E5E7EB`) represent explicit `[[wiki-links]]`.
- Dashed mineral-indigo edges (`#4F46E5`, opacity `0.38`, dash `[5, 4]`) indicate semantic connections discovered by [[Vector Index Incremental Rebuild]].
- Active nodes emit a subtle breathing halo (`3.6s`) while pinned notes use soft coral (`#F43F5E`).

See [[Force-Directed Cluster Spacing]] for label density thresholds above 1,000 nodes.
