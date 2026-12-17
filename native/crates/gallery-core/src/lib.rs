//! `gallery-core`: the gallery main-process logic, ported from `electron/` to Rust.
//! Used by the native viewer spike (docs/specs/gpui-viewer-spike/spec.md).

pub mod app;
pub mod config;
pub mod db;
pub mod exiftool;
pub mod media;
pub mod paths;
pub mod queries;

use anyhow::Result;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tokio::sync::Mutex;

pub struct Gallery {
    pub config: config::AppConfig,
    /// Merged `config.json` + `environment.json` as loaded (contains secrets; never log it).
    pub raw_config: serde_json::Value,
    /// Config files that exist but were ignored, worded for the user.
    pub config_warnings: Vec<String>,
    /// The `image-scoring-gallery` checkout (Electron's `projectRoot`): config and relative paths resolve here.
    pub gallery_root: PathBuf,
    pub db: db::Db,
    pub exiftool: exiftool::ExifTool,
    library_dirs: Mutex<HashSet<String>>,
}

/// Result of `nef:extract-preview` (`extractNefPreviewEnvelope`).
pub struct NefPreview {
    pub success: bool,
    pub fallback: bool,
    pub bytes: Vec<u8>,
}

impl Gallery {
    pub fn new(gallery_root: &Path, exiftool_exe: PathBuf) -> Result<Self> {
        let config::LoadedConfig { config, raw: raw_config, warnings: config_warnings } =
            config::load_app_config(gallery_root)?;
        if config.database.engine.as_deref().is_some_and(|e| e != "postgres") {
            log::warn!("[Config] database.engine is not 'postgres'; this crate only implements direct Postgres");
        }
        let db = db::Db::new(config.database.postgres.clone().unwrap_or_default())?;
        Ok(Self {
            config,
            raw_config,
            config_warnings,
            gallery_root: gallery_root.to_path_buf(),
            db,
            exiftool: exiftool::ExifTool::new(exiftool_exe),
            library_dirs: Mutex::new(HashSet::new()),
        })
    }

    /// `extractNefPreviewEnvelope` + `NefExtractor.extractPreview`. Unlike the Electron handler,
    /// the path must pass the same gallery access check as the media protocol.
    pub async fn extract_nef_preview(&self, file_path: &str) -> Result<NefPreview> {
        let converted = if cfg!(windows) { paths::wsl_to_drive(file_path) } else { file_path.to_string() };
        let p = PathBuf::from(&converted);
        if !paths::is_servable_media_path(&converted) || !self.is_allowed_media_file(&p).await {
            anyhow::bail!("Access denied");
        }
        if paths::extension_lower(&converted).as_deref() != Some("nef") {
            return Ok(NefPreview { success: false, fallback: true, bytes: tokio::fs::read(&p).await? });
        }
        match self.extract_nef_jpeg(&converted).await {
            Ok(bytes) => Ok(NefPreview { success: true, fallback: false, bytes }),
            Err(e) => {
                log::warn!("[NefExtractor] extraction failed: {e:#}");
                Ok(NefPreview { success: false, fallback: true, bytes: tokio::fs::read(&p).await? })
            }
        }
    }

    async fn extract_nef_jpeg(&self, nef: &str) -> Result<Vec<u8>> {
        let orientation = self.exiftool.read_orientation(nef).await?;
        let jpeg = self.exiftool.extract_jpg_from_raw(nef).await?;
        match orientation {
            Some(o) if o >= 2 => {
                let tmp = std::env::temp_dir().join(format!(
                    "preview_{}_{}.jpg",
                    std::process::id(),
                    chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
                ));
                tokio::fs::write(&tmp, &jpeg).await?;
                let tmp_s = tmp.to_string_lossy().into_owned();
                let res = async {
                    self.exiftool.set_orientation(&tmp_s, o).await?;
                    Ok::<_, anyhow::Error>(tokio::fs::read(&tmp).await?)
                }
                .await;
                let _ = tokio::fs::remove_file(&tmp).await;
                res
            }
            _ => Ok(jpeg),
        }
    }
}
