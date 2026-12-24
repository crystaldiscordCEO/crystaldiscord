package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

type Preferences struct {
	Theme  string `json:"theme"`
	Accent string `json:"accent"`
	Glow   int    `json:"glow"`
	View   string `json:"view,omitempty"`
}

var themeIDs = map[string]bool{"liquid-chrome": true, "crystal": true, "amethyst": true, "obsidian": true, "midnight": true, "apple": true, "cloud": true, "sakura": true, "nord": true, "retro": true, "paper": true, "light": true}
var colorPattern = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func defaults() Preferences { return Preferences{Theme: "liquid-chrome", Glow: 65, View: "compact"} }
func validPreferences(p Preferences) bool {
	return themeIDs[p.Theme] && (p.Accent == "" || colorPattern.MatchString(p.Accent)) && p.Glow >= 0 && p.Glow <= 100 && (p.View == "" || p.View == "compact" || p.View == "classic" || p.View == "focus")
}
func readPreferences(root string) Preferences {
	p := filepath.Join(root, "appearance.json")
	st, e := os.Stat(p)
	if e != nil || st.Size() > 4096 {
		return defaults()
	}
	b, e := os.ReadFile(p)
	if e != nil {
		return defaults()
	}
	var result Preferences
	if json.Unmarshal(b, &result) != nil || !validPreferences(result) {
		return defaults()
	}
	if result.View == "" {
		result.View = "compact"
	}
	return result
}
func savePreferences(root string, p Preferences) error {
	if !validPreferences(p) {
		return fmt.Errorf("недопустимые параметры оформления")
	}
	b, e := json.Marshal(p)
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(root, "appearance-*")
	if e != nil {
		return e
	}
	n := f.Name()
	defer os.Remove(n)
	if _, e = f.Write(b); e != nil {
		f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(n, filepath.Join(root, "appearance.json"))
}

var routes = map[string]string{"feed": "https://www.tiktok.com/foryou", "following": "https://www.tiktok.com/following", "explore": "https://www.tiktok.com/explore", "messages": "https://www.tiktok.com/messages", "friends": "https://www.tiktok.com/friends", "upload": "https://www.tiktok.com/tiktokstudio/upload?from=webapp&tab=video", "login": "https://www.tiktok.com/login"}

type Bounds struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

func clampBounds(b Bounds, w, h int) (Bounds, bool) {
	if w < 1 || h < 1 || b.X < 0 || b.Y < 0 || b.X >= w || b.Y >= h || b.W < 10 || b.H < 10 {
		return Bounds{}, false
	}
	if b.W > w-b.X {
		b.W = w - b.X
	}
	if b.H > h-b.Y {
		b.H = h - b.Y
	}
	return b, b.W >= 10 && b.H >= 10
}

var videoIDPattern = regexp.MustCompile(`^[0-9]{17,22}$`)

func validVideoID(id string) bool { return videoIDPattern.MatchString(id) }

// The room can share only an observed public video path, never a URL with
// credentials, tracking parameters, or another origin.
var publicVideoPathPattern = regexp.MustCompile(`^/@[A-Za-z0-9._]{1,24}/video/([0-9]{17,22})$`)

func validVideoPath(path, id string) bool {
	m := publicVideoPathPattern.FindStringSubmatch(path)
	return len(m) == 2 && m[1] == id
}
