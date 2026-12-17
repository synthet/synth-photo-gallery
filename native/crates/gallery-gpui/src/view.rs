//! The window: the folder list on the left, the selected folder on the right.

use crate::grid::{CACHE_BYTES, Grid, Source};
use crate::model::Folder;
use anyhow::Result;
use gpui_kit::component::{ActiveTheme, scroll::ScrollableElement};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, ClickEvent, Context, Entity, SharedString, Task, UniformListScrollHandle, Window, div, px, uniform_list,
};
use std::future::Future;

/// Width of the folder list.
pub(crate) const SIDEBAR: f32 = 300.;

pub(crate) enum Folders {
    Loading,
    Failed(SharedString),
    Ready(Vec<Folder>),
}

pub struct Viewer {
    pub(crate) folders: Folders,
    /// Index into the loaded folders.
    selected: Option<usize>,
    /// The selected folder's photos.
    grid: Option<Entity<Grid>>,
    open: fn(&Folder) -> Box<dyn Source>,
    scroll: UniformListScrollHandle,
    _load: Task<()>,
}

impl Viewer {
    /// Shows the window at once; `load` fills the folder list when it finishes. `open` gives the
    /// photos of a selected folder.
    pub fn new(
        load: impl Future<Output = Result<Vec<Folder>>> + 'static,
        open: fn(&Folder) -> Box<dyn Source>,
        cx: &mut Context<Self>,
    ) -> Self {
        let load = cx.spawn(async move |this, cx| {
            let folders = match load.await {
                Ok(folders) => Folders::Ready(folders),
                Err(e) => {
                    log::error!("[Viewer] {e:#}");
                    Folders::Failed(format!("{e:#}").into())
                }
            };
            this.update(cx, |viewer, cx| {
                viewer.folders = folders;
                cx.notify();
            })
            .ok();
        });
        Self {
            folders: Folders::Loading,
            selected: None,
            grid: None,
            open,
            scroll: UniformListScrollHandle::new(),
            _load: load,
        }
    }

    fn select(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Folders::Ready(folders) = &self.folders else { return };
        let source = (self.open)(&folders[ix]);
        self.selected = Some(ix);
        self.grid = Some(cx.new(|cx| Grid::new(source, CACHE_BYTES, window, cx)));
        cx.notify();
    }

    fn folder_rows(&self, range: std::ops::Range<usize>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let Folders::Ready(folders) = &self.folders else { return Vec::new() };
        let theme = cx.theme();
        let (active, hover, muted) = (theme.list_active, theme.list_hover, theme.muted_foreground);
        range
            .map(|ix| {
                let folder = &folders[ix];
                div()
                    .id(ix)
                    .h(px(44.))
                    .w_full()
                    .px_3()
                    .flex()
                    .items_center()
                    .gap_2()
                    .cursor_pointer()
                    .when(self.selected == Some(ix), |row| row.bg(active))
                    .when(self.selected != Some(ix), |row| row.hover(|row| row.bg(hover)))
                    .on_click(cx.listener(move |viewer, _: &ClickEvent, window, cx| viewer.select(ix, window, cx)))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(div().text_sm().truncate().child(folder.name.clone()))
                            .child(div().text_xs().text_color(muted).truncate().child(folder.parent.clone())),
                    )
                    .child(div().text_xs().text_color(muted).child(folder.image_count.to_string()))
                    .into_any_element()
            })
            .collect()
    }

    fn folder_panel(&self, cx: &mut Context<Self>) -> AnyElement {
        let note = |text: &'static str| div().p_3().text_sm().child(text).into_any_element();
        match &self.folders {
            Folders::Loading => note("Loading folders…"),
            Folders::Failed(_) => note("No folders"),
            Folders::Ready(folders) if folders.is_empty() => note("The library has no folders with images."),
            Folders::Ready(folders) => div()
                .size_full()
                .child(
                    uniform_list(
                        "folders",
                        folders.len(),
                        cx.processor(|viewer, range, _window, cx| viewer.folder_rows(range, cx)),
                    )
                    .track_scroll(&self.scroll)
                    .size_full(),
                )
                .vertical_scrollbar(&self.scroll)
                .into_any_element(),
        }
    }

    fn main_panel(&self, cx: &mut Context<Self>) -> AnyElement {
        let muted = cx.theme().muted_foreground;
        let centered = div().size_full().flex().flex_col().items_center().justify_center().gap_2().p_6();
        match (&self.folders, self.selected) {
            (Folders::Failed(error), _) => centered
                .child(div().text_lg().text_color(cx.theme().danger).child("The library could not be opened"))
                .child(div().max_w(px(640.)).text_sm().child(error.clone()))
                .into_any_element(),
            (Folders::Ready(folders), Some(ix)) => div()
                .size_full()
                .flex()
                .flex_col()
                .child(
                    div()
                        .px_3()
                        .py_2()
                        .flex()
                        .items_baseline()
                        .gap_2()
                        .child(div().text_lg().child(folders[ix].name.clone()))
                        .child(div().text_sm().text_color(muted).child(format!("{} images", folders[ix].image_count))),
                )
                .child(div().flex_1().min_h_0().children(self.grid.clone()))
                .into_any_element(),
            (Folders::Ready(_), None) => centered.text_color(muted).child("Select a folder").into_any_element(),
            (Folders::Loading, _) => centered.into_any_element(),
        }
    }
}

impl Render for Viewer {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let border = cx.theme().border;
        div()
            .size_full()
            .flex()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(div().w(px(SIDEBAR)).h_full().flex_none().border_r_1().border_color(border).child(self.folder_panel(cx)))
            .child(div().flex_1().min_w_0().h_full().child(self.main_panel(cx)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::Load;
    use crate::model::Photo;
    use gpui_kit::{App, RenderImage, TestAppContext, VisualTestContext, point};
    use std::sync::Arc;

    struct Empty;

    impl Source for Empty {
        fn count(&self, _: &App) -> Load<usize> {
            Box::pin(async { Ok(0) })
        }
        fn page(&self, _: usize, _: &App) -> Load<Vec<Photo>> {
            unreachable!()
        }
        fn thumbnail(&self, _: &str, _: &App) -> Load<Arc<RenderImage>> {
            unreachable!()
        }
        fn image(&self, _: &str, _: &App) -> Load<Arc<RenderImage>> {
            unreachable!()
        }
    }

    fn folder(id: i64, name: &str) -> Folder {
        Folder { id, name: name.to_string().into(), parent: "D:/Photos".into(), image_count: 3 }
    }

    fn open(
        cx: &mut TestAppContext,
        load: impl Future<Output = Result<Vec<Folder>>> + 'static,
    ) -> (gpui_kit::Entity<Viewer>, &mut VisualTestContext) {
        cx.update(gpui_kit::init);
        let (viewer, cx) = cx.add_window_view(|_, cx| Viewer::new(load, |_| Box::new(Empty), cx));
        cx.run_until_parked();
        (viewer, cx)
    }

    #[gpui_kit::test]
    fn the_window_is_drawn_while_folders_load(cx: &mut TestAppContext) {
        let (viewer, cx) = open(cx, std::future::pending());
        viewer.read_with(cx, |viewer, _| assert!(matches!(viewer.folders, Folders::Loading)));
    }

    #[gpui_kit::test]
    fn a_failure_shows_its_message(cx: &mut TestAppContext) {
        let (viewer, cx) = open(cx, async { Err(anyhow::anyhow!("connection refused").context("connect to PostgreSQL")) });
        viewer.read_with(cx, |viewer, _| {
            let Folders::Failed(message) = &viewer.folders else { panic!("no failure shown") };
            assert_eq!(message.as_ref(), "connect to PostgreSQL: connection refused");
        });
    }

    #[gpui_kit::test]
    fn clicking_a_folder_selects_it(cx: &mut TestAppContext) {
        let (viewer, cx) = open(cx, async { Ok(vec![folder(1, "a"), folder(2, "b")]) });
        cx.simulate_click(point(px(40.), px(44. + 22.)), Default::default());
        viewer.read_with(cx, |viewer, _| assert!(viewer.selected == Some(1) && viewer.grid.is_some()));
    }
}
