//go:build windows

package main

import (
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var versionDLL = windows.NewLazySystemDLL("version.dll")
var versionSize = versionDLL.NewProc("GetFileVersionInfoSizeW")
var versionInfo = versionDLL.NewProc("GetFileVersionInfoW")
var versionQuery = versionDLL.NewProc("VerQueryValueW")

// Read the fixed resource without loading / executing the installed image.
func fileVersion(path string) string {
	p, e := windows.UTF16PtrFromString(path)
	if e != nil {
		return ""
	}
	var dummy uint32
	n, _, _ := versionSize.Call(uintptr(unsafe.Pointer(p)), uintptr(unsafe.Pointer(&dummy)))
	if n == 0 || n > 4*1024*1024 {
		return ""
	}
	buf := make([]byte, n)
	ok, _, _ := versionInfo.Call(uintptr(unsafe.Pointer(p)), 0, n, uintptr(unsafe.Pointer(&buf[0])))
	if ok == 0 {
		return ""
	}
	root, _ := windows.UTF16PtrFromString("\\")
	var ptr uintptr
	var size uint32
	ok, _, _ = versionQuery.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(root)), uintptr(unsafe.Pointer(&ptr)), uintptr(unsafe.Pointer(&size)))
	if ok == 0 || ptr == 0 || size < 52 {
		return ""
	}
	data := *(*[13]uint32)(unsafe.Pointer(ptr))
	runtime.KeepAlive(buf)
	if data[0] != 0xfeef04bd {
		return ""
	}
	ms, ls := data[2], data[3]
	v := fmt.Sprintf("%d.%d.%d", ms>>16, ms&65535, ls>>16)
	if ls&65535 != 0 {
		v += fmt.Sprintf(".%d", ls&65535)
	}
	return v
}
func tokPath() (string, error) {
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		return "", fmt.Errorf("Не найдена папка локальных данных")
	}
	return filepath.Join(root, "Programs", "CrystalTok", "CrystalTok.exe"), nil
}
func notReparse(path string) bool {
	p, e := windows.UTF16PtrFromString(path)
	if e != nil {
		return false
	}
	a, e := windows.GetFileAttributes(p)
	return e == nil && a&windows.FILE_ATTRIBUTE_REPARSE_POINT == 0
}
func tokState(p Product) Product {
	dst, e := tokPath()
	if e != nil {
		p.CanInstall = false
		p.BlockedReason = "Нет папки установки"
		return p
	}
	st, e := os.Lstat(dst)
	if os.IsNotExist(e) {
		return p
	}
	if e != nil || !st.Mode().IsRegular() || !notReparse(dst) || !notReparse(filepath.Dir(dst)) {
		p.Installed = "неизвестно"
		p.CanInstall = false
		p.BlockedReason = "Небезопасный путь"
		return p
	}
	p.Installed = fileVersion(dst)
	if p.Installed == "" {
		p.Installed = "неизвестно"
		p.CanInstall = false
		p.BlockedReason = "Неизвестная версия"
		return p
	}
	if newer(p.Installed, p.Version) {
		p.CanInstall = false
		return p
	}
	if p.Installed == p.Version {
		if f, e := os.Open(dst); e == nil {
			p.CanOpen = verified(p, f) == nil
			f.Close()
		}
	}
	return p
}
func createTokShortcut(dst string) error {
	sys, e := windows.GetSystemDirectory()
	if e != nil {
		return e
	}
	// A fixed system PowerShell invocation; only the verified fixed target is used.
	script := `$ErrorActionPreference='Stop'; $p=Join-Path ([Environment]::GetFolderPath('Programs')) 'CrystalTok.lnk'; if(-not (Test-Path -LiteralPath $p)){ $ws=New-Object -ComObject WScript.Shell; $sc=$ws.CreateShortcut($p); $sc.TargetPath=$env:CRYSTALTOK_INSTALL_TARGET; $sc.WorkingDirectory=Split-Path -Parent $env:CRYSTALTOK_INSTALL_TARGET; $sc.Description='CrystalTok'; $sc.Save() }`
	cmd := exec.Command(filepath.Join(sys, "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Env = append(os.Environ(), "CRYSTALTOK_INSTALL_TARGET="+dst)
	return cmd.Run()
}
func startTok(dst string) error {
	cmd := exec.Command(dst)
	cmd.Dir = filepath.Dir(dst)
	if e := cmd.Start(); e != nil {
		return e
	}
	return cmd.Process.Release()
}
func installTok(root string, p Product) (string, error) {
	dst, e := tokPath()
	if e != nil {
		return "", e
	}
	state := tokState(p)
	if !state.CanInstall {
		return "", fmt.Errorf("Комплект не заменяет более новую или неизвестную версию CrystalTok")
	}
	if state.CanOpen {
		// Do not rewrite an installed identical, verified binary.
		if e = startTok(dst); e != nil {
			return "", e
		}
		return "CrystalTok открыт. Автообновления доступны внутри приложения.", nil
	}
	src, e := extract(p.ID, filepath.Join(root, "Packages"))
	if e != nil {
		return "", e
	}
	dir := filepath.Dir(dst)
	if e = os.MkdirAll(dir, 0700); e != nil {
		return "", e
	}
	if !notReparse(dir) {
		return "", fmt.Errorf("Папка установки перенаправлена")
	}
	f, e := os.Open(src)
	if e != nil {
		return "", e
	}
	defer f.Close()
	tmp, e := os.CreateTemp(dir, "new-*.exe")
	if e != nil {
		return "", e
	}
	path := tmp.Name()
	defer os.Remove(path)
	_, e = io.Copy(tmp, f)
	ce := tmp.Close()
	if e != nil {
		return "", e
	}
	if ce != nil {
		return "", ce
	}
	vf, e := os.Open(path)
	if e != nil {
		return "", e
	}
	e = verified(p, vf)
	vf.Close()
	if e != nil {
		return "", e
	}
	// Re-check installed version immediately before replacing. Preserve the old image.
	state = tokState(p)
	if !state.CanInstall {
		return "", fmt.Errorf("Установленная версия изменилась; обновите статус")
	}
	backup := filepath.Join(dir, fmt.Sprintf("launcher-previous-%d.exe", time.Now().UnixNano()))
	hadOld := state.Installed != ""
	if hadOld {
		if e = os.Rename(dst, backup); e != nil {
			return "", fmt.Errorf("Закройте CrystalTok и повторите установку: %w", e)
		}
	}
	if e = os.Rename(path, dst); e != nil {
		if hadOld {
			_ = os.Rename(backup, dst)
		}
		return "", e
	}
	vf, e = os.Open(dst)
	if e != nil {
		_ = os.Rename(dst, path)
		if hadOld {
			_ = os.Rename(backup, dst)
		}
		return "", e
	}
	e = verified(p, vf)
	vf.Close()
	if e != nil {
		_ = os.Rename(dst, path)
		if hadOld {
			_ = os.Rename(backup, dst)
		}
		return "", e
	}
	note := "CrystalTok установлен. Профиль сохранён; автообновления внутри приложения."
	if e = createTokShortcut(dst); e != nil {
		note += " Ярлык не создан; откройте CrystalTok в папке Programs."
	}
	if e = startTok(dst); e != nil {
		return note, fmt.Errorf("Установлено, но не удалось открыть CrystalTok: %w", e)
	}
	return strings.TrimSpace(note), nil
}
