//! App-level channels the renderer calls at startup: config views, sort options, backend status,
//! dates and eye keypoints. Ports of `electron/rendererApiConfig.ts`, `scoringSortOptions.ts`,
//! `backendConnection.ts` (one-shot check) and `db.ts` (`getDatesWithShots`, `getEyeKeypointsBatch`).

use crate::queries::ImageQueryOptions;
use crate::Gallery;
use anyhow::Result;
use serde_json::{json, Map, Value};

const EYE_MIN_CONFIDENCE: f64 = 0.8;
const CAPTURE_TS: &str = "COALESCE(ex.date_time_original, ex.create_date, xm.create_date, i.created_at)";

/// `STATIC_SORT_OPTIONS` + `FALLBACK_MODEL_SORT_OPTIONS` (backend model discovery not ported).
pub fn fallback_sort_options() -> Value {
    json!([
        { "value": "score_general", "label": "General Score", "group": "composite" },
        { "value": "score_technical", "label": "Technical Score", "group": "composite" },
        { "value": "score_aesthetic", "label": "Aesthetic Score", "group": "composite" },
        { "value": "capture_date", "label": "Capture Date", "group": "meta" },
        { "value": "id", "label": "ID", "group": "meta" },
        { "value": "model:spaq", "label": "SPAQ", "group": "model" },
        { "value": "model:ava", "label": "AVA", "group": "model" },
        { "value": "model:liqe", "label": "LIQE", "group": "model" },
    ])
}

impl Gallery {
    /// `system:get-config`. Electron returns the whole merged config, database password included;
    /// the spike redacts it (the renderer has no need for it).
    pub fn system_config_for_renderer(&self) -> Value {
        let mut cfg = self.raw_config.clone();
        if let Some(pg) = cfg.pointer_mut("/database/postgres").and_then(Value::as_object_mut) {
            if pg.contains_key("password") {
                pg.insert("password".into(), json!("********"));
            }
        }
        cfg
    }

    /// `resolveRendererApiConfig` (webui.lock port discovery not ported: config or 7860).
    pub fn renderer_api_config(&self) -> Value {
        let api = self.raw_config.get("api").and_then(Value::as_object);
        if let Some(url) = api.and_then(|a| a.get("url")).and_then(Value::as_str) {
            let url = url.trim_end_matches('/');
            let browser = api
                .and_then(|a| a.get("browserUrl"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.trim_end_matches('/'));
            return match browser {
                Some(b) => json!({ "url": url, "browserUrl": b }),
                None => json!({ "url": url }),
            };
        }
        let host = api.and_then(|a| a.get("host")).and_then(Value::as_str).unwrap_or("127.0.0.1");
        let port = api.and_then(|a| a.get("port")).and_then(Value::as_u64).unwrap_or(7860);
        json!({ "url": format!("http://{host}:{port}") })
    }

    /// One-shot `BackendConnection.check()`: GET `/api/health`.
    pub async fn backend_connection_status(&self) -> Value {
        let url = self.renderer_api_config()["url"].as_str().unwrap_or_default().to_string();
        let checked_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(5)).build();
        let result = match client {
            Ok(c) => c.get(format!("{url}/api/health")).send().await.and_then(|r| r.error_for_status()),
            Err(e) => Err(e),
        };
        match result {
            Ok(_) => json!({ "status": "connected", "url": url, "lastCheckedAt": checked_at, "error": null }),
            Err(e) => json!({ "status": "disconnected", "url": url, "lastCheckedAt": checked_at, "error": e.to_string() }),
        }
    }

    /// `getDatesWithShots`.
    pub async fn get_dates_with_shots(&self, o: &ImageQueryOptions) -> Result<Vec<String>> {
        let mut params = Vec::new();
        let mut where_parts: Vec<String> = Vec::new();
        match (&o.folder_ids, o.folder_id) {
            (Some(ids), _) if !ids.is_empty() => {
                where_parts.push(format!("i.folder_id IN ({})", vec!["?"; ids.len()].join(", ")));
                params.extend(ids.iter().map(|i| json!(i)));
            }
            (_, Some(id)) if id != 0 => {
                where_parts.push("i.folder_id = ?".into());
                params.push(json!(id));
            }
            _ => {}
        }
        if let Some(r) = o.min_rating.filter(|r| *r > 0.0) {
            where_parts.push("i.rating >= ?".into());
            params.push(json!(r));
        }
        if let Some(l) = o.color_label.as_deref().filter(|l| !l.is_empty()) {
            where_parts.push("i.label = ?".into());
            params.push(json!(l));
        }
        if o.keyword.as_deref().is_some_and(|k| !k.is_empty()) {
            anyhow::bail!("keyword filter not ported for getDatesWithShots");
        }
        let where_clause = if where_parts.is_empty() { String::new() } else { format!("WHERE {}", where_parts.join(" AND ")) };
        let sql = format!(
            "SELECT DISTINCT ({CAPTURE_TS})::date::text as capture_date
        FROM images i
        LEFT JOIN image_exif ex ON i.id = ex.image_id
        LEFT JOIN image_xmp xm ON i.id = xm.image_id
        {where_clause}
        ORDER BY capture_date DESC"
        );
        let rows = self.db.query(&sql, &params).await?;
        Ok(rows.iter().filter_map(|r| r.get("capture_date").and_then(Value::as_str).map(str::to_string)).collect())
    }

    /// `getEyeKeypointsBatch`: `{ [imageId]: { display_width, display_height, points[] } }`.
    pub async fn get_eye_keypoints(&self, ids: &[i64]) -> Result<Map<String, Value>> {
        let mut unique: Vec<i64> = ids.iter().copied().filter(|i| *i > 0).collect();
        unique.sort_unstable();
        unique.dedup();
        let mut out = Map::new();
        if unique.is_empty() {
            return Ok(out);
        }
        let sql = format!(
            "SELECT r.image_id, r.display_width, r.display_height, k.name, k.x, k.y, k.confidence
        FROM image_localization_runs r
        JOIN image_regions g ON g.localization_run_id = r.id AND g.rank = 0
        JOIN image_keypoint_runs kr ON kr.region_id = g.id AND kr.is_current AND kr.status = 'detected'
        JOIN image_region_keypoints k ON k.keypoint_run_id = kr.id
        WHERE r.image_id IN ({})
          AND r.detector_key = 'bird' AND r.is_current
          AND r.display_width > 0 AND r.display_height > 0
          AND k.visible AND k.confidence >= {EYE_MIN_CONFIDENCE} AND k.name IN ('left_eye', 'right_eye')",
            vec!["?"; unique.len()].join(", ")
        );
        let params: Vec<Value> = unique.iter().map(|i| json!(i)).collect();
        let rows = match self.db.query(&sql, &params).await {
            Ok(r) => r,
            Err(e) if e.to_string().starts_with("42P01") => return Ok(out),
            Err(e) => return Err(e),
        };
        let num = |v: Option<&Value>| v.and_then(|v| v.as_f64().or_else(|| v.as_str()?.parse().ok()));
        for row in rows {
            let Some(id) = num(row.get("image_id")) else { continue };
            let entry = out.entry((id as i64).to_string()).or_insert_with(|| {
                json!({
                    "display_width": num(row.get("display_width")),
                    "display_height": num(row.get("display_height")),
                    "points": [],
                })
            });
            if let Some(points) = entry.get_mut("points").and_then(Value::as_array_mut) {
                points.push(json!({
                    "name": row.get("name"),
                    "x": num(row.get("x")),
                    "y": num(row.get("y")),
                    "confidence": num(row.get("confidence")),
                }));
            }
        }
        Ok(out)
    }
}
