package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crystalapps.org/crystaltok/internal/releaseinfo"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestSignedUpdate(t *testing.T) {
	pub, priv, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	data := []byte("test portable image")
	h := sha256.Sum256(data)
	m := releaseinfo.Manifest{Version: "0.4.2", SHA256: hex.EncodeToString(h[:]), Size: int64(len(data))}
	m.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, m.Payload()))
	raw, _ := json.Marshal(m)
	if _, e = parseManifest(raw, pub); e != nil {
		t.Fatal(e)
	}
	for _, x := range []releaseinfo.Manifest{
		{Version: "0.4.3", SHA256: m.SHA256, Size: m.Size, Signature: m.Signature},
		{Version: m.Version, SHA256: m.SHA256, Size: m.Size + 1, Signature: m.Signature},
		{Version: m.Version, SHA256: "00" + m.SHA256[2:], Size: m.Size, Signature: m.Signature},
		{Version: m.Version, SHA256: m.SHA256, Size: m.Size, Signature: "invalid"},
	} {
		b, _ := json.Marshal(x)
		if _, e = parseManifest(b, pub); e == nil {
			t.Fatal("accepted altered manifest")
		}
	}
	if _, e = parseManifest(append(raw, []byte("{}")...), pub); e == nil {
		t.Fatal("accepted trailing JSON")
	}
	dst := filepath.Join(t.TempDir(), "CrystalTok.exe")
	if e = saveVerified(dst, bytes.NewReader(data), m); e != nil {
		t.Fatal(e)
	}
	if e = verifyFile(dst, m); e != nil {
		t.Fatal(e)
	}
	bad := dst + ".bad"
	if e = saveVerified(bad, bytes.NewReader(append(data, 0)), m); e == nil {
		t.Fatal("accepted extra byte")
	}
	if _, e = os.Stat(bad); !os.IsNotExist(e) {
		t.Fatal("failed download left executable")
	}
	if releaseinfo.Compare("0.4.10", "0.4.2") != 1 || releaseinfo.Compare("0.4.1", "0.4.2") != -1 || releaseinfo.ValidVersion("../test") {
		t.Fatal("version check")
	}
	for _, v := range []string{"http://github.com/x", "https://evil.example", "https://github.com:123", "https://github.com@evil.example"} {
		u, _ := url.Parse(v)
		if allowedUpdateURL(u) {
			t.Fatal("accepted unwanted origin", v)
		}
	}
}
