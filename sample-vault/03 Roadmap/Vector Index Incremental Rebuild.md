---
id: 0193e4a2-7c90-7b12-9a10-4f21c8b00106
title: Vector Index Incremental Rebuild
tags:
  - roadmap
  - ai
  - architecture
status: Backlog
priority: Medium
progress: 25
pinned: false
due: "{{today+14}}"
created: "{{today-10}}T11:00:00Z"
updated: "{{today-2}}T09:30:00Z"
relations:
  - "[[Spatial Graph Spec]]"
ai_summary: "Re-embeds only edited blocks on save using content-addressed SHA-256 chunk hashes."
---

# Vector Index Incremental Rebuild

By keying `chunk_embeddings` on `(text_hash, model_key)`, saving a note only sends changed paragraphs to the embedding provider while reusing cached `Float32Array` vectors for unchanged content.

## Next Steps

- [ ] Profile batch size 32 against Ollama `nomic-embed-text`
- [ ] Add automatic BM25 fallback notice when embedding endpoint is unreachable
- [ ] Expose stale chunk count inside [[Spatial Graph Spec]] debug view
