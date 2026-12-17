//! Read-only queries ported from `electron/db.ts` (+ `sortColumns.ts`, `sortSql.ts`,
//! `normalizedBirdBbox.ts`, `speciesVisibility.ts`). SQL text is kept identical where possible
//! so it can be diffed against the TypeScript source.

use crate::db::Row;
use crate::paths;
use crate::Gallery;
use anyhow::Result;
use serde::Deserialize;
use serde_json::{json, Value};

const CAPTURE_TS: &str = "COALESCE(ex.date_time_original, ex.create_date, xm.create_date, i.created_at)";
const CAPTURE_TS_CEX: &str = "COALESCE(cex.date_time_original, cex.create_date, cxm.create_date, ci.created_at)";
const CAPTURE_FALLBACK: &str = "(ex.date_time_original IS NULL AND ex.create_date IS NULL AND xm.create_date IS NULL)";

fn cast_date(expr: &str) -> String {
    format!("({expr})::date")
}

/// `ImageQueryOptions` (camelCase over IPC).
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageQueryOptions {
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub folder_id: Option<i64>,
    pub folder_ids: Option<Vec<i64>>,
    pub min_rating: Option<f64>,
    pub color_label: Option<String>,
    pub keyword: Option<String>,
    pub keyword_exact: Option<bool>,
    pub sort_by: Option<String>,
    pub order: Option<String>,
    pub captured_date: Option<String>,
    pub min_clip_quality_v0: Option<f64>,
}

// ---- sortColumns.ts -------------------------------------------------------------------------

const LEGACY_MODEL_SORT_KEYS: &[&str] = &["score_spaq", "score_ava", "score_liqe", "score_koniq", "score_paq2piq"];
const META_SORT_KEYS: &[&str] = &["id", "created_at", "capture_date", "rating", "file_name"];
const COMPOSITE_SORT_KEYS: &[&str] = &["score_general", "score_technical", "score_aesthetic"];
const SORT_EXCLUDED_MODEL_NAMES: &[&str] = &["qpt_v2"];

#[derive(Debug, PartialEq)]
pub enum SortKey {
    Meta(String),
    Composite(String),
    Model(String),
}

fn is_valid_model_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub fn parse_sort_key(sort_by: Option<&str>, fallback: &str) -> SortKey {
    let raw = sort_by.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(fallback);
    if let Some(name) = raw.strip_prefix("model:") {
        if is_valid_model_name(name) && !SORT_EXCLUDED_MODEL_NAMES.contains(&name) {
            return SortKey::Model(name.to_string());
        }
    }
    if META_SORT_KEYS.contains(&raw) {
        return SortKey::Meta(raw.to_string());
    }
    if COMPOSITE_SORT_KEYS.contains(&raw) {
        return SortKey::Composite(raw.to_string());
    }
    if LEGACY_MODEL_SORT_KEYS.contains(&raw) {
        return SortKey::Model(raw["score_".len()..].to_string());
    }
    SortKey::Composite(fallback.to_string())
}

struct SortSqlParts {
    key: SortKey,
    join_sql: String,
    order_expr: String,
    select_extra: String,
    model_name_for_overlay: Option<String>,
}

/// `buildImageSortSql`. The model name is validated (`^[a-z0-9_]+$`) before it is inlined.
fn build_image_sort_sql(sort_by: Option<&str>) -> SortSqlParts {
    let key = parse_sort_key(sort_by, "score_general");
    match &key {
        SortKey::Model(name) => SortSqlParts {
            join_sql: format!(
                "LEFT JOIN image_model_scores ims_sort ON i.id = ims_sort.image_id AND ims_sort.model_name = '{name}'"
            ),
            order_expr: "ims_sort.normalized".into(),
            select_extra: "ims_sort.normalized AS model_sort_score".into(),
            model_name_for_overlay: Some(name.clone()),
            key,
        },
        SortKey::Meta(k) if k == "capture_date" => SortSqlParts {
            join_sql: String::new(),
            order_expr: String::new(),
            select_extra: String::new(),
            model_name_for_overlay: None,
            key,
        },
        SortKey::Meta(k) | SortKey::Composite(k) => SortSqlParts {
            order_expr: format!("i.{k}"),
            join_sql: String::new(),
            select_extra: String::new(),
            model_name_for_overlay: None,
            key,
        },
    }
}

/// `attachModelSortOverlay`: move `model_sort_score` into `model_scores[model]`.
fn attach_model_sort_overlay(row: &mut Row, model: &str) {
    let Some(score) = row.get("model_sort_score").and_then(|v| match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }) else {
        return;
    };
    if !score.is_finite() {
        return;
    }
    let mut scores = match row.get("model_scores") {
        Some(Value::Object(m)) => m.clone(),
        _ => Default::default(),
    };
    scores.insert(model.to_string(), json!(score));
    row.insert("model_scores".into(), Value::Object(scores));
    row.remove("model_sort_score");
}

// ---- WHERE helpers --------------------------------------------------------------------------

fn push_folder_filter(where_parts: &mut Vec<String>, params: &mut Vec<Value>, o: &ImageQueryOptions, col: &str) {
    match (&o.folder_ids, o.folder_id) {
        (Some(ids), _) if !ids.is_empty() => {
            where_parts.push(format!("{col} IN ({})", vec!["?"; ids.len()].join(", ")));
            params.extend(ids.iter().map(|i| json!(i)));
        }
        (_, Some(id)) if id != 0 => {
            where_parts.push(format!("{col} = ?"));
            params.push(json!(id));
        }
        _ => {}
    }
}

fn push_keyword_filter(
    where_parts: &mut Vec<String>,
    params: &mut Vec<Value>,
    o: &ImageQueryOptions,
    image_id_ref: &str,
    source: &str,
) {
    let Some(keyword) = o.keyword.as_deref().filter(|k| !k.is_empty()) else { return };
    if o.keyword_exact == Some(true) {
        where_parts.push(format!(
            "EXISTS (\n            SELECT 1 FROM {source} ik\n            JOIN keywords_dim kd ON ik.keyword_id = kd.keyword_id\n            WHERE ik.image_id = {image_id_ref}\n            AND LOWER(kd.keyword_norm) = LOWER(?)\n        )"
        ));
        params.push(json!(keyword));
        return;
    }
    where_parts.push(format!(
        "EXISTS (\n        SELECT 1 FROM {source} ik\n        JOIN keywords_dim kd ON ik.keyword_id = kd.keyword_id\n        WHERE ik.image_id = {image_id_ref}\n        AND (LOWER(kd.keyword_display) LIKE LOWER(?) OR LOWER(kd.keyword_norm) LIKE LOWER(?))\n    )"
    ));
    let like = format!("%{keyword}%");
    params.push(json!(like));
    params.push(json!(like));
}

fn push_clip_quality_filter(where_parts: &mut Vec<String>, params: &mut Vec<Value>, o: &ImageQueryOptions, image_id_ref: &str) {
    let Some(min) = o.min_clip_quality_v0.filter(|m| *m > 0.0) else { return };
    where_parts.push(format!(
        "EXISTS (SELECT 1 FROM image_model_scores ims_cq WHERE ims_cq.image_id = {image_id_ref} AND ims_cq.model_name = 'clip_quality_v0' AND ims_cq.is_shadow = FALSE AND ims_cq.status = 'success' AND COALESCE(ims_cq.normalized, ims_cq.raw_score) >= ?)"
    ));
    params.push(json!(min));
}

fn ims_overlay_join(alias: &str, alias_id: &str) -> String {
    format!(
        "
        LEFT JOIN LATERAL (
            SELECT
                MAX(CASE WHEN model_name = 'spaq'    THEN COALESCE(normalized, raw_score) END) AS score_spaq,
                MAX(CASE WHEN model_name = 'ava'     THEN COALESCE(normalized, raw_score) END) AS score_ava,
                MAX(CASE WHEN model_name = 'liqe'    THEN COALESCE(normalized, raw_score) END) AS score_liqe,
                MAX(CASE WHEN model_name = 'topiq'   THEN COALESCE(normalized, raw_score) END) AS score_topiq,
                MAX(CASE WHEN model_name = 'arniqa'  THEN COALESCE(normalized, raw_score) END) AS score_arniqa,
                MAX(CASE WHEN model_name = 'clip_quality_v0' THEN COALESCE(normalized, raw_score) END) AS clip_quality_v0_score
            FROM image_model_scores
            WHERE image_id = {alias_id}
              AND model_name IN ('spaq', 'ava', 'liqe', 'topiq', 'arniqa', 'clip_quality_v0')
              AND is_shadow = FALSE
              AND status = 'success'
        ) {alias} ON TRUE"
    )
}

fn ims_overlay_select(alias: &str) -> String {
    ["score_spaq", "score_ava", "score_liqe", "score_topiq", "score_arniqa", "clip_quality_v0_score"]
        .iter()
        .map(|c| format!("{alias}.{c} AS {c}"))
        .collect::<Vec<_>>()
        .join(",\n            ")
}

impl Gallery {
    async fn probe_bool(&self, sql: &str) -> Result<bool> {
        let rows = self.db.query(sql, &[]).await?;
        Ok(rows.first().and_then(|r| r.get("supported")).and_then(Value::as_bool) == Some(true))
    }

    /// `visibleKeywordsSource`, probed only when a keyword filter applies.
    async fn keywords_source_for(&self, keyword: Option<&str>) -> Result<&'static str> {
        if keyword.is_none_or(str::is_empty) {
            return Ok("image_keywords");
        }
        let visible = self
            .probe_bool("SELECT to_regclass('public.localization_visible_image_keywords') IS NOT NULL AS supported")
            .await?;
        Ok(if visible { "localization_visible_image_keywords" } else { "image_keywords" })
    }

    /// `protectedBirdBboxSelect`.
    async fn protected_bird_bbox_select(&self) -> Result<String> {
        if self.config.localization.read_normalized_first == Some(true) {
            return Ok("(SELECT compat.bird_bbox FROM image_bird_bbox_compat compat WHERE compat.image_id = i.id) AS bird_bbox".into());
        }
        let supported = self
            .probe_bool(
                "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='localization_authority_control' AND column_name='selection_freshness_enabled') AS supported",
            )
            .await?;
        Ok(if supported {
            "CASE WHEN COALESCE((SELECT selection_freshness_enabled FROM localization_authority_control WHERE id=1), TRUE) THEN (SELECT compat.bird_bbox FROM image_bird_bbox_compat compat WHERE compat.image_id=i.id) ELSE i.bird_bbox END AS bird_bbox".into()
        } else {
            "i.bird_bbox".into()
        })
    }

    /// `normalizeImageRowOutput` (thumbnail path resolution; JSONB already parsed).
    fn normalize_image_row(&self, row: &mut Row) {
        let win = row.get("thumbnail_path_win").and_then(Value::as_str).map(str::to_string);
        let wsl = row.get("thumbnail_path").and_then(Value::as_str).map(str::to_string);
        if let Some(resolved) =
            paths::resolve_thumbnail_path_for_display(win.as_deref(), wsl.as_deref(), &self.config.paths, &self.gallery_root)
        {
            row.insert("thumbnail_path".into(), json!(resolved));
        }
        row.remove("thumbnail_path_win");
        if let Some(v) = row.get("is_capture_date_fallback").cloned() {
            let b = match v {
                Value::Bool(b) => b,
                Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
                _ => false,
            };
            row.insert("is_capture_date_fallback".into(), json!(b));
        }
    }

    /// Returns the count as node-pg does (int8 → string), `0` when there is no row.
    pub async fn get_image_count(&self, o: &ImageQueryOptions) -> Result<Value> {
        let mut params = Vec::new();
        let mut where_parts = Vec::new();
        push_folder_filter(&mut where_parts, &mut params, o, "folder_id");
        if let Some(r) = o.min_rating.filter(|r| *r > 0.0) {
            where_parts.push("rating >= ?".into());
            params.push(json!(r));
        }
        if let Some(l) = o.color_label.as_deref().filter(|l| !l.is_empty()) {
            where_parts.push("label = ?".into());
            params.push(json!(l));
        }
        let src = self.keywords_source_for(o.keyword.as_deref()).await?;
        push_keyword_filter(&mut where_parts, &mut params, o, "images.id", src);
        if let Some(d) = o.captured_date.as_deref().filter(|d| !d.is_empty()) {
            where_parts.push(format!(
                "EXISTS (\n            SELECT 1 FROM images ci\n            LEFT JOIN image_exif cex ON ci.id = cex.image_id\n            LEFT JOIN image_xmp cxm ON ci.id = cxm.image_id\n            WHERE ci.id = images.id\n            AND {} = ?\n        )",
                cast_date(CAPTURE_TS_CEX)
            ));
            params.push(json!(d));
        }
        push_clip_quality_filter(&mut where_parts, &mut params, o, "images.id");
        let where_clause = if where_parts.is_empty() { String::new() } else { format!("WHERE {}", where_parts.join(" AND ")) };
        let rows = self
            .db
            .query(&format!("SELECT COUNT(*)::bigint as \"count\" FROM images {where_clause}"), &params)
            .await?;
        Ok(rows.first().and_then(|r| r.get("count")).cloned().unwrap_or(json!(0)))
    }

    pub async fn get_images(&self, o: &ImageQueryOptions) -> Result<Vec<Row>> {
        let limit = o.limit.unwrap_or(50);
        let offset = o.offset.unwrap_or(0);
        let mut params = Vec::new();
        let mut where_parts = Vec::new();
        push_folder_filter(&mut where_parts, &mut params, o, "folder_id");
        if let Some(r) = o.min_rating.filter(|r| *r > 0.0) {
            where_parts.push("i.rating >= ?".into());
            params.push(json!(r));
        }
        if let Some(l) = o.color_label.as_deref().filter(|l| !l.is_empty()) {
            where_parts.push("i.label = ?".into());
            params.push(json!(l));
        }
        let src = self.keywords_source_for(o.keyword.as_deref()).await?;
        push_keyword_filter(&mut where_parts, &mut params, o, "i.id", src);
        if let Some(d) = o.captured_date.as_deref().filter(|d| !d.is_empty()) {
            where_parts.push(format!("{} = ?", cast_date(CAPTURE_TS)));
            params.push(json!(d));
        }
        push_clip_quality_filter(&mut where_parts, &mut params, o, "i.id");
        let where_clause = if where_parts.is_empty() { String::new() } else { format!("WHERE {}", where_parts.join(" AND ")) };

        let sort = build_image_sort_sql(o.sort_by.as_deref());
        let sort_order = if o.order.as_deref() == Some("ASC") { "ASC" } else { "DESC" };
        let is_capture_date_sort = sort.key == SortKey::Meta("capture_date".into());
        let order_by = if is_capture_date_sort {
            let nulls = if sort_order == "DESC" { "NULLS LAST" } else { "NULLS FIRST" };
            format!("i.created_at {sort_order} {nulls}, i.id {sort_order}")
        } else {
            let expr = if sort.order_expr.is_empty() { "i.score_general".to_string() } else { sort.order_expr.clone() };
            let nulls = if sort_order == "DESC" { " NULLS LAST" } else { "" };
            format!("{expr} {sort_order}{nulls}, i.id DESC")
        };
        let select_extra = if sort.select_extra.is_empty() { String::new() } else { format!(",\n            {}", sort.select_extra) };
        let join_sql = if sort.join_sql.is_empty() { String::new() } else { format!("\n        {}", sort.join_sql) };
        let bbox = self.protected_bird_bbox_select().await?;

        let sql = format!(
            "
        SELECT
            i.id,
            COALESCE(fp.path, i.file_path) as file_path,
            i.file_name,
            i.folder_id,
            i.score_general,
            i.score_technical,
            i.score_aesthetic,
            {ims},
            i.rating,
            i.label,
            i.created_at,
            i.thumbnail_path,
            i.thumbnail_path_win,
            {bbox},
            ex.af_metadata as af_metadata,
            {CAPTURE_TS} as capture_date,
            {CAPTURE_FALLBACK} as is_capture_date_fallback{select_extra}
        FROM images i
        LEFT JOIN file_paths fp ON i.id = fp.image_id AND fp.path_type = 'WIN'
            AND POSITION('/thumbnails/' IN fp.path) = 0
        LEFT JOIN image_exif ex ON i.id = ex.image_id
        LEFT JOIN image_xmp xm ON i.id = xm.image_id{overlay}{join_sql}
        {where_clause}
        ORDER BY {order_by}
        LIMIT ? OFFSET ?
    ",
            ims = ims_overlay_select("ims_legacy"),
            overlay = ims_overlay_join("ims_legacy", "i.id"),
        );
        params.push(json!(limit));
        params.push(json!(offset));
        let mut rows = self.db.query(&sql, &params).await?;
        for row in &mut rows {
            if let Some(model) = &sort.model_name_for_overlay {
                attach_model_sort_overlay(row, model);
            }
            self.normalize_image_row(row);
        }
        Ok(rows)
    }

    /// `db.getFolders` + the `db:get-folders` handler: local drive paths, existing dirs only.
    pub async fn get_folders(&self) -> Result<Vec<Row>> {
        let rows = self
            .db
            .query(
                "
        SELECT f.id, f.path, f.parent_id, f.is_fully_scored,
               COALESCE(ic.image_count, 0) AS image_count
        FROM folders f
        LEFT JOIN (
            SELECT folder_id, COUNT(1)::bigint AS image_count
            FROM images
            GROUP BY folder_id
        ) ic ON ic.folder_id = f.id
        ORDER BY f.path ASC
    ",
                &[],
            )
            .await?;
        let mut out = Vec::with_capacity(rows.len());
        for mut row in rows {
            let path = row.get("path").and_then(Value::as_str).unwrap_or_default().to_string();
            let local = if cfg!(windows) { paths::wsl_to_drive(&path) } else { path };
            if cfg!(windows) {
                let is_drive = local.len() >= 2 && local.as_bytes()[1] == b':' && local.as_bytes()[0].is_ascii_alphabetic();
                if !is_drive {
                    continue;
                }
            }
            if !tokio::fs::metadata(&local).await.map(|m| m.is_dir()).unwrap_or(false) {
                continue;
            }
            row.insert("path".into(), json!(local));
            out.push(row);
        }
        Ok(out)
    }

    pub async fn is_library_folder(&self, folder_path: &str) -> Result<bool> {
        let rows = self
            .db
            .query("SELECT id FROM folders WHERE path = ?", &[json!(paths::normalize_path_for_db(folder_path))])
            .await?;
        Ok(!rows.is_empty())
    }

    pub async fn find_image_by_file_path(&self, file_path: &str) -> Result<Option<i64>> {
        let rows = self
            .db
            .query("SELECT id FROM images WHERE file_path = ?", &[json!(paths::normalize_path_for_db(file_path))])
            .await?;
        Ok(rows.first().and_then(|r| r.get("id")).and_then(Value::as_i64))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sort_key_parsing_matches_typescript() {
        assert_eq!(parse_sort_key(None, "score_general"), SortKey::Composite("score_general".into()));
        assert_eq!(parse_sort_key(Some("capture_date"), "score_general"), SortKey::Meta("capture_date".into()));
        assert_eq!(parse_sort_key(Some("model:topiq"), "score_general"), SortKey::Model("topiq".into()));
        assert_eq!(parse_sort_key(Some("score_spaq"), "score_general"), SortKey::Model("spaq".into()));
        assert_eq!(parse_sort_key(Some("model:qpt_v2"), "score_general"), SortKey::Composite("score_general".into()));
        assert_eq!(parse_sort_key(Some("model:x'; DROP"), "score_general"), SortKey::Composite("score_general".into()));
        assert_eq!(parse_sort_key(Some("i.id; --"), "score_general"), SortKey::Composite("score_general".into()));
    }

    #[test]
    fn model_overlay_moves_score() {
        let mut row: Row = serde_json::from_value(json!({"id": 1, "model_sort_score": 0.7})).unwrap();
        attach_model_sort_overlay(&mut row, "topiq");
        assert_eq!(Value::Object(row), json!({"id": 1, "model_scores": {"topiq": 0.7}}));
    }

    #[test]
    fn folder_filter_prefers_ids() {
        let (mut w, mut p) = (vec![], vec![]);
        let o = ImageQueryOptions { folder_id: Some(9), folder_ids: Some(vec![1, 2]), ..Default::default() };
        push_folder_filter(&mut w, &mut p, &o, "folder_id");
        assert_eq!(w, vec!["folder_id IN (?, ?)"]);
        assert_eq!(p, vec![json!(1), json!(2)]);
    }
}
