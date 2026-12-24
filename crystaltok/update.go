package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"crystalapps.org/crystaltok/internal/releaseinfo"
)

const appVersion = "0.4.2"

// The owner's separate CrystalTok public key (never the Crystalfy key).
const updatePublicHex = "0934659c85787e75767250f39a039f2ba422ed85c444ec119f50715453896e6a"

func updatePub() ed25519.PublicKey {
	b, _ := hex.DecodeString(updatePublicHex)
	return ed25519.PublicKey(b)
}

type UpdateStatus struct {
	Version   string `json:"version"`
	Available bool   `json:"available"`
}

func allowedUpdateURL(u *url.URL) bool {
	if u == nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	switch u.Hostname() {
	case "raw.githubusercontent.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
		return true
	}
	return false
}

var updatesHTTP = &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
	if len(via) > 4 || !allowedUpdateURL(r.URL) {
		return fmt.Errorf("Недопустимый адрес обновления")
	}
	return nil
}}

func fetchUpdate(ctx context.Context, address string) (*http.Response, error) {
	u, e := url.Parse(address)
	if e != nil || !allowedUpdateURL(u) {
		return nil, fmt.Errorf("Недопустимый адрес обновления")
	}
	req, e := http.NewRequestWithContext(ctx, "GET", address, nil)
	if e != nil {
		return nil, e
	}
	req.Header.Set("User-Agent", "CrystalTok/"+appVersion)
	req.Header.Set("Cache-Control", "no-cache")
	res, e := updatesHTTP.Do(req)
	if e != nil {
		return nil, fmt.Errorf("Сервер обновлений недоступен")
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, fmt.Errorf("Сервер обновлений ответил %d", res.StatusCode)
	}
	return res, nil
}
func parseManifest(raw []byte, pub ed25519.PublicKey) (releaseinfo.Manifest, error) {
	var m releaseinfo.Manifest
	if len(raw) > 8192 {
		return m, fmt.Errorf("Слишком большой манифест")
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if e := dec.Decode(&m); e != nil {
		return m, fmt.Errorf("Неверный манифест обновления")
	}
	var extra any
	if dec.Decode(&extra) != io.EOF {
		return m, fmt.Errorf("Лишние данные в манифесте")
	}
	if !m.Verify(pub) {
		return m, fmt.Errorf("Подпись обновления не прошла проверку")
	}
	return m, nil
}
func checkLatest(ctx context.Context) (releaseinfo.Manifest, error) {
	res, e := fetchUpdate(ctx, releaseinfo.ManifestURL)
	if e != nil {
		return releaseinfo.Manifest{}, e
	}
	defer res.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(res.Body, 8193))
	if e != nil {
		return releaseinfo.Manifest{}, e
	}
	return parseManifest(raw, updatePub())
}
func verifyFile(path string, m releaseinfo.Manifest) error {
	f, e := os.Open(path)
	if e != nil {
		return e
	}
	defer f.Close()
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(f, m.Size+1))
	if e != nil {
		return e
	}
	if n != m.Size || hex.EncodeToString(h.Sum(nil)) != m.SHA256 {
		return fmt.Errorf("Контрольная сумма обновления не совпала")
	}
	return nil
}
func saveVerified(dst string, src io.Reader, m releaseinfo.Manifest) error {
	f, e := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	ok := false
	defer func() {
		f.Close()
		if !ok {
			os.Remove(dst)
		}
	}()
	h := sha256.New()
	n, e := io.Copy(io.MultiWriter(f, h), io.LimitReader(src, m.Size+1))
	if e != nil {
		return e
	}
	if n != m.Size || hex.EncodeToString(h.Sum(nil)) != m.SHA256 {
		return fmt.Errorf("Контрольная сумма обновления не совпала")
	}
	if e = f.Sync(); e != nil {
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	ok = true
	return nil
}
