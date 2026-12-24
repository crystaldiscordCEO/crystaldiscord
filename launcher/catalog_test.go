package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEmbeddedPackages(t *testing.T) {
	if len(catalog()) != 4 {
		t.Fatal("expected 4 applications")
	}
	cf, ok := lookup("crystalfy")
	if !ok || cf.Version != "1.2.3" || cf.Filename != "Crystalfy-Setup.exe" {
		t.Fatal(cf)
	}
	p, ok := lookup("tok")
	if !ok || p.Version != "0.4.3" || p.Filename != "CrystalTok.exe" {
		t.Fatal(p)
	}
	for _, p := range catalog() {
		t.Run(p.ID, func(t *testing.T) {
			if p.Size < 100000 {
				t.Fatal("size too small")
			}
			f, e := packageFiles.Open("installers/" + p.Filename)
			if e != nil {
				t.Fatal(e)
			}
			defer f.Close()
			if e = verified(p, f); e != nil {
				t.Fatal(e)
			}
		})
	}
}
func TestRejectTampered(t *testing.T) {
	p, _ := lookup("crystal")
	if verified(p, strings.NewReader("MZfake")) == nil {
		t.Fatal("bad digest accepted")
	}
}
func TestExtract(t *testing.T) {
	root := t.TempDir()
	path, e := extract("crystalfy", root)
	if e != nil {
		t.Fatal(e)
	}
	rel, e := filepath.Rel(root, path)
	if e != nil || strings.HasPrefix(rel, "..") || filepath.Base(path) != "Crystalfy-Setup.exe" {
		t.Fatal(path)
	}
	f, e := os.Open(path)
	if e != nil {
		t.Fatal(e)
	}
	defer f.Close()
	p, _ := lookup("crystalfy")
	if e = verified(p, f); e != nil {
		t.Fatal(e)
	}
}
func TestRejectUnknown(t *testing.T) {
	root := t.TempDir()
	if _, e := extract("../crystal", root); e == nil {
		t.Fatal("unknown id accepted")
	}
	xs, _ := os.ReadDir(root)
	if len(xs) != 0 {
		t.Fatal("unexpected files")
	}
}
func TestNewer(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.2.3", "1.1.7", true}, {"1.10.0", "1.9.0", true}, {"0.9.0", "0.9.0", false}, {"0.8.9", "0.9.0", false}, {"установлено", "c309b36", false}, {"1.2.3", "c309b36", false}} {
		if got := newer(c.a, c.b); got != c.want {
			t.Fatal(c, got)
		}
	}
}

func TestTokExtraction(t *testing.T) {
	p, _ := lookup("tok")
	path, e := extract("tok", t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f, e := os.Open(path)
	if e != nil {
		t.Fatal(e)
	}
	defer f.Close()
	if e = verified(p, f); e != nil {
		t.Fatal(e)
	}
}
