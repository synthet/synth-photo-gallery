---
type: "Implemented Feature"
title: "Custom metadata panel (viewer)"
description: "Panel in the photo viewer that shows the custom metadata stored by the backend and lets the user write notes and a description."
resource: "docs/features/implemented/12-custom-metadata-panel.md"
tags: ["features", "gallery-docs", "implemented", "metadata", "viewer"]
timestamp: 2026-12-27T00:00:00Z
okf_version: 0.1
---

# Custom metadata panel (viewer)

**Purpose:** show everything the backend stores for a photo in `image_metadata_entries`, such as LLM output, output of experimental models and complete EXIF, and let the user write notes and one description.

The panel is collapsed in the viewer's right column. Opening it loads the entries, grouped by kind.

| Case | What happens |
|---|---|
| Own notes and description | Add, edit and delete. Deleting asks first. |
| Everything else | Read-only. The JSON of an entry loads when it is opened. |
| The entry changed elsewhere (409) | The typed text stays, and the panel shows what is stored now. Saving again replaces it. |
| The entry was deleted elsewhere (404) | The typed text stays and can be saved as a new entry. |
| Step to another photo with unsaved text | The text is kept until the app closes. |
| Backend not connected | The panel says so. Typed text stays, and the entries load again after a reconnect. |
| Backend without this API | The panel asks to update the backend. |
| Folder mode | The panel is hidden. |

Text is always shown as plain text, because model output isn't trusted. The panel uses the backend API only and never reads the table directly.

## Implementation

| Area | Source |
|---|---|
| Panel | `src/components/Viewer/CustomMetadataPanel.tsx` |
| Status and message of a failed call | `src/utils/backendError.ts` |
| Desktop transport | `electron/apiService.ts`, `electron/preload.ts`, `api:metadata-*` in `electron/ipc/registerApiHandlers.ts` |
| Browser transport | `src/bridge.ts` through the server's `/backend` proxy |

The [backend API contract](https://github.com/synthet/synth-photo-engine/blob/master/docs/technical/API_CONTRACT.md) describes the endpoints, limits and conflict rule.

## Tests

`CustomMetadataPanel.test.tsx`, `backendError.test.ts` and `electron/metadataApi.test.ts`.
