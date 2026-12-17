//! Path helpers ported from `electron/thumbnailPathNormalize.ts`, `electron/pathsRemap.ts`,
//! `electron/db.ts` (`normalizePathForDb`, `resolveThumbnailPathForDisplay`) and
//! `electron/fsMetadataHelpers.ts` (`isServableMediaPath`, `isPathInsideLightRoot`).

use crate::config::PathsConfig;
use regex::Regex;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

/// `FS_IMAGE_EXTENSIONS`: image and RAW types only (#224).
pub const FS_IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "tif", "tiff", "heic", "heif", "nef", "nrw",
    "cr2", "cr3", "arw", "orf", "rw2", "dng",
];

pub fn extension_lower(p: &str) -> Option<String> {
    Path::new(p).extension().map(|e| e.to_string_lossy().to_ascii_lowercase())
}

pub fn is_servable_media_path(p: &str) -> bool {
    extension_lower(p).is_some_and(|e| FS_IMAGE_EXTENSIONS.contains(&e.as_str()))
}

/// Lexical `path.normalize` / `path.resolve` equivalent (no filesystem access).
pub fn lexical_normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn resolve(base: &Path, p: &str) -> PathBuf {
    let pb = PathBuf::from(p);
    if pb.is_absolute() {
        lexical_normalize(&pb)
    } else {
        lexical_normalize(&base.join(pb))
    }
}

static RE_APP_THUMBS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)thumbnails/app/thumbnails").unwrap());
static RE_APP_THUMBS_BS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)thumbnails\\app\\thumbnails").unwrap());
static RE_REPO_REL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:\.\./)+(?:synth-photo-engine|image-scoring-pipeline|image-scoring-backend|image-scoring)/thumbnails/")
        .unwrap()
});
static RE_DOCKER_APP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:static/)?app/thumbnails/").unwrap());
static RE_THUMBS_PREFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^thumbnails/").unwrap());
static RE_DRIVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z]:/").unwrap());
static RE_MNT_PREFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^/mnt/").unwrap());
static RE_MNT_DRIVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^/?mnt/([a-z])/(.*)$").unwrap());
static RE_LEGACY_REPO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)([/\\])image-scoring(?:-backend)?([/\\]thumbnails[/\\])").unwrap());

pub fn collapse_malformed_thumbnail_segments(input: &str) -> String {
    let mut s = input.to_string();
    loop {
        let next = RE_APP_THUMBS_BS
            .replace_all(&RE_APP_THUMBS.replace_all(&s, "thumbnails"), "thumbnails")
            .into_owned();
        if next == s {
            return s;
        }
        s = next;
    }
}

/// `defaultThumbnailBase`: the backend's thumbnails folder next to the gallery repo, under its
/// current name (synth-photo-engine) when that folder exists, else its former name.
pub fn default_thumbnail_base(project_root: &Path) -> PathBuf {
    let current = resolve(project_root, "../synth-photo-engine/thumbnails");
    if current.exists() {
        current
    } else {
        resolve(project_root, "../image-scoring-pipeline/thumbnails")
    }
}

/// `absolutizeThumbnailPath`: absolute paths pass through; repo-relative / Docker paths are
/// joined under `thumbnail_base_dir` (or `default_thumbnail_base`).
pub fn absolutize_thumbnail_path(p: &str, project_root: &Path, thumbnail_base_dir: Option<&str>) -> PathBuf {
    let cleaned = collapse_malformed_thumbnail_segments(p);
    let flat = cleaned.replace('\\', "/");
    let rest_probe = flat.trim_start_matches('/');
    let is_docker_app_thumb = RE_DOCKER_APP.is_match(rest_probe);
    if !is_docker_app_thumb && (RE_DRIVE.is_match(&flat) || RE_MNT_PREFIX.is_match(&flat) || flat.starts_with("//")) {
        return lexical_normalize(Path::new(&cleaned));
    }

    let base = match thumbnail_base_dir.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => resolve(project_root, raw),
        None => default_thumbnail_base(project_root),
    };

    let rest = RE_REPO_REL.replace(rest_probe, "").into_owned();
    let rest = RE_DOCKER_APP.replace(&rest, "").into_owned();
    let rest = RE_THUMBS_PREFIX.replace(&rest, "").into_owned();
    lexical_normalize(&base.join(rest))
}

pub fn apply_thumbnail_path_remaps(p: &str, cfg: &PathsConfig) -> String {
    let mut out = p.to_string();
    for pair in &cfg.thumbnail_path_remap {
        if let (Some(from), Some(to)) = (pair.from.as_deref(), pair.to.as_deref()) {
            if !from.is_empty() && !to.is_empty() && out.contains(from) {
                out = out.replace(from, to);
            }
        }
    }
    if cfg.remap_legacy_image_scoring_thumbnails != Some(false) {
        out = RE_LEGACY_REPO.replace_all(&out, "${1}image-scoring-pipeline${2}").into_owned();
    }
    out
}

/// `/mnt/d/x/y` → `D:\x\y` (matches Python `thumb_path_to_win`).
pub fn thumb_path_string_to_win(wsl: &str) -> String {
    let p = wsl.replace('\\', "/");
    match RE_MNT_DRIVE.captures(&p) {
        Some(c) => format!("{}:\\{}", c[1].to_ascii_uppercase(), c[2].replace('/', "\\")),
        None => wsl.to_string(),
    }
}

/// `/mnt/d/x` → `D:/x` (the `convertPathToLocal` used by `db:get-folders` and media parsing).
pub fn wsl_to_drive(p: &str) -> String {
    let s = p.replace('\\', "/");
    match RE_MNT_DRIVE.captures(&s) {
        Some(c) => format!("{}:/{}", c[1].to_ascii_uppercase(), &c[2]),
        None => p.to_string(),
    }
}

/// `resolveThumbnailPathForDisplay`: prefer the Windows path on Windows, apply remaps, absolutize.
pub fn resolve_thumbnail_path_for_display(
    win: Option<&str>,
    wsl: Option<&str>,
    cfg: &PathsConfig,
    project_root: &Path,
) -> Option<String> {
    let win = win.map(str::trim).filter(|s| !s.is_empty());
    let wsl = wsl.map(str::trim).filter(|s| !s.is_empty());
    let raw = if cfg!(windows) {
        win.map(str::to_string).or_else(|| wsl.map(thumb_path_string_to_win))
    } else {
        wsl.or(win).map(str::to_string)
    }?;
    let remapped = apply_thumbnail_path_remaps(&raw, cfg);
    Some(
        absolutize_thumbnail_path(&remapped, project_root, cfg.thumbnail_base_dir.as_deref())
            .to_string_lossy()
            .into_owned(),
    )
}

fn strip_concatenated_absolute_path(file_path: &str) -> String {
    let with_slashes = file_path.replace('\\', "/");
    let parts: Vec<&str> = with_slashes.split('/').filter(|s| !s.is_empty()).collect();
    let drive_indices: Vec<usize> = parts
        .iter()
        .enumerate()
        .filter(|(_, p)| p.len() == 2 && p.as_bytes()[1] == b':' && p.as_bytes()[0].is_ascii_alphabetic())
        .map(|(i, _)| i)
        .collect();
    if drive_indices.len() >= 2 {
        return parts[*drive_indices.last().unwrap()..].join("/");
    }
    static RE_MIXED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/([A-Za-z]):/").unwrap());
    if with_slashes.contains("/mnt/") {
        if let Some(m) = RE_MIXED.find(&with_slashes) {
            return with_slashes[m.start() + 1..].to_string();
        }
    }
    if let Some(first) = with_slashes.find("/mnt/") {
        if let Some(second) = with_slashes.get(first + 6..).and_then(|s| s.find("/mnt/")) {
            return with_slashes[first + 6 + second..].to_string();
        }
    }
    file_path.to_string()
}

/// `normalizePathForDb`: the DB stores WSL-style paths (`/mnt/d/...`).
pub fn normalize_path_for_db(file_path: &str) -> String {
    let file_path = strip_concatenated_absolute_path(file_path);
    let with_slashes = file_path.replace('\\', "/");
    if cfg!(windows) {
        static RE_WSL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^/mnt/[a-zA-Z]/").unwrap());
        if RE_WSL.is_match(&with_slashes) {
            return with_slashes;
        }
        let cwd = std::env::current_dir().unwrap_or_default();
        let resolved = resolve(&cwd, &file_path).to_string_lossy().replace('\\', "/");
        if RE_DRIVE.is_match(&resolved) {
            let drive = resolved[..1].to_ascii_lowercase();
            return format!("/mnt/{}/{}", drive, &resolved[3..]);
        }
        return resolved;
    }
    let cwd = std::env::current_dir().unwrap_or_default();
    resolve(&cwd, &file_path).to_string_lossy().into_owned()
}

/// `isPathInsideLightRoot`, case-insensitive on Windows.
pub fn is_path_inside(root: &Path, target: &Path) -> bool {
    let norm = |p: &Path| {
        let s = lexical_normalize(p).to_string_lossy().replace('\\', "/");
        let s = s.trim_end_matches('/').to_string();
        if cfg!(windows) { s.to_ascii_lowercase() } else { s }
    };
    let (r, t) = (norm(root), norm(target));
    t == r || t.starts_with(&format!("{r}/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servable_extensions() {
        assert!(is_servable_media_path("D:/a/b.NEF"));
        assert!(is_servable_media_path("x.jpg"));
        assert!(!is_servable_media_path("D:/a/secrets.json"));
        assert!(!is_servable_media_path("D:/a/noext"));
    }

    #[test]
    fn collapse_segments() {
        assert_eq!(collapse_malformed_thumbnail_segments("a/thumbnails/app/thumbnails/x.jpg"), "a/thumbnails/x.jpg");
    }

    #[test]
    fn legacy_remap() {
        let cfg = PathsConfig::default();
        assert_eq!(
            apply_thumbnail_path_remaps("D:/Projects/image-scoring/thumbnails/ab.jpg", &cfg),
            "D:/Projects/image-scoring-pipeline/thumbnails/ab.jpg"
        );
    }

    #[test]
    fn wsl_conversions() {
        assert_eq!(thumb_path_string_to_win("/mnt/d/Photos/a.jpg"), "D:\\Photos\\a.jpg");
        assert_eq!(wsl_to_drive("/mnt/d/Photos/a.jpg"), "D:/Photos/a.jpg");
        assert_eq!(wsl_to_drive("D:/x"), "D:/x");
    }

    #[test]
    fn default_thumbnail_base_prefers_the_renamed_backend_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("gallery");
        let old = tmp.path().join("image-scoring-pipeline").join("thumbnails");
        let new = tmp.path().join("synth-photo-engine").join("thumbnails");
        assert_eq!(default_thumbnail_base(&root), old);
        assert_eq!(absolutize_thumbnail_path("thumbnails/ab/h.jpg", &root, None), old.join("ab").join("h.jpg"));
        std::fs::create_dir_all(&new).unwrap();
        assert_eq!(default_thumbnail_base(&root), new);
        assert_eq!(absolutize_thumbnail_path("thumbnails/ab/h.jpg", &root, None), new.join("ab").join("h.jpg"));
    }

    #[test]
    fn absolutize_strips_repo_relative_and_docker_prefixes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("gallery");
        let expected = tmp.path().join("image-scoring-pipeline").join("thumbnails").join("2a").join("abc.jpg");
        for raw in [
            "../synth-photo-engine/thumbnails/2a/abc.jpg",
            "../../image-scoring-pipeline/thumbnails/app/thumbnails/2a/abc.jpg",
            "/app/thumbnails/2a/abc.jpg",
            "static/app/thumbnails/2a/abc.jpg",
            "\\app\\thumbnails\\2a\\abc.jpg",
        ] {
            assert_eq!(absolutize_thumbnail_path(raw, &root, None), expected, "{raw}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn absolutize_relative_thumbnail_under_base() {
        let root = Path::new("D:\\Projects\\image-scoring-gallery");
        let p = absolutize_thumbnail_path("../../image-scoring-pipeline/thumbnails/ab/h.jpg", root, Some("./thumbnails"));
        assert_eq!(p, PathBuf::from("D:\\Projects\\image-scoring-gallery\\thumbnails\\ab\\h.jpg"));
        let p = absolutize_thumbnail_path("D:/Photos/a.jpg", root, None);
        assert_eq!(p, PathBuf::from("D:\\Photos\\a.jpg"));
    }

    #[cfg(windows)]
    #[test]
    fn normalize_for_db_windows() {
        assert_eq!(normalize_path_for_db("D:\\Photos\\2026\\a.NEF"), "/mnt/d/Photos/2026/a.NEF");
        assert_eq!(normalize_path_for_db("/mnt/d/Photos/a.NEF"), "/mnt/d/Photos/a.NEF");
        assert_eq!(normalize_path_for_db("D:/x/D:/Photos/a.NEF"), "/mnt/d/Photos/a.NEF");
    }

    #[cfg(windows)]
    #[test]
    fn inside_root_is_case_insensitive_and_boundary_safe() {
        assert!(is_path_inside(Path::new("D:\\Photos"), Path::new("d:/photos/a.jpg")));
        assert!(!is_path_inside(Path::new("D:\\Photos"), Path::new("D:\\PhotosEvil\\a.jpg")));
        assert!(!is_path_inside(Path::new("D:\\Photos"), Path::new("D:\\Photos\\..\\x.jpg")));
    }
}
