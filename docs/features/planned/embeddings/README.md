---
type: "Index"
title: "Embedding Applications — gallery hub"
description: "Source of truth (algorithms, API, DB): image-scoring-pipeline docs/features/planned/embeddings/ — start with EMBEDDINGAPPLICATIONS.md and EMBEDDINGAPPLICATIONSINDEX.md. Do not dupli"
resource: "docs/features/planned/embeddings/README.md"
tags: ["embeddings", "features", "gallery-docs", "index", "planned"]
timestamp: 2026-06-16T00:00:00Z
---

# Embedding Applications — gallery hub

**Source of truth (algorithms, API, DB):** **[image-scoring-pipeline `docs/features/planned/embeddings/`](https://github.com/synthet/image-scoring-pipeline/tree/main/docs/plans/embedding)** — start with [`EMBEDDING_APPLICATIONS.md`](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/features/planned/embeddings/EMBEDDING_APPLICATIONS.md) and [`EMBEDDING_APPLICATIONS_INDEX.md`](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/features/planned/embeddings/EMBEDDING_APPLICATIONS_INDEX.md). Do not duplicate long backend prose here.

**Which spaces the gallery actually reads:** [technical/EMBEDDING_SPACES.md](../../../technical/EMBEDDING_SPACES.md) — default is `mobilenet_v2_imagenet_gap`; optional culling towers (`dinov2_reg_base_image`, `siglip2_base_image`, `openai_clip_vit_l14_image`, …) are backend opt-in only.

This folder holds **one idea per file** for **Electron / React / IPC / UX** only (what the desktop app wires up). Each page should link back to the matching backend spec.

---

## Index (UI / IPC)

- [00 - Summary](00-summary.md) — Gallery-facing overview (links backend for depth)
- [01 - Diversity Selection](01-diversity-selection.md) — **Implemented** (MMR-based stack reranking)
- [02 - Near-Duplicate Detection](02-near-duplicate-detection.md) — **Implemented** (Maintenance view)
- [03 - Tag Propagation](03-tag-propagation.md) — **Planned**
- [04 - Outlier Detection](04-outlier-detection.md) — **Planned**
- [05 - 2D Embedding Map](05-2d-embedding-map.md) — **Planned**
- [06 - Smart Stack Representative](06-smart-stack-representative.md) — **Planned**
- [07 - More Like This UI](07-more-like-this-ui.md) — **Implemented**
- [08 - Gradio Integration](08-gradio-integration.md) — **In progress** (WebSocket / IPC bridge)

[TODO.md](TODO.md) — embedding UI slice only (sync with [`BACKLOG.md`](../../../project/BACKLOG.md)).

[← Back to Planned Features](../README.md)
