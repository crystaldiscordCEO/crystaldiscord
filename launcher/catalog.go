package main

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

//go:embed installers/*.exe
var packageFiles embed.FS

type Product struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Version       string `json:"version"`
	Filename      string `json:"-"`
	Hash          string `json:"-"`
	Size          int64  `json:"size"`
	Installed     string `json:"installed,omitempty"`
	CanInstall    bool   `json:"canInstall"`
	CanOpen       bool   `json:"canOpen"`
	BlockedReason string `json:"blockedReason,omitempty"`
}

var products = []Product{
	{ID: "crystalfy", Name: "Crystalfy", Version: "1.2.1", Filename: "Crystalfy-Setup.exe", Hash: "75f42ce522a709797f2a62126c95d4f6798b5fb6c7e4e91296712573703247c3", CanInstall: true},
	{ID: "crystal", Name: "Crystal", Version: "0.9.0", Filename: "Crystal-Setup.exe", Hash: "87f96178c15fb0b67ef459024edbdc3036c0ee78d2c08a711475cc3500769015", CanInstall: true},
	{ID: "discord", Name: "CrystalDiscord", Version: "c309b36", Filename: "CrystalDiscord-Setup.exe", Hash: "ecfdd5965aec2cfd2dd74621bfc29e896f8ce0362e85911a2db665a757070911", CanInstall: true},
	{ID: "tok", Name: "CrystalTok", Version: "0.4.2", Filename: "CrystalTok.exe", Hash: "901c5826d759e352bde4f15b8b994209185dafce901d13ea3c17843fee2c694f", CanInstall: true},
}

func lookup(id string) (Product, bool) {
	for _, p := range products {
		if p.ID == id {
			return p, true
		}
	}
	return Product{}, false
}

func digest(r io.Reader) (string, error) {
	h := sha256.New()
	if _, err := io.Copy(h, r); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func verified(p Product, r io.Reader) error {
	hash, err := digest(r)
	if err != nil {
		return err
	}
	if hash != p.Hash {
		return fmt.Errorf("контрольная сумма %s не совпала", p.Name)
	}
	return nil
}

// Extract only known, embedded payloads into a newly-created local directory.
// No user-supplied path, network payload or arbitrary command is accepted.
func extract(id, root string) (path string, err error) {
	p, ok := lookup(id)
	if !ok {
		return "", fmt.Errorf("неизвестное приложение")
	}
	src, err := packageFiles.Open("installers/" + p.Filename)
	if err != nil {
		return "", err
	}
	defer src.Close()
	if err = os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp(root, p.ID+"-")
	if err != nil {
		return "", err
	}
	path = filepath.Join(dir, p.Filename)
	filePath := path
	defer func() {
		if err != nil {
			_ = os.Remove(filePath)
			_ = os.Remove(dir)
		}
	}()
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", err
	}
	_, err = io.Copy(out, src)
	cerr := out.Close()
	if err != nil {
		return "", err
	}
	if cerr != nil {
		return "", cerr
	}
	f, e := os.Open(path)
	if e != nil {
		return "", e
	}
	err = verified(p, f)
	cerr = f.Close()
	if err != nil {
		return "", err
	}
	if cerr != nil {
		return "", cerr
	}
	return path, nil
}

func catalog() []Product {
	out := append([]Product(nil), products...)
	for i := range out {
		if info, e := packageFiles.Open("installers/" + out[i].Filename); e == nil {
			if st, e := info.Stat(); e == nil {
				out[i].Size = st.Size()
			}
			info.Close()
		}
	}
	return out
}

func newer(installed, bundled string) bool {
	parse := func(v string) ([]int, bool) {
		v = strings.TrimSpace(strings.TrimPrefix(v, "v"))
		ss := strings.Split(v, ".")
		if len(ss) < 2 || len(ss) > 4 {
			return nil, false
		}
		out := make([]int, 4)
		for i, s := range ss {
			n, e := strconv.Atoi(s)
			if e != nil || n < 0 {
				return nil, false
			}
			out[i] = n
		}
		return out, true
	}
	a, ok := parse(installed)
	b, ok2 := parse(bundled)
	if !ok || !ok2 {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return false
}
