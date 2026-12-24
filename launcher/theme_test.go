package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestThemePersistence(t *testing.T) {
	root := t.TempDir()
	if got := readTheme(root); got != "liquid-chrome" {
		t.Fatal(got)
	}
	for _, id := range []string{"amethyst", "nord", "paper", "liquid-chrome"} {
		if e := saveTheme(root, id); e != nil {
			t.Fatal(e)
		}
		if got := readTheme(root); got != id {
			t.Fatal(got, id)
		}
	}
}
func TestInvalidTheme(t *testing.T) {
	root := t.TempDir()
	if e := saveTheme(root, "../../test"); e == nil {
		t.Fatal("invalid theme accepted")
	}
	if e := os.WriteFile(filepath.Join(root, "theme.txt"), []byte("not-a-theme"), 0600); e != nil {
		t.Fatal(e)
	}
	if readTheme(root) != defaultTheme {
		t.Fatal("invalid fallback")
	}
}
