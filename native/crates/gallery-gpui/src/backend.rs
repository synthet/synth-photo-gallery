//! Runs `gallery-core` on its own tokio runtime. GPUI has its own executor, and tokio-postgres,
//! `tokio::fs` and the exiftool process all need a tokio reactor.

use crate::grid::{Load, PAGE, Source};
use crate::model::{self, Photo};
use crate::{decode, thumbs};
use anyhow::{Context as _, Result};
use gallery_core::Gallery;
use gallery_core::queries::ImageQueryOptions;
use gpui_kit::{App, RenderImage};
use std::future::Future;
use std::sync::Arc;
use tokio::runtime::Runtime;

/// Kept as a GPUI global: dropping it stops the runtime and every task on it.
pub struct Backend {
    runtime: Runtime,
    gallery: Arc<Gallery>,
}

impl gpui_kit::Global for Backend {}

impl Backend {
    pub fn new(gallery: Gallery) -> Result<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(4)
            .thread_name("gallery-core")
            .enable_all()
            .build()
            .context("start the tokio runtime")?;
        Ok(Self { runtime, gallery: Arc::new(gallery) })
    }

    /// Starts `work` on the tokio runtime at once. The returned future only waits for the result,
    /// so any executor can poll it, GPUI's included.
    pub fn run<W, T, F>(&self, work: W) -> impl Future<Output = Result<T>> + use<W, T, F>
    where
        W: FnOnce(Arc<Gallery>) -> F,
        T: Send + 'static,
        F: Future<Output = Result<T>> + Send + 'static,
    {
        let task = self.runtime.spawn(work(self.gallery.clone()));
        async move { task.await.context("a background task stopped")? }
    }
}

/// One library folder, best score first, read through the global `Backend`.
pub struct LibraryFolder {
    pub id: i64,
}

impl Source for LibraryFolder {
    fn count(&self, cx: &App) -> Load<usize> {
        let options = ImageQueryOptions { folder_id: Some(self.id), ..Default::default() };
        Box::pin(cx.global::<Backend>().run(|gallery| async move {
            let count = gallery.get_image_count(&options).await?;
            model::integer(&count).and_then(|count| count.try_into().ok()).context("unexpected image count")
        }))
    }

    fn page(&self, offset: usize, cx: &App) -> Load<Vec<Photo>> {
        let options = ImageQueryOptions {
            folder_id: Some(self.id),
            limit: Some(PAGE as i64),
            offset: Some(offset as i64),
            ..Default::default()
        };
        Box::pin(cx.global::<Backend>().run(move |gallery| async move {
            let started = std::time::Instant::now();
            let photos = model::photos(&gallery.get_images(&options).await?);
            log::info!("[Grid] photos {offset} to {} in {} ms", offset + photos.len(), started.elapsed().as_millis());
            Ok(photos)
        }))
    }

    fn thumbnail(&self, path: &str, cx: &App) -> Load<Arc<RenderImage>> {
        let path = path.to_string();
        Box::pin(cx.global::<Backend>().run(|gallery| async move {
            let file = gallery.resolve_media_file(&path).await.map_err(|e| anyhow::anyhow!("{path}: {e:?}"))?;
            tokio::task::spawn_blocking(move || thumbs::decode(&std::fs::read(file)?)).await?
        }))
    }

    fn image(&self, path: &str, cx: &App) -> Load<Arc<RenderImage>> {
        let path = path.to_string();
        Box::pin(cx.global::<Backend>().run(|gallery| async move {
            let started = std::time::Instant::now();
            let preview = gallery.extract_nef_preview(&path).await?;
            let is_raw = gallery_core::paths::extension_lower(&path).as_deref() == Some("nef");
            if is_raw && !preview.success {
                anyhow::bail!("This RAW file has no embedded preview the viewer can show.");
            }
            let image = tokio::task::spawn_blocking(move || decode::decode(&preview.bytes, decode::MAX_EDGE)).await??;
            let name = path.rsplit(['/', '\\']).next().unwrap_or(&path);
            log::info!("[Viewer] {name} opened in {} ms", started.elapsed().as_millis());
            Ok(image)
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui_kit::TestAppContext;
    use std::time::Duration;

    #[gpui_kit::test]
    async fn gpui_can_await_work_that_needs_tokio(cx: &mut TestAppContext) {
        cx.executor().allow_parking();
        let gallery = Gallery::new(&std::env::temp_dir().join("no-gallery-here"), "exiftool".into()).unwrap();
        let backend = Backend::new(gallery).unwrap();
        let work = backend.run(|_| async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Ok(7)
        });
        assert_eq!(cx.spawn(|_| work).await.unwrap(), 7);

        let failed = backend.run(|_| async { anyhow::bail!("no database") as Result<()> });
        assert_eq!(cx.spawn(|_| failed).await.unwrap_err().to_string(), "no database");
    }
}
