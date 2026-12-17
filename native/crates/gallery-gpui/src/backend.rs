//! Runs `gallery-core` on its own tokio runtime. GPUI has its own executor, and tokio-postgres,
//! `tokio::fs` and the exiftool process all need a tokio reactor.

use anyhow::{Context as _, Result};
use gallery_core::Gallery;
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
