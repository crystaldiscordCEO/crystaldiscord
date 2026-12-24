//go:build windows

package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

//go:embed ui/index.html ui/liquid-chrome.jpg
var ui embed.FS

var user32 = syscall.NewLazyDLL("user32.dll")
var msgBox = user32.NewProc("MessageBoxW")
var dwm = syscall.NewLazyDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")

func message(hwnd uintptr, title, body string, flags uintptr) uintptr {
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(body)
	r, _, _ := msgBox.Call(hwnd, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), flags)
	return r
}

func installedVersion(name string) string {
	// Only read names and version numbers, not paths or sensitive user data.
	for _, root := range []registry.Key{registry.CURRENT_USER, registry.LOCAL_MACHINE} {
		for _, view := range []uint32{registry.WOW64_64KEY, registry.WOW64_32KEY} {
			k, e := registry.OpenKey(root, `Software\Microsoft\Windows\CurrentVersion\Uninstall`, registry.READ|view)
			if e != nil {
				continue
			}
			names, e := k.ReadSubKeyNames(-1)
			if e != nil {
				k.Close()
				continue
			}
			for _, n := range names {
				k2, e := registry.OpenKey(k, n, registry.QUERY_VALUE|view)
				if e != nil {
					continue
				}
				display, _, _ := k2.GetStringValue("DisplayName")
				v, _, _ := k2.GetStringValue("DisplayVersion")
				k2.Close()
				if strings.EqualFold(strings.TrimSpace(display), name) {
					k.Close()
					if v == "" {
						return "установлено"
					}
					return v
				}
			}
			k.Close()
		}
	}
	return ""
}

func localCatalog() []Product {
	out := catalog()
	for i := range out {
		if out[i].ID == "tok" {
			out[i] = tokState(out[i])
			continue
		}
		out[i].Installed = installedVersion(out[i].Name)
		if newer(out[i].Installed, out[i].Version) {
			out[i].CanInstall = false
		}
	}
	return out
}

type InstallResult struct {
	State   string `json:"state"`
	Message string `json:"message"`
}

func jsLiteral(s string) string { b, _ := json.Marshal(s); return string(b) }

// Preload the trusted, embedded WebView2 SDK loader from an absolute, private
// path using the normal Windows loader. Do not search the working directory.
func preloadWebView(root string) (*windows.DLL, error) {
	dir, err := os.MkdirTemp(root, "Runtime-")
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "WebView2Loader.dll")
	if err = os.WriteFile(path, webviewloader.WebView2Loader, 0600); err != nil {
		return nil, err
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if sha256.Sum256(content) != sha256.Sum256(webviewloader.WebView2Loader) {
		return nil, fmt.Errorf("SDK loader digest mismatch")
	}
	dll, err := windows.LoadDLL(path)
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"CreateCoreWebView2EnvironmentWithOptions", "CompareBrowserVersions", "GetAvailableCoreWebView2BrowserVersionString"} {
		if _, e := dll.FindProc(name); e != nil {
			dll.Release()
			return nil, e
		}
	}
	return dll, nil
}

func main() {
	runtime.LockOSThread()
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		message(0, "Crystal Launcher", "Не удалось определить папку локальных данных Windows.", 0x10)
		return
	}
	root = filepath.Join(root, "CrystalLauncher")
	if err := os.MkdirAll(root, 0700); err != nil {
		message(0, "Crystal Launcher", "Не удалось создать папку приложения.", 0x10)
		return
	}
	dll, err := preloadWebView(root)
	if err != nil {
		message(0, "Crystal Launcher", "Не удалось подготовить WebView2 Runtime: "+err.Error(), 0x10)
		return
	}
	defer dll.Release()
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		message(0, "Crystal Launcher", "Не удалось запустить безопасный интерфейс.", 0x10)
		return
	}
	token := hex.EncodeToString(secret[:])
	valid := func(t string) bool { return subtle.ConstantTimeCompare([]byte(t), []byte(token)) == 1 }
	w := webview2.NewWithOptions(webview2.WebViewOptions{Debug: false, AutoFocus: true, DataPath: filepath.Join(root, "WebView2"), WindowOptions: webview2.WindowOptions{Title: "Crystal Launcher", IconId: 1, Width: 1080, Height: 790, Center: true}})
	if w == nil {
		message(0, "Crystal Launcher", "Требуется Microsoft Edge WebView2 Runtime. Установи компонент с официального сайта Microsoft.", 0x10)
		return
	}
	defer w.Destroy()
	hwnd := uintptr(w.Window())
	dark := uint32(1)
	_, _, _ = dwm.Call(hwnd, 20, uintptr(unsafe.Pointer(&dark)), 4)
	w.SetSize(900, 690, webview2.HintMin)
	var mu sync.Mutex
	var themeMu sync.Mutex
	busy := ""
	_ = w.Bind("nativeGetTheme", func(t string) (string, error) {
		if !valid(t) {
			return "", fmt.Errorf("недопустимый источник")
		}
		themeMu.Lock()
		defer themeMu.Unlock()
		return readTheme(root), nil
	})
	_ = w.Bind("nativeSetTheme", func(t, id string) error {
		if !valid(t) {
			return fmt.Errorf("недопустимый источник")
		}
		themeMu.Lock()
		defer themeMu.Unlock()
		return saveTheme(root, id)
	})
	_ = w.Bind("nativeCatalog", func(t string) ([]Product, error) {
		if !valid(t) {
			return nil, fmt.Errorf("недопустимый источник")
		}
		return localCatalog(), nil
	})
	// The HTML calls only this allowlisted installer bridge. A native yes/no
	// dialog protects against accidental or external-web-content launch attempts.
	_ = w.Bind("nativeInstall", func(t, id string) (InstallResult, error) {
		if !valid(t) {
			return InstallResult{}, fmt.Errorf("недопустимый источник")
		}
		p, ok := lookup(id)
		if !ok {
			return InstallResult{}, fmt.Errorf("неизвестное приложение")
		}
		mu.Lock()
		if busy != "" {
			mu.Unlock()
			return InstallResult{State: "busy", Message: "Другой установщик уже запущен."}, nil
		}
		busy = id
		mu.Unlock()
		release := func() { mu.Lock(); busy = ""; mu.Unlock() }
		if p.ID == "tok" && !tokState(p).CanInstall {
			release()
			return InstallResult{State: "blocked", Message: "CrystalTok уже новее комплекта или версия не определена. Открой установленную программу."}, nil
		}
		if p.ID != "tok" && newer(installedVersion(p.Name), p.Version) {
			release()
			return InstallResult{State: "blocked", Message: "Уже установлена более новая версия. Старый пакет не будет запущен."}, nil
		}
		body := "Открыть официальный установщик " + p.Name + "?\n\nУстановщик запустится в обычном режиме. Все действия установки ты сможешь подтвердить в его окне."
		if p.ID == "tok" {
			if tokState(p).CanOpen {
				body = "Открыть установленный и проверенный CrystalTok?"
			} else {
				body = "Установить CrystalTok " + p.Version + " для текущего пользователя?\n\nПрограмма будет сохранена в локальной папке Programs. Настройки и аккаунт останутся на месте. CrystalTok — неофициальный клиент TikTok, доступность роликов зависит от TikTok."
			}
		}
		if p.ID == "discord" {
			body += "\n\nCrystalDiscord — неофициальная модификация Discord. Перед установкой полностью закрой Discord; модификации могут нарушать правила сервиса."
		}
		if message(hwnd, "Подтверждение установки", body, 0x24|0x100) != 6 {
			release()
			return InstallResult{State: "cancelled", Message: "Установка отменена."}, nil
		}
		go func() {
			finish := func(detail string) {
				mu.Lock()
				busy = ""
				mu.Unlock()
				// Never interpolate untrusted strings into JS.
				w.Dispatch(func() {
					w.Eval("window.installFinished && window.installFinished(" + jsLiteral(id) + "," + jsLiteral(detail) + ")")
				})
			}
			if id == "tok" {
				detail, e := installTok(root, p)
				if e != nil {
					finish("CrystalTok: " + e.Error())
					return
				}
				finish(detail)
				return
			}
			exe, err := extract(id, filepath.Join(root, "Packages"))
			if err != nil {
				finish("Не удалось подготовить пакет: " + err.Error())
				return
			}
			cmd := exec.Command(exe)
			cmd.Dir = filepath.Dir(exe)
			if err = cmd.Start(); err != nil {
				// For installers requiring elevation, use Windows normal shell open.
				// It can present Windows UAC; no silent or forced elevation.
				if errors.Is(err, windows.ERROR_ELEVATION_REQUIRED) {
					file, _ := windows.UTF16PtrFromString(exe)
					cwd, _ := windows.UTF16PtrFromString(filepath.Dir(exe))
					if e := windows.ShellExecute(windows.Handle(hwnd), nil, file, nil, cwd, 1); e == nil {
						finish("Установщик открыт Windows. После завершения нажми «Обновить статус».")
						return
					}
				}
				finish("Не удалось открыть установщик: " + err.Error())
				return
			}
			err = cmd.Wait()
			// Installers can spawn a child process. Retain the verified copy; no
			// unconditional recursive deletion while child setup may still be active.
			if err != nil {
				finish("Установщик завершился. Проверь результат в его окне.")
				return
			}
			finish("Установщик завершил работу. Статус обновлён.")
		}()
		return InstallResult{State: "started", Message: "Проверяем SHA-256 и открываем установщик…"}, nil
	})
	content, err := ui.ReadFile("ui/index.html")
	if err != nil {
		return
	}
	art, err := ui.ReadFile("ui/liquid-chrome.jpg")
	if err != nil {
		return
	}
	html := strings.ReplaceAll(string(content), "__LAUNCHER_TOKEN__", token)
	html = strings.ReplaceAll(html, "__CHROME_BACKGROUND__", "data:image/jpeg;base64,"+base64.StdEncoding.EncodeToString(art))
	html = strings.ReplaceAll(html, "__INITIAL_THEME__", readTheme(root))
	w.SetHtml(html)
	w.Run()
}
