---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00108
title: Force-Directed Cluster Spacing
tags:
  - roadmap
  - graph
  - craft-ui
status: Review
priority: High
progress: 85
pinned: true
due: "{{today+5}}"
created: "{{today-7}}T13:10:00Z"
updated: "{{today-1}}T18:45:00Z"
relations:
  - "[[Spatial Graph Spec]]"
ai_summary: "Balances 1,500-node semantic clusters with adaptive label culling and quadtree hit testing."
---

# Force-Directed Cluster Spacing

Tuning `d3-force` link distance, charge repulsion, and collision padding keeps dense clusters readable without clipping note titles.

## Benchmark Notes

- `repelForce` slider maps `0%..100%` to charge strength `-120..-480`.
- Below zoom `0.65`, only hub nodes (`degree >= 3`) display labels on Canvas 2D.
- Hover cards sync directly via CSS `translate3d` bypassing React re-renders.

Related design: [[Spatial Graph Spec]].
