//! PostgreSQL connector (port of `electron/db/provider.ts` for `engine = postgres`).
//!
//! * SQL keeps the `?` placeholders used throughout `electron/db.ts`; they are rewritten to
//!   `$1..$n` exactly like `sqlQuestionMarksToPgNumbered`.
//! * Parameters arrive as JSON (from the renderer) and are bound to whatever type Postgres
//!   infers for each placeholder, which mirrors node-pg's untyped text parameters.
//! * Rows come back as JSON objects via `row_to_json`, so every port can keep the hand-written
//!   SQL instead of declaring a Rust struct per query.

use crate::config::PostgresConfig;
use anyhow::{anyhow, Context, Result};
use bytes::BytesMut;
use serde_json::{Map, Value};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use std::error::Error as StdError;
use tokio_postgres::types::{to_sql_checked, IsNull, ToSql, Type};
use tokio_postgres::NoTls;

/// `sqlQuestionMarksToPgNumbered`: `?` outside string literals → `$n` (`''` is an escaped quote).
pub fn question_marks_to_numbered(sql: &str) -> (String, usize) {
    let mut out = String::with_capacity(sql.len() + 16);
    let mut n = 0usize;
    let mut in_string = false;
    let mut chars = sql.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\'' {
            if in_string && chars.peek() == Some(&'\'') {
                chars.next();
                out.push_str("''");
                continue;
            }
            in_string = !in_string;
            out.push(c);
        } else if c == '?' && !in_string {
            n += 1;
            out.push('$');
            out.push_str(&n.to_string());
        } else {
            out.push(c);
        }
    }
    (out, n)
}

/// A JSON value bound to the type Postgres inferred for its placeholder.
#[derive(Debug)]
pub struct JsonParam(pub Value);

fn as_f64(v: &Value) -> Result<f64, Box<dyn StdError + Sync + Send>> {
    match v {
        Value::Number(n) => n.as_f64().ok_or_else(|| "number out of range".into()),
        Value::String(s) => Ok(s.trim().parse::<f64>()?),
        Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        _ => Err(format!("cannot bind {v} as a number").into()),
    }
}

fn as_i64(v: &Value) -> Result<i64, Box<dyn StdError + Sync + Send>> {
    match v {
        Value::Number(n) => n
            .as_i64()
            .or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64))
            .ok_or_else(|| format!("cannot bind {n} as an integer").into()),
        Value::String(s) => Ok(s.trim().parse::<i64>()?),
        Value::Bool(b) => Ok(i64::from(*b)),
        _ => Err(format!("cannot bind {v} as an integer").into()),
    }
}

fn as_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

impl ToSql for JsonParam {
    fn to_sql(&self, ty: &Type, out: &mut BytesMut) -> Result<IsNull, Box<dyn StdError + Sync + Send>> {
        let v = &self.0;
        if v.is_null() {
            return Ok(IsNull::Yes);
        }
        match *ty {
            Type::BOOL => match v {
                Value::Bool(b) => b.to_sql(ty, out),
                other => (as_i64(other)? != 0).to_sql(ty, out),
            },
            Type::INT2 => i16::try_from(as_i64(v)?)?.to_sql(ty, out),
            Type::INT4 => i32::try_from(as_i64(v)?)?.to_sql(ty, out),
            Type::INT8 => as_i64(v)?.to_sql(ty, out),
            Type::FLOAT4 => (as_f64(v)? as f32).to_sql(ty, out),
            Type::FLOAT8 => as_f64(v)?.to_sql(ty, out),
            Type::TEXT | Type::VARCHAR | Type::BPCHAR | Type::NAME | Type::UNKNOWN => as_text(v).to_sql(ty, out),
            Type::DATE => {
                let s = as_text(v);
                let day = s.get(..10).unwrap_or(&s);
                chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")?.to_sql(ty, out)
            }
            Type::TIMESTAMP => {
                let s = as_text(v);
                let parsed = chrono::DateTime::parse_from_rfc3339(&s)
                    .map(|d| d.naive_local())
                    .or_else(|_| chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S"))?;
                parsed.to_sql(ty, out)
            }
            Type::TIMESTAMPTZ => {
                chrono::DateTime::parse_from_rfc3339(&as_text(v))?.with_timezone(&chrono::Utc).to_sql(ty, out)
            }
            Type::JSON | Type::JSONB => v.to_sql(ty, out),
            _ => Err(format!("unsupported parameter type {ty}").into()),
        }
    }

    fn accepts(_ty: &Type) -> bool {
        true
    }

    to_sql_checked!();
}

pub type Row = Map<String, Value>;

/// node-pg's default pool size; the renderer issues several queries in parallel at startup.
const POOL_MAX: usize = 10;

pub struct Db {
    pool: Pool,
}

impl Db {
    /// Every session starts read-only, so PostgreSQL itself refuses a write sent by mistake.
    pub fn new(cfg: PostgresConfig) -> Result<Self> {
        let mut pg = tokio_postgres::Config::new();
        pg.host(cfg.host.as_deref().unwrap_or("127.0.0.1"))
            .port(cfg.port.unwrap_or(5432))
            .dbname(cfg.database.as_deref().unwrap_or("image_scoring"))
            .user(cfg.user.as_deref().unwrap_or("postgres"))
            .application_name("driftara-gallery-native")
            .options("-c default_transaction_read_only=on")
            .connect_timeout(std::time::Duration::from_secs(5));
        if let Some(pw) = cfg.password.as_deref() {
            pg.password(pw);
        }
        let manager = Manager::from_config(pg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
        let pool = Pool::builder(manager)
            .max_size(POOL_MAX)
            .runtime(deadpool_postgres::Runtime::Tokio1)
            .build()
            .context("build PostgreSQL pool")?;
        Ok(Self { pool })
    }

    async fn client(&self) -> Result<deadpool_postgres::Object> {
        self.pool.get().await.context("connect to PostgreSQL")
    }

    /// Runs `?`-style SQL and returns each row as a JSON object keyed by column alias.
    pub async fn query(&self, sql: &str, params: &[Value]) -> Result<Vec<Row>> {
        let (numbered, count) = question_marks_to_numbered(sql);
        if count != params.len() {
            return Err(anyhow!("placeholder count {count} != param count {}", params.len()));
        }
        let wrapped = format!("SELECT row_to_json(t) AS r FROM ({numbered}) t");
        let bound: Vec<JsonParam> = params.iter().cloned().map(JsonParam).collect();
        let refs: Vec<&(dyn ToSql + Sync)> = bound.iter().map(|p| p as &(dyn ToSql + Sync)).collect();
        let client = self.client().await?;
        // node-pg returns int8 and numeric as strings; the renderer was written against that
        // (e.g. AppContent's count poll only refreshes when the count is a real number).
        let stmt = client.prepare_cached(numbered.as_str()).await.map_err(describe_pg_error)?;
        let as_string: Vec<String> = stmt
            .columns()
            .iter()
            .filter(|c| matches!(*c.type_(), Type::INT8 | Type::NUMERIC))
            .map(|c| c.name().to_string())
            .collect();
        let wrapped_stmt = client.prepare_cached(wrapped.as_str()).await.map_err(describe_pg_error)?;
        let rows = client.query(&wrapped_stmt, &refs).await.map_err(describe_pg_error)?;
        rows.into_iter()
            .map(|r| match r.try_get::<_, Value>(0)? {
                Value::Object(mut m) => {
                    node_pg_compat(&mut m, &as_string);
                    Ok(m)
                }
                other => Err(anyhow!("row_to_json returned {other}")),
            })
            .collect()
    }

    pub async fn check_connection(&self) -> bool {
        match self.client().await {
            Ok(c) => c.simple_query("SELECT 1").await.is_ok(),
            Err(e) => {
                log::warn!("[DB] check_connection failed: {e:#}");
                false
            }
        }
    }
}

/// Turns JSON numbers in the given columns into strings, matching node-pg's int8/numeric parsing.
pub fn node_pg_compat(row: &mut Row, string_columns: &[String]) {
    for name in string_columns {
        if let Some(v) = row.get_mut(name) {
            if let Value::Number(n) = v {
                *v = Value::String(n.to_string());
            }
        }
    }
}

fn describe_pg_error(e: tokio_postgres::Error) -> anyhow::Error {
    match e.as_db_error() {
        Some(db) => anyhow!("{}: {}", db.code().code(), db.message()),
        None => anyhow!(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Needs a PostgreSQL server on 127.0.0.1: GALLERY_TEST_PG_PASSWORD, and GALLERY_TEST_PG_PORT
    /// when it is not 5432. The write runs in a transaction that is always rolled back.
    #[tokio::test]
    #[ignore = "needs a PostgreSQL server"]
    async fn a_write_is_refused() {
        let db = Db::new(PostgresConfig {
            port: std::env::var("GALLERY_TEST_PG_PORT").ok().map(|p| p.parse().unwrap()),
            database: Some("postgres".into()),
            password: std::env::var("GALLERY_TEST_PG_PASSWORD").ok(),
            ..Default::default()
        })
        .unwrap();
        assert!(db.check_connection().await);

        let client = db.client().await.unwrap();
        let write = client.batch_execute("BEGIN; CREATE TABLE gallery_native_write_probe (id int)").await;
        client.batch_execute("ROLLBACK").await.unwrap();
        let error = write.expect_err("the write must be refused");
        assert_eq!(error.code().unwrap().code(), "25006", "read_only_sql_transaction: {error}");
    }

    #[test]
    fn placeholders_outside_strings_only() {
        let (sql, n) = question_marks_to_numbered("SELECT '?', 'it''s ?' FROM t WHERE a = ? AND b IN (?, ?)");
        assert_eq!(sql, "SELECT '?', 'it''s ?' FROM t WHERE a = $1 AND b IN ($2, $3)");
        assert_eq!(n, 3);
    }

    #[test]
    fn node_pg_compat_stringifies_listed_columns_only() {
        let mut row: Row = serde_json::from_value(serde_json::json!({"count": 80820, "id": 7, "x": null})).unwrap();
        node_pg_compat(&mut row, &["count".into(), "x".into()]);
        assert_eq!(Value::Object(row), serde_json::json!({"count": "80820", "id": 7, "x": null}));
    }

    #[test]
    fn binds_by_inferred_type() {
        let mut out = BytesMut::new();
        assert!(JsonParam(Value::from("12")).to_sql(&Type::INT4, &mut out).is_ok());
        assert!(JsonParam(Value::from(3)).to_sql(&Type::TEXT, &mut out).is_ok());
        assert!(JsonParam(Value::from("2026-11-07")).to_sql(&Type::DATE, &mut out).is_ok());
        assert!(JsonParam(Value::from(1.5)).to_sql(&Type::INT4, &mut out).is_err());
        assert!(matches!(JsonParam(Value::Null).to_sql(&Type::INT4, &mut out), Ok(IsNull::Yes)));
    }
}
