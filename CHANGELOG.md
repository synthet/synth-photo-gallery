# Changelog

All notable changes to **Driftara Gallery** (`image-scoring-gallery`) will be documented in this file.

## [Unreleased]

### Added
- **Custom metadata in the photo viewer**: a new collapsed panel shows everything the backend stores for a photo, such as LLM output and complete EXIF, and lets you add, edit and delete your own notes and a description. If an entry changed elsewhere, your text stays and the panel says so. Needs a backend with the custom metadata API.
- **One driftara for all MCP clients**: driftara can run as a local HTTP server (`synth-photo-gallery-mcp`) that a gateway on the same PC starts once and all clients share. Without the new settings nothing changes: each client still starts its own copy. `driftara --version` prints the version.
- **Icon of the MCP server**: driftara sends its icon to MCP clients, so a client or a gateway menu that shows server icons can show it.
- **Backup checks each copy**: Every photo and sidecar a backup copies is read back and compared with its original before it gets its final name and its place in the manifest. A copy that differs is made once more; if it differs again, the photo is reported by name and nothing is left on the drive.
- **Review evidence and crop preview**: The photo viewer has a collapsed "Review evidence and crop" panel. It shows the focus measured inside and outside the subject, score differences from the previous photo in the view, and a 1:1, 4:5 or 16:9 crop around the subject. The score breakdown appears once the backend sends one. It only previews; nothing is written. The crop is hidden when the preview has a different shape from the thumbnail the evidence was measured on.

### Changed
- **App icon**: the window, installer and favicon now show three photo tiles instead of the D.
- **Start Backup says why it is off**: While the button is disabled, the Backup window shows the reason and how many photos it has found on the drive. After you save new drive settings, the old plan is no longer shown.

### Fixed
- **Browser version, backend calls**: every call to a backend address with more than one part, such as `/images/7/evidence`, went to a wrong address and failed. Repeated query parameters are kept apart now too.
- **Browser version, addresses outside the backend API**: a backend address with a `.` or `..` part, also encoded, is now refused with error 400. Before, it could reach backend pages outside `/api`.
- **Photo preview**: closing or leaving a RAW photo while its preview is still being rotated no longer replaces the next photo's preview.
- **Old backup plan after a settings change**: If you saved new drive settings while the drive was still being checked, the old plan could come back and be started. The window now uses only the latest check, also when you switch drives or close the window while settings are being saved.
- **Failed drive checks were hidden**: If the check before a backup fails, the window now shows the error and the backup can't be started.
- **Unreadable files treated as missing**: On a numbered drive, the check now tries again when it can't read a file, then stops and names it. Before, the photo was left out of the plan and could be copied again.
- **Broken `environment.json`**: if this file is empty or not valid JSON, the gallery now ignores it with a warning in the log and keeps the settings of `config.json`. Before, both were lost and no folders were shown.

## [7.34.0] — 2026-12-15

### Added
- **Burst-aware backup sets**: On a set of numbered drives, the two best photos of each burst go to every drive and the rest are dealt out one drive at a time. A drive can also keep rejected photos, keep only the best photos, or use at most a set amount of space. The Backup window shows how many photos will be copied and removed before you start.
- **List of planned backup changes**: "Show the full list" in the Backup window shows a CSV file in Explorer with every photo the run would add, delete or skip, and why.
- **Links to a picture in the web version** (#289): The address bar now includes the open picture (`?image=<id>`), so you can bookmark or share it, and Back closes the viewer.
- **Bird eyes in the web version** (#292): The viewer now draws eye points and the local eyes and head diagnostic, like the desktop app.

### Changed
- **Free space kept on backup drives**: Backup stops adding photos when 2% of the drive is left free, and the Backup window shows the amount. Set `backup.reserveFraction` (0 to 0.5) to change it; it was ignored before.
- **Less scanning on repeat backups**: After its next run, a numbered drive remembers the size of every photo and sidecar, so later backups read only file names from it. This helps most on network folders. Every file is measured again after 30 days or an unfinished run.
- **Full drives in a backup set make room**: A drive in a set removes less important photos when a more important one needs the space, after you confirm. It never removes photos that aren't in the library or that differ from the library file.
- **Backup no longer overwrites changed copies**: If a photo on the drive has a different size from the library file, the copy on the drive is kept. On a single drive, set `backup.replaceChanged` to `true` to replace it.

### Fixed
- **Edited ratings missing from backups**: On a numbered drive, a sidecar file edited without changing its size is now copied again.
- **Damaged backup manifest**: Backup now stops and points to `manifest.json.bak` instead of starting over with an empty list, which also lost the drive's number.
- **Backup sets stopped splitting on full drives**: Once a drive was nearly full, every photo was treated as "keep on every drive", so the drives stored mostly the same photos.
- **Photos with the same destination name**: Two photos that map to one file name no longer overwrite each other.
- **Live updates in the web version** (#290): The browser now connects to an address it can reach instead of the Docker service name, so live updates arrive.
- **Image ID link from another PC** (#288): In the web version, the link now opens the backend on the PC that hosts the gallery, not on the PC you're viewing from.
- **`npm run test:db`**: runs the backend's test-DB setup again on Windows. The old `cd ../synth-photo-engine || cd ../image-scoring-pipeline && python …` chain skipped Python under cmd.exe once the new folder existed. `scripts/run-pipeline-python.mjs` now finds the backend checkout (`PIPELINE_REPO_DIR`, then `../synth-photo-engine`, then `../image-scoring-pipeline`) and runs Python there.
- **Revealing and exporting files** (#300): Reveal in Explorer and Export EXIF now refuse a path that isn't absolute, contains a `..` segment or points at a network share, like folder selection does.
- **Folder selection errors** (#118, #120): The app now rejects a selection path that isn't absolute, contains a `..` segment or points at a network share, and logs a failed update instead of hiding it, so the File menu's state can be diagnosed.

## [7.33.0] — 2026-11-21

### Added
- **Production launcher** (#263): `run-prod.vbs` starts the built app with no dev server or console window, for use from a desktop shortcut. `npm run build:app` builds it and `npm start` runs it. `run.bat` is now `run-debug.bat`.
- **Diagnostic overlays without the backend** (#274): While the backend is disconnected, the viewer computes the sharpness map, noise map and focus peaking from the preview it shows, and eyes/head detail when the database is reachable. These local results are labelled as a preview estimate. Subject mask and evidence export still need the backend, and when the backend is connected it stays authoritative for every layer.
- **Docker dev from another PC** (#281): Set `VITE_EXTRA_ALLOWED_HOST` in `.env` to open the Docker dev server by this PC's name (e.g. `http://<pc-name>:5173/`). Vite blocked hostnames other than `localhost` and IP addresses.

### Changed
- **Backend status** (#258): The header shows the backend status as an icon only: green when connected, a crossed-out red server when offline. The tooltip still gives the details, and clicking still reconnects.

### Fixed
- **Sync and import finish every stage** (#262): New photos now go through Discovery and Bird Species too, so stacks form and folders reach 100% without running auto-drive. Discovery no longer shows as done before the photo has been indexed.
- **Slow Sync after a clock change** (#260): When daylight saving starts or ends, memory cards report every file an hour off, so Sync read each photo's EXIF again. Sync now recognises those files, so previews stay fast.
- **Taskbar icon** (#259): On Windows the taskbar shows the Driftara Gallery icon instead of the default Electron icon.
- **Deleted photos coming back from memory cards** (#256): Sync recognises a deleted photo by its camera, shutter count and capture time, so it stays deleted after the library moves or a lens folder is renamed. Needs backend migration 0049.
- **Sync when deleted-photo records can't be read** (#256): Sync now stops with an error and copies nothing. It used to carry on with no protection against re-importing deleted photos.
- **Grid focus** (#276): The photo grid no longer pulls keyboard focus back from other controls whenever it re-renders. It takes focus only when it first appears.
- **Portrait photos in the grid** (#280): With the AF point overlay on and bird boxes off, portrait (rotated) photos were stretched into landscape tiles. They now keep their shape. The AF point on rotated photos is still drawn unrotated.

## [7.32.0] — 2026-11-04

### Added
- **End-to-end tests** (#221): `npm run test:e2e` builds the app and runs Playwright journeys on the real Electron window: startup, persistence, clean shutdown, security, accessibility (axe), small windows and 150% scaling, a 3,000-photo folder, and import. Each run gets a temporary profile, a generated config and a fake backend, so it never touches your settings, database or backend. Known defects (#223–#228) are recorded as expected failures. See [docs/guides/06-e2e-testing.md](docs/guides/06-e2e-testing.md).
- **Keyboard navigation in the photo grid** (#227): With the grid focused, the arrow keys move between photos and rows, Home and End jump to the first and last photo, and Enter opens the focused photo. In folder mode End loads pages as it goes, but in a large folder it can stop early (#254).
- **Select photos and export originals** (#239): In the photo grid, Ctrl/Cmd+click, Shift+click and Space select photos, Ctrl/Cmd+A selects every photo in the view, and Escape clears. **Export originals** copies the selected files to a folder, unchanged. It never overwrites a file, and nothing in the library changes. This copies the original files; File › Export still writes a JPEG of the open photo.
- **Hidden e2e runs** (#247): `npm run test:e2e` no longer opens windows on the desktop or takes focus. Set `GALLERY_E2E_HEADED=1` to watch a run.
- **Cancel sync** (#238): The Sync dialog has a Cancel button while copying. Copies already running finish, every copied photo is imported, and running Sync again copies the rest. Cancel for backup is still open.
- **Driftara MCP** (#236): One `driftara` MCP server and CLI (search, resolve, execute) replaces the separate `is-ui-*` servers, which are deprecated.
- **Cancel import** (#228): File › Import has a Cancel button. The import stops after the current photo and keeps every photo it already imported.

### Fixed
- **Sync copies are atomic** (#238): Sync copies each photo to `<name>.part` and renames it when complete, so a crash can't leave a truncated photo that a later sync would skip as already on disk.
- **Security** (#224): Pages can no longer open new windows or navigate the app away from itself. The `media://` protocol serves image files only. Only links to the configured backend open in your browser; other URLs, `file://` included, are refused. It also serves only files that belong to the gallery: thumbnails, the folder-mode root, and library folders (#237).
- **Sidebar on small windows** (#226): Below 1100 px the sidebar drawer closes on Escape or a click beside it. Folder mode now starts with it closed on a narrow window and has its own sidebar toggle, so the drawer no longer covers the header and the first photos.
- **Live updates** (#230): After a reconnect, late events from the old WebSocket no longer reach the new connection.
- **Quit** (#223): Closing the main window also closes the Scoring window and quits the app, so shutdown cleanup always runs.
- **IPC errors** (#222): Opening the backend's image page now reports a failure instead of silently doing nothing, and `findNearDuplicates` returns its result rather than the IPC envelope.
- **Accessibility** (#225): The viewer's close button has an accessible name ("Close viewer"). Low-contrast secondary text now meets WCAG AA (4.5:1) through design tokens. This covers the Color Label **All** button, the folder-mode root label, and the viewer's date, empty-state and loading notes.

## [7.31.0] — 2026-11-01

### Added
- **Keep-one review:** Tools › Keep-one Review opens a keep-one study export and shows, across shoots, each cluster's keeper next to the frames proposed for soft-cull, with scores, Jev tie confidence and what changed since the run. Read-only.
- **Export EXIF:** **File › Export EXIF…** and an **Export EXIF** button in the viewer's Photography Stats save every EXIF and MakerNotes tag of the open image as JSON, TXT or Markdown. Works without the backend.
- **Representative preview:** An opt-in sidebar switch opens a study manifest for the current folder. Each group of similar burst frames shows as one card with a count, and one click expands it. The view is read-only. Protected frames and frames edited since the manifest stay visible, and any mismatch falls back to the ordinary grid.
- **Representative preview focus ordering:** Opened groups list frames sharpest-first by the manifest's optional focus hint (refcull_focus), and each frame shows the value. It is an ordering aid only; there is no verdict or badge.
- **Backend connection state** (#199): The gallery now tracks whether the scoring backend is reachable, shows it in the Tools menu, and offers **Tools › Reconnect to Backend** (Ctrl/Cmd+Shift+B). Backend-only actions are disabled with a tooltip while it is down, and a backend restarted on a new port is picked up on reconnect.

### Changed
- **App icon** (#217): The window, installer and favicon use the new black-and-white Driftara Gallery icon (a D with a grid) that matches the desktop shortcut. `index.html` also links a new `favicon.svg`.

### Fixed
- **Agent cull offline** (#211): The Agent-cull review degrades gracefully when the backend is offline instead of failing.
- **Developer tooling** (#203): `npm run typecheck` now checks the renderer, main process and e2e projects; the previously documented command checked nothing.
- **RAW preview orientation:** Avoid applying EXIF rotation twice in Chromium, retain source TIFF orientation in browser preview fallbacks, and stamp Electron preview orientation in numeric ExifTool mode. Verified desktop/browser parity and preserved backend image 240203.

## [7.30.0] - 2026-09-30

### Added
- **Visual evidence overlays:** API-backed viewer layers, keyboard toggles, score breakdown, and JSON evidence-pack export.

## [7.29.0] - 2026-08-15

### Added
- **Backup resilience** (#173): Crash-safe checkpoints, reconcile, picks preservation, and opt-in rotation.
- **Bird bbox confidence styling** (#168): Confidence-colored detection overlay borders in the grid and viewer.

### Fixed
- **Backup scan UI hang** (#174): Keep Electron responsive during destination scan; async MMR diversity picks with event-loop yields.
- **Shot on Date calendar**: Sidebar no longer clips the date picker behind the gallery grid.
- **Degenerate lens folders**: Map invalid EXIF lens specs (`0mm`, `0 0 0 0`) to `_unknown_lens` so sync/backup skip them.
- **Backup present-count collision**: Budget estimator uses manifest image ids instead of colliding filenames.

## [7.28.0] - 2026-07-26

### Added
- **Bird bounding boxes (grid + viewer)**: View → Bounding Box toggles detection overlays on gallery thumbnails and in single-image view; list queries include `bird_bbox` so cards can draw without opening details.

### Changed
- **View → Bounding Box**: Menu item stays enabled in the grid (not only while the detail viewer is open).

## [7.27.2] - 2026-07-25

### Fixed
- **NEF orientation (single view)**: Bake EXIF orientation into pixels for NEF extract previews so portrait shots display upright in the viewer instead of relying on browser auto-orient.
- **NEF orientation normalization**: Coerce exiftool `Orientation` (numeric or descriptive string like `Rotate 90 CW`) to a numeric `1..8` value before stamping the extracted JPEG, so rotations are applied reliably.

### Changed
- **Agent skills / commands**: Sync Cursor and Claude skill mirrors (`lesson-to-skill`, `autonomous-run-contract`, `critical-commit-audit`) and related MCP/search guidance.

## [7.27.1] - 2026-07-23

### Fixed
- **NEF / RAW gallery thumbs**: Prefer JPEG (or other raster) companion thumbnails for NEF cards so the grid shows a real preview instead of a permanent "No preview" state.

### Changed
- **Agent memory docs**: Add `.agent-memory/CURSOR_USAGE.md` pointer for gallery operators.

## [7.27.0] - 2026-07-21

### Added
- **Spec Kit workflow gates**: `/clarify`, `/tasks`, and `/analyze` slash commands plus adoption notes (`.agent/SPEC_KIT_ADOPTION.md`) for non-trivial multi-AC work.
- **Agent skills**: `graphify`, `karpathy-guidelines`, `skill-authoring`, `systematic-debugging`, `test-driven-development`, and `verification-before-completion` (Cursor + Claude mirrors).
- **Graphify soft integration**: optional local AST graph (`.graphifyignore`, gitignored `graphify-out/`) and MCP example entries for Electron/React architecture queries.

### Changed
- **Backlog queue / CLI hub / search**: Skill and command refresh; Spec Kit commands listed in `AGENTS.md` and `.cursor/README.md`.
- **Assistant-tree sync**: Include new Spec Kit command paths in `scripts/sync_assistant_trees.py`.

## [7.26.0] - 2026-07-21

### Added

- **Sync drive session cache**: Stable per-drive identity (disk/volume serial) plus a userData session store so Sync can reuse EXIF-derived date/camera/lens/UUID for unchanged files and skip expensive exiftool re-reads.

### Fixed

- **RAW / NEF black tiles**: Prefer the RAW-aware thumbnail loader when a raster thumb is missing, and never feed RAW bytes to `<img>` (Chromium often leaves a black tile without `onError`).
- **Thumbnail placeholders**: Richer missing/loading chrome with format badge (e.g. NEF) so empty cells stay readable.

## [7.25.0] - 2026-07-11

### Added

- **Agent cull review — agent audit chip**: Validated review groups show which agent and model produced the recommendations (`agent_name` / `agent_model`).

### Changed

- **Agent cull review — live by default**: **Run agent review** now records live remove candidates in one step; the separate dry-run → **Run live review** flow is removed. Legacy dry-run groups stay read-only with a re-run hint.
- **Agent cull review copy**: Operator messaging clarifies that remove candidates are metadata-only until you permanently delete approved files.

## [7.24.1] - 2026-07-04

### Added

- **Agent SDLC**: Full `.claude/` mirror (skills, rules, slash commands including memory workflow); `agent-infra` CI workflow; `sync_assistant_trees.py`.

### Changed

- **Agent CLI hub**: Install tiers reference updates; refresh backlog-queue skill and gallery-mcp-debug agent guidance.

## [7.24.0] - 2026-07-04

### Added

- **Reveal in Explorer (image)**: Right-click an image in the grid to reveal its file (including NEF) in the system file manager. File menu continues to reveal the selected sidebar folder; WSL/hybrid paths are normalized before opening Explorer.

### Changed

- **Agent CLI skills hub**: Install tiers and agent-environment references; fff MCP example in `mcp.example.json`; refresh search and code-intelligence skill guidance.

### Fixed

- **Similar search threshold**: Slider and numeric input now share one clamped value so the control stays in sync while dragging.
- **Range slider styling**: Consistent track appearance in WebKit and Firefox for similarity controls.

## [7.23.2] - 2026-07-03

### Changed

- **Agent CLI skills hub**: Migrate legacy `skills/` markdown to `.cursor/skills/agent-cli-hub/` tree with `validate_cli_hub_skills.py`; consolidate agent tooling guidance and refresh AGENTS inventory.

## [7.23.1] - 2026-07-01

### Changed

- **Agent SDLC**: Align `/pr-ready` and `/spec` slash commands with framework patterns; add `validate-implementation`, `mcp-server-design`, and `threat-modeling-agentic-tools` skills; refresh AGENTS and skill inventory.
- **Docs**: AI workflow hub (`docs/ai-workflow/`), branch docs salvage report, and wiki index cross-links.

## [7.23.0] - 2026-07-01

### Changed

- **Electron main process (Phase 1)**: IPC and menu split — `main.ts` reduced to startup orchestration (~435 LoC); handlers moved to `electron/ipc/register*.ts`, `menu.ts`, `fsMetadataHelpers.ts`, and `exportImage.ts`. IPC channel names, preload surface, and `wrapIpcHandler` envelopes unchanged.
- **Stack drill-down**: When a root stack has exactly one sub-stack card, the gallery auto-opens that sub-stack instead of showing a redundant landing grid.
- **AppContent hooks**: Gallery data, viewer navigation, and stacks-mode state consolidated in `useDatabase`, `useImageOpener`, and `useStacksMode` (behavior unchanged aside from fixes below).

### Fixed

- **Grid delete in Stacks mode**: Permanently deleting an image from ImageViewer now removes the row from the active grid (flat list, stack members, or folder-level stack cards) without a manual refresh.

## [7.22.1] - 2026-06-30

### Changed

- **Electron IPC registration split (Batch 1)**: `db:*`, `backup:*`, `sync:*`, and `api:similarity:*` handlers extracted to `electron/ipc/register*.ts`; `main.ts` slimmed. IPC channel names, preload surface, and `wrapIpcHandler` envelopes unchanged.

## [7.22.0] - 2026-06-27

### Added

- **Agent cull review — permanently delete approved removals**: On a validated (live-run) group, a red **Delete N approved…** button appears once you've approved removals. It opens a confirmation dialog listing the exact filenames and warns that the action is irreversible (files are **not** sent to the Recycle Bin), then calls the backend `delete-approved` endpoint (`confirm: true`) to permanently delete each approved image's file, thumbnails, and database record. Per-image **Approve** stays reversible — deletion is a separate, explicit, confirmed step. Deleted rows show a **Deleted** status.

## [7.21.2] - 2026-06-22

### Fixed

- **Agent cull review — "Run live review" failed with "A review already exists"**: The live run (and any re-run of the dry-run) now passes `force`, so it correctly re-runs on top of the existing dry-run group instead of returning `existing_review`.
- **Agent cull review — "Approve" failed on a dry-run with "candidates can't be marked"**: Per-image **Approve** and **Approve all** are now hidden on a dry-run group (where the backend can't mark candidates). A hint points you to **Run live review** first; **Keep in review** / **Dismiss all** stay available. Approvals appear once the group is validated.
- **Agent cull review — proposal cards show the picture**: Each recommendation card now renders the image thumbnail next to its filename, so you can see what's being proposed for removal without hunting in the grid.
- **Agent cull review — long recommendation lists scroll**: The card list is now bounded with its own internal scroll, so a stack with many recommendations no longer pushes the gallery grid off-screen with no way to scroll (the surrounding panel is `overflow: hidden`).
- **Gallery stuck on "Loading…" with stale images**: The root grid could freeze behind a perpetual corner spinner, showing only older images while newer images and folders never appeared. The underlying infinite render loop is fixed — the grid now loads the newest images immediately on open.
- **Loading badge no longer spins over the wrong view**: The corner "Loading…" indicator is now scoped to the view you're actually looking at, so a background query can't keep it spinning over the flat image grid.
- **Stacks query no longer runs with Stacks off**: With the Stacks toggle disabled, the stack listing query is skipped entirely instead of fetching in the background.
- **Failed page loads stop cleanly**: A page that fails to load now surfaces the error and stops, instead of silently retrying the same page forever (which previously kept the spinner up indefinitely).
- **Faster image detail on older databases**: Opening images on libraries without the sub-stack schema no longer re-runs a doomed probe query on every detail load — the result is cached after the first attempt.

## [7.21.1] - 2026-06-21

### Fixed

- **Gallery performance on large libraries**: Per-image score overlay now uses a per-row `LEFT JOIN LATERAL` instead of aggregating the entire `image_model_scores` table on every query; `getFolders()` tallies counts in one grouped pass instead of a correlated subquery per folder. Grid, stack, and folder-tree loads are much faster.
- **"Open Folder" button missing in viewer**: `folder_id` is now selected in all gallery list queries; the viewer accepts the sidebar selection as a fallback (`fallbackFolderId`) and merges details over the grid row so `folder_id` is never dropped.
- **"Fetch failed" opening images on pre–sub-stack databases**: `getImageDetails` and `getImagesByStack` retry with `CAST(NULL AS INTEGER) AS sub_stack_id` when the `sub_stack_id` column is absent (error 42703), then fall back to the flat stack view.

### Removed

- **Min CLIP Quality sidebar filter**: Retired the sidebar slider (`FilterPanel`, `keywordFilters`, `FilterState`). CLIP Quality remains in the image viewer and sort dropdown; DB/API `minClipQualityV0` support is retained for programmatic use.

## [7.21.0] - 2026-06-21

### Added

- **Agent cull grid overlays**: Thumbnail tone borders, badges, and hover Approve/Dismiss on recommendations; card click scrolls and highlights the matching image.
- **`useAgentCullReview` hook**: Single shared fetch/state for the review panel and gallery grid (avoids duplicate IPC).
- **Agent cull panel workflow**: Dry-run → Review → Live run → Mark candidates stepper; bulk Approve all / Dismiss all; advisory-only cards without Approve; stale-group re-run prompt.

### Changed

- **`AgentCullReviewPanel`**: Refactored to consume shared hook; CSS module split; filenames on cards via grid image map.
- **`analyticsChipLabels`**: `agentRecommendationTone`, `formatAgentSummaryDigest`, and expanded error/action labels.
- **Agent cull guide**: Documents shared hook, grid overlays, and four-step operator workflow.

## [7.20.1] - 2026-06-21

### Added

- **LESSONS_LEARNED.md**: Transcript-mined design-token workflow and agent development patterns.

### Changed

- **Agent cull documentation**: AgentCullReviewPanel cross-refs in culling stack analytics; worklog and AGENT_COORDINATION updates.
- **Agent infra examples**: `.mcp.json.example` and Claude settings templates for local operator setup.

## [7.20.0] - 2026-06-20

### Added

- **CLIP Quality score (`clip_quality_v0`)**: Shown in the image viewer model scores, available in the sort dropdown, and filterable via sidebar **Min CLIP Quality** (queries `image_model_scores` through IPC/DB). Grid badge resolves `model:clip_quality_v0` sort keys.
- **Agent cull review panel**: Expanded dry-run UX, chip labels, styling, and Vitest coverage for backend agent-review flows.
- **Gallery MCP compact**: CDP interaction tools (`browser_click`, `browser_fill`, etc.), proxy dispatch to live SSE, and expanded action registry/catalog.

### Changed

- **Per-model score SQL overlay**: Pivots production IQA (`topiq`, `arniqa`) plus `clip_quality_v0` instead of deprecated KonIQ/PAQ2PIQ columns; sort options exclude hidden deprecated model names.

## [7.19.0] - 2026-06-16

### Added

- **OKF docs CI gate**: `test-and-contract.yml` runs shared OKF lint on `docs/` via cloned backend `scripts/okf_lint.py`; `docs/WIKI_SCHEMA.md` aligned with backend OKF profile (`okf_version`, cross-repo authority link).

### Fixed

- **Sync no longer strands photos**: The below-threshold quick-skip in `runSyncFromSource` skipped any file whose destination already existed on disk without checking the database, so files copied by an interrupted import were skipped on every subsequent Sync and never imported. Sync now verifies DB membership before skipping and falls through to import on-disk-but-unindexed files. Re-running Sync recovers previously stranded dates (#142, #143).
- **Reveal in Explorer respects selection**: When both a sidebar folder and a viewer image are active, Reveal in Explorer opens the selected folder instead of the image, matching the menu's enabled condition (#117, #140).

### Removed

- **Culling analytics IPC surface**: Retired the internal culling-analytics IPC channels; supported non-IPC analytics helpers remain (#141).

### Changed

- **OpenAPI contract**: Re-synced `api-contract/openapi.json` and `electron/api.generated.ts` with the backend snapshot (149 paths) to keep the CI contract-drift gate passing.

## [7.18.0] - 2026-06-14

### Added

- **Agent-assisted cull review panel**: `AgentCullReviewPanel` in Culling Analytics with IPC (`electron/main.ts`, preload, `apiService`), types, and Vitest coverage for backend agent-review API.
- **Dry-run review from panel**: Run discovery + dry-run apply from the UI; stale-state fingerprint handling and 409 UX when group state changed (#135, #136).

### Changed

- **OpenAPI contract**: Regenerated `api-contract/openapi.json` and `electron/api.generated.ts` for backend agent-review endpoints (#137).

### Fixed

- **Calendar timezone**: `CalendarPicker` uses local date boundaries instead of UTC drift.
- **Stack analytics banner**: Stack member count chips on culling analytics cards.
- **Health-check GET**: Bridge uses GET for backend health probe.
- **Species-exhausted filter**: `birds:species-exhausted` marker hidden from keyword cloud queries.

## [7.17.0] - 2026-06-10

### Added

- **Keywords Hub**: Tool view with general and species tag clouds (`KeywordsHubPage`, `TagCloud`), keyword drill-down grid, and optional folder scope.
- **`getKeywordCloud` IPC**: Main-process query over `keywords_dim` / `image_keywords` with preload, web dev route, and Vitest coverage.

### Changed

- **Semantic search**: Search page passes the effective keyword filter (including birds species sub-filter) into text search params.

## [7.16.0] - 2026-06-09

### Added

- **Birds species sub-filter**: When the keyword filter is `birds`, a second dropdown filters by `species:*` keywords (`src/utils/keywordFilters.ts` with tests); the effective keyword flows through grid queries, stacks mode, text search, and persisted browser state. The BioCLIP `birds:species-exhausted` marker is hidden from keyword lists.
- **Nikon lens quad parsing**: `parseNikonLensQuad` / `formatFocalToken` in `electron/lensFolderName.ts` produce canonical lens folder names aligned with backend `modules/lens_folder_name.py`.

### Changed

- **Backup selection is gallery-only**: The backup pipeline computes its plan locally (batch image details via `getImageDetailsBatch`, bundled folder/stack endpoint) instead of calling the removed backend `/api/backup/plan`; plan API types dropped from `electron/apiTypes.ts`.

### Fixed

- **Backup safety**: Prevent mass-deletion during prune, fix null-stack selection, and write the manifest atomically; deduplicate progress events during plan build.

## [7.15.0] - 2026-06-07

### Added

- **Gallery MCP compact dispatch**: `is-ui-mcp` exposes `search` / `dispatch` over a BM25 action registry (`mcp-server/action_registry.json`); `compactIndex.js` entrypoint and `createGalleryCompactMcpServer` with unit tests.
- **Action registry build**: `npm run build:registry` generates the gallery action catalog from MCP tool definitions.

### Changed

- **MCP config templates**: Default `.cursor/mcp.example.json` uses `is-ui-mcp` (compact) and `is-ui-live` (SSE); AGENTS.md and agent coordination docs aligned with backend compact contract.

## [7.14.0] - 2026-05-31

### Added

- **Gallery MCP live**: Electron hosts SSE MCP (`galleryMcpLive`) on startup for `image-scoring-gallery-live` (CDP / window tools when dev app is running).
- **MCP server refactor**: Shared `createGalleryMcpServer`, `liveServer`, `liveIpc`, and `core` tools; smoke test for live server.
- **Visual UX (#123)**: Collapsible sidebar below 1100px, improved filter/calendar contrast, empty-filter message in gallery grid.
- **Tests**: `GalleryGrid`, `MainLayout`, and `useImageOpener` coverage.

### Changed

- **Design tokens**: Gallery-local `--color-text-on-accent` and `--color-text-placeholder` in `tokens.local.css` (aligned with upcoming `@synthet/image-scoring-design` v1.1.1).
- **OpenAPI contract**: Regenerated `api-contract/openapi.json` and `electron/api.generated.ts` for backend **8.0.0**.
- **Layout**: `layout.css` sidebar toggle; `AppContent` / `MainLayout` wiring.

## [7.13.0] - 2026-05-31

### Added

- **Two-level stack navigation**: Opening a similarity stack can show **sub-stack** cards (visual groups from backend two-level culling) plus an **Ungrouped** card for filtered members without a sub-stack assignment; drill-down loads images via `getSubstacksForStack`, `getImagesBySubStack`, and `getImagesByStackUngrouped`.
- **IPC / browser API**: `get-substacks-for-stack`, `get-images-by-sub-stack`, and `get-images-by-stack-ungrouped` in Electron main/preload and the dev `server` routes for browser mode.
- **Tests**: `useStacksMode` hook coverage and expanded `db.getStacks` SQL contract tests for sub-stack queries.

### Changed

- **Stacks mode UI**: `useStacksMode`, `GalleryGrid`, and `AppContent` support sub-stack selection, breadcrumbs, and viewer navigation within sub-stack and ungrouped views.
- **Image opener**: Viewer prev/next respects sub-stack card lists when stacks mode is active.

### Fixed

- **Sub-stack SQL helpers**: Correct `buildSql` invocation and optional `pick_status` fallback in `getSubstacksForStack`, ungrouped card query, and `getImagesByStackUngrouped`.

## [7.12.1] - 2026-05-26

### Fixed

- **Fix image metadata**: Resolve canonical `images.file_path` via `getImageDetails` before calling the backend so Windows COALESCE paths from the grid work on WSL-backed servers.

### Changed

- **OpenAPI contract**: Regenerated `api-contract/openapi.json` and `electron/api.generated.ts` for backend **7.25.0** (accessibility fields, embeddings, runs API).

## [7.12.0] - 2026-05-25

### Added

- **Semantic text search scope**: `buildTextSearchParams` maps sidebar filters (rating, label, keyword,
  capture date, sort) and folder tree selection (`folder_ids` or `folder_path`) to backend text-search
  query params.
- **Search viewer navigation**: Open images from text-search results with prev/next in the image viewer;
  back control returns from Search to the gallery grid.

### Changed

- **Search page**: Text search uses shared filter state, aborts in-flight API requests on new queries, and
  shows results with gallery thumbnails.
- **OpenAPI contract**: `text-search` documents `folder_ids`, metadata filters, and secondary sort params.

### Fixed

- **IPC text search**: Main-process `AbortController` cancels stale `apiService.textSearch` calls when the
  query or filters change.

## [7.11.0] - 2026-05-24

### Added

- **ARNIQA / TOPIQ-NR sort options**: **`arniqa`** in registry defaults and sort labels; all model
  sort keys use **`model:<name>`** (including SPAQ, AVA, LIQE).

### Changed

- **`electron/db.ts`**: **`image_model_scores`** overlay for legacy per-model fields (SPAQ, AVA, LIQE,
  KonIQ, PAQ2PIQ) in gallery, stack-cache rebuild, and stack queries — ready for backend column drop.
- **Search results**: Text search cards use **`GalleryThumbnail`** with DB thumbnail paths instead of
  raw file paths.

### Fixed

- **Per-model gallery sort**: **`model:*`** sorts (ARNIQA, TOPIQ-NR, SPAQ, etc.) with keyword or
  other filters no longer bind filter params to the model-name JOIN placeholder — scores and order
  are correct again (**`electron/sortSql.ts`**).

## [7.10.0] - 2026-05-24

### Added

- **Dynamic gallery sort options**: **`getScoringSortOptions`** IPC loads enabled scoring models and composite score keys from backend config/API (**`electron/scoringModels.ts`**, **`useScoringSortOptions`**).
- **Sort SQL helpers**: **`electron/sortColumns.ts`** and **`sortSql.ts`** for per-model **`image_model_scores`** column sorting.

### Changed

- **Gallery grid / filters**: Sort dropdown reflects live model list (including shadow labels); persisted invalid sort values reset to **`score_general`**.
- **`electron/db.ts`**: Consolidated sort-column resolution for model and legacy score fields.

## [7.9.0] - 2026-05-23

### Added

- **Tools → Search**: Semantic (CLIP) text search in the gallery main window, scoped to the selected folder sidebar path, with progress overlay and cancel.
- **IPC / API**: `searchByText`, `cancelTextSearch`, `getSearchExampleQueries` against the Python backend `/api/similarity/*` endpoints.
- **More like this**: Adaptive loading progress overlay with cancel in the similar-search drawer; timing tuned from recent search duration.

### Changed

- **Tools menu**: Removed disabled **Duplicates** and **Embeddings** placeholders; **Search** opens the in-app search view.

### Removed

- **Backend WebUI `/ui/search`**: Search UI moved to the gallery; use **Tools → Search** in Electron instead.

## [7.8.1] - 2026-05-22

### Added

- **Frontend UX/UI spec**: [docs/design/FRONTEND_UX_SPEC.md](docs/design/FRONTEND_UX_SPEC.md) — layout, typography, and styling paradigm on top of **`DESIGN_SYSTEM.md`**.

### Changed

- **Documentation**: **`docs/README.md`**, **`docs/design/DESIGN_SYSTEM.md`**, backlog workflow cross-links, and **`docs/log.md`**.
- **Backlog-queue skill**: Cursor skill aligned with GitHub Project claim flow (**`.cursor/skills/backlog-queue/SKILL.md`**).

## [7.8.0] - 2026-05-20

### Added

- **Reveal in Explorer**: File menu entry opens the current folder selection (or export source path) in the system file manager via **`app:set-selection-path`** IPC and **`shell.showItemInFolder`**.

### Removed

- **Culling insights panel**: Removed in-app **`CullingInsightsPanel`** (stack analytics banner remains).

## [7.7.2] - 2026-05-19

### Fixed

- **OpenAPI contract**: Regenerated **`electron/apiTypes.ts`** / snapshot aligned with published **image-scoring-backend** **`main`** (**#66**).
- **Tools navigation**: Unfinished Tools routes disabled; stricter contract checks so half-built panels do not ship in production nav.
- **Tests**: Resolve TypeScript compiler errors that blocked **`tsc -b`**.

### Changed

- **Agent infrastructure**: Phase 1 gallery refinements — inventory, workflows, and **`ImageViewer`** test stubs for **`getImagePhaseStatuses`** (**#85**).

## [7.7.1] - 2026-05-15

### Changed

- **Documentation hub**: Refreshed **`docs/CANONICAL_SOURCES.md`**, **`docs/README.md`**, **`docs/DEVELOPMENT.md`**, architecture overviews (**`docs/architecture/*`**), integration notes, feature index, and **`docs/log.md`**.
- **Agent inventory**: **`SKILL_INVENTORY.md`** and Cursor subagent prompts (**`.cursor/agents/*`**) updated for current workflows.

## [7.7.0] - 2026-05-10

### Added

- **Image pipeline phase panel**: **`ImageViewer`** shows every pipeline stage (**indexing** → **keywords**) with authoritative **`image_phase_status`** rows when available, and heuristic fallback so the sidebar never goes blank (**`src/components/Viewer/ImageViewer.tsx`**).
- **`getImagePhaseStatuses`**: PostgreSQL helper returns one row per known phase in display order, with defaults for missing IPS rows (**`electron/db.ts`**); types and IPC surface in **`electron/types.ts`**, **`electron/preload.ts`**, **`electron/main.ts`**, **`src/bridge.ts`**, **`src/electron.d.ts`**.
- **Post-import scheduling**: small extensions in **`electron/scheduleProcessing.ts`** aligned with backend phase semantics.
- **Docs**: **`docs/features/implemented/06-sync-from-device-workflow.md`** (sync-from-device workflow) plus index and terminology cross-links.

### Changed

- **Static server**: minor media / logging tweaks (**`server/index.ts`**).
- **Docs**: **`docs/CANONICAL_SOURCES.md`**, **`docs/README.md`**, **`docs/log.md`**, **`docs/technical/PIPELINE_TERMINOLOGY.md`**.

## [7.6.2] - 2026-05-09

### Added

- **Claude Code / backlog workflow**: **`/task-claim`** slash command (**`.claude/commands/task-claim.md`**) and **`.claude/skills/backlog-queue/SKILL.md`** mirror (GitHub Project claim flow aligned with **`docs/project/00-backlog-workflow.md`**).

## [7.6.1] - 2026-05-06

### Fixed

- **Windows/WSL path normalization**: `toWindowsLocalFsPath()` now handles decoded URL shapes like `/D:/...`, `/D/...`, and double-slash WSL paths (`electron/pathWinWsl.ts`, tests).
- **Browser-mode media resolution**: Media candidate generation now includes Docker backend thumbnail roots and logs candidate resolution details for 404 investigations (`server/buildMediaPathCandidates.ts`, `server/index.ts`).

## [7.6.0] - 2026-05-03

### Added

- **`config.api.browserUrl`**: optional host-reachable backend base for **open in browser** / **`/ui/`** links when **`api.url`** is container-only; wired through **`environment.docker.json`** (host **`browserUrl`** alongside internal service URL).
- **Browser gallery session persistence**: **`src/utils/galleryBrowserPersistence.ts`** (with tests) restores filters, folder, stacks mode, and view in **`AppContent.tsx`** when running the Vite **`dev:browser`** path.
- **`apiBaseUrlForExternalOpen`**: **`src/utils/apiBaseUrlForBrowser.ts`** (with tests) picks **`browserUrl`** vs **`api.url`** for external links.
- **Windows ↔ WSL path helpers**: expanded **`electron/pathWinWsl.ts`** and coverage in **`electron/pathWinWsl.test.ts`**.

### Changed

- **Docker refresh script**: **`docker_refresh_webui.bat`** replaces **`docker_refresh_gallery.bat`** (compose refresh targets the WebUI service).
- **Static file server**: **`server/buildMediaPathCandidates.ts`** / **`server/index.ts`** — additional media path resolution cases and tests.
- **Electron main/preload/types**: small IPC and typing updates for browser URL and shell behavior (**`electron/main.ts`**, **`electron/preload.ts`**, **`electron/types.ts`**).
- **Docs**: **`docs/guides/02-api-backend-config.md`** — **`browserUrl`** and API base guidance.

### Fixed

- **Log image links**: **`src/utils/logMessageLinks.tsx`** — align inspector URLs with host-reachable API base when **`browserUrl`** is set.

## [7.5.0] - 2026-05-03

### Added

- **Post-import pipeline scheduling**: **`electron/scheduleProcessing.ts`** submits **`submitPipeline`** (metadata → score → tag → cluster) for copied/imported **`image_ids`**, or marks **`image_phase_status`** pending when the API is down — used from **`electron/main.ts`** sync/import paths (**`scheduleProcessingOutcome`** + **`scheduleProcessingOutcome.test.ts`** in **`src/utils/`**).
- **Shutter-speed formatting**: **`src/utils/formatShutterSpeed.ts`** (with **`formatShutterSpeed.test.ts`**) for human-readable shutter display.
- **`pick_status` in DB layer**: PostgreSQL helpers / types aligned with **Vexlum Scoring** **`images.pick_status`** (**`electron/db.ts`**, **`types.ts`**, **`apiTypes.ts`**).
- **Optional Docker dev**: **`Dockerfile`**, **`docker-compose.yml`**, **`environment.docker.json`**, **`docker_refresh_gallery.bat`** for containerized setups.

### Changed

- **Electron IPC & bridge**: **`electron/preload.ts`**, **`src/bridge.ts`**, **`src/electron.d.ts`** — narrower surface alignment for new scheduling and DB behavior.
- **Import / sync UX**: **`ImportModal`** and **`SyncModal`** updated for pipeline outcomes and messaging; **`ImageViewer`** small refresh; **`vite.config.ts`** tweak.

### Tests

- **`electron/qualityTiebreakSql.test.ts`** — SQL tie-break expectations against selection ordering.

## [7.4.2] - 2026-04-29

### Fixed

- **Card / folder sync — import phase**: After copy, **import** now runs only for destination files recorded during the copy pass (no second full-folder `readdir` scan). Progress reports per file; folder count reflects destination date-folders that received imports (**`electron/main.ts`**).

### Changed

- **Sync results copy**: Clarified the “Folders” summary line in **`SyncModal`** (“destination date-folder(s) with imports”).

## [7.4.1] - 2026-04-28

### Changed

- **`electron/db.ts`** — **`syncImageKeywords`** (PostgreSQL): upserts **`image_keywords`** with **`relevance_weight`** alongside **`confidence`** (defaults to `1.0`), aligned with PostgreSQL **`image_keywords.relevance_weight`** introduced in **Vexlum Scoring** v7.8.0 migration **`0017`**.
- **Project pointers & governance**: backlog workflow documentation, **`CLAUDE.md`**, **`TODO.md`**, and related **`docs/**/*.md`** pointer updates (`00-backlog-workflow`, **`BACKLOG_GOVERNANCE`**, roadmap/integration TODO stubs); **`PROJECT_GUIDE`**, **`SKILL_INVENTORY`**, and PR template clarifications.

## [7.4.0] - 2026-04-28

### Added

- **Log message image links**: `[[img:<id>]]` tokens in pipeline log lines are rendered as links that open the backend image inspector (`logMessageLinks.tsx`).

### Changed

- **API contract**: Large refresh of `api-contract/openapi.json` against the current FastAPI surface.
- **Runs & shell**: Further tweaks to Runs console/page, notification tray, filter panel, gallery grid, and image viewer for layout and behavior.
- **Styling**: Continued token and layout updates (`tokens.css`, `layout.css`, calendar picker).
- **Documentation**: Added **CANONICAL_SOURCES**, **DEVELOPMENT**, **WIKI_SCHEMA**, design-system stub, and **implemented** feature hub pages (desktop shell, DB engine modes, backend API jobs, JPEG export/orientation).

### Removed

- **Legacy global `App.css` / placeholder asset**: Removed in favor of token-driven styles and streamlined `App.tsx` boot.

## [7.3.0] - 2026-04-27

### Added

- **Runs UI surfaces**: New and expanded Runs pages and console components for run monitoring and diagnostics.
- **Notification tray**: In-app notification surface for background activity and operator feedback.

### Changed

- **API contract refresh**: Updated `api-contract/openapi.json` and related docs to reflect current backend APIs.
- **Styling tokens and layout**: Updated shared CSS tokens/layout for improved spacing and consistency.

## [7.2.0] - 2026-04-25

### Added

- **Find similar images**: Right-click a grid or stack card to open **Find Similar Images** (`SimilarSearchDrawer`); jump to a result or its folder from the drawer.
- **Export bake tests**: Coverage for **`getJpegOrientation`**, **`applyOrientationTransform`**, and JPEG fixtures under **`src/utils/fixtures/`**.
- **`npm run doctor`**: Local diagnostics entry point (`scripts/doctor.mjs`).

### Changed

- **`test:db` script**: `../image-scoring` → **`../image-scoring-backend`** for the shared test DB helper path.

### Fixed

- **JPEG export orientation**: Renderer bake uses storage-order pixels (`createImageBitmap` + manual EXIF transform) with safer fallbacks so previews are not double-rotated. **Main process** runs a dedicated **ExifTool** pass to set **Orientation = 1** (`useMWG: false`, numeric tags) right after writing the file so apps like **Windows Photos** do not apply the old preview tag on top of baked pixels.

## [7.1.0] - 2026-04-24

### Added

- **Backend detail deep-link**: Image viewer action now opens the Python backend’s image details page (`/ui/images/<id>`), using a new `openExternalUrl()` bridge function (IPC when running in Electron; `window.open` fallback in browser mode).

### Changed

- **Menu**: Disabled **Duplicates** and **Embeddings** entries (temporarily) to avoid presenting non-functional routes.
- **Export raster bake**: `bakeExifOrientationToBlob()` now relies on Chromium’s default EXIF auto-orientation during `<img>` decode, then writes an upright raster with Orientation set to 1.

### Fixed

- **Scoring UI window reuse**: Opening backend URLs now reuses an existing scoring/webui shell window when available, instead of always spawning a new one.

## [7.0.2] - 2026-04-15

### Changed

- **Connection store**: renamed `isBackendEnabled` → `isWebSocketEnabled` across store, hooks, and components for clarity — the toggle only controls WebSocket real-time updates, not the full backend connection.
- **Diagnostics modal**: toggle label updated to "Real-time Updates" with WebSocket-specific description.
- **Bridge**: removed dead `isBackendEnabled` guard from folder-stub logic; removed unused `useConnectionStore` import.

### Fixed

- **Gallery sort**: added `i.id DESC` as tiebreaker in `getImages` query to guarantee stable pagination order when primary sort values are identical.
- **ImageViewer navigation**: use a ref to track current image ID, preventing unnecessary `setImage` / `setDetailsLoaded` calls when `allImages` reference changes without the target ID changing.

## [7.0.1] - 2026-04-13

### Changed

- **PostgreSQL provider** (`electron/db/provider.ts`): startup log for pool config; validate `pg.Pool`; **`pool.on('error')`** for idle client failures; **`checkConnection`** throws a detailed message (user, host, port, database) instead of returning false; stricter **`PgPoolLike`** typing.
- **`useDatabase`**: relies on **`checkDbConnection()`** throwing from the main process; connection timeout hint points at PostgreSQL **127.0.0.1:5432** instead of Firebird.

### Fixed

- **`ImageViewer`**: loading state shows a spinner; **null** or failed **`getImageDetails`** surfaces a short error line instead of staying ambiguously empty.

### Docs

- **`docs/README`** and **planned embeddings** README: navigation and cross-links updated.
- **Wiki tooling**: Cursor/Claude slash commands (`wiki-ingest`, `wiki-lint`, `wiki-query`), **`docs-wiki`** skill, **`documentation.mdc`** rule, and **`docs/log.md`** (aligned with backend wiki conventions).

## [7.0.0] - 2026-04-13

### Added

- **Backend connection preference** (`src/store/useConnectionStore.ts`): persisted toggle (localStorage) to disable Python API/WebSocket activity; **Diagnostics** modal switch with "manually disabled" status; **`useGalleryWebSocket`** skips connecting when off; **bridge** uses folder-mode stubs when the backend is disabled.

### Changed

- **Export — raster bake** (`src/utils/exportImageBake.ts`): **`getJpegOrientation`** plus canvas transforms for all eight EXIF orientation values; **`bakeExifOrientationToBlob`** returns **`BakeResult`** (`blob`, **`sourceOrientation`**, **`didNormalize`**, dimensions).
- **Export — filename**: suggested JPEG export name uses **`${baseName}.jpg`** after bake.
- **`electron/types.ts` / `src/electron.d.ts`**: typed **`ExportImageContext`** for **`setCurrentExportImageContext`**.

### Fixed

- **Export metadata** (`electron/main.ts`): writes **Orientation** **`1`** after renderer bake; strips orientation-related tags that would conflict with upright pixels; diagnostic log includes preview vs raw orientation and normalization flag.

### Removed

- **Breaking — Export IPC**: **`exifOrientationBaked`** on **`ExportImageContext`** / **`setCurrentExportImageContext`** replaced by **`pixelNormalizationApplied`** and optional **`previewOrientation`**.

## [6.0.0] - 2026-04-12

### Added

- **Backup space planner** (`electron/backupSpace.ts`): volume free space via `statfs`, stale manifest cleanup, proportional per-date-folder selection, and XMP sidecar sizing; **`BackupResult`** adds **`staleRemoved`** and **`droppedForSpace`**.
- **Camera folder names** (`electron/cameraFolderName.ts`): parity with **`image-scoring-backend`** `camera_folder_name.py` for backup/sync path segments.
- **Windows / WSL path repair** (`electron/pathWinWsl.ts`): normalizes `/mnt/<drive>/...` and hybrid `X:/mnt/...` shapes for Node **`fs`** on Windows.
- **`prebuild-backup-manifest`** npm script (`scripts/prebuild-backup-manifest.mjs`).
- **Tests**: unit coverage for **`backupSpace`**, **`cameraFolderName`**, and **`pathWinWsl`**.

### Changed

- **Intelligent Backup**: score selection and dedupe thresholds are computed in the main process from available space (see **`backupSpace.ts`**) instead of passing **`minScore`** / **`similarityThreshold`** from the UI; **`BackupModal`** invokes backup with the destination path only.
- **`getAllScoredImagesForBackup`**: drops the **`minScore`** parameter and selects rows with **`score_general > 0`**; finer filtering happens in the planner.
- **Docs** (`docs/architecture/backup-feature.md`): camera normalization references **`cameraFolderName.ts`** and the Python twin module.

### Removed

- **Breaking — IPC**: **`electron.backupRun`** is **`(targetPath: string)`** only; **`minScore`** and **`similarityThreshold`** arguments were removed from preload and typings.
- **Breaking — Config typing**: structured **`AppConfig.backup`** score fields are replaced by a deprecated open record; runtime backup no longer relies on those config keys.
- **Breaking — DB API**: **`getAllScoredImagesForBackup(minScore)`** → **`getAllScoredImagesForBackup()`**.

## [5.7.1] - 2026-04-11

### Fixed

- **Export / EXIF metadata**: **`electron/main.ts`** reads tags from the written export first, then copies standard photo fields from the source; **Orientation** prefers the exported JPEG (and **`exifOrientationBaked`**) so metadata matches preview pixels when the raw container and embedded preview disagree (e.g. some **NEF** workflows).
- **EXIF orientation bake**: **`bakeExifOrientationToBlob`** moved to **`src/utils/exportImageBake.ts`**; uses **`createImageBitmap`** with **`imageOrientation: 'from-image'`**, then falls back to **`HTMLImageElement`** so exported raster dimensions match the viewer when the bitmap path fails or returns null.

### Changed

- **Vitest**: Default **`maxWorkers`** to **`1`** (override with **`VITEST_MAX_WORKERS`**) to reduce OOM risk on constrained Windows hosts with parallel **`jsdom`** workers.

### Added

- **Tests**: Unit coverage for **`exportImageBake`** and **`useOperationStore`**.

## [5.7.0] - 2026-04-11

### Added

- **Pipeline terminology**: **`src/constants/pipelineLabels.ts`** and **`src/types/pipelineStage.ts`** — user-facing stage names aligned with the backend React app (Discovery, Inspection, Quality Analysis, Similarity Clustering, Tagging, Bird Species ID); **`docs/technical/PIPELINE_TERMINOLOGY.md`** mirrors the shared glossary.
- **`electron/mediaUrlParse`**: Shared media URL parsing helpers with unit tests (used with **`mediaUrl`** utilities).

### Changed

- **Capture date from XMP**: Gallery SQL treats **`image_xmp.create_date`** as part of the capture timestamp (with EXIF and import time); calendar-day filters and **`capture_date`** sort use the same **`COALESCE`**; sync “max capture date under tree” uses EXIF + XMP.
- **Default gallery sort**: **`getImages`** default **`sortBy`** is **`score_general`** (was **`capture_date`**).
- **Runs & job progress**: **`RunsPage`**, **`JobProgressBar`**, and **`useGalleryWebSocket`** show human-readable pipeline stage labels; Electron **`main`** / **`preload`** / **`bridge`** updated for IPC where needed.
- **`electron/db.ts`**: **`castDate()`** helper; capture fallback indicator when XMP is also missing.

## [5.6.0] - 2026-04-11

### Added

- **KonIQ / Paq2Piq sorting**: Filter bar sort options and **`getImages`** / **`getStacks`** / **`getImagesByStack`** allow **`score_koniq`** and **`score_paq2piq`**; **`GalleryGrid`** overlay shows these scores when selected.
- **General Score** sort option in the filter dropdown (explicit **`score_general`**).

### Changed

- **`electron/db.ts`**: Allowed sort columns and SELECT projections include **`score_koniq`** and **`score_paq2piq`** for gallery and stack image queries.

## [5.5.0] - 2026-04-10

### Added

- **Capture-date sort & filter**: Default gallery sort is now **Capture Date** (EXIF `DateTimeOriginal` / `CreateDate`, falling back to `created_at`). Images without EXIF dates show an orange fallback indicator.
- **CalendarPicker**: New sidebar calendar widget with dot markers on dates that have shots; queries `getDatesWithShots` endpoint.
- **`/db/dates-with-shots`** server endpoint and `getDatesWithShots` IPC/bridge method.
- **Deleted-image tracking**: `isImageDeleted()` checks `deleted_images` table to skip re-registration during Sync/Import; `getDeletedImageMatchSets()` provides original-ID and hash sets for Intelligent Backup manifest cleanup.
- **Backup config defaults**: `BackupModal` loads `minScore` and `similarityThreshold` from `config.backup` on open.

### Changed

- **Sort dropdown**: Replaced **General Score** and **Date Added** options with a single **Capture Date** option; added `capture_date` to allowed sort columns with a dedicated SQL expression.
- **`getImages` query**: `LEFT JOIN image_exif` to project `capture_date` and `is_capture_date_fallback`; column references qualified with `i.` alias.
- **`getImageCount`**: Supports `capturedDate` filter via `image_exif` subquery.
- **Types**: `ImageQueryOptions.capturedDate`, `ImageRow.capture_date` / `is_capture_date_fallback`, `AppConfig.backup.similarityThreshold`, `ScoredImageForBackup.capture_date`.
- **TODO.md**: Updated evaluation to 2026-04-10; priority tiers aligned with backend `docs/planning/INDEX.md`.

### Removed

- **Outlier detection UI**: `useOutlierMarkers` hook, `GalleryGrid` outlier badge/props, `FilterPanel` outlier toggles, and associated tests.
- **`findOutliers` IPC**: Removed from `electron.d.ts` declarations.

## [5.4.6] - 2026-04-10

### Changed

- **Development**: Cursor subagents **`gallery-electron-ts`** and **`pr-ready-hygiene`**, plus **`gallery-electron-ts`** skill for Electron/DB/API alignment and merge-readiness workflows.

## [5.4.5] - 2026-04-10

### Fixed

- **Modals**: Prevent `Sync` and `Import` modals from prematurely disappearing by keeping `<AppContent />` mounted during transient DB disconnects.
- **State**: New Zustand `useOperationStore` to track long-running sync and import operations independent of modal UI state.
- **UI**: Persistent activity pill badge in the header shows progress of background operations even when modals are closed.
- **Sync**: Restricted processing extensions to `.nef` files only in the main process.

## [5.4.4] - 2026-04-06

### Added

- **`electron/thumbnailPathNormalize`**: **`stripDockerAppThumbnailPrefix`** and **`absolutizeThumbnailPath`** (shared by **`db.ts`** and **`main.ts`**) to align with backend Docker/static thumbnail roots.

### Changed

- **`toMediaUrl`**: paths that are not Windows drive absolutes use **`media:///?path=…`** for repo-relative and similar values so Chromium does not collapse **`../`** segments in the authority.
- **Electron main**: per-request **`media://`** logging only when **`DEBUG_GALLERY_MEDIA=1`**; missing-file warnings capped (with note to enable verbose mode); path fallback logging only in dev or verbose mode.

### Fixed

- **`media://` handler**: after URL parse, thumbnail strings are passed through **`absolutizeThumbnailPath`** so Docker **`/app/thumbnails`** (and similar) map to the host thumbnail base; blocks only if the path stays non-absolute after normalization.
- **Relative `paths.thumbnail_base_dir`**: resolved from the gallery app root so **`../image-scoring-backend/thumbnails`** in config does not leave **`..`** segments that break **`media://`** resolution.

## [5.4.3] - 2026-04-05

### Added

- **Fix metadata on server**: Image viewer control calls the backend **fix-image** flow (Electron **`api:scoring-fix-image`** / **`fixImageMetadata`**, browser **`POST /backend/scoring/fix-image`**) to re-read EXIF/XMP and refresh DB fields without a full AI re-score.

### Changed

- **Vite dev proxy**: **`/gallery-api`** and **`/media`** forward to the gallery Express dev server (**`VITE_GALLERY_SERVER_URL`**, default **`http://127.0.0.1:3001`**) via **`http-proxy-middleware`** instead of the Python WebUI lock file; dev **`base`** is **`/`** so absolute proxy paths resolve correctly.

### Fixed

- **Thumbnail paths**: Collapse duplicated **`thumbnails/app/thumbnails`** segments and strip **`../image-scoring(-backend)/thumbnails/`** repo-relative prefixes when resolving DB and **`media://`** paths (**`electron/thumbnailPathNormalize.ts`**, used from **`db.ts`** and **`main.ts`**).
- **Folder mode in browser**: **`enterFolderMode`** returns **`true`** only after IPC succeeds; DB connection screen explains Vite-only limits; **`FsGallery`** shows loading / no-root messaging and **Return to database gallery**; HTTP bridge **`getLightModeRoot`** resolves to **`''`** instead of rejecting; **`setGalleryMode('db')`** still works in browser.
- **App mode**: Hydrate **`galleryMode`** from the main process on startup; **`exitFolderMode`** resets local mode in **`finally`**.

## [5.4.2] - 2026-04-04

### Fixed

- **Direct-DB import**: After **`insertImage`**, **`markImageIndexingPhaseDone`** sets **`image_phase_status`** for **indexing** to **done** (aligned with backend import-register) and marks **`folders.phase_agg_dirty`** for the image’s folder chain so folder phase aggregates stay consistent.

## [5.4.1] - 2026-04-04

### Added

- **`ThumbnailPlaceholder`**: Shared empty/error thumbnail surface; **`SimpleMediaThumb`** in **`GalleryGrid`** shows a fallback when **`media://`** URLs are not browser-decodable (e.g. NEF).
- **RAW preview loading**: Spinner (**`Loader2`**) while extracting; **`GalleryThumbnail`** resets and retries extraction on image error for RAW files.

### Changed

- **`npm run dev`**: **`concurrently`** uses **`--kill-others --success command-electron`** so stopping Vite/server tears down Electron cleanly.
- **`JobProgressBar`**: Labels for **`indexing`**, **`metadata`**, **`bird_species`**, **`pipeline`**.
- **WebSocket `job_progress`**: Forwards optional **`job_type`** into **`useJobProgressStore.updateProgress`** so the bar reflects the active phase.

### Fixed

- **PostgreSQL sorting**: **`getImages`**, **`getStacks`**, **`getImagesByStack`**, and **`getAllScoredImagesForBackup`** append **`NULLS LAST`** on descending sorts so rows without sort values do not float to the top.

## [5.4.0] - 2026-04-04

### Added
- **File → Sync**: Copy new photos from a removable drive or folder into **`destinationRoot / camera / lens / year / date`**; preview (dry run) and full sync with progress; configurable **`sync.destinationRoot`** in **`config.json`**; lens segment names prefer focal-length tokens (e.g. **`180-600mm`**) so layouts stay consistent with backend maintenance tooling.
- **File → Backup**: Back up scored images to a folder you choose, with manifest, progress, minimum score and similarity controls; backup and sync block each other while one run is in progress.
- **UI**: **`SyncModal`** and **`BackupModal`** in the database gallery flow.
- **Electron / DB**: IPC for sync preview and run, backup target check and run, import-after-sync; **`getMaxIndexedCaptureDateUnderDestRoot`**, **`getMaxIndexedCreatedDateUnderDestRoot`**, and **`getAllScoredImagesForBackup`** for planning and execution.
- **Tests**: **`lensFolderName`** unit tests for lens folder normalization.
- **`config.example.json`**: **`sync.destinationRoot`** placeholder and comment for File → Sync.

### Changed
- **AGENTS.md**, **`.github/pull_request_template.md`**: Agent workflow and PR checklist updates.

### Removed
- **`.cursor/rules` / `.cursor/skills`**: Removed bundled **mcp-firebird** and **mcp-kanban** copies; use user-level MCP configuration as documented in **AGENTS.md**.

## [5.3.1] - 2026-04-04

### Changed
- **`.gitignore`**: Ignore **`lint_results.txt`** and **`test_result.json`** for local tooling output.

## [5.3.0] - 2026-04-03

### Added
- **Vite dev proxy**: Resolves the backend base URL from **`webui.lock`** / **`webui-debug.lock`** (sibling **image-scoring-backend** or repo root) and proxies **`/gallery-api`** (with path rewrite) and **`/media`** to that host/port; logs the chosen target at config load.

### Changed
- **Postgres / `electron/db`**: **`getImageDetails`** builds **`keywords`** from **`image_keywords`** + **`keywords_dim`** (**`string_agg`** on **`keyword_display`**); stack image queries filter by keyword via **`EXISTS`** on those tables (**`keyword_display`** / **`keyword_norm`**, case-insensitive) instead of **`images.keywords LIKE`**.

### Documentation
- **environment.example.json**: **`browser_server.port`** example for the browser-mode server.

## [5.2.4] - 2026-04-02

### Documentation

- **Backlog workflow**: `docs/project/00-backlog-workflow.md` (canonical), `docs/project/BACKLOG_GOVERNANCE.md` (alias), `docs/planning/00-backlog-workflow.md` (redirect); aligned with **image-scoring-backend** and `blob/main` GitHub links.
- **CLAUDE.md**, **README.md**, **TODO.md**, **AGENTS.md**, **docs/README.md**, integration/planning mirrors: Postgres-only wording, Agent Coordination links, no hardcoded local drives in examples.
- **`.agent` / `.cursor`**: Workflow and skill copy refreshed where touched.

## [5.2.3] - 2026-04-02

### Documentation
- **AGENT_COORDINATION**: Link to **DATABASE_REFACTOR_ANALYSIS** for database refactor impact assessments.
- **DATABASE_REFACTOR_ANALYSIS**: New technical note on gallery compatibility with backend **DB_VECTORS_REFACTOR** (vectors, keywords normalization, scores fact table, stack cache).
- **Backlog & planning**: `docs/planning/00-backlog-workflow.md`, `docs/project/` (INDEX, TODO, BACKLOG_GOVERNANCE), and planning hub updates aligned with **image-scoring-backend** backlog governance.
- **Agent material**: Skills (Firebird DB, git-changelog, image-scoring MCP), `setup_env` workflow, and MCP kanban rule/skill refreshed for canonical repo names and Postgres-primary context.

## [5.2.2] - 2026-04-01

### Fixed
- **Electron startup**: **`initializeDatabaseProvider`** runs **after** the main window and menu exist so a slow or down Postgres/API check (long **`connectionTimeoutMillis`**) no longer blocks the UI from appearing; failures log a warning and the renderer can still show connection errors.
- **Browser-mode server** (`server/index.ts`): **`process.stdin.resume()`** when stdin is a non-TTY pipe so nested **`npm`** / **`concurrently`** on Windows does not let Node exit immediately after listen.

### Changed
- **`npm run dev`**: Single **`concurrently`** with named tabs (**`server`**, **`vite`**, **`electron`**) instead of nesting; **`dev:web`** names **`server`** and **`vite`**; **`dev:electron`** uses **`wait-on http://localhost:5173`** instead of **`tcp:5173`**.
- **Vite**: **`server.port`** **`5173`** and **`strictPort: true`** so dev URL and readiness checks stay aligned.
- **`config.example.json`**: Note to keep dev URL / port in sync with Vite (**`strictPort`** fails if the port is busy).

## [5.2.1] - 2026-04-01

### Fixed
- **Stack cache**: In **`ensureStackCacheTable`**, treat Postgres duplicate-table signals (**`42P07`**, case-insensitive **`already exists`**) as benign when another caller created **`stack_cache`** concurrently.

### Documentation
- **`TODO.md`**: Mark Firebird decommission / Postgres-only deep-cleanup checklist items complete under Database & Migration.
- **`docs/planning/02-firebird-postgresql-migration.md`**: Status notes deep cleanup **2026-04-01**.

## [5.2.0] - 2026-03-31

### Added
- **Folder mode UI**: **`FsGallery.module.css`** for folder-mode layout (header badge, sidebar, empty folder state, connection spinner, error screen); **`FsGallery`** empty-state when a folder has no images; **`App`** reuses those styles for “connecting” and DB error flows.
- **Gallery MCP API tools**: **`api_run_stages`** (`GET /api/runs/{run_id}/stages`), **`api_probe`** (timed GET with body preview and safe relative paths), and clearer **`api_job_status`** docs (job id ↔ workflow `run_id`).

### Changed
- **`LightModeConfig`** / **`FsSidebar`**: styling and structure cleanup aligned with the folder-mode CSS module.
- **`electron/main`**: debug payload default **`database.engine`** is **`postgres`** when unset (was **`firebird`**).
- **Comments / tests**: **`electron/db`** and **`provider.test`** wording and fixtures drop obsolete Firebird-only assumptions.
- **Docs & agent material**: architecture, migration status, coordination, workflows, and skill guides updated for Postgres-primary operation.
- **`.cursor/mcp.json`**: removed **`imgscore-el-firebird`** entry (no embedded DB credentials in repo config).

### Removed
- **`ensureFirebirdRunning`** export from **`electron/db`** — callers should use **`initializeDatabaseProvider()`** only.

## [5.1.0] - 2026-03-30

### Added
- **Folder mode**: Switch between **database** and **folder** gallery (**`AppModeProvider`** / **`useAppMode`**); filesystem UI (**`FsGallery`**, **`FsSidebar`**, **`FsImageGrid`**), pagination (**`useFsPagination`**), and **`mapFsEntryToImageRow`** for row-shaped entries.
- **Folder listing cache**: In-memory cache for **`readFsDir`** (**`fsReadDirCache`**) with subtree invalidation; **Ctrl/Cmd+Shift+R** refreshes folder listings and **raw preview** cache for the current folder (**`galleryRawPreviewCache`**).
- **Config**: Optional **`lightModeRootFolder`** (persisted via **`LightModeConfig`** / **`saveConfig`**) and **`selection.smartCoverEnabled`**.
- **Electron IPC / main**: **`readFsDir`** (paginated directories + images, totals, root), **`setGalleryMode`**, and safer per-entry **`stat`** on Windows so files are not misclassified from **`readdir`** dirents alone.
- **Dev scripts**: **`dev:web`** runs **`server`** and **Vite** together; **`vite:only`** for Vite alone; **`dev:browser`** now runs **`dev:web`**.
- **Tests**: **`fsReadDirCache.test.ts`** for cache keys and invalidation.

### Changed
- **`App`**, **`bridge`**, **`useDatabase`**, **`GalleryGrid`**, **`GalleryThumbnail`**, **`ImageViewer`**, layout CSS, **`electron` types/preload/main**, and **`electron.d.ts`** to support folder mode and the new IPC.

## [5.0.0] - 2026-03-29

### Removed
- **Direct Firebird in Electron**: Dropped **`node-firebird`**, **`FirebirdConnector`**, **`FirebirdDatabaseConfig`**, top-level **`firebird.path`**, Firebird auto-start/port checks, and dual Firebird/Postgres SQL templates. Gallery SQL is **Postgres-shaped** only (local **`pg`** or backend **`api`**).
- **Bootstrap scripts**: Removed **`scripts/start_db.ps1`**, **`scripts/patch-node-firebird.js`**, **`npm run db:start`**, and **`postinstall`** patching.

### Changed
- **`DatabaseEngine`**: **`postgres` | `api`** only; **`normalizeAppConfig`** maps non-API configs to **Postgres** with defaults when fields are omitted (**`localhost`**, **`5432`**, **`image_scoring`**, etc.).
- **`npm run dev`**: Runs **Vite + Electron** only (no bundled DB start).
- **`createDatabaseConnector`**: Legacy raw **`engine: firebird`** (runtime string) still routes to **Postgres** when **`database.postgres`** is present; types no longer advertise Firebird.
- **Planning doc**: **`02-firebird-postgresql-migration.md`** marked completed for the Electron alignment items.

## [4.6.0] - 2026-03-29

### Added
- **Tools menu**: **Runs**, **Duplicates**, and **Embeddings** open the matching gallery views via IPC (**`open-runs`**, **`open-duplicates`**, **`open-embeddings`**).
- **Preload / bridge**: **`onOpenEmbeddings`** subscription (Electron + browser **`noop`** stub).

### Changed
- **Sidebar**: Gallery uses a **Back** control (parent folder or stack) instead of a four-tab view switcher; **Runs** / **Duplicates** / **Embeddings** return via **Gallery**. Removed the sidebar DB connection line ( **`AppContent`** no longer takes **`isConnected`**).
- **`RunsPage`**: Dropped the header **← Gallery** button; use sidebar **Gallery**.
- **`FilterPanel`**: **Color Label** block wrapped with **`section`** styling for consistency with other blocks.

## [4.5.0] - 2026-03-29

### Added
- **Tag propagation types**: Optional **`focus_image_id`** on **`TagPropagationRequest`** in **`electron/apiTypes.ts`** and **`src/electron.d.ts`** — dry-run preview for a focused image even when it already has keywords (server strips existing tags from suggestions).

## [4.4.2] - 2026-03-27

### Added
- **Image viewer**: **Image ID** in metadata is a clickable control (when **`onOpenImageById`** is wired) to focus that image in the gallery list.
- **Tests**: **`src/utils/mediaUrl.test.ts`** for **`toMediaUrl`** in browser mode and Electron (Windows drive and WSL-style **`/mnt/...`** paths).

### Fixed
- **`media://` on Windows**: **`toMediaUrl`** emits **`media:///...`** so drive letters remain in the URL pathname; **`electron/main`** **`parseMediaUrlToFilePath`** maps custom-protocol requests correctly (including Chromium’s **`media://D:/...`** host/path split and WSL paths).

### Changed
- **Preload `extractNefPreview`**: Explicit TypeScript typing for the unwrapped IPC result.

## [4.4.1] - 2026-03-27

### Removed
- **NEF LibRaw tier**: Dropped **`libraw-wasm`**, **`sharp`**, **`decodeRaw`**, and **`src/libraw-wasm.d.ts`**; previews use IPC / existing client-side extraction paths only.
- **Repo clutter**: Removed ad-hoc root scripts (**`compare_db*.py`**, **`check_orientation.js`**, **`fix_thumbnails.js`**, **`test_*.js`**, **`verify.js`**), **`build_exe.bat`**, and stray logs/reports/patches.

### Changed
- **`BackendJobInfo`**: Exported from **`src/electron.d.ts`** with **`input_path`** / **`log`**; **`RunsPage`** imports from **`electron.d`** and types log line splits.
- **Main process**: Removed unused **`parseMediaUrlToFilePath`** helper.
- **`AppContent`**: Dropped unused **`loadStackImagesRef`** destructure.

### Fixed
- **Preload `extractNefPreview`**: Unwraps the IPC **`Envelope`** like other invoke handlers.
- **ImageViewer**: Explicit EXIF field casts for stricter TypeScript.

## [4.4.0] - 2026-03-26

### Added
- **Database `api` engine**: **`ApiConnector`** runs gallery SQL against the Python backend over HTTP (see backend **`/api/db/query`**); configure **`database.engine`: `api`** and **`database.api`** (`url`, optional **`dialect`** / **`sqlDialect`** for Firebird vs Postgres-shaped queries).
- **`IDatabaseConnector`** / **`createDatabaseConnector`**: Unified Firebird, Postgres, and API paths in **`electron/db/provider.ts`**; **`electron/db.ts`** resolves SQL dialect for API mode from config.
- **Dependencies**: **`pg`** and **`@types/pg`** for the Postgres connector.
- **`electron/db/provider.test.ts`**: Vitest coverage for connector selection and **`?` → `$n`** translation for Postgres.
- **`docs/planning/db_abstraction_layer.md`**: Notes on the connector abstraction.

### Changed
- **Main process**: Shared **`findActiveWebuiPort`** for lock-file discovery; **Scoring** window title **Image Scoring**, no menu bar; **`nef:extract-preview`** uses **`wrapIpcHandler`** like other IPC handlers.
- **`electron/types.ts`** / **`src/electron.d.ts`**: **`DatabaseEngine`** includes **`api`**; **`ApiDatabaseConfig`** added.

## [4.3.0] - 2026-03-26

### Added
- **Scoring window** (**Tools** → **Scoring...**): Loads the backend React UI at **`/ui/runs`**. When sibling **`image-scoring-backend/static/app`** (or legacy **`image-scoring/static/app`**) exists, a local **Express** server serves the SPA and **proxies** `/api`, `/public`, `/source-image`, and **`/ws`** to the configured FastAPI base URL so the window still works if `:7860` only exposes API/WebSocket; otherwise falls back to opening the backend URL directly. Window icon uses backend **`static/favicon.ico`** when present.
- **`electron/scoringUiServer.ts`**: **`startScoringUiServer`**, **`resolveBackendUiStaticDir`**, dynamic proxy target via **`http-proxy-middleware`** (new dependency).
- **`--webui-shell=URL`**: Minimal Electron mode that opens a single **WebUI** window and **quits** when it closes (e.g. external launcher).

### Changed
- **Tools** menu: **Diagnostics** first, separator, then **Scoring...**; removed separate **Find Duplicates** and **Runs** entries (use gallery/viewer flows and the Scoring UI for runs).
- **Gallery grid**: Removed thumbnail context menu **Find similar images** and **`onFindSimilarImages`** prop.
- **Image viewer**: Removed **`SimilarSearchDrawer`** integration and **`initialSimilarSearchImageId`** prop; related opener wiring trimmed (**`AppContent`**, **`useImageOpener`**).

## [4.2.1] - 2026-03-25

### Fixed
- **Diagnostics**: Help → **Diagnostics** menu, **`system:get-diagnostics`** IPC, preload **`getDiagnostics`** / **`getProcessMemoryInfo`** / **`onOpenDiagnostics`**, **`ApiService.getBaseUrl`**, and browser **bridge** stubs so the modal reflects live DB/API status (wires up 4.2.0 **DiagnosticsModal**).
- **DuplicateFinder**: Pair previews use **`toMediaUrl`** instead of **`file://`** URLs.

## [4.2.0] - 2026-03-24

### Added
- **DiagnosticsModal**: New system diagnostics panel showing DB/API connectivity status, software versions (Electron, Node.js, Chrome, V8), host OS info, and main/renderer process memory usage.

## [4.1.0] - 2026-03-24

### Added
- **Browser mode**: Run the gallery without Electron — Express server **`server/index.ts`** exposes **`/gallery-api/*`** (DB, config, Python API proxy) and **`/media/*`** for thumbnails; **`npm run dev:browser`** starts server + Vite; **`npm run server`** / **`start:browser`** for standalone or production static.
- **`src/bridge`**: Lazy proxy over **`window.electron`** (Electron) or HTTP **`fetch`** (browser); renderer code uses **`bridge`** instead of **`window.electron`**.
- **Dependencies**: `express`, `@types/express`; **`electron/apiService`** uses **`globalThis.fetch`** when Electron **`net`** is unavailable.

### Changed
- **Vite**: Dev proxy for **`/gallery-api`** and **`/media`** to the browser-mode server (default port 3001).
- **`mediaUrl`**: **`toMediaUrl`** returns **`/media/...`** in browser mode, **`media://`** in Electron.
- **`config.json`**: Explicit **`database.engine`** / **`provider`** for Firebird; **`selection`** block removed (see Removed).

### Removed
- **`SelectionSettings`** component and its use from **Settings** modal.

### Fixed
- **Express 5** / **`path-to-regexp` v8**: Wildcard routes use named params (**`/backend/*path`**, **`/media/*filePath`**, SPA **`/*path`**) so the server starts and **`/gallery-api/ping`** works.

## [4.0.0] - 2026-03-21

### Added
- **Runs**: **`RunsPage`** / **`RunsConsole`** replace the old Processing screen — recent jobs (API polling), queue depth, create-run controls, and WebSocket-backed log buffer via **`useRunsStore`** (buffered worker/pipeline lines with clear/reset).

### Changed
- **Application menu**: **Processing** renamed to **Runs**; opens the Runs view.
- **`useFolders`**: Initial load shows loading only on first fetch; folder list uses DB rows directly (no merge with `getScopeTree` phase columns).
- **`buildFolderTree`**: Path-based parent linking when **`parent_id`** is missing or stale (normalized path keys, Windows drive roots).
- **`db:list-folders`**: Drops entries whose path is not a directory (async stat filter).

### Removed
- **Processing UI**: `ProcessingPage`, `ProcessingConsole`, `ProcessingControls`, `ProcessingPhaseCard`, and **`useProcessingStore`**.

### Breaking
- **Preload / IPC**: **`onOpenProcessing`** → **`onOpenRuns`**; main channel **`open-processing`** → **`open-runs`**. Renderer **`currentView`** union uses **`'runs'`** instead of **`'processing'`**. Update any code or tests that referenced the old names.

## [3.46.0] - 2026-03-21

### Added
- **`config.json` `paths`**: Thumbnail base directory, legacy thumbnail path remaps (`image-scoring` → `image-scoring-backend`), and `remap_legacy_image_scoring_thumbnails` flag.

### Changed
- **`config.json`**: Firebird database and client paths aligned with sibling `image-scoring-backend` layout (relative paths).
- **`.cursor/mcp.json`**: Some MCP servers disabled by default (SSE, Playwright, Chrome DevTools); Firebird MCP `disabledTools` list extended.
- **`.claude/settings.json`**: Claude Code allowlist and `additionalDirectories` updated for `imgscore-el-*` MCP tools and explicit gallery/backend project paths.

## [3.45.0] - 2026-03-21

### Added
- **GalleryThumbnail**: Grid tile component for web-safe formats via `media://`, RAW via embedded preview extraction (same strategy as ImageViewer), with LRU cache (`galleryRawPreviewCache`) and `rawPreviewLimiter` concurrency.
- **`imageFormats` / `mediaUrl`**: Helpers (`isWebSafe`, `isRaw`, `toMediaUrl`) including `media://local/...` for Windows drive letters so Chromium does not mangle hosts.
- **`.cursor/commands/release`**: Documented semver release workflow for this repo.

### Changed
- **`media://` handler** (`main.ts`): Strips `media://` and optional `local/` prefix; keeps absolute-path validation before `path.resolve`; thumbnail path fallbacks (repo rename, nested `thumbnails/<aa>/` layout).
- **`db.ts`**: Expanded image/path handling and thumbnail resolution aligned with backend path options.
- **Gallery / viewer / similar search**: Use the new thumbnail stack and utilities; minor IPC-related wiring.
- **Config & tooling**: `config.example.json` and `mcp-server` config for gallery/backend paths; `scripts/start_db.ps1` updates; workspace file renamed to `image-scoring-gallery.code-workspace`.
- **Docs & agent metadata**: Paths and naming aligned with `image-scoring-backend` / `image-scoring-gallery` sibling layout.

## [3.44.1] - 2026-03-20

### Fixed
- **`media://` Windows paths**: `toMediaUrl` now emits `media:///D:/...` (three slashes) so Chromium does not parse `D:` as the URL host (which produced `media://d/Projects/...` and broken file loads). The main-process handler checks `path.isAbsolute(filePath)` **before** `path.resolve()` so relative paths from bad parses are rejected instead of resolving under the app CWD.
- **`media://` thumbnails**: If the resolved file is missing, try the same path under `...\image-scoring\thumbnails\` (JPEGs not copied after renaming the repo to `image-scoring-backend`), then try nested `thumbnails\<aa>\<hash>.jpg` when the DB has a flat `thumbnails\<hash>.jpg` path.

## [3.44.0] - 2026-03-19

### Changed
- **MCP**: `.cursor/mcp.json` server naming and transport alignment with image-scoring workspace merge.
- **Docs**: `AGENTS.md`, Firebird MCP rule (`.cursor/rules/mcp-firebird.mdc`), image-scoring MCP skill copy.

### Fixed
- **Gallery thumbnails**: Grid and similar-search tiles no longer point `<img>` at `.NEF`/RAW files (browsers cannot decode them). Prefer `thumbnail_path` JPEGs; otherwise use the same embedded-JPEG extraction path as the viewer, with a small concurrency limit and LRU blob cache. **`media://` handler** now uses `pathToFileURL` for correct Windows `file:` URLs and allows absolute paths without the old `:` heuristic that blocked UNC locations.
- **Thumbnail paths from DB**: List/detail queries now load `thumbnail_path_win` and resolve **`thumbnail_path` for the renderer** (Windows prefers the native column, matching Python `get_thumb_win`). Default remap **`.../image-scoring/thumbnails/` → `.../image-scoring-backend/thumbnails/`** when the backend repo was renamed; **`paths.thumbnail_base_dir`** (absolute thumbnails root on your machine) joins repo-relative DB paths; **`paths.thumbnail_path_remap`** handles other prefixes. `config.json` / `config.example.json` include the usual layout.

## [3.43.0] - 2026-03-19

### Changed
- **apiService**: `getScopeTree` now passes `include_phase_status: false` by default.
- **db**: Added `stripConcatenatedAbsolutePath` to fix erroneously concatenated paths (e.g. `D:/repo/.../D:/Photos/...`) in folder creation and path normalization.
- **AppContent**: Header label shows "items (grouped)" instead of "stacks" when in stacks mode.

## [3.42.0] - 2026-03-18

### Changed
- **useDatabase**: Refactored hook with improved state handling.
- **ProcessingPage, ProcessingControls**: UI refinements.
- **FolderTree**: Component updates.
- **NotificationTray**: Minor improvements.
- **AppContent**: Cleanup.
- **apiService, preload**: API and IPC updates.
- **Tests**: useDatabase, useDataHooks, useImages, Logger, WebSocketService, apiClient test updates.

## [3.41.2] - 2026-03-17

### Fixed
- **ImageViewer**: Only update image state when target ID changes to avoid infinite re-render when parent passes new `allImages` reference each render.

## [3.41.1] - 2026-03-15

### Fixed
- **apiService**: Extended params type to support `boolean` in `request`, `get`, and `getImages` for API query parameters.

## [3.41.0] - 2026-03-15

### Added
- **Session log manager**: `electron/sessionLogManager.ts` with tests.

### Changed
- **apiService**: Extended with additional API methods.
- **apiTypes**: Expanded type definitions for backend contract.
- **validate-api-types**: Improved validation script.

## [3.40.0] - 2026-03-14

### Changed
- Version bump to 3.40.0.

## [3.39.0] - 2026-03-14

### Added
- **Job progress bar**: `JobProgressBar` component and `useJobProgressStore` for real-time pipeline job progress display.
- **API contract sync**: `scripts/sync-api-contract.mjs` and `api-contract/openapi.json` for generated API types.
- **Generated API types**: `electron/api.generated.ts` from OpenAPI schema for type-safe backend calls.

### Changed
- **apiService**: Extended with job progress and pipeline status methods.
- **MainLayout**: Integrated job progress bar into layout.
- **IPC**: Added `job:get-progress` handler for progress polling.

### Removed
- **apiClient.ts**: Replaced by apiService and generated types.

## [3.38.0] - 2026-03-13

### Added
- **apiUrlResolver**: Extracted backend URL resolution (config → lock file → default) for testability.
- **Vitest**: Test config and unit tests for apiUrlResolver, treeUtils, useKeyboardLayer, Logger, WebSocketService.

### Changed
- **apiService**: Uses apiUrlResolver for base URL; improved config handling.
- **useDatabase**: Refactored; electron.d.ts type updates.
- **Docs**: Embeddings feature docs updates.

## [3.37.0] - 2026-03-13

### Changed
- **Tag propagation feedback**: Replaced `alert()` with in-app notifications for tag propagation success and failure in ImageViewer.

### Fixed
- **ESLint**: Replaced `any` with `Record<string, unknown>` in main.ts exiftool metadata handling.
- **ESLint**: Added `image.id` to ImageViewer EXIF effect dependency array.
- **ESLint**: Added `release-builds-v2` to global ignores.

## [3.36.1] - 2026-03-13

### Removed
- **Gradio client**: Removed unused `gradioClient.ts` and `@gradio/client` dependency; integration uses REST API and WebSocket only.

### Fixed
- **ImageViewer EXIF loading**: Fixed race condition where Photography Stats could remain stuck in "Loading camera data..." when EXIF was available from the database; now clears `exifLoading` at effect start and in the early-return path.

## [3.36.0] - 2026-03-13

### Added
- **useKeyboardLayer hook**: Layered keyboard handling with priority (page, drawer, menu, modal) for correct Escape key behavior across context menus, viewer, and navigation.
- **ConfirmDialog**: Reusable shared component for confirmation dialogs with focus trap and Escape handling.
- **Design tokens**: Added `tokens.css` for consistent theming; new CSS modules for breadcrumbs, toggles, gallery grid, notification tray, filter panel.

### Changed
- **GalleryGrid**: Migrated inline styles to CSS modules; improved context menu keyboard handling via `useKeyboardLayer`.
- **NotificationTray**: Extracted styles to `NotificationTray.module.css`.
- **FilterPanel**: Extracted styles to `FilterPanel.module.css`; added `aria-label` for color label buttons.
- **AppContent**: Breadcrumbs and Stacks/Subfolders toggles now use shared CSS modules; added `aria-label`, `role="switch"`, `aria-checked` for accessibility.
- **ImageViewer**: Improved layout and styling.
- **FolderTree**: Minor refinements.
- **Export metadata**: ExifTool now uses `-overwrite_original` to avoid leaving backup files on export.

### Fixed
- **GalleryGrid remount**: Added `key` prop to force remount when switching between stacks/images mode or folder, preventing stale state.

## [3.35.1] - 2026-03-10

### Added
- **Database Schema Management**: `fix_thumbnails.js` now automatically checks for and adds the `ORIENTATION` column if missing.
- **Improved Scripts**: Added support for `DB_PATH` environment variable in maintenance scripts for better portability.

### Changed
- **Documentation**: Replaced local absolute paths with GitHub repository links for better portability and consistency.
- **Configuration**: Updated `config.example.json` with current best practices and Firebird path examples.
- **Linting**: Added `release-builds` to global ignores in `eslint.config.mjs`.
- **Roadmap**: Updated `docs/planning/01-roadmap-todo.md` with recent progress and prioritized embedding integration.

### Fixed
- **Thumbnail Rotation**: Enhanced `fix_thumbnails.js` to correctly apply EXIF orientation to generated thumbnails.

## [3.35.0] - 2026-03-10

### Added
- **Agent Coordination Documentation**: Formalized cross-project integration protocols between frontend and backend in [AGENT_COORDINATION.md](https://github.com/synthet/image-scoring-backend/blob/main/docs/technical/AGENT_COORDINATION.md).
- **Cross-Project Linking**: Linked agent coordination guide in `AGENTS.md` and `docs/README.md`.

## [3.34.0] - 2026-03-10

### Added
- **Gradio Client Integration**: Added `src/services/gradioClient.ts` for AI model api interfacing.
- **MCP Server Tools**: Added specific tool actions to `mcp-server/`.
- **Documentation**: Added `CLAUDE.md`.

### Changed
- Refactored `electron/apiService.ts` and `electron/db.ts`.
- Updated app icons for better visual consistency.

## [3.33.1] - 2026-03-09

### Fixed
- **Stacks keyword/label filter**: Keyword and color label filters now correctly apply to stacked images via `EXISTS` subqueries, so only stacks containing matching images are shown.
- **node-firebird crash**: Patched `node-firebird@1.1.9` to guard against `TypeError: Cannot set properties of undefined (setting 'lazy_count')` when the callback queue drains before all socket data is processed.

### Added
- **Postinstall patch script**: `scripts/patch-node-firebird.js` automatically re-applies the node-firebird crash fix after `npm install`.

## [3.33.0] - 2026-03-09

### Changed
- **Documentation structure**: Finalized docs hierarchy with `architecture`, `features`, `guides`, `planning`, and `reports`; removed legacy `docs/project` and `docs/technical` layouts.

## [3.32.0] - 2026-03-08

### Added
- **Documentation Overhaul**: Completely restructured the `docs/` directory into a logical hierarchy (`architecture`, `features`, `guides`, `project`) for better maintainability.
- **Centralized Indexing**: Created a new structured documentation index in `docs/README.md` and updated the root `README.md`.

### Changed
- **Roadmap Actualization**: Updated `docs/project/TODO.md` to reflect recently completed system hardening, including Database Connection Pooling, IPC Response Envelopes, and Secure Media Protocol.
- **Embedding Documentation Consolidation**: Grouped specialized embedding application documents into a dedicated `docs/technical/features/embeddings/` subdirectory.

## [3.31.0] - 2026-03-07

### Added
- **ApiService**: Centralized REST API client (`electron/apiService.ts`) for the Python backend (FastAPI at :7860), wrapping all HTTP calls with typed methods.
- **apiTypes.ts**: TypeScript interfaces mirroring the FastAPI Pydantic models for health, scoring, tagging, clustering, similar search, and pipeline operations.

### Changed
- **Main process**: Refactored IPC handlers to use `ApiService` instead of inline `net.fetch()` calls for backend API operations.
- **Preload**: Exposes API-related IPC handlers and type definitions to the renderer via `electron.d.ts`.
- **ImageViewer**: Refactored and improved component structure.

## [3.30.0] - 2026-03-07

### Added
- **Image Import Capability**: Added a "Import folder" option to the File menu, allowing users to scan local directories and add images to the database.
- **Import Progress UI**: New `ImportModal` component with real-time feedback, showing file counts, current progress, and detailed error reporting.
- **Deduplication on Import**: Automatic extraction of unique image identifiers (UUIDs) from EXIF metadata during import to prevent duplicate entries.
- **Enhanced Database API**: Added robust folder creation and image insertion methods to the database service with path normalization.

### Changed
- **Application Menu**: Reorganized the main menu to include an "Import" option under File and moved "Find Duplicates" to a new "Tools" menu.

### Fixed
- **Path Consistency**: Improved handling of WSL-to-Windows path conversions and normalization for stored file paths.

## [3.29.1] - 2026-03-07

### Added
- **Recursive Folder Scan**: Added a "Subfolders" toggle to the gallery header, allowing users to include images from all nested subdirectories in the current view.
- **Support Scripts**: Added `scripts/extract_preview.js` and `scripts/remove_duplicates.js` for enhanced metadata extraction and duplicate image management.

### Fixed
- **Tree View Blocking**: Implemented interaction blocking for the folder tree during initial image grid loading to prevent race conditions and improve UI stability.
- **Stacks and Subfolders Interaction**: Fixed an issue where clicking a stack would display subfolders instead of the stack images when the "Subfolders" mode was active.
- **Image List Loading Spinner**: Implemented a centered loading spinner and screen dimming overlay for initial grid load states, and a subtle corner badge for subsequent loads or pagination.



## [3.29.0] - 2026-03-07

### Added
- **Manual Keyword Fetching**: Added a `fetch` function to the `useKeywords` hook to allow manual triggering of keyword data retrieval.

### Changed
- **UI Layout**: Moved the "Subfolders" toggle from the main gallery header into the left sidebar, styling it as a consistent "ON/OFF" switch alongside the "Stacks" control.
- **Settings UI**: Renamed "Configurations" tab to "Settings" for better clarity and consistency across the application.
- **UI Refinement**: Cleaned up `AppContent.tsx` by removing obsolete tab modules and streamlining component registration.
- **Type Safety**: Improved TypeScript definitions for IPC handlers and database types to ensure more robust inter-process communication.

## [3.28.0] - 2026-03-05

### Added
- **Visual Search**: Added "More Like This" feature to find visually similar images from the image viewer or duplicates finder.
- **EXIF Metadata Display**: Enhanced the image viewer info panel to display UUID, ISO, Shutter Speed, and Aperture.
- **Similar Search Drawer**: Added a new sliding drawer for managing visually similar search results.

## [3.27.0] - 2026-03-05

### Added
- **Duplicates UI**: Initial implementation of the `Duplicates` component for managing visually similar images.
- **Settings UI**: New `Settings` component for application-wide configuration.
- **UUID Management**: Added `scripts/add_uuids.js` and `scripts/sync_backup_uuids.js` for robust image tracking using unique identifiers.
- **Type Safety**: New `electron/types.ts` and refined TypeScript definitions across the codebase to reduce `any` usage.

### Changed
- **Code Quality**: Significant linting audit and refactoring of `src/components`, `src/hooks`, and `src/services` to meet strict ESLint rules.
- **NEF extraction**: Improved `nefViewer.ts` and `libraw-wasm` integration for better raw image handling.

### Fixed
- **API and WebSocket**: Robust error handling in `WebSocketService.ts`.
- **Tree Navigation**: Fixed edge cases in `treeUtils.ts` for large folder structures.

## [3.25.0] - 2026-03-03

### Added
- **Error Boundary**: Added a global `ErrorBoundary` component to catch and display rendering errors gracefully in the UI.
- **Frontend Refactoring**: Extracted core gallery and sidebar logic from `App.tsx` into a new `AppContent` component for better maintainability and state isolation.
- **Developer Documentation**: Added `CODE_DESIGN_REVIEW.md` and Gradio integration documentation to `docs/technical/`.

### Changed
- **Path Handling**: Improved path sanitization and WSL-to-Windows conversion in the `media://` protocol handler to prevent traversal attacks and handle native Windows paths more robustly.

### Fixed
- **IPC Race Condition**: Resolved an application hang during startup by ensuring all IPC handlers are registered before the Electron window is created.
- **DB Connection Stability**: Improved reliability of the initial database connection check and event listener setup.

## [3.24.1] - 2026-02-27

### Fixed
- Fixed an issue where the Stacks view would fail to display correctly by correcting the `rebuildStackCache` SQL query.
- Fixed stack cache rebuild logic to properly queue overlapping rebuild requests and UI to refresh upon completion.
- Fixed keyword data retrieval and updating in the database bounds (added missing CAST and allowed field).

## [3.24.0] - 2026-02-26

### Added
- **Image export from viewer**: Export the currently displayed preview image to disk via the `File → Export` menu in the Electron shell.

### Changed
- Keywords display and editing in the image viewer now support inline chips with add/remove behavior while keeping the `keywords` field in sync with saved metadata.

## [3.23.0] - 2026-02-26

### Added
- **Folder deletion**: Remove empty folders from the database via delete button in the folder tree (database records only; files on disk are not removed).
- **MCP Firebird integration**: Added `.cursor/rules/mcp-firebird.mdc` rule and MCP config for database diagnostics.
- **mcp-server**: New MCP server package for Firebird tooling.

### Changed
- Database queries now exclude thumbnail paths from `file_paths` when resolving `win_path`.
- `getFolders` now includes `image_count` per folder for tree display.
- Added `win_path` fallback when missing (construct from `file_path` on Windows).
- Test environment detection: automatically switches to `SCORING_HISTORY_TEST.FDB` when `NODE_ENV=test` or `VITEST`.

### Fixed
- Discard invalid `win_path` values when extension mismatches `file_name` (bad data in `file_paths`).

## [3.22.0] - 2026-02-19

### Added
- **DB Connection Status**: Added a real-time database connection status indicator (Connected/Disconnected) to the folders sidebar.
- **Image Deletion**: Implemented functionality to delete image records from the database directly from within the `ImageViewer`.
- Added `firebird` path configuration to `config.json` for flexible deployment.

## [3.21.0] - 2026-02-15

### Added
- **WebSocket integration**: Implemented `WebSocketService` to handle real-time event broadcasting from the Python scoring pipeline.
- **Notification System**: Added `NotificationTray` component and `useNotificationStore` for displaying system-wide alerts (success, info, warning, error).
- **Real-time Event Handling**: Added listeners in `App.tsx` for `stack_created`, `folder_discovered`, `job_started`, and `job_completed`.
- **IPC Enhancement**: Added `system:get-api-config` handler for dynamic API port discovery via lock files.

### Changed
- Improved path conversion for WSL-to-Windows paths in `electron/main.ts`.
- Refactored `App.tsx` to handle dynamic stack cache rebuilding on external events.

## [3.20.0] - 2026-02-15

### Added
- **New Skills**: Added `serena-integration` (for Serena MCP usage) and `scoring-pipeline` (core architecture docs) to `.agent/skills/`.
- **New Workflow**: Added `consult_serena` workflow for structured agent interactions.

### Removed
- Removed deprecated `agent-mailbox` skill and related workflows (`check_agent_mailbox`, `send_agent_mailbox`) to simplify agent tooling.

### Changed
- Refactored `src/App.tsx` and `electron/main.ts` to support improved agent integration and clean up unused code.

## [3.19.0] - 2026-02-14

### Changed
- Unified Agent Protocol: Standardized agent IDs to `electron-gallery.agent` and `image-scoring.agent` for consistent inter-project communication.
- Updated `electron-image-scoring` skills and workflows to use the new protocol.
- Simplified `send_agent_mailbox` workflow to be non-interactive.

## [3.18.0] - 2026-02-14

### Added
- **Stacks mode** for the gallery: toggle between individual images and grouped stacks via a sidebar switch.
- Stack cards with visual stacked-layer effect, image count badge, and representative thumbnail.
- Click a stack to drill into its images; "Back to Stacks" button and Escape key to navigate out.
- `stack_cache` table in Firebird for pre-computed MIN/MAX score aggregates per stack, with automatic rebuild on first use.
- 4 new IPC endpoints: `getStacks`, `getImagesByStack`, `getStackCount`, `rebuildStackCache`.
- `useStacks` React hook for paginated stack loading with filter/sort support.
- Non-stacked images displayed as single-item entries alongside stacks.

### Changed
- Refactored `GalleryGrid` to support dual display modes (images vs. stacks) with shared score display and label color helpers.
- Image viewer now operates on the correct image list (stack images when inside a stack, all images otherwise).

### Added (Developer Tooling)
- `.agent/skills/` directory with Antigravity skill definitions for electron-dev, firebird-db, gallery-ui, git-changelog, image-scoring-mcp, agent-mailbox, and moltbook.

## [3.17.0] - 2026-02-12

### Added
- New scoring model support: SPAQ, AVA, and LIQE integration in the database and viewer.
- Percentage-based score display in the gallery view for better interpretability.
- Dynamic metadata display in gallery items, automatically switching based on selected sort criteria (Date, ID, or specific quality scores).
- Support for sorting and filtering by the new scoring models (SPAQ, AVA, LIQE).

### Changed
- Refactored database queries to include new scoring columns in results.
- Updated Gallery UI to support dynamic metadata overlays.

### Fixed
- Improved git documentation and configuration for better agent integration.


### Added
- In-viewer editing of image metadata: title, description, rating, and color label directly from the image viewer.
- Delete image from database via the image viewer (database record only; file on disk is not removed).
- Edit mode toggle with Save/Cancel controls and inline form fields for title, description, rating dropdown (0–5), and label color picker.

## [3.15.0] - 2026-02-09

### Added
- Configurable database connection parameters (host, port, user, password) in `config.json` for flexible deployment.
