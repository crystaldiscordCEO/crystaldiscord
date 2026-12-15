use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Clone, Serialize, Deserialize, Default, PartialEq, Debug)]
pub struct Saved {
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub awake: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub scroll: (f64, f64),
}

#[derive(Serialize)]
pub struct Tab {
    pub id: u64,
    pub url: String,
    pub title: String,
    pub icon: String,
    pub loading: bool,
    pub back: bool,
    pub forward: bool,
    pub playing: bool,
    pub muted: bool,
    pub awake: bool,
    pub pinned: bool,
    pub live: bool,
    pub blocked: u32,
    #[serde(skip)]
    pub scroll: (f64, f64),
    #[serde(skip)]
    pub seen: Instant,
}

impl Tab {
    pub fn saved(&self) -> Saved {
        Saved {
            url: self.url.clone(),
            title: self.title.clone(),
            icon: if self.icon.len() < 2048 { self.icon.clone() } else { String::new() },
            awake: self.awake,
            pinned: self.pinned,
            scroll: self.scroll,
        }
    }

    pub fn rest(&mut self) {
        self.live = false;
        self.loading = false;
        self.playing = false;
        self.back = false;
        self.forward = false;
    }
}

pub struct Tabs {
    pub list: Vec<Tab>,
    pub active: u64,
    next: u64,
    closed: Vec<Saved>,
}

impl Tabs {
    pub fn new() -> Self {
        Self {
            list: Vec::new(),
            active: 0,
            next: 1,
            closed: Vec::new(),
        }
    }

    pub fn get(&mut self, id: u64) -> Option<&mut Tab> {
        self.list.iter_mut().find(|t| t.id == id)
    }

    pub fn index(&self, id: u64) -> Option<usize> {
        self.list.iter().position(|t| t.id == id)
    }

    pub fn current(&self) -> &Tab {
        &self.list[self.index(self.active).unwrap_or(0)]
    }

    pub fn open(&mut self, saved: Saved, after: Option<u64>, focus: bool) -> u64 {
        let id = self.next;
        self.next += 1;
        let at = after
            .and_then(|a| self.index(a))
            .map_or(self.list.len(), |i| i + 1);
        let edge = self.pinned();
        let at = if saved.pinned { at.min(edge) } else { at.max(edge) };
        self.list.insert(
            at,
            Tab {
                id,
                url: saved.url,
                title: saved.title,
                icon: saved.icon,
                loading: false,
                back: false,
                forward: false,
                playing: false,
                muted: false,
                awake: saved.awake,
                pinned: saved.pinned,
                live: false,
                blocked: 0,
                scroll: saved.scroll,
                seen: Instant::now(),
            },
        );
        if focus || self.list.len() == 1 {
            self.activate(id);
        }
        id
    }

    pub fn activate(&mut self, id: u64) -> bool {
        if self.index(id).is_none() {
            return false;
        }
        let now = Instant::now();
        let old = self.active;
        if let Some(tab) = self.get(old) {
            tab.seen = now;
        }
        self.active = id;
        if let Some(tab) = self.get(id) {
            tab.seen = now;
        }
        true
    }

    pub fn close(&mut self, id: u64) -> bool {
        let Some(at) = self.index(id) else {
            return false;
        };
        let tab = self.list.remove(at);
        if !tab.url.is_empty() {
            self.closed.push(tab.saved());
            if self.closed.len() > 25 {
                self.closed.remove(0);
            }
        }
        if self.list.is_empty() {
            self.open(Saved::default(), None, true);
        } else if self.active == id {
            let next = self.list[at.min(self.list.len() - 1)].id;
            self.activate(next);
        }
        true
    }

    pub fn reopen(&mut self) -> Option<u64> {
        let saved = self.closed.pop()?;
        Some(self.open(saved, Some(self.active), true))
    }

    pub fn step(&self, by: isize) -> u64 {
        let len = self.list.len() as isize;
        let at = self.index(self.active).unwrap_or(0) as isize;
        self.list[(at + by).rem_euclid(len) as usize].id
    }

    fn pinned(&self) -> usize {
        self.list.iter().filter(|t| t.pinned).count()
    }

    pub fn shift(&mut self, id: u64, to: usize) {
        if let Some(at) = self.index(id) {
            let tab = self.list.remove(at);
            let edge = self.pinned();
            let to = if tab.pinned { to.min(edge) } else { to.max(edge) };
            self.list.insert(to.min(self.list.len()), tab);
        }
    }

    pub fn pin(&mut self, id: u64) {
        if let Some(at) = self.index(id) {
            let mut tab = self.list.remove(at);
            let edge = self.pinned();
            tab.pinned = !tab.pinned;
            self.list.insert(edge, tab);
        }
    }

    pub fn sleepers(&self, idle: Duration, now: Instant) -> Vec<u64> {
        self.list
            .iter()
            .filter(|t| t.live && t.id != self.active && !t.playing && !t.awake && !t.loading)
            .filter(|t| now.saturating_duration_since(t.seen) >= idle)
            .map(|t| t.id)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(url: &str) -> Saved {
        Saved { url: url.into(), ..Default::default() }
    }

    fn three() -> Tabs {
        let mut tabs = Tabs::new();
        for url in ["a", "b", "c"] {
            tabs.open(site(url), None, true);
        }
        tabs
    }

    #[test]
    fn closing_picks_a_neighbour_and_never_leaves_zero() {
        let mut tabs = three();
        tabs.activate(2);
        tabs.close(2);
        assert_eq!(tabs.current().url, "c");
        tabs.close(3);
        assert_eq!(tabs.current().url, "a");
        tabs.close(1);
        assert_eq!(tabs.list.len(), 1);
        assert_eq!(tabs.current().url, "");
    }

    #[test]
    fn reopen_returns_the_last_closed() {
        let mut tabs = three();
        tabs.close(2);
        tabs.close(1);
        tabs.reopen();
        assert_eq!(tabs.current().url, "a");
        tabs.reopen();
        assert_eq!(tabs.current().url, "b");
        assert!(tabs.reopen().is_none());
    }

    #[test]
    fn step_wraps_and_shift_is_safe() {
        let mut tabs = three();
        assert_eq!(tabs.step(1), 1);
        assert_eq!(tabs.step(-1), 2);
        tabs.shift(1, 99);
        assert_eq!(tabs.list[2].id, 1);
        tabs.shift(77, 0);
    }

    #[test]
    fn pinned_tabs_stay_first() {
        let mut tabs = three();
        tabs.pin(3);
        assert_eq!(tabs.list[0].id, 3);
        tabs.shift(1, 0);
        assert_eq!(tabs.list[0].id, 3);
        tabs.shift(3, 9);
        assert_eq!(tabs.list[0].id, 3);
        tabs.pin(2);
        assert_eq!((tabs.list[0].id, tabs.list[1].id), (3, 2));
        tabs.open(site("d"), Some(3), true);
        assert_eq!(tabs.list[2].url, "d");
        tabs.pin(3);
        assert_eq!((tabs.list[0].id, tabs.list[1].id), (2, 3));
    }

    #[test]
    fn only_idle_silent_background_tabs_sleep() {
        let mut tabs = three();
        tabs.open(site("d"), None, true);
        for tab in &mut tabs.list {
            tab.live = true;
        }
        tabs.get(1).unwrap().playing = true;
        tabs.get(2).unwrap().awake = true;
        let later = Instant::now() + Duration::from_secs(301);
        assert_eq!(tabs.sleepers(Duration::from_secs(300), later), vec![3]);
        assert!(tabs.sleepers(Duration::from_secs(300), Instant::now()).is_empty());
    }
}
