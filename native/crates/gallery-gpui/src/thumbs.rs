//! Decodes thumbnails and caches them up to a byte limit.

use anyhow::Result;
use gpui_kit::RenderImage;
use image::{DynamicImage, ImageDecoder as _, ImageReader};
use std::collections::HashMap;
use std::io::Cursor;
use std::ops::Range;
use std::sync::Arc;

/// Longest side of a decoded thumbnail, in pixels. The files are 512.
const EDGE: u32 = 384;

/// Decodes a thumbnail file for the GPU, upright.
pub fn decode(file: &[u8]) -> Result<Arc<RenderImage>> {
    let mut decoder = ImageReader::new(Cursor::new(file)).with_guessed_format()?.into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?;
    if image.width().max(image.height()) > EDGE {
        image = image.thumbnail(EDGE, EDGE);
    }
    image.apply_orientation(orientation);
    let mut pixels = image.into_rgba8();
    // GPUI wants BGRA.
    for pixel in pixels.pixels_mut() {
        pixel.0.swap(0, 2);
    }
    Ok(Arc::new(RenderImage::new([image::Frame::new(pixels)])))
}

fn size_of(image: &RenderImage) -> usize {
    image.as_bytes(0).map_or(0, <[u8]>::len)
}

struct Entry {
    image: Arc<RenderImage>,
    used: u64,
}

/// Thumbnails by position in the folder. GPUI keeps every image it has drawn on the GPU until
/// `Window::drop_image`, so the caller must pass each image that leaves the cache to it.
pub struct ThumbCache {
    limit: usize,
    bytes: usize,
    clock: u64,
    /// The positions on screen. These are never evicted.
    wanted: Range<usize>,
    entries: HashMap<usize, Entry>,
}

impl ThumbCache {
    pub fn new(limit: usize) -> Self {
        Self { limit, bytes: 0, clock: 0, wanted: 0..0, entries: HashMap::new() }
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn get(&self, position: usize) -> Option<&Arc<RenderImage>> {
        self.entries.get(&position).map(|entry| &entry.image)
    }

    pub fn set_wanted(&mut self, wanted: Range<usize>) {
        self.clock += 1;
        for position in wanted.clone() {
            if let Some(entry) = self.entries.get_mut(&position) {
                entry.used = self.clock;
            }
        }
        self.wanted = wanted;
    }

    /// Adds an image and returns those that had to go, longest unused first. When the images on
    /// screen already fill the cache, the new image itself is returned.
    #[must_use]
    pub fn insert(&mut self, position: usize, image: Arc<RenderImage>) -> Vec<Arc<RenderImage>> {
        let size = size_of(&image);
        let mut gone = Vec::new();
        while self.bytes + size > self.limit {
            let oldest = self
                .entries
                .iter()
                .filter(|(position, _)| !self.wanted.contains(position))
                .min_by_key(|(_, entry)| entry.used)
                .map(|(position, _)| *position);
            let Some(entry) = oldest.and_then(|position| self.entries.remove(&position)) else {
                gone.push(image);
                return gone;
            };
            self.bytes -= size_of(&entry.image);
            gone.push(entry.image);
        }
        self.bytes += size;
        if let Some(old) = self.entries.insert(position, Entry { image, used: self.clock }) {
            self.bytes -= size_of(&old.image);
            gone.push(old.image);
        }
        gone
    }

    #[must_use]
    pub fn clear(&mut self) -> Vec<Arc<RenderImage>> {
        self.bytes = 0;
        self.entries.drain().map(|(_, entry)| entry.image).collect()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::codecs::jpeg::JpegEncoder;
    use image::{ImageEncoder as _, Rgb, RgbImage, RgbaImage};

    /// 10 × 10 pixels: 400 bytes.
    pub(crate) fn small_image() -> Arc<RenderImage> {
        Arc::new(RenderImage::new([image::Frame::new(RgbaImage::new(10, 10))]))
    }

    fn ids(images: &[Arc<RenderImage>]) -> Vec<usize> {
        images.iter().map(|image| image.id.0).collect()
    }

    #[test]
    fn evicts_the_longest_unused_first() {
        let mut cache = ThumbCache::new(1200);
        let images: Vec<_> = (0..4).map(|_| small_image()).collect();
        for (position, image) in images.iter().take(3).enumerate() {
            cache.set_wanted(position..position + 1);
            assert!(cache.insert(position, image.clone()).is_empty());
        }
        cache.set_wanted(0..1);
        cache.set_wanted(3..4);
        let gone = cache.insert(3, images[3].clone());
        assert_eq!(ids(&gone), [images[1].id.0]);
        assert_eq!((cache.bytes(), cache.len()), (1200, 3));
    }

    #[test]
    fn never_evicts_what_is_on_screen() {
        let mut cache = ThumbCache::new(800);
        cache.set_wanted(0..3);
        assert!(cache.insert(0, small_image()).is_empty());
        assert!(cache.insert(1, small_image()).is_empty());
        let third = small_image();
        assert_eq!(ids(&cache.insert(2, third.clone())), [third.id.0]);
        assert!(cache.get(0).is_some() && cache.get(1).is_some() && cache.get(2).is_none());
        assert_eq!(cache.bytes(), 800);
    }

    #[test]
    fn clearing_returns_every_image() {
        let mut cache = ThumbCache::new(800);
        assert!(cache.insert(0, small_image()).is_empty());
        assert!(cache.insert(1, small_image()).is_empty());
        assert_eq!(cache.clear().len(), 2);
        assert_eq!((cache.bytes(), cache.len()), (0, 0));
    }

    /// A 600 × 400 JPEG, left half red, with an EXIF orientation.
    fn jpeg(orientation: u8) -> Vec<u8> {
        let pixels = RgbImage::from_fn(600, 400, |x, _| if x < 300 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) });
        let mut exif = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        exif.extend([orientation, 0, 0, 0, 0, 0, 0, 0]);
        let mut file = Vec::new();
        let mut encoder = JpegEncoder::new(&mut file);
        encoder.set_exif_metadata(exif).unwrap();
        encoder.write_image(&pixels, 600, 400, image::ExtendedColorType::Rgb8).unwrap();
        file
    }

    fn size_and_first_pixel(image: &RenderImage) -> ((i32, i32), [u8; 3]) {
        let size = image.size(0);
        let bytes = image.as_bytes(0).unwrap();
        ((size.width.0, size.height.0), [bytes[0], bytes[1], bytes[2]].map(|c| if c > 127 { 255 } else { 0 }))
    }

    #[test]
    fn decodes_small_upright_and_bgra() {
        const RED: [u8; 3] = [0, 0, 255];
        const BLUE: [u8; 3] = [255, 0, 0];
        assert_eq!(size_and_first_pixel(&decode(&jpeg(1)).unwrap()), ((384, 256), RED));
        assert_eq!(size_and_first_pixel(&decode(&jpeg(3)).unwrap()), ((384, 256), BLUE));
        assert_eq!(size_and_first_pixel(&decode(&jpeg(8)).unwrap()), ((256, 384), BLUE));
        assert!(decode(b"not an image").is_err());
    }
}
