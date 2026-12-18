//! The thumbnail grid of one folder. Only the rows on screen are drawn; pages of rows and
//! thumbnails load as they come into view.

use crate::model::Photo;
use crate::thumbs::ThumbCache;
use crate::viewer::PhotoView;
use anyhow::Result;
use gpui_kit::component::{ActiveTheme, scroll::ScrollableElement};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, Entity, ObjectFit, RenderImage, ScrollStrategy, SharedString, Subscription,
    UniformListScrollHandle, Window, div, img, px, uniform_list,
};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::ops::Range;
use std::pin::Pin;
use std::sync::Arc;

/// Photos per query.
pub const PAGE: usize = 200;
const PAGES_IN_FLIGHT: usize = 2;
const THUMBS_IN_FLIGHT: usize = 8;
/// Decoded thumbnails kept in memory, with as much again on the GPU. A full 4K window needs about 90 MiB.
pub const CACHE_BYTES: usize = 128 << 20;

const CARD_WIDTH: f32 = 220.;
const ROW_HEIGHT: f32 = 184.;

pub type Load<T> = Pin<Box<dyn Future<Output = Result<T>>>>;

/// Where a folder's photos come from.
pub trait Source {
    fn count(&self, cx: &App) -> Load<usize>;
    /// Up to `PAGE` photos from `offset`, in a fixed order.
    fn page(&self, offset: usize, cx: &App) -> Load<Vec<Photo>>;
    fn thumbnail(&self, path: &str, cx: &App) -> Load<Arc<RenderImage>>;
    /// The photo at full size: its embedded preview for a RAW file.
    fn image(&self, path: &str, cx: &App) -> Load<Arc<RenderImage>>;
}

pub struct Grid {
    source: Box<dyn Source>,
    /// `None` until the count arrives.
    count: Option<usize>,
    error: Option<SharedString>,
    pages: HashMap<usize, Vec<Photo>>,
    loading_pages: HashSet<usize>,
    failed_pages: HashSet<usize>,
    thumbs: ThumbCache,
    loading_thumbs: HashSet<usize>,
    failed_thumbs: HashSet<usize>,
    /// The photos on screen fill the cache; nothing more loads until others are on screen.
    cache_full: bool,
    columns: usize,
    /// Rows drawn last.
    rows: Range<usize>,
    /// Photos in those rows, as of the last `load_visible`.
    visible: Range<usize>,
    scroll: UniformListScrollHandle,
    /// The photo open at full size.
    photo_view: Option<Entity<PhotoView>>,
    _release: Subscription,
}

impl Grid {
    pub fn new(source: Box<dyn Source>, cache_bytes: usize, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let count = source.count(cx);
        cx.spawn(async move |this, cx| {
            let count = count.await;
            this.update(cx, |grid, cx| {
                match count {
                    Ok(count) => grid.count = Some(count),
                    Err(e) => grid.fail("The photos could not be counted", &e),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        Self {
            source,
            count: None,
            error: None,
            pages: HashMap::new(),
            loading_pages: HashSet::new(),
            failed_pages: HashSet::new(),
            thumbs: ThumbCache::new(cache_bytes),
            loading_thumbs: HashSet::new(),
            failed_thumbs: HashSet::new(),
            cache_full: false,
            columns: 1,
            rows: 0..0,
            visible: 0..0,
            scroll: UniformListScrollHandle::new(),
            photo_view: None,
            _release: cx.on_release_in(window, |grid, window, _| release(grid.thumbs.clear(), window)),
        }
    }

    fn fail(&mut self, what: &str, e: &anyhow::Error) {
        log::error!("[Grid] {what}: {e:#}");
        self.error = Some(format!("{what}: {e:#}").into());
    }

    pub(crate) fn photo(&self, position: usize) -> Option<&Photo> {
        self.pages.get(&(position / PAGE))?.get(position % PAGE)
    }

    pub(crate) fn count(&self) -> usize {
        self.count.unwrap_or(0)
    }

    pub(crate) fn source(&self) -> &dyn Source {
        self.source.as_ref()
    }

    #[cfg(test)]
    pub(crate) fn photo_view(&self) -> Option<Entity<PhotoView>> {
        self.photo_view.clone()
    }

    pub(crate) fn open(&mut self, position: usize, window: &mut Window, cx: &mut Context<Self>) {
        let grid = cx.entity();
        self.photo_view = Some(cx.new(|cx| PhotoView::new(&grid, position, window, cx)));
        cx.notify();
    }

    pub(crate) fn close_photo(&mut self, cx: &mut Context<Self>) {
        self.photo_view = None;
        cx.notify();
    }

    /// Brings the row of `position` into view, which also loads its page.
    pub(crate) fn scroll_to(&mut self, position: usize, cx: &mut Context<Self>) {
        self.scroll.scroll_to_item(position / self.columns, ScrollStrategy::Center);
        cx.notify();
    }

    /// Starts loading what the rows on screen still need. Runs after every frame, and every load
    /// that ends draws a new one, so a long scroll skips what it has already passed.
    fn load_visible(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let count = self.count.unwrap_or(0);
        let visible = (self.rows.start * self.columns).min(count)..(self.rows.end * self.columns).min(count);
        if visible.is_empty() {
            return;
        }
        if visible != self.visible {
            self.cache_full = false;
            self.visible = visible.clone();
            self.thumbs.set_wanted(visible.clone());
        }

        // Half a page ahead, so that slow scrolling doesn't reach blank cards.
        let last = (visible.end - 1 + PAGE / 2).min(count - 1);
        for page in visible.start / PAGE..=last / PAGE {
            if self.loading_pages.len() >= PAGES_IN_FLIGHT {
                break;
            }
            if !self.pages.contains_key(&page) && !self.failed_pages.contains(&page) && self.loading_pages.insert(page) {
                self.load_page(page, cx);
            }
        }

        for position in visible {
            if self.cache_full || self.loading_thumbs.len() >= THUMBS_IN_FLIGHT {
                break;
            }
            if self.thumbs.get(position).is_some() || self.failed_thumbs.contains(&position) {
                continue;
            }
            let Some(path) = self.photo(position).and_then(|photo| photo.thumbnail.clone()) else { continue };
            if self.loading_thumbs.insert(position) {
                self.load_thumbnail(position, &path, window, cx);
            }
        }
    }

    fn load_page(&self, page: usize, cx: &mut Context<Self>) {
        let photos = self.source.page(page * PAGE, cx);
        cx.spawn(async move |this, cx| {
            let photos = photos.await;
            this.update(cx, |grid, cx| {
                grid.loading_pages.remove(&page);
                match photos {
                    Ok(photos) => {
                        grid.pages.insert(page, photos);
                    }
                    Err(e) => {
                        grid.failed_pages.insert(page);
                        grid.fail("Some photos could not be loaded", &e);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn load_thumbnail(&self, position: usize, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        let image = self.source.thumbnail(path, cx);
        cx.spawn_in(window, async move |this, cx| {
            let image = image.await;
            this.update_in(cx, |grid, window, cx| {
                grid.loading_thumbs.remove(&position);
                match image {
                    Ok(image) => {
                        release(grid.thumbs.insert(position, image), window);
                        grid.cache_full = grid.thumbs.get(position).is_none();
                        log::debug!("[Grid] cache: {} thumbnails, {} KiB", grid.thumbs.len(), grid.thumbs.bytes() >> 10);
                    }
                    Err(e) => {
                        log::warn!("[Grid] thumbnail {position}: {e:#}");
                        grid.failed_thumbs.insert(position);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn card(&self, position: usize, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let photo = self.photo(position);
        let picture = match self.thumbs.get(position) {
            Some(image) => img(image.clone()).size_full().object_fit(ObjectFit::Contain).into_any_element(),
            None if self.failed_thumbs.contains(&position) || photo.is_some_and(|photo| photo.thumbnail.is_none()) => {
                div().text_xs().text_color(theme.muted_foreground).child("No preview").into_any_element()
            }
            None => div().into_any_element(),
        };
        div()
            .id(position)
            .flex_1()
            .min_w_0()
            .h_full()
            .p_1()
            .cursor_pointer()
            .on_click(cx.listener(move |grid, _: &ClickEvent, window, cx| grid.open(position, window, cx)))
            .flex()
            .flex_col()
            .gap_1()
            .child(
                div().flex_1().min_h_0().flex().items_center().justify_center().rounded_md().bg(theme.muted).child(picture),
            )
            .child(
                div()
                    .h(px(16.))
                    .text_xs()
                    .text_color(theme.muted_foreground)
                    .truncate()
                    .children(photo.map(|photo| photo.name.clone())),
            )
            .into_any_element()
    }

    fn draw_rows(&mut self, rows: Range<usize>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        // The list also asks for row 0 alone, to measure it, but always before the rows on screen.
        self.rows = rows.clone();
        let count = self.count.unwrap_or(0);
        rows.map(|row| {
            let cards = (row * self.columns..(row + 1) * self.columns).map(|position| {
                if position < count { self.card(position, cx) } else { div().flex_1().min_w_0().p_1().into_any_element() }
            });
            div().h(px(ROW_HEIGHT)).w_full().px_2().flex().children(cards).into_any_element()
        })
        .collect()
    }
}

/// Frees the GPU copies. An image that was never drawn has none, which is fine.
fn release(images: Vec<Arc<RenderImage>>, window: &mut Window) {
    for image in images {
        window.drop_image(image).ok();
    }
}

impl Render for Grid {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let width = window.viewport_size().width - px(crate::view::SIDEBAR);
        self.columns = ((width / px(CARD_WIDTH)) as usize).max(1);
        // Once the frame is drawn, `rows` holds the rows on screen.
        cx.defer_in(window, Self::load_visible);

        let note = |text: &'static str| {
            div().size_full().flex().items_center().justify_center().text_sm().child(text).into_any_element()
        };
        let body = match self.count {
            None if self.error.is_some() => div().into_any_element(),
            None => note("Loading photos…"),
            Some(0) => note("This folder has no photos."),
            Some(count) => div()
                .size_full()
                .child(
                    uniform_list(
                        "photos",
                        count.div_ceil(self.columns),
                        cx.processor(|grid, rows, _window, cx| grid.draw_rows(rows, cx)),
                    )
                    .track_scroll(&self.scroll)
                    .size_full(),
                )
                .vertical_scrollbar(&self.scroll)
                .into_any_element(),
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .children(
                self.error.clone().map(|error| div().px_3().py_2().text_sm().text_color(cx.theme().danger).child(error)),
            )
            .child(div().relative().flex_1().min_h_0().child(body).children(self.photo_view.clone()))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::thumbs::tests::small_image;
    use gpui_kit::{TestAppContext, VisualTestContext};
    use std::cell::RefCell;
    use std::rc::Rc;

    const IMAGE_BYTES: usize = 400;

    /// What a `Fake` was asked for.
    #[derive(Default)]
    pub(crate) struct Asked {
        pub(crate) offsets: Vec<usize>,
        images: HashMap<usize, Arc<RenderImage>>,
        thumbnails: usize,
        /// The photo whose full-size image fails.
        pub(crate) broken_image: Option<usize>,
    }

    /// A folder of `count` photos whose thumbnail path is their position.
    struct Fake {
        count: usize,
        broken_page: Option<usize>,
        asked: Rc<RefCell<Asked>>,
    }

    impl Source for Fake {
        fn count(&self, _: &App) -> Load<usize> {
            let count = self.count;
            Box::pin(async move { Ok(count) })
        }

        fn page(&self, offset: usize, _: &App) -> Load<Vec<Photo>> {
            self.asked.borrow_mut().offsets.push(offset);
            if self.broken_page == Some(offset / PAGE) {
                return Box::pin(async { Err(anyhow::anyhow!("connection lost")) });
            }
            let photos = (offset..(offset + PAGE).min(self.count))
                .map(|ix| Photo {
                    name: format!("{ix}.NEF").into(),
                    path: Some(ix.to_string().into()),
                    thumbnail: Some(ix.to_string().into()),
                })
                .collect();
            Box::pin(async move { Ok(photos) })
        }

        fn thumbnail(&self, path: &str, _: &App) -> Load<Arc<RenderImage>> {
            let image = small_image();
            let mut asked = self.asked.borrow_mut();
            asked.thumbnails += 1;
            asked.images.insert(path.parse().unwrap(), image.clone());
            Box::pin(async move { Ok(image) })
        }

        fn image(&self, path: &str, _: &App) -> Load<Arc<RenderImage>> {
            if self.asked.borrow().broken_image == path.parse().ok() {
                return Box::pin(async { Err(anyhow::anyhow!("no embedded preview")) });
            }
            let image = small_image();
            Box::pin(async move { Ok(image) })
        }
    }

    pub(crate) struct Open<'a> {
        pub(crate) grid: Entity<Grid>,
        pub(crate) asked: Rc<RefCell<Asked>>,
        pub(crate) cx: &'a mut VisualTestContext,
    }

    pub(crate) fn open(cx: &mut TestAppContext, count: usize, broken_page: Option<usize>, cache_bytes: usize) -> Open<'_> {
        cx.update(gpui_kit::init);
        let asked = Rc::new(RefCell::new(Asked::default()));
        let source = Box::new(Fake { count, broken_page, asked: asked.clone() });
        let (grid, cx) = cx.add_window_view(|window, cx| Grid::new(source, cache_bytes, window, cx));
        cx.run_until_parked();
        Open { grid, asked, cx }
    }

    impl Open<'_> {
        fn scroll_to_row(&mut self, row: usize) {
            self.grid.update(self.cx, |grid, cx| {
                grid.scroll.scroll_to_item(row, ScrollStrategy::Top);
                cx.notify();
            });
            self.cx.run_until_parked();
        }

        /// Images that are on the GPU now, of all that were ever loaded.
        fn on_gpu(&mut self) -> HashSet<usize> {
            let images = self.asked.borrow().images.clone();
            self.cx.update(|window, _| {
                images.into_iter().filter(|(_, image)| window.has_image_atlas_entry(image)).map(|(ix, _)| ix).collect()
            })
        }
    }

    #[gpui_kit::test]
    fn jumps_to_the_end_of_a_large_folder(cx: &mut TestAppContext) {
        let mut open = open(cx, 4894, None, CACHE_BYTES);
        assert_eq!(open.asked.borrow().offsets, [0]);
        open.scroll_to_row(usize::MAX);
        open.grid.read_with(open.cx, |grid, _| {
            assert_eq!(grid.visible.end, 4894);
            assert_eq!(grid.photo(4893).unwrap().name.as_ref(), "4893.NEF");
            assert!(grid.visible.clone().all(|position| grid.thumbs.get(position).is_some()));
        });
        assert!(open.on_gpu().contains(&4893));
        assert!(open.asked.borrow().offsets.len() <= 3, "{:?}", open.asked.borrow().offsets);
    }

    #[gpui_kit::test]
    fn scrolling_a_whole_folder_keeps_the_cache_and_the_gpu_within_the_limit(cx: &mut TestAppContext) {
        let limit = 100 * IMAGE_BYTES;
        let mut open = open(cx, 4894, None, limit);
        let mut most = 0;
        loop {
            let (cached, rows, total_rows) = open.grid.read_with(open.cx, |grid, _| {
                assert!(grid.thumbs.bytes() <= limit);
                let cached: HashSet<usize> = (0..4894).filter(|ix| grid.thumbs.get(*ix).is_some()).collect();
                assert!(grid.visible.clone().all(|ix| cached.contains(&ix)), "{:?}", grid.visible);
                (cached, grid.rows.clone(), 4894usize.div_ceil(grid.columns))
            });
            let on_gpu = open.on_gpu();
            assert!(on_gpu.is_subset(&cached), "evicted images are still on the GPU");
            most = most.max(on_gpu.len());
            if rows.end >= total_rows {
                break;
            }
            open.scroll_to_row(rows.end - 1);
        }
        // Every photo was shown, and the cache did fill up.
        assert_eq!(open.asked.borrow().images.len(), 4894);
        assert_eq!(open.asked.borrow().offsets.len(), 25);
        assert!(most > 90, "{most}");
    }

    #[gpui_kit::test]
    fn a_cache_smaller_than_the_screen_does_not_reload_forever(cx: &mut TestAppContext) {
        let open = open(cx, 1000, None, 2 * IMAGE_BYTES);
        open.grid.read_with(open.cx, |grid, _| assert_eq!(grid.thumbs.len(), 2));
        assert!(open.asked.borrow().thumbnails <= 2 + THUMBS_IN_FLIGHT);
    }

    #[gpui_kit::test]
    fn closing_the_grid_frees_the_gpu(cx: &mut TestAppContext) {
        struct Holder(Option<Entity<Grid>>);
        impl Render for Holder {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                div().size_full().children(self.0.clone())
            }
        }
        cx.update(gpui_kit::init);
        let asked = Rc::new(RefCell::new(Asked::default()));
        let source = Box::new(Fake { count: 10, broken_page: None, asked: asked.clone() });
        let (holder, cx) = cx.add_window_view(|window, cx| {
            Holder(Some(cx.new(|cx| Grid::new(source, CACHE_BYTES, window, cx))))
        });
        cx.run_until_parked();
        let on_gpu = |cx: &mut VisualTestContext| {
            let images: Vec<_> = asked.borrow().images.values().cloned().collect();
            cx.update(|window, _| images.iter().filter(|image| window.has_image_atlas_entry(image)).count())
        };
        assert_eq!(on_gpu(cx), 10);
        holder.update(cx, |holder, cx| {
            holder.0 = None;
            cx.notify();
        });
        cx.run_until_parked();
        assert_eq!(on_gpu(cx), 0);
    }

    #[gpui_kit::test]
    fn a_failed_page_is_reported_once_and_not_retried(cx: &mut TestAppContext) {
        let mut open = open(cx, 1000, Some(0), CACHE_BYTES);
        open.scroll_to_row(1);
        open.grid.read_with(open.cx, |grid, _| {
            assert_eq!(grid.error.as_deref(), Some("Some photos could not be loaded: connection lost"));
        });
        assert_eq!(open.asked.borrow().offsets.iter().filter(|offset| **offset == 0).count(), 1);
    }
}
