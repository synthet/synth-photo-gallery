//! `media` protocol logic: port of `electron/ipc/registerMediaProtocol.ts`,
//! `electron/mediaUrlParse.ts` and `electron/mediaAccess.ts`.
//!
//! In WebView2, Tauri serves custom protocols as `http://media.localhost/<path>[?path=…]`, so the
//! request path here is the part after the host, not a `media:///` URL.

use crate::paths;
use crate::Gallery;
use percent_encoding::percent_decode_str;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// `BACKEND_REPO_NAMES`: current and older names of the backend checkout; thumbnails can still live there.
const BACKEND_REPO_NAMES: &[&str] =
    &["synth-photo-engine", "image-scoring-pipeline", "image-scoring-backend", "image-scoring"];

static RE_BACKEND_REPO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)synth-photo-engine|image-scoring-(?:pipeline|backend)").unwrap());

#[derive(Debug, PartialEq)]
pub enum MediaError {
    BadRequest(&'static str),
    Forbidden(&'static str),
    NotFound,
}

fn decode(s: &str) -> Result<String, MediaError> {
    percent_decode_str(s)
        .decode_utf8()
        .map(|c| c.into_owned())
        .map_err(|_| MediaError::BadRequest("Invalid encoding"))
}

/// `parseMediaUrlToFilePath` for the `http://media.localhost` form.
pub fn parse_media_request(uri_path: &str, query: Option<&str>) -> Result<String, MediaError> {
    let from_query = query.and_then(|q| {
        q.split('&').find_map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            (k == "path").then(|| v.replace('+', " "))
        })
    });
    let mut file_path = match from_query {
        Some(v) => decode(&v)?,
        None => decode(uri_path)?,
    };
    if file_path.is_empty() || file_path == "/" {
        return Err(MediaError::BadRequest("Empty path"));
    }
    if cfg!(windows) {
        let fwd = file_path.replace('\\', "/");
        let trimmed = fwd.trim_start_matches('/');
        if trimmed.len() > 6 && trimmed[..4].eq_ignore_ascii_case("mnt/") && trimmed.as_bytes()[5] == b'/' {
            file_path = paths::wsl_to_drive(&format!("/{trimmed}"));
        } else if fwd.len() > 3 && fwd.starts_with('/') && fwd.as_bytes()[2] == b':' && fwd.as_bytes()[1].is_ascii_alphabetic() {
            file_path = file_path[1..].to_string();
        }
    }
    Ok(file_path)
}

/// `resolveMediaFilePathWithFallbacks` (renamed backend checkout fallback only).
fn with_fallbacks(p: PathBuf) -> PathBuf {
    let collapsed = PathBuf::from(paths::collapse_malformed_thumbnail_segments(&p.to_string_lossy()));
    if collapsed.exists() {
        return collapsed;
    }
    let s = collapsed.to_string_lossy().to_string();
    if RE_BACKEND_REPO.is_match(&s) {
        for name in BACKEND_REPO_NAMES {
            let alt = PathBuf::from(RE_BACKEND_REPO.replace_all(&s, *name).into_owned());
            if alt != collapsed && alt.exists() {
                return alt;
            }
        }
    }
    collapsed
}

/// `fs.realpath` without the `\\?\` verbatim prefix; falls back to the input like `real()`.
pub fn real_path(p: &Path) -> PathBuf {
    match std::fs::canonicalize(p) {
        Ok(c) => {
            let s = c.to_string_lossy();
            match s.strip_prefix(r"\\?\") {
                Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
                _ => c,
            }
        }
        Err(_) => p.to_path_buf(),
    }
}

impl Gallery {
    /// `thumbnailRoots` + light-mode root (`readLightModeRootFromConfig`).
    pub fn allowed_media_roots(&self) -> Vec<PathBuf> {
        let mut roots: Vec<PathBuf> = BACKEND_REPO_NAMES
            .iter()
            .map(|n| paths::resolve(&self.gallery_root, &format!("../{n}/thumbnails")))
            .collect();
        if let Some(base) = self.config.paths.thumbnail_base_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            roots.push(paths::resolve(&self.gallery_root, base));
        }
        roots.push(self.light_mode_root());
        roots
    }

    fn light_mode_root(&self) -> PathBuf {
        if let Some(r) = self.config.light_mode_root_folder.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            return paths::resolve(&self.gallery_root, r);
        }
        let pictures = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(|h| PathBuf::from(h).join("Pictures"));
        match pictures {
            Some(p) if p.exists() || !cfg!(windows) => p,
            _ => PathBuf::from("D:\\Photos"),
        }
    }

    /// `createMediaAccess`: allowed roots, then a library folder (cached), then a library file.
    pub async fn is_allowed_media_file(&self, file: &Path) -> bool {
        let real = real_path(file);
        if self.allowed_media_roots().iter().any(|root| paths::is_path_inside(&real_path(root), &real)) {
            return true;
        }
        let Some(dir) = file.parent().map(|d| d.to_string_lossy().into_owned()) else { return false };
        if self.library_dirs.lock().await.contains(&dir) {
            return true;
        }
        match self.is_library_folder(&dir).await {
            Ok(true) => {
                self.library_dirs.lock().await.insert(dir);
                true
            }
            Ok(false) => matches!(self.find_image_by_file_path(&file.to_string_lossy()).await, Ok(Some(_))),
            Err(e) => {
                log::warn!("[Main] Media access check failed: {e:#}");
                false
            }
        }
    }

    /// Full request → file resolution used by the protocol handler.
    pub async fn resolve_media_request(&self, uri_path: &str, query: Option<&str>) -> Result<PathBuf, MediaError> {
        self.resolve_media_file(&parse_media_request(uri_path, query)?).await
    }

    /// The readable file behind a stored media path, after the renamed-backend fallback and the access check.
    pub async fn resolve_media_file(&self, file_path: &str) -> Result<PathBuf, MediaError> {
        let abs = paths::absolutize_thumbnail_path(file_path, &self.gallery_root, self.config.paths.thumbnail_base_dir.as_deref());
        if !abs.is_absolute() {
            return Err(MediaError::Forbidden("Access denied"));
        }
        let media_path = with_fallbacks(paths::lexical_normalize(&abs));
        if !paths::is_servable_media_path(&media_path.to_string_lossy()) {
            return Err(MediaError::Forbidden("Access denied"));
        }
        if !self.is_allowed_media_file(&media_path).await {
            return Err(MediaError::Forbidden("Access denied"));
        }
        if !media_path.exists() {
            return Err(MediaError::NotFound);
        }
        Ok(media_path)
    }
}

pub fn content_type_for(p: &Path) -> &'static str {
    match paths::extension_lower(&p.to_string_lossy()).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("svg") => "image/svg+xml",
        Some("tif" | "tiff") => "image/tiff",
        Some("heic" | "heif") => "image/heic",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn parses_tauri_media_urls() {
        assert_eq!(parse_media_request("/D:/Photos/a%20b.jpg", None).unwrap(), "D:/Photos/a b.jpg");
        assert_eq!(parse_media_request("/", Some("path=%2Fmnt%2Fd%2FPhotos%2Fa.jpg")).unwrap(), "D:/Photos/a.jpg");
        assert_eq!(
            parse_media_request("/", Some("path=..%2F..%2Fimage-scoring-pipeline%2Fthumbnails%2Fab.jpg")).unwrap(),
            "../../image-scoring-pipeline/thumbnails/ab.jpg"
        );
        assert_eq!(parse_media_request("/", None), Err(MediaError::BadRequest("Empty path")));
        assert_eq!(parse_media_request("/%FF", None), Err(MediaError::BadRequest("Invalid encoding")));
    }

    /// A gallery checkout in a temporary folder, with no config and no database connection.
    fn gallery_in(tmp: &Path) -> Gallery {
        let root = tmp.join("gallery");
        std::fs::create_dir_all(&root).unwrap();
        Gallery::new(&root, PathBuf::from("exiftool")).unwrap()
    }

    #[test]
    fn media_roots_include_every_backend_folder_name() {
        let tmp = tempfile::tempdir().unwrap();
        let roots = gallery_in(tmp.path()).allowed_media_roots();
        for name in ["synth-photo-engine", "image-scoring-pipeline", "image-scoring-backend", "image-scoring"] {
            assert!(roots.contains(&tmp.path().join(name).join("thumbnails")), "{name}");
        }
    }

    /// The database still names the old backend folder; the files are under the new one.
    #[tokio::test]
    async fn finds_thumbnails_after_the_backend_folder_rename() {
        let tmp = tempfile::tempdir().unwrap();
        let gallery = gallery_in(tmp.path());
        let moved = tmp.path().join("synth-photo-engine").join("thumbnails").join("56");
        std::fs::create_dir_all(&moved).unwrap();
        std::fs::write(moved.join("a.jpg"), b"x").unwrap();
        let stored = tmp.path().join("image-scoring-pipeline").join("thumbnails").join("56").join("a.jpg");
        let request = format!("/{}", stored.to_string_lossy().replace('\\', "/").trim_start_matches('/'));
        assert_eq!(gallery.resolve_media_request(&request, None).await, Ok(moved.join("a.jpg")));
    }

    #[test]
    fn content_types() {
        assert_eq!(content_type_for(Path::new("a.JPG")), "image/jpeg");
        assert_eq!(content_type_for(Path::new("a.nef")), "application/octet-stream");
    }
}
