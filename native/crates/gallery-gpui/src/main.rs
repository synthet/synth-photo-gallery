//! `driftara-viewer`: a read-only native photo viewer (docs/specs/gpui-viewer-spike/spec.md).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend;
mod decode;
mod grid;
mod model;
mod thumbs;
mod view;
mod viewer;

use anyhow::{Context as _, Result};
use backend::{Backend, LibraryFolder};
use gallery_core::Gallery;
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::{App, AppContext as _, Bounds, TaskExt as _, TitlebarOptions, WindowBounds, WindowOptions, px, size};
use model::Folder;
use std::path::PathBuf;

/// The gallery checkout, for its config files and thumbnail paths: `GALLERY_ROOT`, else this repository.
fn gallery_root() -> PathBuf {
    std::env::var_os("GALLERY_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../..")))
}

fn open_backend() -> Result<Backend> {
    let root = gallery_root();
    let exiftool = root.join("node_modules/exiftool-vendored.exe/bin/exiftool.exe");
    Backend::new(Gallery::new(&root, exiftool)?)
}

/// Adds what the config loader ignored: it is often why the database can't be reached.
async fn load_folders(gallery: std::sync::Arc<Gallery>) -> Result<Vec<Folder>> {
    let rows = gallery.get_folders().await;
    let rows = if gallery.config_warnings.is_empty() {
        rows?
    } else {
        rows.with_context(|| gallery.config_warnings.join(". "))?
    };
    Ok(model::folders_with_images(&rows))
}

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    let backend = open_backend();

    gpui_kit::application().run(move |cx: &mut App| {
        gpui_kit::init(cx);
        Theme::change(ThemeMode::Dark, None, cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(1400.), px(900.)), cx))),
            titlebar: Some(TitlebarOptions { title: Some("Driftara Viewer".into()), ..Default::default() }),
            ..Default::default()
        };
        let folders = backend.map(|backend| {
            let folders = backend.run(load_folders);
            cx.set_global(backend);
            folders
        });
        gpui_kit::open_window(options, cx, move |_window, cx| {
            cx.new(|cx| view::Viewer::new(async move { folders?.await }, |folder| Box::new(LibraryFolder { id: folder.id }), cx))
        })
        .detach_and_log_err(cx);
        cx.activate(true);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui_kit::TestAppContext;

    #[gpui_kit::test]
    async fn an_unreachable_database_shows_why_in_the_window(cx: &mut TestAppContext) {
        cx.executor().allow_parking();
        let root = tempfile::tempdir().unwrap();
        // Nothing listens on port 1.
        std::fs::write(root.path().join("config.json"), r#"{"database": {"postgres": {"port": 1}}}"#).unwrap();
        std::fs::write(root.path().join("environment.json"), "").unwrap();
        let backend = Backend::new(Gallery::new(root.path(), "exiftool".into()).unwrap()).unwrap();

        cx.update(gpui_kit::init);
        let (loaded, wait) = tokio::sync::oneshot::channel();
        let folders = backend.run(load_folders);
        let (viewer, cx) = cx.add_window_view(|_, cx| {
            view::Viewer::new(
                async move {
                    let result = folders.await;
                    loaded.send(()).ok();
                    result
                },
                |_| unreachable!("there is no folder to select"),
                cx,
            )
        });
        wait.await.unwrap();
        cx.run_until_parked();
        viewer.read_with(cx, |viewer, _| {
            let view::Folders::Failed(message) = &viewer.folders else { panic!("no failure shown") };
            assert!(message.contains("environment.json") && message.contains("connect to PostgreSQL"), "{message}");
        });
    }
}
