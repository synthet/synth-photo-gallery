---
type: "Spec"
title: "GPUI read-only viewer spike"
description: "Read-only native photo viewer on GPUI and gallery-core, measured against Electron for a go/no-go."
resource: "docs/specs/gpui-viewer-spike/spec.md"
tags: ["gpui-viewer-spike", "gallery-docs", "specs"]
timestamp: 2026-12-16T00:00:00Z
---

# GPUI read-only viewer spike

Build a small read-only photo viewer on GPUI and the existing `gallery-core` crate, measure it against Electron, and decide whether to go further.

## Problem

The Tauri spike (#270) showed that the gallery's main-process logic works in Rust, but Tauri gave no memory or speed gain because it still renders through Chromium. This spike tests whether GPUI does.

## Users

The gallery owner, who browses and culls folders of up to about 5,000 images on Windows.

## Deliverable

A read-only viewer in `native/`: folder list, virtual thumbnail grid and full-size viewer on the real database, plus a report with a go/no-go. Electron stays the main app.

## Acceptance criteria

- **AC-1.** WHEN `cargo test` runs in `native/`, THEN all `gallery-core` tests pass, including cases for the `synth-photo-engine` thumbnail folder that match the Electron tests.
- **AC-2.** WHEN `config.json` or `environment.json` exists but does not parse, THEN the app logs a warning with the file name and no file content.
- **AC-3.** WHEN `npm run build` packages Electron, THEN `native/` is not in the output.
- **AC-4.** WHEN the viewer connects, THEN its database session is read-only, and a test shows that a write is refused.
- **AC-5.** WHEN the viewer starts, THEN the folder list appears without blocking the window, and a database failure shows a message instead of a crash.
- **AC-6.** WHEN a folder is selected, THEN its images appear in a virtual grid that loads further pages on scroll, to the end of a 4,894-image folder.
- **AC-7.** WHEN the grid scrolls through a whole folder, THEN the thumbnail cache stays within its set limit and evicted images are released from the GPU.
- **AC-8.** WHEN an image is opened, THEN it shows at full size with zoom, pan and next/previous keys, and NEF files show their embedded preview.
- **AC-9.** WHEN an image has EXIF orientation 1 to 8, THEN it displays upright, with a regression test for each value.
- **AC-10.** WHEN the benchmark runs, THEN it records query time, time to first thumbnails, idle memory, memory after about 1,000 cards, scroll frame times and full-size open time for GPUI and the current Electron build on the same folder.
- **AC-11.** WHEN the spike ends, THEN a report gives the results and a go/no-go against the go rule in this spec.

## Go rule

Go if both hold:

- 95% of scroll frames take 16.7 ms or less.
- Private memory after about 1,000 cards is at most half of Electron's, measured again on the same folder. The November figure was 634 MB.

## Not included

Database writes, import, backup, sync, export, settings, filters beyond folder and sort, masks and heatmaps, browser mode, an installer, macOS and Linux.

## Related

- [Tasks](tasks.md)
- [Windows native viewer](../../features/planned/01-windows-native-viewer.md): an earlier C++/Win32 and SQLite plan. This spike does not build on it.

## Constraints

- Schema and field names follow [CANONICAL_SOURCES.md](../../CANONICAL_SOURCES.md). The SQL mirrors `electron/db.ts`.
- This repository is public: no local config, measurement logs or personal paths in commits.
- The first page query took about 2.3 s in November in both shells. GPUI does not change that, so query time and render time are reported separately.

## Risks

- `gpui-kit` 1.0.0 was released on 2026-12-14 and GPUI is pre-1.0. Versions are pinned exactly; upgrades are separate tickets.
- Rust build folders are large. Worktrees should share one `CARGO_TARGET_DIR`.
