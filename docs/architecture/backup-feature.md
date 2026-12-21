---
type: "Architecture"
title: "Backup feature specification (Gallery)"
description: "Canonical specification for the Backup feature in image-scoring-gallery (Electron main process, DB layer, preload, BackupModal). File references are repo-relative."
resource: "docs/architecture/backup-feature.md"
tags: ["architecture", "gallery-docs"]
timestamp: 2026-12-18T01:30:00Z
---

# Backup feature specification (Gallery)

Canonical specification for the **Backup** feature in **image-scoring-gallery** (Electron main process, DB layer, preload, `BackupModal`). File references are repo-relative.

> **Planned changes:** destination collision and sidecar safety gaps are tracked in [backup copy identity](../features/planned/backup-copy-identity.md); a picks-only scoped run in [archive picks](../features/planned/archive-picks.md).

## Overview

Backup exports high-quality originals from the indexed gallery database to a user-chosen folder (often an external drive). It applies **score filtering**, **stack pre-filter**, **embedding similarity dedup** with **MMR multi-keep** per cluster, optional **cross-day dedup**, and **MMR-aware disk budgeting**. Selection runs **entirely locally in Electron** — it is the single source of truth (the former backend `/api/backup/plan` endpoint was removed to avoid two implementations drifting).

**Default behavior is additive:** existing files on the destination are kept unless **`pruneStaleFiles`** or **`pruneDroppedForSpace`** are explicitly enabled in config.

```mermaid
flowchart LR
  query[query_scored_images]
  dedup[local_dedup_by_day]
  layout[plan_camera_lens_paths]
  space[selectPlanProportional_MMR]
  copy[copy_and_manifest]
  query --> dedup
  dedup --> layout
  layout --> space --> copy
```

---

## Configuration (`config.json` → `backup` section)

| Key | Default | Description |
|-----|---------|-------------|
| `minScore` | `0.5` | Minimum `score_general` (0–1) for candidates |
| `diversityLambda` | `0.7` | MMR balance (1 = score only, 0 = diversity only) |
| `maxPerCluster` | `2` | Max keepers per similarity cluster when disk allows |
| `crossDayDedup` | `false` | Dedup across days within camera+lens+week buckets |
| `pairBatchSize` | `500` | Max IDs per pgvector pair-query batch |
| `pruneStaleFiles` | **`false`** | When true, delete destination files no longer in the current plan (mirror mode) |
| `pruneDroppedForSpace` | **`false`** | When true, delete destination copies dropped for insufficient disk space |
| `reserveFraction` | `0.02` | **Keep-free buffer:** fraction of destination capacity (clamped 0–0.5) left free. New copies are budgeted from `free − capacity × reserveFraction`, further capped by `capacity − manifestBytes`. Items fully on the destination (image + XMP) never consume the budget; partially present ones can be dropped for space (and deleted only if `pruneDroppedForSpace` is on). No buffer when capacity is unknown. |
| `includeCurated` | **`true`** | Include curated picks below `minScore`; exempt picks from near-dupe trim |
| `rotateLowScores` | **`false`** | Opt-in: evict lower-scoring residents to admit higher-scoring drops |
| `rotateScoreMargin` | `0.05` | Incoming must beat resident score by this margin to rotate |
| `distributionEnabled` | **`true`** | Master switch for multi-drive fleet distribution; already a no-op unless the destination manifest declares `fleetSize > 1` |
| `mirrorTopN` | `2` | Fleet drives: how many of each burst's best photos go to every drive |
| `replaceChanged` | **`false`** | Standalone drives only: replace an existing copy whose size differs from the library file. Off, the existing copy is kept and counted in `changedKept` |

Parsed by [`electron/backupConfig.ts`](../../electron/backupConfig.ts). `maxPerCluster` is scaled down when destination free space is tight (`effectiveMaxPerCluster`).

Use **`minScore: 0.7`** for a curated export; **`0` or `0.5`** for broader archives.

---

## Pipeline (`backup:run` in `electron/ipc/registerBackupHandlers.ts`)

1. Load `manifest.json` (or start empty if there is none; a damaged file stops the run).
2. **Scan destination** and **reconcile** (drop phantoms, adopt orphans as `id: 0`); skip-copy uses disk size match.
3. Query **`getAllScoredImagesForBackup(minScore, { includeCurated })`** — includes `capture_date`, `stack_id`, `is_pick`.
4. Estimate disk pressure (sampled mean source size + present-candidate adjustment) → dynamic similarity threshold + effective `maxPerCluster`.
5. **Selection** — [`deduplicateByDateGroups`](../../electron/backupSelection.ts): stack pre-filter (top `max(2, maxPerCluster)` per real stack; **picks never trimmed**); batched pair queries; BFS clusters; MMR multi-keep with **pick exemption**; optional `applyCrossDayDedup` (ISO week buckets).
6. Batch **`getImageDetailsBatch`** + **`getEmbeddingsBatch`** for layout and space MMR.
7. Plan paths `camera/lens/year/date/basename`; skip unresolved `_unknown_camera` / `_unknown_lens`.
8. **`syncStaleBackupEntries`** — remove manifest rows not in the current plan; **unlink files only when `pruneStaleFiles: true`**. Prebuild entries (`id: 0`) are never unlinked unless the user confirms a mass delete. Then prune empty dirs left by deletes.
9. **`selectPlanProportional`** with `reserveFraction` + `diversityLambda`. Optional **`rotateLowScores`** may evict residents (never `id: 0`) for higher-scoring drops after confirmation gates.
10. Copy files + XMP sidecars, each checked by content (see [Content check of new copies](#content-check-of-new-copies)); **checkpoint manifest every 250 copies** (+ `finally`); write atomically (temp + `fsync` + `.bak` only on first write of the run).

> **Selection note:** curated picks (`is_pick`) bypass the score floor when `includeCurated` is true and are never dropped by stack/cluster near-dupe selection in favor of a higher-scoring non-pick.

## Stale cleanup and prebuild manifests

| Mode | Manifest rows not in plan | Files on disk |
|------|----------------------------|---------------|
| Default (`pruneStaleFiles: false`) | Removed from manifest | **Kept** |
| Mirror (`pruneStaleFiles: true`) | Removed | Unlinked if in plan exclusion |
| Prebuild (`id: 0`) + mirror, no confirm | Removed | **Kept** (protected) |
| Prebuild + mirror + user confirm | Removed | Unlinked |

[`scripts/prebuild-backup-manifest.mjs`](../../scripts/prebuild-backup-manifest.mjs) creates manifests with `id: 0`. Running a scored backup after prebuild is safe with default config (additive).

Mass delete confirmation is required when **either** stale file deletes **or** space-dropped on-disk deletes exceed **100** files or **10%** of the manifest (`requiresStaleDeleteConfirmation`). The pre-flight (`BackupPreviewInfo`) reports both `wouldDeleteFiles` and `wouldDeleteDroppedForSpace`.

> **Selection note:** images with `stack_id = NULL` are distinct photos the culling phase did not group; the per-date stack pre-filter keeps each as its own singleton and never trims them against one another (only real shared `stack_id` groups are capped, at `max(2, maxPerCluster)`).

Audit tool: [`scripts/audit-backup-manifest-diff.mjs`](../../scripts/audit-backup-manifest-diff.mjs).

---

## Deduplication

### Grouping

**`backupDateKey(img)`** in [`electron/backupSelection.ts`](../../electron/backupSelection.ts): prefer DB **`capture_date`** (`YYYY-MM-DD`); fallback first ISO date in path; else `unknown`.

### Similarity

- Dynamic threshold **0.80–0.99** from disk fill ratio + burst density (`stack_id` ratio).
- **`getSimilarPairsInGroup`** — pgvector cosine pairs; failures surface in **`BackupResult.warnings`**.
- Large date groups: **batched** pair queries + cross-batch merge.
- Per cluster: keep **1–maxPerCluster** images via **MMR** when `maxPerCluster > 1`.

---

## IPC

| Channel | Payload |
|---------|---------|
| `backup:preview` | `targetPath` → `BackupPreviewInfo` (pre-flight counts). A numbered drive reports scan progress on `backup:progress`; a failure is returned as an error |
| `backup:run` | `{ targetPath, confirmMassDelete? }` |
| `backup:progress` | `BackupProgress` |
| `backup:check-target` | manifest summary (incl. declared `driveOrdinal` / `fleetSize`) |
| `backup:set-fleet-identity` | `(targetPath, driveOrdinal, fleetSize, options?)` → `FleetIdentity` |

**`BackupPreviewInfo`:** `minScore`, `candidateCount`, `plannedCount`, `plannedComputed`, `manifestCount`, `wouldDeleteFiles`, `wouldDeleteDroppedForSpace`, `requiresConfirm`, etc. With additive defaults the pre-flight uses a **fast path** (`plannedComputed: false`) that only counts candidates; the exact plan is computed at run time. The full plan is built in preview only when a prune flag is enabled (for accurate delete counts).

**`BackupResult`:** `copied`, `skipped`, `deduplicated`, `errors`, `staleRemoved`, `manifestPruned`, `prebuildProtected`, `droppedForSpace`, optional **`warnings`**, optional **`distribution`** (see [Distributed multi-drive backup](#distributed-multi-drive-backup-fleet)).

---

## Key modules

| File | Role |
|------|------|
| `electron/backupConfig.ts` | Config parsing + confirmation thresholds |
| `electron/backupPipeline.ts` | Shared plan build for preview/run |
| `electron/backupSelection.ts` | Grouping, stack filter, batched dedup, cross-day |
| `electron/backupDiversity.ts` | MMR selection |
| `electron/backupDistribution.ts` | Fleet identity, shard assignment, placement tiers |
| `electron/backupFleetPlan.ts` | Fleet ranking, placement and room-making plan (pure) |
| `electron/backupManifest.ts` | Manifest version, fast destination scan for fleet drives |
| `electron/backupFleetRun.ts` | Carries out a fleet plan: remove, copy, record |
| `electron/backupSpace.ts` | Disk budget, stale manifest sync, optional file prune |
| `electron/db.ts` | Queries, embeddings batch |
| `electron/lensFolderName.ts` | Canonical lens folder segment (`…mm`; Nikon quad parsing) |
| `src/components/Backup/BackupModal.tsx` | UI + pre-flight + mass-delete confirm |

---

---

## Distributed multi-drive backup (fleet)

When several drives back up one library and none of them is large enough on its own, running the
same selection on each drive makes all of them converge on the same subset — three 500-image drives
store 500 distinct photos, not 1500. Fleet distribution splits the burst frames between drives while
keeping the important shots everywhere.

### Declaring the fleet

Each drive carries its own position in its `manifest.json` at the destination root:

```json
{ "updatedAt": "…", "driveOrdinal": 2, "fleetSize": 3, "images": [ … ] }
```

The drive is self-describing — plug it into another machine and it still knows it is drive 2 of 3.
Set it from **BackupModal** ("Drive _n_ of _N_" → Save), which calls
**`backup:set-fleet-identity`**; hand-editing is impractical because the manifest is compact
single-line JSON with tens of thousands of rows. `fleetSize: 1` removes both fields and returns the
drive to standalone selection, as does `backup.distributionEnabled: false` in `config.json`.

Anything missing, malformed, or out of range degrades to standalone rather than guessing: a drive
that has not been told its position must keep behaving like a full backup, never silently claim
drive 1's slice.

### Per-drive settings

Stored in the same `manifest.json` and edited in **BackupModal**:

| Field | Meaning |
|-------|---------|
| `mirrorOnly` | Keeps only the top photos of each burst and takes no slice. Works without a drive number, e.g. for a network copy |
| `archiveRejected` | This drive also keeps rejected photos (`pick_status = -1`, or a Red label with no pick status) |
| `capacityLimitBytes` | Upper bound on photo bytes here; files that match no library photo count towards it |

### Manifest version 2

A fleet run writes `version: 2`. It adds what a later run needs to plan from file names alone:

| Field | Meaning |
|-------|---------|
| `version` | `2`; absent means version 1. A newer version than the app knows is refused |
| `lastFullScanAt` | When every file on the drive was last measured |
| `images[].xmpSize` | Size of the sidecar on the drive, `0` when there is none |
| `images[].xmpMtime` | Modification time (ms) of the sidecar that was copied |

Preview and run list the names on the drive, take sizes from the manifest, and measure only files the
manifest does not know. Every file is measured when the manifest is version 1, when
`lastFullScanAt` is over 30 days old, or after a run that did not finish. In between, a photo damaged or
replaced on the drive under the same name is not noticed, so the run compares a photo's real size with the
manifest right before removing it. A file that is listed but cannot be read is tried twice; then the preview or
run stops with an error naming it, before anything on the drive changes.

A sidecar is copied again when its size differs or when the library's is more than 2 s newer. Rating and
label edits often keep the size.

The preview saves the plan as `backup-plans/<folder>-drive-<n>-of-<N>.csv` in the app's data folder: one line per
photo with the action (`add`, `delete`, `update xmp`, `skip`) and the reason.

### Placement tiers

A fleet drive uses its own planner, [`electron/backupFleetPlan.ts`](../../electron/backupFleetPlan.ts).
Every library photo is ranked inside its stack by score (ties by `id`); rejected photos are left out of
the ranking. There is no score floor and no similarity dedup.

| Tier | Contents | Behavior |
|------|----------|----------|
| `mirror` | the top `backup.mirrorTopN` (default 2) of each burst, and every unstacked photo | copied to **every** drive, P1 before P2 |
| `shard` | later ranks dealt to this drive | this drive's exclusive slice |
| `archive` | rejected photos | only on a drive with `archiveRejected` |
| `offshard` | later ranks dealt to another drive | leftover space only |
| `excluded` | everything else | not copied |

```
shard(item) = (rank - mirrorTopN + fnv1a32(groupKey)) % fleetSize
drive d (1-based) owns items where shard === d - 1
```

- `groupKey` is `cluster:<lowest member id>`, so every drive computes the same deal without
  coordination. The hash varies the starting drive per burst, which keeps the slices even.
- Placement never depends on free space, so a full drive keeps the same split as an empty one.
- If two photos map to one destination name, the one filed under that name in the library keeps it and
  the other gets an ` (id<N>)` suffix.

### Making room

New copies fit within `free − capacity × reserveFraction`, and within `capacityLimitBytes` when set. A
drive already inside its buffer swaps photos one for one; nothing is removed just to refill the buffer.
Sizes are rounded up to the volume's block size, which matters for sidecars on large-block exFAT.

When a `mirror`, `shard` or `archive` photo does not fit, the plan removes photos of a strictly less
important tier, least important first, and only as many as that copy needs. It never removes a photo that
matches no library photo, or whose size differs from the library file. The run checks that each library
original is still readable and unchanged right before removing its copy. Any removal needs the
confirmation in **BackupModal**.

Other drives are not consulted, so a run can remove a photo before its owning drive has copied it. Run the
drives that take a slice before the one that holds the most backfill.

### Reporting

The preview builds the full plan and returns it as `BackupPreviewInfo.fleetPlan` (copies, removals, kept,
no room). `BackupResult` reports `rotatedOut` (removed to make room), `changedKept` and
`distribution`.

---

## Content check of new copies

Both the standalone run and a numbered-drive run copy each photo and each XMP sidecar with
[`copyFileVerified`](../../electron/atomicCopy.ts): the file is copied to `<name>.part`, then the original
and the `.part` are both read and their SHA-256 compared. Only a match is renamed to its final name and
given a manifest row, which records the hash as `images[].sha256`.

- **A mismatch** is copied once more from the original. A second mismatch is an error naming the file; the
  photo gets no manifest row and nothing is left on the drive. In a numbered-drive run it counts toward the
  stop after 20 failures in a row.
- **A sidecar** that doesn't match is reported as a warning; the photo is kept.
- **A failed or interrupted check** leaves no `.part`, and a `.part` is never treated as a finished copy.

What it does not cover:

- The copy is read back through the Windows file cache, so the check catches damage on the way to the drive
  (memory, USB cable, driver), not a write the drive loses after accepting it.
- Photos already on a drive are not re-read: **Verify destination** still compares paths only, and a photo
  found on the drive at the right size is trusted as before. Re-checking those is a separate feature.
- Import and export copies are not checked.
- `images[].sha256` is a hash of the file's bytes. The library's `image_hash` (`images[].hash`) is not
  confirmed to be one, so the two are never compared.

---

## Lens folder naming

Backup and Sync layout uses **`camera / lens / year / date / filename`**. The **lens** segment is a short focal-length token:

| EXIF `lens_model` example | Folder segment |
|---------------------------|----------------|
| `NIKKOR 35mm f/1.8` | `35mm` |
| `28-105mm f/3.5-4.5` | `28-105mm` |
| `35 35 1.8 1.8` (Nikon D-era numeric quad) | `35mm` |
| `28 105 3.5 4.5` | `28-105mm` |

Parsed by [`electron/lensFolderName.ts`](../../electron/lensFolderName.ts) (`normalizeLensFolderName`). Python parity: [`modules/lens_folder_name.py`](https://github.com/synthet/image-scoring-pipeline/blob/main/modules/lens_folder_name.py).

Aperture is **not** part of the folder name — two 50mm primes (`f/1.4` and `f/1.8`) both use `50mm`.

**Legacy trees** with duplicate numeric folders (e.g. `D90/35 35 1.8 1.8/` alongside `D90/35mm/`): merge with sibling backend script (dry-run first):

```bash
python scripts/maintenance/merge_numeric_lens_folders.py --root "H:/Photos" --dry-run
```

Rewrites `manifest.json` `relPath` prefixes when a manifest is present at the backup root.

---

## Tests

- `electron/backupConfig.test.ts`
- `electron/backupSelection.test.ts`
- `electron/backupDiversity.test.ts`
- `electron/backupSpace.test.ts` (includes prune safety regression tests)
