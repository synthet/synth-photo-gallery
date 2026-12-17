//! Port of `electron/config.ts` `loadAppConfig`: `config.json` deep-merged with a sibling
//! `environment.json` (objects merge, arrays and scalars replace).

use serde::Deserialize;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

#[derive(Deserialize, Default, Clone)]
pub struct AppConfig {
    #[serde(default)]
    pub database: DatabaseConfig,
    #[serde(default)]
    pub paths: PathsConfig,
    #[serde(default, rename = "lightModeRootFolder")]
    pub light_mode_root_folder: Option<String>,
    #[serde(default)]
    pub localization: LocalizationConfig,
}

#[derive(Deserialize, Default, Clone)]
pub struct DatabaseConfig {
    pub engine: Option<String>,
    pub provider: Option<String>,
    pub postgres: Option<PostgresConfig>,
}

/// No `Debug` derive on purpose: the password must never reach logs.
#[derive(Deserialize, Default, Clone)]
pub struct PostgresConfig {
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub user: Option<String>,
    pub password: Option<String>,
}

#[derive(Deserialize, Default, Clone, Debug)]
pub struct PathsConfig {
    #[serde(default)]
    pub thumbnail_path_remap: Vec<PathRemap>,
    pub remap_legacy_image_scoring_thumbnails: Option<bool>,
    pub thumbnail_base_dir: Option<String>,
}

#[derive(Deserialize, Default, Clone, Debug)]
pub struct PathRemap {
    pub from: Option<String>,
    pub to: Option<String>,
}

#[derive(Deserialize, Default, Clone, Debug)]
pub struct LocalizationConfig {
    pub read_normalized_first: Option<bool>,
}

/// The file's JSON object, or an empty one when the file does not exist. The error names the file
/// and where parsing stopped, never any content: these files hold the database password.
fn read_json_object(path: &Path) -> Result<Map<String, Value>, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("{name} could not be read and is ignored: {}", e.kind())),
    };
    match serde_json::from_str(&text) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err(format!("{name} is not a JSON object and is ignored")),
        Err(e) => Err(format!("{name} is not valid JSON and is ignored (line {}, column {})", e.line(), e.column())),
    }
}

fn read_or_warn(path: &Path, warnings: &mut Vec<String>) -> Map<String, Value> {
    read_json_object(path).unwrap_or_else(|warning| {
        log::warn!("[Config] {warning}");
        warnings.push(warning);
        Map::new()
    })
}

/// What `load_app_config` found.
pub struct LoadedConfig {
    pub config: AppConfig,
    /// The merged JSON (what `system:get-config` serves). Contains secrets; never log it.
    pub raw: Value,
    /// Files that exist but were ignored, worded for the user.
    pub warnings: Vec<String>,
}

/// `deepMergeConfig`: nested objects merge, everything else (arrays included) replaces.
pub fn deep_merge(target: &mut Map<String, Value>, source: Map<String, Value>) {
    for (key, value) in source {
        match (target.get_mut(&key), value) {
            (Some(Value::Object(t)), Value::Object(s)) => deep_merge(t, s),
            (_, v) => {
                target.insert(key, v);
            }
        }
    }
}

/// Loads `<gallery_root>/config.json` (or `GALLERY_CONFIG`) plus `environment.json` next to it.
pub fn load_app_config(gallery_root: &Path) -> anyhow::Result<LoadedConfig> {
    let config_path = std::env::var_os("GALLERY_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| gallery_root.join("config.json"));
    let mut warnings = Vec::new();
    let mut base = read_or_warn(&config_path, &mut warnings);
    let env_path = config_path
        .parent()
        .map(|p| p.join("environment.json"))
        .unwrap_or_else(|| PathBuf::from("environment.json"));
    deep_merge(&mut base, read_or_warn(&env_path, &mut warnings));
    let raw = Value::Object(base);
    // Serde's own message quotes the value, which can be the password: name the field only.
    let config: AppConfig = serde_path_to_error::deserialize(raw.clone()).map_err(|e| {
        anyhow::anyhow!("`{}` in config.json or environment.json has the wrong type", e.path())
    })?;
    Ok(LoadedConfig { config, raw, warnings })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unreadable_config_is_reported_without_its_content() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("environment.json");
        assert_eq!(read_json_object(&path), Ok(Map::new()), "a missing file is fine");

        for content in ["{\"password\": \"hunter2\" oops", "\u{feff}{\"password\": \"hunter2\"}", "[\"hunter2\"]"] {
            std::fs::write(&path, content).unwrap();
            let warning = read_json_object(&path).unwrap_err();
            assert!(warning.contains("environment.json"), "{warning}");
            assert!(!warning.contains("hunter2") && !warning.contains("password"), "{warning}");
        }

        std::fs::write(&path, "{\"a\": 1}").unwrap();
        assert_eq!(Value::Object(read_json_object(&path).unwrap()), json!({"a": 1}));
    }

    #[test]
    fn a_value_of_the_wrong_type_is_reported_by_field_only() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("config.json"), r#"{"database": {"postgres": {"password": 123456}}}"#).unwrap();
        let error = format!("{:#}", load_app_config(tmp.path()).err().unwrap());
        assert!(error.contains("config.json") && error.contains("database.postgres.password"), "{error}");
        assert!(!error.contains("123456"), "{error}");
    }

    #[test]
    fn ignored_files_are_listed_as_warnings() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("config.json"), r#"{"database": {"engine": "postgres"}}"#).unwrap();
        std::fs::write(tmp.path().join("environment.json"), "").unwrap();
        let loaded = load_app_config(tmp.path()).unwrap();
        assert_eq!(loaded.config.database.engine.as_deref(), Some("postgres"));
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("environment.json"), "{:?}", loaded.warnings);
    }

    #[test]
    fn deep_merge_merges_objects_and_replaces_arrays() {
        let mut base = json!({"a": {"x": 1, "y": [1, 2]}, "b": 1}).as_object().unwrap().clone();
        let env = json!({"a": {"y": [3], "z": 2}, "b": {"n": 1}}).as_object().unwrap().clone();
        deep_merge(&mut base, env);
        assert_eq!(Value::Object(base), json!({"a": {"x": 1, "y": [3], "z": 2}, "b": {"n": 1}}));
    }
}
