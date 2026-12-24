package releaseinfo

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

const MaxSize = 60 * 1024 * 1024
const Repo = "https://github.com/crystaldiscordCEO/crystaldiscord"
const ManifestURL = "https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/crystaltok-updates/latest.json"

type Manifest struct {
	Version   string `json:"version"`
	SHA256    string `json:"sha256"`
	Size      int64  `json:"size"`
	Signature string `json:"signature"`
}

var versionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$`)

func ValidVersion(v string) bool { return versionPattern.MatchString(v) }
func Compare(a, b string) int {
	if !ValidVersion(a) || !ValidVersion(b) {
		return 0
	}
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := range x {
		u, _ := strconv.Atoi(x[i])
		v, _ := strconv.Atoi(y[i])
		if u > v {
			return 1
		}
		if u < v {
			return -1
		}
	}
	return 0
}
func (m Manifest) Valid() bool {
	b, e := hex.DecodeString(m.SHA256)
	return ValidVersion(m.Version) && e == nil && len(b) == 32 && m.SHA256 == strings.ToLower(m.SHA256) && m.Size > 0 && m.Size <= MaxSize
}
func (m Manifest) Payload() []byte {
	return []byte(fmt.Sprintf("CrystalTok-update-v1\nversion=%s\nsha256=%s\nsize=%d\n", m.Version, m.SHA256, m.Size))
}
func (m Manifest) Verify(pub ed25519.PublicKey) bool {
	sig, e := base64.StdEncoding.DecodeString(m.Signature)
	return m.Valid() && e == nil && len(pub) == ed25519.PublicKeySize && len(sig) == ed25519.SignatureSize && ed25519.Verify(pub, m.Payload(), sig)
}
func (m Manifest) URL() string {
	return Repo + "/releases/download/crystaltok-v" + m.Version + "/CrystalTok-" + m.Version + ".exe"
}
