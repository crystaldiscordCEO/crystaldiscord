package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const defaultTheme = "liquid-chrome"

var themes = map[string]bool{
	"liquid-chrome": true, "crystal": true, "amethyst": true, "obsidian": true,
	"midnight": true, "apple": true, "cloud": true, "sakura": true,
	"nord": true, "retro": true, "paper": true, "light": true,
}

func readTheme(root string) string {
	// This file contains only a short predefined theme ID, not user data.
	path := filepath.Join(root, "theme.txt")
	st, err := os.Stat(path)
	if err != nil || st.Size() > 64 {
		return defaultTheme
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return defaultTheme
	}
	s := strings.TrimSpace(string(b))
	if themes[s] {
		return s
	}
	return defaultTheme
}

func saveTheme(root, id string) error {
	if !themes[id] {
		return fmt.Errorf("неизвестная тема")
	}
	f, err := os.CreateTemp(root, "theme-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	_, err = f.WriteString(id + "\n")
	if err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(name, filepath.Join(root, "theme.txt"))
}
