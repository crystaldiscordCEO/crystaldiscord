use serde_json::{Value, json};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Action {
    NewTab,
    CloseTab,
    Reopen,
    Next,
    Previous,
    Select(usize),
    Last,
    Address,
    Ai,
    Bookmark,
    History,
    Downloads,
    Bookmarks,
    Settings,
    Mute,
    Fullscreen,
    Back,
    Forward,
    Reload,
    HardReload,
    Find,
    Print,
    DevTools,
    ZoomIn,
    ZoomOut,
    ZoomReset,
    Palette,
    Focus,
    Notes,
    Screenshot,
    Incognito,
}

const CTRL: u8 = 1;
const SHIFT: u8 = 2;
const ALT: u8 = 4;

const TABLE: [(u32, u8, Action); 47] = [
    (0x54, CTRL, Action::NewTab),
    (0x57, CTRL, Action::CloseTab),
    (0x73, CTRL, Action::CloseTab),
    (0x54, CTRL | SHIFT, Action::Reopen),
    (0x09, CTRL, Action::Next),
    (0x09, CTRL | SHIFT, Action::Previous),
    (0x22, CTRL, Action::Next),
    (0x21, CTRL, Action::Previous),
    (0x31, CTRL, Action::Select(0)),
    (0x32, CTRL, Action::Select(1)),
    (0x33, CTRL, Action::Select(2)),
    (0x34, CTRL, Action::Select(3)),
    (0x35, CTRL, Action::Select(4)),
    (0x36, CTRL, Action::Select(5)),
    (0x37, CTRL, Action::Select(6)),
    (0x38, CTRL, Action::Select(7)),
    (0x39, CTRL, Action::Last),
    (0x4C, CTRL, Action::Address),
    (0x44, ALT, Action::Address),
    (0x75, 0, Action::Address),
    (0x4B, CTRL, Action::Ai),
    (0x44, CTRL, Action::Bookmark),
    (0x48, CTRL, Action::History),
    (0x4A, CTRL, Action::Downloads),
    (0x4F, CTRL | SHIFT, Action::Bookmarks),
    (0xBC, CTRL, Action::Settings),
    (0x4D, CTRL, Action::Mute),
    (0x7A, 0, Action::Fullscreen),
    (0x25, ALT, Action::Back),
    (0x27, ALT, Action::Forward),
    (0x74, 0, Action::Reload),
    (0x52, CTRL, Action::Reload),
    (0x74, CTRL, Action::HardReload),
    (0x52, CTRL | SHIFT, Action::HardReload),
    (0x46, CTRL, Action::Find),
    (0x50, CTRL, Action::Print),
    (0x7B, 0, Action::DevTools),
    (0xBB, CTRL, Action::ZoomIn),
    (0x6B, CTRL, Action::ZoomIn),
    (0xBD, CTRL, Action::ZoomOut),
    (0x6D, CTRL, Action::ZoomOut),
    (0x30, CTRL, Action::ZoomReset),
    (0x41, CTRL | SHIFT, Action::Palette),
    (0x46, CTRL | SHIFT, Action::Focus),
    (0x45, CTRL | SHIFT, Action::Notes),
    (0x53, CTRL | SHIFT, Action::Screenshot),
    (0x4E, CTRL | SHIFT, Action::Incognito),
];

impl Action {
    pub fn native(self) -> bool {
        use Action::*;
        matches!(
            self,
            Reload | HardReload | Find | Print | DevTools | ZoomIn | ZoomOut | ZoomReset
        )
    }
}

pub fn command(vk: u32, ctrl: bool, shift: bool, alt: bool) -> Option<Action> {
    let mods = ctrl as u8 * CTRL | shift as u8 * SHIFT | alt as u8 * ALT;
    TABLE
        .iter()
        .find(|k| k.0 == vk && k.1 == mods)
        .map(|k| k.2)
}

pub fn combos() -> Value {
    json!(TABLE.iter().map(|k| k.0 * 8 + k.1 as u32).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combos_map_once() {
        assert_eq!(command(0x54, true, false, false), Some(Action::NewTab));
        assert_eq!(command(0x54, true, true, false), Some(Action::Reopen));
        assert_eq!(command(0x54, true, false, true), None);
        assert_eq!(command(0x54, false, false, false), None);
        assert_eq!(command(0x46, true, false, false), Some(Action::Find));
        assert_eq!(command(0x46, true, true, false), Some(Action::Focus));
        assert_eq!(command(0x41, true, true, false), Some(Action::Palette));
        assert_eq!(command(0x4E, true, true, false), Some(Action::Incognito));
        assert_eq!(command(0x4E, true, false, false), None);
        for (i, a) in TABLE.iter().enumerate() {
            assert!(TABLE[i + 1..].iter().all(|b| (a.0, a.1) != (b.0, b.1)));
        }
    }
}
