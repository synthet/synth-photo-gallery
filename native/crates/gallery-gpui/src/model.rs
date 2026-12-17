//! Typed views of the JSON rows `gallery-core` returns.

use gallery_core::db::Row;
use gpui_kit::SharedString;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub id: i64,
    pub name: SharedString,
    pub parent: SharedString,
    pub image_count: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Photo {
    pub name: SharedString,
    /// The original file, as the database stores it.
    pub path: Option<SharedString>,
    /// Absolute path of the thumbnail file.
    pub thumbnail: Option<SharedString>,
}

/// node-pg returns int8 as a string and int4 as a number; `gallery-core` keeps that.
pub fn integer(value: &Value) -> Option<i64> {
    match value {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// The folders that hold images. The table also has a row for every parent folder.
pub fn folders_with_images(rows: &[Row]) -> Vec<Folder> {
    rows.iter()
        .filter_map(|row| {
            let path = row.get("path")?.as_str()?.trim_end_matches('/');
            let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
            Some(Folder {
                id: integer(row.get("id")?)?,
                name: name.to_string().into(),
                parent: parent.to_string().into(),
                image_count: integer(row.get("image_count")?)?.try_into().ok()?,
            })
        })
        .filter(|folder| folder.image_count > 0)
        .collect()
}

/// One photo per row, so that a photo's position in the folder stays right.
pub fn photos(rows: &[Row]) -> Vec<Photo> {
    let text = |row: &Row, key: &str| row.get(key)?.as_str().map(|text| SharedString::from(text.to_string()));
    rows.iter()
        .map(|row| Photo {
            name: text(row, "file_name").unwrap_or_default(),
            path: text(row, "file_path"),
            thumbnail: text(row, "thumbnail_path"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_a_photo_for_every_row() {
        let rows: Vec<Row> = [
            json!({"id": 1, "file_name": "a.NEF", "file_path": "D:/Photos/a.NEF", "thumbnail_path": "D:\\thumbs\\a.jpg"}),
            json!({"id": 2, "file_name": null, "file_path": null, "thumbnail_path": null}),
        ]
        .into_iter()
        .map(|v| v.as_object().unwrap().clone())
        .collect();
        assert_eq!(
            photos(&rows),
            [
                Photo {
                    name: "a.NEF".into(),
                    path: Some("D:/Photos/a.NEF".into()),
                    thumbnail: Some("D:\\thumbs\\a.jpg".into()),
                },
                Photo { name: "".into(), path: None, thumbnail: None },
            ]
        );
    }

    #[test]
    fn keeps_folders_with_images_and_splits_the_path() {
        let rows: Vec<Row> = [
            json!({"id": 1, "path": "D:/Photos", "image_count": "0"}),
            json!({"id": 2, "path": "D:/Photos/2026-12-01", "image_count": "156"}),
            json!({"id": "3", "path": "D:/Photos/2026-12-02/", "image_count": 2}),
            json!({"id": 4, "path": null, "image_count": "9"}),
        ]
        .into_iter()
        .map(|v| v.as_object().unwrap().clone())
        .collect();
        let folder = |id, name: &str, image_count| Folder {
            id,
            name: name.to_string().into(),
            parent: "D:/Photos".into(),
            image_count,
        };
        assert_eq!(folders_with_images(&rows), [folder(2, "2026-12-01", 156), folder(3, "2026-12-02", 2)]);
    }
}
