---
type: "Tasks"
title: "GPUI read-only viewer spike: tasks"
description: "Task table imported into agent-flow; the tracker owns status."
resource: "docs/specs/gpui-viewer-spike/tasks.md"
tags: ["gpui-viewer-spike", "gallery-docs", "specs"]
timestamp: 2026-12-16T00:00:00Z
---

# GPUI read-only viewer spike: tasks

Five tasks that take the [spec](spec.md) from the existing Rust crate to a go/no-go report. Status lives in agent-flow, not here. The order is a straight line because T-2 to T-4 change the same window code.

| ID | Task | Owner role | Files | Depends on | ACs | Verification |
|---|---|---|---|---|---|---|
| T-1 | Bring gallery-core into native/ and catch it up with the folder rename | implementer | `native/Cargo.toml`, `native/rust-toolchain.toml`, `native/crates/gallery-core/`, `package.json`, `.gitignore`, `.github/workflows/native.yml`, `docs/specs/gpui-viewer-spike/` | - | AC-1, AC-2, AC-3 | `cargo test`, `cargo clippy -- -D warnings`, `npm run build` |
| T-2 | Open a GPUI window with the folder list, a tokio bridge and a read-only database session | implementer | `native/crates/gallery-gpui/`, `native/crates/gallery-core/src/db.rs` | T-1 | AC-4, AC-5 | `cargo test`, start the app |
| T-3 | Add the virtual thumbnail grid with paging and a bounded image cache | implementer | `native/crates/gallery-gpui/src/grid.rs`, `native/crates/gallery-gpui/src/thumbs.rs`, `native/crates/gallery-gpui/src/model.rs` | T-2 | AC-6, AC-7 | `cargo test`, scroll the largest folder |
| T-4 | Add the full-size viewer with zoom, pan, next/previous, NEF previews and orientation | implementer | `native/crates/gallery-gpui/src/viewer.rs`, `native/crates/gallery-gpui/src/decode.rs` | T-3 | AC-8, AC-9 | `cargo test`, open JPEG and NEF files |
| T-5 | Benchmark the viewer against Electron and write the go/no-go report | implementer | `native/tools/`, `native/crates/gallery-gpui/src/bench.rs`, `docs/reports/` | T-4 | AC-10, AC-11 | Run both benchmarks at least 3 times each |

## Notes

### T-1

- Copy `gallery-core` from the local, unversioned spike folder `image-scoring-gallery-rust`, next to this checkout. Leave that folder and its Tauri crate untouched.
- Catch `paths.rs` and `media.rs` up with the rename to `synth-photo-engine`. Pattern: `defaultThumbnailBase` in `electron/thumbnailPathNormalize.ts`, `BACKEND_REPO_NAMES` in `electron/mediaAccess.ts`, and `electron/fsMetadataHelpers.ts`. Port the matching cases from their `.test.ts` files.
- Every `images.thumbnail_path_win` value still names the old `image-scoring-pipeline` folder, which is now empty. Without this step no thumbnail loads.
- `read_json_object` in `config.rs` drops parse errors silently; log a warning with the file name only.
- Pin Rust 1.100.0. Run the new CI job on Windows.
- Exclude `native/` from `electron-packager`.

### T-2

- Use `gpui-kit = "=1.0.0"`.
- Do first: run `gallery-core` on its own tokio runtime and await the returned `JoinHandle` from `cx.spawn`. This is the main technical unknown.
- Pattern: `crates/sc-gui/src/main.rs` in the `synthet-commander` repo. It uses gpui-kit 0.9.0, so expect API changes.
- Add an option to `Db::new` that sets `default_transaction_read_only=on`.
- Default root is this repo. `GALLERY_ROOT` overrides it, which worktrees need because the local settings file next to `config.json` is git-ignored.

### T-3

- Reuse `Gallery::get_images`, `Gallery::get_image_count` and `paths::resolve_thumbnail_path_for_display`. Check files with `Gallery::is_allowed_media_file`.
- Use `uniform_list` with one row per line of cards. Decode off the UI thread.
- Don't use `RetainAllImageCache`: it never evicts.
- Pattern: `sync_pictures` in `crates/sc-gui/src/view.rs` in the `synthet-commander` repo, which releases images with `drop_image`.

### T-4

- Reuse `Gallery::extract_nef_preview`.
- Keep only the current image and its neighbours in memory: an 8256×5504 preview is about 180 MB as a texture.
- Scale down images over 16,384 px on a side, which is GPUI's texture limit on Windows.
- Orientation changes need regression tests; see `docs/features/implemented/05-jpeg-export-exif-orientation.md`.

### T-5

- Add a `--bench` mode to the viewer.
- For Electron, adapt `tools/measure.mjs` from the local spike folder and add scroll frame times.
- Count memory the same way for both: private and working set, summed over the process tree.
- Apply the go rule in `spec.md`. Close or update #270.
