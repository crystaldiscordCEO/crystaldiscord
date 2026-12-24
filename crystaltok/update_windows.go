//go:build windows

package main

import (
	"context"
	"crystalapps.org/crystaltok/internal/releaseinfo"
	"encoding/json"
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func installPath() (string, error) {
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		return "", fmt.Errorf("LOCALAPPDATA not set")
	}
	return filepath.Join(root, "Programs", "CrystalTok", "CrystalTok.exe"), nil
}
func safeDir(path string) error {
	if e := os.MkdirAll(path, 0700); e != nil {
		return e
	}
	// Disallow reparse points for the application-specific paths we create.
	p, e := windows.UTF16PtrFromString(path)
	if e != nil {
		return e
	}
	attrs, e := windows.GetFileAttributes(p)
	if e != nil {
		return e
	}
	if attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return fmt.Errorf("Папка обновления перенаправлена")
	}
	return nil
}
func startVerifiedUpdate(ctx context.Context, m releaseinfo.Manifest) error {
	if !m.Verify(updatePub()) || releaseinfo.Compare(m.Version, appVersion) <= 0 {
		return fmt.Errorf("Нет более новой подписанной версии")
	}
	target, e := installPath()
	if e != nil {
		return e
	}
	self, e := os.Executable()
	if e != nil {
		return e
	}
	if _, err := os.Stat(target); err == nil && !samePath(self, target) {
		return fmt.Errorf("Откройте установленный CrystalTok через меню Пуск для обновления")
	}
	parent := filepath.Dir(target)
	if e = safeDir(parent); e != nil {
		return e
	}
	base := filepath.Join(parent, "updates")
	if e = safeDir(base); e != nil {
		return e
	}
	staging, e := os.MkdirTemp(base, "stage-")
	if e != nil {
		return e
	}
	exe := filepath.Join(staging, "CrystalTok.exe")
	mf := filepath.Join(staging, "manifest.json")
	ok := false
	defer func() {
		if !ok {
			os.Remove(exe)
			os.Remove(mf)
			os.Remove(staging)
		}
	}()
	res, e := fetchUpdate(ctx, m.URL())
	if e != nil {
		return e
	}
	defer res.Body.Close()
	if e = saveVerified(exe, res.Body, m); e != nil {
		return e
	}
	raw, e := json.Marshal(m)
	if e != nil {
		return e
	}
	if e = os.WriteFile(mf, raw, 0600); e != nil {
		return e
	}
	if e = verifyFile(exe, m); e != nil {
		return e
	}
	cmd := exec.Command(exe, "--apply-update", strconv.Itoa(os.Getpid()))
	if e = cmd.Start(); e != nil {
		return e
	}
	_ = cmd.Process.Release()
	ok = true
	return nil
}
func samePath(a, b string) bool { return strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) }
func waitForParent(pid uint32) error {
	// Wait only; never terminate another process.
	h, e := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if e == windows.ERROR_INVALID_PARAMETER {
		return nil
	}
	if e != nil {
		return e
	}
	defer windows.CloseHandle(h)
	result, e := windows.WaitForSingleObject(h, 30000)
	if e != nil {
		return e
	}
	if result != windows.WAIT_OBJECT_0 {
		return fmt.Errorf("Предыдущая копия не закрылась")
	}
	return nil
}
func applyUpdate(pid uint32) error {
	target, e := installPath()
	if e != nil {
		return e
	}
	self, e := os.Executable()
	if e != nil {
		return e
	}
	staging := filepath.Dir(self)
	if !samePath(filepath.Dir(staging), filepath.Join(filepath.Dir(target), "updates")) || !strings.HasPrefix(filepath.Base(staging), "stage-") || !strings.EqualFold(filepath.Base(self), "CrystalTok.exe") {
		return fmt.Errorf("Недопустимая папка обновления")
	}
	if e = safeDir(staging); e != nil {
		return e
	}
	f, e := os.Open(filepath.Join(staging, "manifest.json"))
	if e != nil {
		return e
	}
	raw, e := io.ReadAll(io.LimitReader(f, 8193))
	f.Close()
	if e != nil {
		return e
	}
	m, e := parseManifest(raw, updatePub())
	if e != nil {
		return e
	}
	if m.Version != appVersion {
		return fmt.Errorf("Версия файла не совпадает")
	}
	if e = verifyFile(self, m); e != nil {
		return e
	}
	if e = waitForParent(pid); e != nil {
		return e
	}
	if e = safeDir(filepath.Dir(target)); e != nil {
		return e
	}
	// Another running instance can keep target locked. Leave the old app intact in this case.
	source, e := os.Open(self)
	if e != nil {
		return e
	}
	defer source.Close()
	tmp, e := os.CreateTemp(filepath.Dir(target), "new-*.exe")
	if e != nil {
		return e
	}
	tmpName := tmp.Name()
	tmp.Close()
	os.Remove(tmpName)
	defer os.Remove(tmpName)
	if e = saveVerified(tmpName, source, m); e != nil {
		return e
	}
	backup := filepath.Join(filepath.Dir(target), "previous-"+strconv.FormatInt(time.Now().UnixNano(), 10)+".exe")
	hadOld := false
	if st, e2 := os.Lstat(target); e2 == nil {
		if !st.Mode().IsRegular() {
			return fmt.Errorf("Текущий файл не является приложением")
		}
		if e = os.Rename(target, backup); e != nil {
			return fmt.Errorf("Не удалось заменить предыдущую версию. Закройте другие окна CrystalTok.")
		}
		hadOld = true
	} else if !os.IsNotExist(e2) {
		return e2
	}
	if e = os.Rename(tmpName, target); e != nil {
		if hadOld {
			_ = os.Rename(backup, target)
		}
		return e
	}
	if e = verifyFile(target, m); e != nil {
		_ = os.Rename(target, tmpName)
		if hadOld {
			_ = os.Rename(backup, target)
		}
		return e
	}
	cmd := exec.Command(target)
	if e = cmd.Start(); e != nil {
		_ = os.Rename(target, tmpName)
		if hadOld {
			_ = os.Rename(backup, target)
		}
		return e
	}
	_ = cmd.Process.Release()
	// Keep the last version for manual rollback; no other user files are removed.
	return nil
}
