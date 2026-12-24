package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPreferences(t *testing.T) {
	root := t.TempDir()
	if got := readPreferences(root); got != defaults() {
		t.Fatal(got)
	}
	p := Preferences{Theme: "amethyst", Accent: "#ff00ee", Glow: 28, View: "focus"}
	if e := savePreferences(root, p); e != nil {
		t.Fatal(e)
	}
	if got := readPreferences(root); got != p {
		t.Fatal(got, p)
	}
	if e := savePreferences(root, defaults()); e != nil {
		t.Fatal(e)
	}
	if readPreferences(root) != defaults() {
		t.Fatal("restore")
	}
}
func TestMalformed(t *testing.T) {
	root := t.TempDir()
	for _, p := range []Preferences{{"../../", "", 50, ""}, {"nord", "url(http://example.com)", 50, ""}, {"nord", "", 101, ""}, {"nord", "", 50, "invalid"}} {
		if savePreferences(root, p) == nil {
			t.Fatal("accepted", p)
		}
	}
	os.WriteFile(filepath.Join(root, "appearance.json"), []byte(strings.Repeat("x", 5000)), 0600)
	if readPreferences(root) != defaults() {
		t.Fatal("oversize")
	}
}
func TestRoutes(t *testing.T) {
	for id, u := range routes {
		if !strings.HasPrefix(u, "https://www.tiktok.com/") {
			t.Fatal(id, u)
		}
	}
	if routes["https://example.com"] != "" {
		t.Fatal("arbitrary URL")
	}
}
func TestBounds(t *testing.T) {
	b, ok := clampBounds(Bounds{250, 65, 950, 900}, 1000, 700)
	if !ok || b.W != 750 || b.H != 635 {
		t.Fatal(b, ok)
	}
	if _, ok = clampBounds(Bounds{-1, 0, 500, 500}, 1000, 800); ok {
		t.Fatal("invalid position")
	}
}

func TestLegacyPreferences(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "appearance.json"), []byte(`{"theme":"nord","accent":"#abcdef","glow":43}`), 0600); err != nil {
		t.Fatal(err)
	}
	got := readPreferences(root)
	if got.Theme != "nord" || got.Accent != "#abcdef" || got.Glow != 43 || got.View != "compact" {
		t.Fatal(got)
	}
}

func TestVideoPath(t *testing.T) {
	id := "1234567890123456789"
	if routes["feed"] != "https://www.tiktok.com/foryou" || !validVideoPath("/@mock/video/"+id, id) {
		t.Fatal("valid public link rejected")
	}
	for _, p := range []string{"https://evil.test/@mock/video/" + id, "/@mock/video/" + id + "?secret=1", "/@mock/video/2234567890123456789", "/@mock/photo/" + id, "//evil.test/@mock/video/" + id} {
		if validVideoPath(p, id) {
			t.Fatal("invalid path accepted", p)
		}
	}
}
