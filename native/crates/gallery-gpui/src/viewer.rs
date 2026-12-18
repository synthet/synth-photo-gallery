//! One photo at full size over the grid: zoom, pan, previous and next.

use crate::grid::Grid;
use gpui_kit::component::ActiveTheme;
use gpui_kit::prelude::*;
use gpui_kit::{
    Bounds, Context, FocusHandle, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, Pixels, Point,
    RenderImage, ScrollEvent, SharedString, Subscription, WeakEntity, Window, canvas, div, img, point, px,
};
use std::cell::Cell;
use std::collections::HashMap;
use std::ops::RangeInclusive;
use std::rc::Rc;
use std::sync::Arc;

const ZOOM_STEP: f32 = 1.25;
const MAX_ZOOM: f32 = 16.;

enum Slot {
    Loading,
    Ready(Arc<RenderImage>),
    Failed(SharedString),
}

pub struct PhotoView {
    grid: WeakEntity<Grid>,
    pub(crate) position: usize,
    /// The photo on screen and its neighbours. A full Z8 preview is about 180 MB.
    images: HashMap<usize, Slot>,
    /// The image drawn last: the only one with a copy on the GPU.
    shown: Option<Arc<RenderImage>>,
    /// Logical pixels per image pixel at 100 % display scaling; `None` fits the photo in the window.
    pub(crate) zoom: Option<f32>,
    pan: Point<Pixels>,
    drag: Option<Point<Pixels>>,
    /// Where the view was drawn last.
    bounds: Rc<Cell<Bounds<Pixels>>>,
    focus: FocusHandle,
    _grid_changed: Subscription,
    _release: Subscription,
}

impl PhotoView {
    pub fn new(grid: &gpui_kit::Entity<Grid>, position: usize, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let view = Self {
            grid: grid.downgrade(),
            position,
            images: HashMap::new(),
            shown: None,
            zoom: None,
            pan: Point::default(),
            drag: None,
            bounds: Rc::default(),
            focus,
            // A page of photos that arrives may hold the photo on screen or a neighbour.
            _grid_changed: cx.observe(grid, |view, _, cx| view.load(cx)),
            _release: cx.on_release_in(window, |view, window, _| {
                for (_, slot) in view.images.drain() {
                    if let Slot::Ready(image) = slot {
                        window.drop_image(image).ok();
                    }
                }
            }),
        };
        // The grid is still being updated while it opens this view.
        cx.defer_in(window, |view, _, cx| view.load(cx));
        view
    }

    fn count(&self, cx: &Context<Self>) -> usize {
        self.grid.read_with(cx, |grid, _| grid.count()).unwrap_or(0)
    }

    fn kept(&self, count: usize) -> RangeInclusive<usize> {
        self.position.saturating_sub(1)..=(self.position + 1).min(count.saturating_sub(1))
    }

    /// Keeps the photo on screen and its neighbours, and starts loading what is missing, the photo on screen first.
    fn load(&mut self, cx: &mut Context<Self>) {
        let kept = self.kept(self.count(cx));
        self.images.retain(|position, _| kept.contains(position));
        let order = [Some(self.position), self.position.checked_add(1), self.position.checked_sub(1)];
        for position in order.into_iter().flatten().filter(|position| kept.contains(position)) {
            if self.images.contains_key(&position) {
                continue;
            }
            let Some(grid) = self.grid.upgrade() else { return };
            let grid = grid.read(cx);
            // Not loaded yet: the grid is scrolled to it, and the page brings us back here.
            let Some(photo) = grid.photo(position) else { continue };
            let Some(path) = photo.path.clone() else {
                self.images.insert(position, Slot::Failed("This photo has no file path.".into()));
                continue;
            };
            let image = grid.source().image(&path, cx);
            self.images.insert(position, Slot::Loading);
            cx.spawn(async move |this, cx| {
                let image = image.await;
                this.update(cx, |view, cx| {
                    if !matches!(view.images.get(&position), Some(Slot::Loading)) {
                        return;
                    }
                    let slot = match image {
                        Ok(image) => Slot::Ready(image),
                        Err(e) => {
                            log::warn!("[Viewer] {path}: {e:#}");
                            Slot::Failed(format!("{e:#}").into())
                        }
                    };
                    view.images.insert(position, slot);
                    cx.notify();
                })
                .ok();
            })
            .detach();
        }
    }

    fn go(&mut self, step: isize, cx: &mut Context<Self>) {
        let Some(position) = self.position.checked_add_signed(step).filter(|p| *p < self.count(cx)) else { return };
        self.position = position;
        self.zoom = None;
        self.pan = Point::default();
        self.grid.update(cx, |grid, cx| grid.scroll_to(position, cx)).ok();
        self.load(cx);
        cx.notify();
    }

    fn image(&self) -> Option<&Arc<RenderImage>> {
        match self.images.get(&self.position) {
            Some(Slot::Ready(image)) => Some(image),
            _ => None,
        }
    }

    /// The zoom that fits the photo in the view, never above 100 %.
    fn fit(&self, window: &Window) -> f32 {
        let (bounds, Some(image)) = (self.bounds.get(), self.image()) else { return 1. };
        let size = image.size(0);
        let scale = window.scale_factor();
        let width = size.width.0 as f32 / scale;
        let height = size.height.0 as f32 / scale;
        (f32::from(bounds.size.width) / width).min(f32::from(bounds.size.height) / height).min(1.)
    }

    fn set_zoom(&mut self, zoom: Option<f32>, window: &Window, cx: &mut Context<Self>) {
        let fit = self.fit(window);
        self.zoom = zoom.map(|zoom| zoom.clamp(fit.min(1.), MAX_ZOOM));
        if self.zoom.is_none_or(|zoom| zoom <= fit) {
            self.zoom = None;
            self.pan = Point::default();
        }
        cx.notify();
    }

    fn zoom_by(&mut self, factor: f32, window: &Window, cx: &mut Context<Self>) {
        let zoom = self.zoom.unwrap_or_else(|| self.fit(window));
        self.set_zoom(Some(zoom * factor), window, cx);
    }

    fn key_down(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        match event.keystroke.key.as_str() {
            "left" => self.go(-1, cx),
            "right" => self.go(1, cx),
            "escape" => {
                self.grid.update(cx, |grid, cx| grid.close_photo(cx)).ok();
            }
            "+" | "=" => self.zoom_by(ZOOM_STEP, window, cx),
            "-" => self.zoom_by(1. / ZOOM_STEP, window, cx),
            "0" => self.set_zoom(None, window, cx),
            "1" => self.set_zoom(Some(1.), window, cx),
            _ => return,
        }
        cx.stop_propagation();
    }

    fn scroll(&mut self, event: &ScrollEvent, window: &mut Window, cx: &mut Context<Self>) {
        let delta = event.delta.pixel_delta(px(20.)).y;
        if delta != px(0.) {
            self.zoom_by(if delta > px(0.) { ZOOM_STEP } else { 1. / ZOOM_STEP }, window, cx);
        }
    }

    fn mouse_move(&mut self, event: &MouseMoveEvent, _: &mut Window, cx: &mut Context<Self>) {
        let Some(from) = self.drag else { return };
        if event.pressed_button != Some(MouseButton::Left) {
            self.drag = None;
            return;
        }
        self.pan += event.position - from;
        self.drag = Some(event.position);
        cx.notify();
    }
}

/// Keeps a zoomed photo covering the view: it can move by half the part that doesn't fit, no further.
fn clamp_pan(pan: Point<Pixels>, shown: (Pixels, Pixels), view: (Pixels, Pixels)) -> Point<Pixels> {
    let limit = |shown: Pixels, view: Pixels| ((shown - view) / 2.).max(px(0.));
    let (x, y) = (limit(shown.0, view.0), limit(shown.1, view.1));
    point(pan.x.clamp(-x, x), pan.y.clamp(-y, y))
}

impl Render for PhotoView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let current = self.image().cloned();
        if self.shown.as_ref().map(|image| image.id) != current.as_ref().map(|image| image.id) {
            if let Some(old) = self.shown.take() {
                window.drop_image(old).ok();
            }
            self.shown = current.clone();
        }

        let muted = cx.theme().muted_foreground;
        let count = self.count(cx);
        let name = self.grid.read_with(cx, |grid, _| grid.photo(self.position).map(|photo| photo.name.clone()));
        let picture = match (&current, self.images.get(&self.position)) {
            (Some(image), _) => {
                let size = image.size(0);
                let scale = window.scale_factor();
                let zoom = self.zoom.unwrap_or_else(|| self.fit(window));
                let shown = (px(size.width.0 as f32 / scale * zoom), px(size.height.0 as f32 / scale * zoom));
                let view = self.bounds.get().size;
                self.pan = clamp_pan(self.pan, shown, (view.width, view.height));
                img(image.clone())
                    .flex_none()
                    .w(shown.0)
                    .h(shown.1)
                    .relative()
                    .left(self.pan.x)
                    .top(self.pan.y)
                    .into_any_element()
            }
            (None, Some(Slot::Failed(error))) => div().text_sm().text_color(cx.theme().danger).child(error.clone()).into_any_element(),
            (None, _) => div().text_sm().text_color(muted).child("Loading…").into_any_element(),
        };
        let zoom = match self.zoom {
            Some(zoom) => format!("{:.0} %", zoom * 100.),
            None => "Fit".into(),
        };
        let bounds = self.bounds.clone();
        div()
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_scroll(cx.listener(Self::scroll))
            .on_mouse_down(MouseButton::Left, cx.listener(|view, event: &MouseDownEvent, _, _| view.drag = Some(event.position)))
            .on_mouse_move(cx.listener(Self::mouse_move))
            .occlude()
            .absolute()
            .top_0()
            .left_0()
            .size_full()
            .flex()
            .flex_col()
            .bg(cx.theme().background)
            .child(
                div()
                    .px_3()
                    .py_1()
                    .flex()
                    .gap_3()
                    .text_sm()
                    .text_color(muted)
                    .children(name.ok().flatten())
                    .child(format!("{} of {count}", self.position + 1))
                    .child(zoom)
                    .child("← → photo · + − 0 1 zoom · Esc grid"),
            )
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .overflow_hidden()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(
                        canvas(move |rect, _, _| bounds.set(rect), |_, _, _, _| {}).absolute().top_0().left_0().size_full(),
                    )
                    .child(picture),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::tests::{Open, open};
    use gpui_kit::TestAppContext;

    fn view(open: &mut Open<'_>) -> gpui_kit::Entity<PhotoView> {
        open.grid.read_with(open.cx, |grid, _| grid.photo_view().expect("no photo open"))
    }

    fn open_photo(open: &mut Open<'_>, position: usize) -> gpui_kit::Entity<PhotoView> {
        open.grid.update_in(open.cx, |grid, window, cx| grid.open(position, window, cx));
        open.cx.run_until_parked();
        view(open)
    }

    /// The positions held, and which of them is on the GPU.
    fn held(open: &mut Open<'_>) -> (Vec<usize>, Vec<usize>) {
        let view = view(open);
        let images: Vec<(usize, Arc<RenderImage>)> = view.read_with(open.cx, |view, _| {
            let mut images: Vec<_> = view
                .images
                .iter()
                .filter_map(|(p, slot)| if let Slot::Ready(image) = slot { Some((*p, image.clone())) } else { None })
                .collect();
            images.sort_by_key(|(p, _)| *p);
            images
        });
        let on_gpu = open.cx.update(|window, _| {
            images.iter().filter(|(_, image)| window.has_image_atlas_entry(image)).map(|(p, _)| *p).collect()
        });
        (images.into_iter().map(|(p, _)| p).collect(), on_gpu)
    }

    #[gpui_kit::test]
    fn opens_a_photo_with_its_neighbours_and_only_it_on_the_gpu(cx: &mut TestAppContext) {
        let mut open = open(cx, 10, None, 1 << 20);
        open_photo(&mut open, 3);
        assert_eq!(held(&mut open), (vec![2, 3, 4], vec![3]));
    }

    #[gpui_kit::test]
    fn arrow_keys_move_and_release_the_previous_photo_from_the_gpu(cx: &mut TestAppContext) {
        let mut open = open(cx, 10, None, 1 << 20);
        let view = open_photo(&mut open, 3);
        open.cx.simulate_keystrokes("right right");
        assert_eq!(view.read_with(open.cx, |view, _| view.position), 5);
        assert_eq!(held(&mut open), (vec![4, 5, 6], vec![5]));
        open.cx.simulate_keystrokes("left");
        assert_eq!(held(&mut open), (vec![3, 4, 5], vec![4]));
    }

    #[gpui_kit::test]
    fn stops_at_the_first_and_last_photo(cx: &mut TestAppContext) {
        let mut open = open(cx, 3, None, 1 << 20);
        let view = open_photo(&mut open, 0);
        open.cx.simulate_keystrokes("left");
        assert_eq!(view.read_with(open.cx, |view, _| view.position), 0);
        open.cx.simulate_keystrokes("right right right");
        assert_eq!(view.read_with(open.cx, |view, _| view.position), 2);
        assert_eq!(held(&mut open), (vec![1, 2], vec![2]));
    }

    #[gpui_kit::test]
    fn moves_into_a_page_that_is_not_loaded_yet(cx: &mut TestAppContext) {
        let mut open = open(cx, 450, None, 1 << 20);
        open_photo(&mut open, 199);
        open.cx.simulate_keystrokes("right");
        assert_eq!(held(&mut open), (vec![199, 200, 201], vec![200]));
        assert!(open.asked.borrow().offsets.contains(&200));
    }

    #[gpui_kit::test]
    fn escape_returns_to_the_grid_and_frees_the_gpu(cx: &mut TestAppContext) {
        let mut open = open(cx, 10, None, 1 << 20);
        open_photo(&mut open, 3);
        let image = view(&mut open).read_with(open.cx, |view, _| view.image().unwrap().clone());
        open.cx.simulate_keystrokes("escape");
        assert!(open.grid.read_with(open.cx, |grid, _| grid.photo_view().is_none()));
        assert!(!open.cx.update(|window, _| window.has_image_atlas_entry(&image)));
    }

    #[gpui_kit::test]
    fn a_photo_that_cannot_be_read_says_why(cx: &mut TestAppContext) {
        let mut open = open(cx, 10, None, 1 << 20);
        open.asked.borrow_mut().broken_image = Some(3);
        let view = open_photo(&mut open, 3);
        view.read_with(open.cx, |view, _| {
            assert!(matches!(view.images.get(&3), Some(Slot::Failed(e)) if e.as_ref() == "no embedded preview"));
        });
    }

    #[gpui_kit::test]
    fn zoom_keys_step_from_fit_and_back(cx: &mut TestAppContext) {
        let mut open = open(cx, 10, None, 1 << 20);
        let view = open_photo(&mut open, 3);
        // The test images are 10 × 10, so fit is 100 % and zooming out stays at fit.
        open.cx.simulate_keystrokes("-");
        assert_eq!(view.read_with(open.cx, |view, _| view.zoom), None);
        open.cx.simulate_keystrokes("=");
        assert_eq!(view.read_with(open.cx, |view, _| view.zoom), Some(1.25));
        open.cx.simulate_keystrokes("1");
        assert_eq!(view.read_with(open.cx, |view, _| view.zoom), None);
        open.cx.simulate_keystrokes("= = 0");
        assert_eq!(view.read_with(open.cx, |view, _| view.zoom), None);
    }

    #[test]
    fn a_zoomed_photo_cannot_be_dragged_off_screen() {
        let view = (px(100.), px(100.));
        assert_eq!(clamp_pan(point(px(80.), px(-80.)), (px(200.), px(150.)), view), point(px(50.), px(-25.)));
        assert_eq!(clamp_pan(point(px(10.), px(10.)), (px(50.), px(50.)), view), point(px(0.), px(0.)));
    }
}
