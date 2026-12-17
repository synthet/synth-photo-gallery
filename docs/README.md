---
type: "Index"
title: "Driftara Gallery Documentation"
description: "This is the documentation hub for image-scoring-gallery, the Electron + React + TypeScript desktop app for browsing Vexlum Scoring libraries."
resource: "docs/README.md"
tags: ["gallery-docs", "index"]
timestamp: 2026-09-25T18:00:00Z
---

# Driftara Gallery Documentation

This is the documentation hub for **image-scoring-gallery**, the Electron + React + TypeScript desktop app for browsing Vexlum Scoring libraries.

The backend owns REST API contracts, database schema, and pipeline phase terminology. The gallery owns Electron architecture, IPC/preload boundaries, renderer behavior, API-client usage, and desktop workflows.

## OKF Bundle Shape

`docs/` is organized as an Open Knowledge Format (OKF)-style bundle:

- Every Markdown file is a concept with YAML frontmatter (`type`, `title`, `description`, `resource`, `tags`, `timestamp`).
- The repository-relative path in `resource` is the concept identity.
- Section `README.md` and `INDEX.md` files are navigation indexes for progressive disclosure.
- Relative Markdown links encode relationships between concepts.
- [log.md](log.md) is the chronological history for documentation maintenance.

See [WIKI_SCHEMA.md](WIKI_SCHEMA.md) for the canonical field rules and maintenance workflow.

## Backend Authority

| Topic | Backend authority |
|---|---|
| Backend docs hub | [image-scoring-pipeline docs/README.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/README.md) |
| Backend full index | [image-scoring-pipeline docs/INDEX.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/INDEX.md) |
| REST API contract | [API_CONTRACT.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/technical/API_CONTRACT.md), [openapi.yaml](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/reference/api/openapi.yaml) |
| Database schema | [DB_SCHEMA.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/technical/DB_SCHEMA.md), [DATABASE.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/DATABASE.md) |
| Pipeline terminology | [PIPELINE_TERMINOLOGY.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/technical/PIPELINE_TERMINOLOGY.md) |
| Cross-repo protocol | [AGENT_COORDINATION.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/technical/AGENT_COORDINATION.md) |
| Diagnostics / doctor | [DIAGNOSTICS.md](https://github.com/synthet/image-scoring-pipeline/blob/main/docs/DIAGNOSTICS.md) |

## Architecture

- [architecture/README.md](architecture/README.md) - architecture section index.
- [architecture/01-system-overview.md](architecture/01-system-overview.md) - Electron main/renderer/preload responsibilities, API mode, PostgreSQL mode, `media://`, and RAW/NEF preview flow.
- [architecture/02-database-design.md](architecture/02-database-design.md) - PostgreSQL/API connector modes and Firebird historical notes.
- [architecture/03-driftara-mcp.md](architecture/03-driftara-mcp.md) - driftara MCP internals: catalog, tier policy, live-server IPC execution.
- [architecture/import-discovery-alignment.md](architecture/import-discovery-alignment.md) - gallery Import vs backend Discovery alignment.
- [architecture/backup-feature.md](architecture/backup-feature.md) - Backup/import alignment with backend.
- [technical/PIPELINE_TERMINOLOGY.md](technical/PIPELINE_TERMINOLOGY.md) - local mirror of backend stage labels and renderer constants.
- [technical/EMBEDDING_SPACES.md](technical/EMBEDDING_SPACES.md) - which backend embedding spaces the gallery reads (default MobileNet vs opt-in culling towers).
- [design/UX_UI_CONSTITUTION.md](design/UX_UI_CONSTITUTION.md) - mandatory UX/UI rules (gallery binding; shared principles in image-scoring-ui).
- [design/FRONTEND_UX_SPEC.md](design/FRONTEND_UX_SPEC.md) - typography, spacing, layout, and CSS Modules conventions.
- [design/DESIGN_SYSTEM.md](design/DESIGN_SYSTEM.md) - pointer to canonical palette and token package.

## Features

- [features/implemented/INDEX.md](features/implemented/INDEX.md) - shipped desktop feature catalog ([README](features/implemented/README.md)).
- [features/implemented/01-nef-raw-fallback.md](features/implemented/01-nef-raw-fallback.md) - RAW/NEF preview fallback.
- [features/implemented/02-desktop-shell-and-navigation.md](features/implemented/02-desktop-shell-and-navigation.md) - shell, modes, and navigation.
- [features/implemented/03-database-engine-modes.md](features/implemented/03-database-engine-modes.md) - PostgreSQL/API DB modes.
- [features/implemented/04-backend-api-jobs.md](features/implemented/04-backend-api-jobs.md) - backend job API integration.
- [features/implemented/05-jpeg-export-exif-orientation.md](features/implemented/05-jpeg-export-exif-orientation.md) - JPEG export and EXIF orientation behavior.
- [features/implemented/06-sync-from-device-workflow.md](features/implemented/06-sync-from-device-workflow.md) - device sync workflow and backend phase scheduling.
- [features/implemented/06-culling-stack-analytics.md](features/implemented/06-culling-stack-analytics.md) - culling insights sidebar and stack analytics banner.
- [features/implemented/07-grid-delete-state-sync.md](features/implemented/07-grid-delete-state-sync.md) - optimistic grid removal after ImageViewer delete in Stacks mode.
- [features/implemented/08-stack-substack-navigation.md](features/implemented/08-stack-substack-navigation.md) - stack/sub-stack drill-down and single sub-stack auto-open.
- [features/implemented/10-representative-preview.md](features/implemented/10-representative-preview.md) - opt-in representative browsing view from a study manifest.
- [features/implemented/11-keepone-review.md](features/implemented/11-keepone-review.md) - read-only, library-wide review of keep-one proposals from a study export.
- [features/implemented/07-grid-delete-state-sync.md](features/implemented/07-grid-delete-state-sync.md) - optimistic grid row removal after ImageViewer delete (Stacks mode fix).
- [features/planned/README.md](features/planned/README.md) - planned desktop work.
- [specs/gpui-viewer-spike/spec.md](specs/gpui-viewer-spike/spec.md) - read-only GPUI viewer spike, measured against Electron ([tasks](specs/gpui-viewer-spike/tasks.md)).

## Guides

- [DEVELOPMENT.md](DEVELOPMENT.md) - install, dev, doctor, typecheck, and lint commands.
- [guides/README.md](guides/README.md) - guide index.
- [guides/02-api-backend-config.md](guides/02-api-backend-config.md) - backend API URL/config behavior.
- [guides/03-testing-and-coverage.md](guides/03-testing-and-coverage.md) - Vitest and coverage notes.
- [guides/04-agent-cull-review.md](guides/04-agent-cull-review.md) - Agent cull review panel and Gemini CLI errors.
- [guides/05-mcp-compact-servers.md](guides/05-mcp-compact-servers.md) - is-ui-mcp Node stdio MCP (search, dispatch, sse_status).
- [guides/06-e2e-testing.md](guides/06-e2e-testing.md) - Playwright e2e journeys on the built Electron app.
- [guides/07-e2e-test-catalog.md](guides/07-e2e-test-catalog.md) - UX/UI test catalog: every e2e test, its assertions and status.

## Integration

- [CANONICAL_SOURCES.md](CANONICAL_SOURCES.md) - owner map for backend vs gallery authority.
- [integration/TODO.md](integration/TODO.md) - API/WebSocket backlog split by backend-owned contract tasks and gallery implementation tasks.
- [technical/AGENT_COORDINATION.md](technical/AGENT_COORDINATION.md) - local pointer to backend canonical coordination.
- [technical/OPENAPI_CONTRACT.md](technical/OPENAPI_CONTRACT.md) - gallery consumer checklist for backend OpenAPI sync and type generation.
- [technical/DRIFTARA_MCP.md](technical/DRIFTARA_MCP.md) - driftara, the single MCP server + CLI: search, resolve, execute, catalog sources, tier policy, setup.
- [technical/BACKEND_INDEPENDENCE.md](technical/BACKEND_INDEPENDENCE.md) - which features need the Python backend, which run locally, and the backend connection flag / reconnect menu.
- [technical/DATABASE_REFACTOR_ANALYSIS.md](technical/DATABASE_REFACTOR_ANALYSIS.md) - analysis of backend `modules/db.py` decomposition (pointer).
- [technical/EXTERNAL_CLI_REVIEWS.md](technical/EXTERNAL_CLI_REVIEWS.md) - Codex/Gemini review via synthet-agent-swarm MCP.
- [api-contract/](../api-contract/) - synced API contract snapshot (`openapi.json` from backend).

## Planning

- [planning/README.md](planning/README.md) - planning index.
- [planning/reference-workflow-improvement-candidates.md](planning/reference-workflow-improvement-candidates.md) - improvement candidates for an evidence-led, reversible, accessible review workspace.
- [project/INDEX.md](project/INDEX.md) - project/backlog docs.
- [project/00-backlog-workflow.md](project/00-backlog-workflow.md) - backlog workflow.
- [project/BACKLOG.md](project/BACKLOG.md) - pointer to the project board, the canonical task queue.

## Reports

- [reports/README.md](reports/README.md) - reports index.
- [reports/05-nef-raw-fallback-incident-2026-04-19.md](reports/05-nef-raw-fallback-incident-2026-04-19.md) - NEF incident snapshot.
- [reports/07-pipeline-input-size-study-2026-05.md](reports/07-pipeline-input-size-study-2026-05.md) - Backend input-size study; gallery impact; backlog [#138](https://github.com/synthet/image-scoring-gallery/issues/138).
- [reports/08-picked-advisory-gap-2026-06-21.md](reports/08-picked-advisory-gap-2026-06-21.md) - Picked-image quality advisories; gallery UI + backend strict_v2 fix (stack 29157).
- [reports/09-branch-docs-salvage-2026-07.md](reports/09-branch-docs-salvage-2026-07.md) - Docs-only branch salvage archive (July 2026 cleanup).
- [reports/10-gallery-improvement-audit-2026-09.md](reports/10-gallery-improvement-audit-2026-09.md) - Product, UX, accessibility, security, reliability, and maintainability audit.

## Activity Log

- [log.md](log.md) - append-only documentation activity log.
- [WIKI_SCHEMA.md](WIKI_SCHEMA.md) - wiki maintenance rules.
