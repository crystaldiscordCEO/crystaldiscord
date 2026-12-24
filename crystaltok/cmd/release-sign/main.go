// The private key stays in the owner's local profile. No key is printed or uploaded.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"crystalapps.org/crystaltok/internal/releaseinfo"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
)

func fail(e error) { fmt.Fprintln(os.Stderr, e); os.Exit(1) }
func main() {
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		fail(fmt.Errorf("LOCALAPPDATA not set"))
	}
	dir := filepath.Join(root, "CrystalTokSigning")
	keyfile := filepath.Join(dir, "update-key.pem")
	if len(os.Args) < 2 {
		fail(fmt.Errorf("usage: gen | sign VERSION SHA256 SIZE"))
	}
	if os.Args[1] == "gen" {
		if e := os.MkdirAll(dir, 0700); e != nil {
			fail(e)
		}
		if _, e := os.Stat(keyfile); os.IsNotExist(e) {
			_, key, e := ed25519.GenerateKey(rand.Reader)
			if e != nil {
				fail(e)
			}
			der, e := x509.MarshalPKCS8PrivateKey(key)
			if e != nil {
				fail(e)
			}
			f, e := os.OpenFile(keyfile, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if e != nil {
				fail(e)
			}
			e = pem.Encode(f, &pem.Block{Type: "PRIVATE KEY", Bytes: der})
			ce := f.Close()
			if e != nil {
				fail(e)
			}
			if ce != nil {
				fail(ce)
			}
		}
	}
	b, e := os.ReadFile(keyfile)
	if e != nil {
		fail(e)
	}
	block, _ := pem.Decode(b)
	if block == nil {
		fail(fmt.Errorf("Invalid private key"))
	}
	key, e := x509.ParsePKCS8PrivateKey(block.Bytes)
	if e != nil {
		fail(e)
	}
	priv, ok := key.(ed25519.PrivateKey)
	if !ok {
		fail(fmt.Errorf("Not Ed25519"))
	}
	switch os.Args[1] {
	case "gen":
		fmt.Println(hex.EncodeToString(priv.Public().(ed25519.PublicKey)))
	case "sign":
		if len(os.Args) != 5 {
			fail(fmt.Errorf("usage: sign VERSION SHA256 SIZE"))
		}
		size, e := strconv.ParseInt(os.Args[4], 10, 64)
		if e != nil {
			fail(e)
		}
		m := releaseinfo.Manifest{Version: os.Args[2], SHA256: os.Args[3], Size: size}
		if !m.Valid() {
			fail(fmt.Errorf("Invalid manifest metadata"))
		}
		m.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, m.Payload()))
		out, e := json.Marshal(m)
		if e != nil {
			fail(e)
		}
		fmt.Println(string(out))
	default:
		fail(fmt.Errorf("Unknown command"))
	}
}
