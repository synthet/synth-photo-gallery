//! Decodes JPEG files for the GPU, upright.

use anyhow::{Context as _, Result};
use gpui_kit::RenderImage;
use image::{DynamicImage, ImageDecoder as _, ImageReader};
use std::io::Cursor;
use std::sync::Arc;

/// The largest side GPUI can upload on Windows.
pub const MAX_EDGE: u32 = 16_384;

/// Decodes `file`, applies its EXIF orientation once, and scales it down to at most `max_edge` pixels a side.
pub fn decode(file: &[u8], max_edge: u32) -> Result<Arc<RenderImage>> {
    let mut decoder = ImageReader::new(Cursor::new(file))
        .with_guessed_format()?
        .into_decoder()
        .context("not an image this viewer can read")?;
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?;
    if image.width().max(image.height()) > max_edge {
        image = image.thumbnail(max_edge, max_edge);
    }
    image.apply_orientation(orientation);
    let mut pixels = image.into_rgba8();
    // GPUI wants BGRA.
    for pixel in pixels.pixels_mut() {
        pixel.0.swap(0, 2);
    }
    Ok(Arc::new(RenderImage::new([image::Frame::new(pixels)])))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::jpeg::JpegEncoder;
    use image::{ImageEncoder as _, Rgb, RgbImage};

    const RED: [u8; 3] = [255, 0, 0];
    const GREEN: [u8; 3] = [0, 255, 0];
    const BLUE: [u8; 3] = [0, 0, 255];
    const WHITE: [u8; 3] = [255, 255, 255];

    /// A 600 × 400 JPEG as stored by a camera: top left red, top right green, bottom left blue,
    /// bottom right white, with an EXIF orientation.
    fn jpeg(orientation: u8) -> Vec<u8> {
        let pixels = RgbImage::from_fn(600, 400, |x, y| Rgb(match (x < 300, y < 200) {
            (true, true) => RED,
            (false, true) => GREEN,
            (true, false) => BLUE,
            (false, false) => WHITE,
        }));
        let mut exif = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        exif.extend([orientation, 0, 0, 0, 0, 0, 0, 0]);
        let mut file = Vec::new();
        let mut encoder = JpegEncoder::new(&mut file);
        encoder.set_exif_metadata(exif).unwrap();
        encoder.write_image(&pixels, 600, 400, image::ExtendedColorType::Rgb8).unwrap();
        file
    }

    /// Size, then the colours near the top left and top right corners, in RGB.
    fn layout(image: &RenderImage) -> ((i32, i32), [u8; 3], [u8; 3]) {
        let size = image.size(0);
        let (width, height) = (size.width.0 as usize, size.height.0 as usize);
        let bytes = image.as_bytes(0).unwrap();
        let rgb = |x: usize, y: usize| {
            let at = (y * width + x) * 4;
            [bytes[at + 2], bytes[at + 1], bytes[at]].map(|c| if c > 127 { 255 } else { 0 })
        };
        ((width as i32, height as i32), rgb(width / 10, height / 10), rgb(width - width / 10, height / 10))
    }

    /// Regression test for every EXIF orientation: each is turned upright exactly once.
    #[test]
    fn every_orientation_displays_upright() {
        let expected = [
            (1, (600, 400), RED, GREEN),
            (2, (600, 400), GREEN, RED),
            (3, (600, 400), WHITE, BLUE),
            (4, (600, 400), BLUE, WHITE),
            (5, (400, 600), RED, BLUE),
            (6, (400, 600), BLUE, RED),
            (7, (400, 600), WHITE, GREEN),
            (8, (400, 600), GREEN, WHITE),
        ];
        for (orientation, size, top_left, top_right) in expected {
            let image = decode(&jpeg(orientation), MAX_EDGE).unwrap();
            assert_eq!(layout(&image), (size, top_left, top_right), "orientation {orientation}");
        }
    }

    #[test]
    fn scales_down_to_the_largest_side_allowed() {
        let image = decode(&jpeg(6), 300).unwrap();
        assert_eq!(layout(&image).0, (200, 300));
    }

    #[test]
    fn a_file_that_is_not_an_image_fails() {
        assert!(decode(b"not an image", MAX_EDGE).is_err());
    }
}
