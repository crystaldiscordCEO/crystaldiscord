//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crystalapps.org/crystaltok/internal/releaseinfo"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	webview2 "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/pkg/edge"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

//go:embed ui/index.html ui/chrome.jpg ui/room.html ui/room.js ui/room-config.json ui/feed-probe.js ui/guest-sync.js
var assets embed.FS

var user32 = windows.NewLazySystemDLL("user32.dll")
var msgBox = user32.NewProc("MessageBoxW")
var createWindow = user32.NewProc("CreateWindowExW")
var setWindowPos = user32.NewProc("SetWindowPos")
var showWindow = user32.NewProc("ShowWindow")
var getClientRect = user32.NewProc("GetClientRect")
var destroyWindow = user32.NewProc("DestroyWindow")
var getWindowLong = user32.NewProc("GetWindowLongW")
var setWindowLong = user32.NewProc("SetWindowLongW")
var isZoomed = user32.NewProc("IsZoomed")
var releaseCapture = user32.NewProc("ReleaseCapture")
var getCursorPos = user32.NewProc("GetCursorPos")
var postMessage = user32.NewProc("PostMessageW")
var dwm = windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")

func message(hwnd uintptr, title, body string) {
	t, _ := windows.UTF16PtrFromString(title)
	b, _ := windows.UTF16PtrFromString(body)
	msgBox.Call(hwnd, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), 0x10)
}
func js(v any) string { b, _ := json.Marshal(v); return string(b) }

func preload(root string) (*windows.DLL, error) {
	dir, e := os.MkdirTemp(root, "Runtime-")
	if e != nil {
		return nil, e
	}
	path := filepath.Join(dir, "WebView2Loader.dll")
	if e = os.WriteFile(path, webviewloader.WebView2Loader, 0600); e != nil {
		return nil, e
	}
	b, e := os.ReadFile(path)
	if e != nil {
		return nil, e
	}
	if sha256.Sum256(b) != sha256.Sum256(webviewloader.WebView2Loader) {
		return nil, fmt.Errorf("SDK loader checksum mismatch")
	}
	dll, e := windows.LoadDLL(path)
	if e != nil {
		return nil, e
	}
	for _, name := range []string{"CreateCoreWebView2EnvironmentWithOptions", "CompareBrowserVersions", "GetAvailableCoreWebView2BrowserVersionString"} {
		if _, e = dll.FindProc(name); e != nil {
			dll.Release()
			return nil, e
		}
	}
	return dll, nil
}

type rect struct{ Left, Top, Right, Bottom int32 }

func clientSize(hwnd uintptr) (int, int) {
	var r rect
	ok, _, _ := getClientRect.Call(hwnd, uintptr(unsafe.Pointer(&r)))
	if ok == 0 {
		return 0, 0
	}
	return int(r.Right - r.Left), int(r.Bottom - r.Top)
}

// Only the origin is displayed. The navigation URL is not persisted, returned
// to the shell or logged; OAuth query strings never leave the browser process.
func currentSource(sender *edge.ICoreWebView2) *url.URL {
	if sender == nil {
		return nil
	}
	type sourceVtable struct{ QueryInterface, AddRef, Release, GetSettings, GetSource uintptr }
	table := *(**sourceVtable)(unsafe.Pointer(sender))
	var raw *uint16
	hr, _, _ := syscall.SyscallN(table.GetSource, uintptr(unsafe.Pointer(sender)), uintptr(unsafe.Pointer(&raw)))
	if int32(hr) < 0 || raw == nil {
		return nil
	}
	src := windows.UTF16PtrToString(raw)
	windows.CoTaskMemFree(unsafe.Pointer(raw))
	u, e := url.Parse(src)
	if e != nil {
		return nil
	}
	return u
}
func currentHost(sender *edge.ICoreWebView2) string {
	u := currentSource(sender)
	if u == nil {
		return ""
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return u.Scheme
	}
	return u.Scheme + "://" + u.Hostname()
}

// WebView2's base ICoreWebView2 interface has a stable ABI. These are native
// browser actions, never script injection into the authenticated site.
func browserAction(view *edge.ICoreWebView2, action string) bool {
	if view == nil {
		return false
	}
	type vtable struct {
		BeforeReload                                     [31]uintptr
		Reload                                           uintptr
		BeforeHistory                                    [6]uintptr
		GetCanGoBack, GetCanGoForward, GoBack, GoForward uintptr
	}
	v := *(**vtable)(unsafe.Pointer(view))
	method := v.Reload
	if action == "back" || action == "forward" {
		get := v.GetCanGoBack
		method = v.GoBack
		if action == "forward" {
			get = v.GetCanGoForward
			method = v.GoForward
		}
		var allowed int32
		hr, _, _ := syscall.SyscallN(get, uintptr(unsafe.Pointer(view)), uintptr(unsafe.Pointer(&allowed)))
		if int32(hr) < 0 || allowed == 0 {
			return true
		}
	}
	hr, _, _ := syscall.SyscallN(method, uintptr(unsafe.Pointer(view)))
	return int32(hr) >= 0
}
func navigationSucceeded(args *edge.ICoreWebView2NavigationCompletedEventArgs) bool {
	if args == nil {
		return false
	}
	type vtable struct{ QueryInterface, AddRef, Release, GetIsSuccess uintptr }
	v := *(**vtable)(unsafe.Pointer(args))
	var success int32
	hr, _, _ := syscall.SyscallN(v.GetIsSuccess, uintptr(unsafe.Pointer(args)), uintptr(unsafe.Pointer(&success)))
	return int32(hr) >= 0 && success != 0
}

// The upstream COM wrappers report Win32 LastError, not the HRESULT.
func disableRemoteMessages(rs *edge.ICoreWebViewSettings) bool {
	type settingsVtable struct{ QueryInterface, AddRef, Release, GetIsScriptEnabled, PutIsScriptEnabled, GetIsWebMessageEnabled, PutIsWebMessageEnabled uintptr }
	if rs == nil {
		return false
	}
	v := *(**settingsVtable)(unsafe.Pointer(rs))
	hr, _, _ := syscall.SyscallN(v.PutIsWebMessageEnabled, uintptr(unsafe.Pointer(rs)), 0)
	if int32(hr) < 0 {
		return false
	}
	var flag int32
	hr, _, _ = syscall.SyscallN(v.GetIsWebMessageEnabled, uintptr(unsafe.Pointer(rs)), uintptr(unsafe.Pointer(&flag)))
	return int32(hr) >= 0 && flag == 0
}

const offlineFeed = `<!doctype html><meta charset="utf-8"><style>body{background:#121218;color:white;font:16px Segoe UI;display:grid;place-items:center;height:90vh}main{text-align:center}button{padding:12px;margin:6px;border-radius:12px;border:0}</style><main><h1>Локальная лента · тест</h1><p>Медиа и аккаунт не загружаются. Переключите имитацию ролика.</p><h2 id="n">Ролик 1</h2><button id="next">Следующий ролик</button><button id="pause">Пауза / запуск</button></main><script>let n=1,p=false;next.onclick=()=>{n++;document.querySelector("#n").textContent="Ролик "+n};pause.onclick=()=>{p=!p;pause.textContent=p?"Воспроизвести":"Пауза"};window.ctOfflineSample=()=>({id:String(n).padStart(19,"1"),path:"/@mock/video/"+String(n).padStart(19,"1"),ms:1000,paused:p})</script>`
const offlinePage = `<!doctype html><html lang="ru"><meta charset="utf-8"><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:radial-gradient(ellipse at 70% 20%,#2d2248,#09090e 65%);color:white;font-family:Segoe UI,sans-serif}.card{padding:42px;width:min(380px,80%);text-align:center;border:1px solid #ffffff20;border-radius:20px;background:#14141ddd}h1{font-size:30px}p{color:#aaa}</style><div class="card"><h1>Локальный тест</h1><p>Область TikTok работает отдельно от интерфейса CrystalTok. Интернет и медиаконтент не загружены.</p></div></html>`

func main() {
	runtime.LockOSThread()
	if len(os.Args) == 3 && os.Args[1] == "--apply-update" {
		pid, e := strconv.ParseUint(os.Args[2], 10, 32)
		if e != nil || pid == 0 {
			message(0, "CrystalTok", "Недопустимый процесс обновления.")
			return
		}
		if e = applyUpdate(uint32(pid)); e != nil {
			message(0, "CrystalTok", e.Error()+"\nПредыдущая копия сохранена. Запустите её повторно.")
		}
		return
	}
	offline := len(os.Args) == 2 && os.Args[1] == "--offline-test"
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		message(0, "CrystalTok", "Не удалось определить папку локальных данных Windows.")
		return
	}
	rootName := "CrystalTok"
	if offline {
		rootName = "CrystalTok-Test"
	}
	root = filepath.Join(root, rootName)
	if e := os.MkdirAll(root, 0700); e != nil {
		message(0, "CrystalTok", e.Error())
		return
	}
	dll, e := preload(root)
	if e != nil {
		message(0, "CrystalTok", "Не удалось подготовить WebView2 Runtime.")
		return
	}
	defer dll.Release()
	var secret [32]byte
	if _, e = rand.Read(secret[:]); e != nil {
		return
	}
	token := hex.EncodeToString(secret[:])
	valid := func(t string) bool { return subtle.ConstantTimeCompare([]byte(t), []byte(token)) == 1 }
	shell := webview2.NewWithOptions(webview2.WebViewOptions{Debug: false, AutoFocus: false, DataPath: filepath.Join(root, "ShellWebView"), WindowOptions: webview2.WindowOptions{Title: "CrystalTok", IconId: 1, Width: 1250, Height: 850, Center: true}})
	if shell == nil {
		message(0, "CrystalTok", "Требуется Microsoft Edge WebView2 Runtime.")
		return
	}
	defer shell.Destroy()
	hwnd := uintptr(shell.Window())
	dark := uint32(1)
	dwm.Call(hwnd, 20, uintptr(unsafe.Pointer(&dark)), 4)
	shell.SetSize(900, 650, webview2.HintMin)
	// Keep the native resizable border, minimize/maximize capabilities and
	// system menu, but replace the bulky caption with our own title strip.
	const gwlStyle = ^uintptr(15)
	style, _, _ := getWindowLong.Call(hwnd, gwlStyle)
	setWindowLong.Call(hwnd, gwlStyle, style&^0x00c00000)
	setWindowPos.Call(hwnd, 0, 0, 0, 0, 0, 0x0037)

	// The official website lives in its own child HWND and profile. No native
	// commands are bound to this view, and its web-message bridge is disabled.
	static, _ := windows.UTF16PtrFromString("STATIC")
	empty, _ := windows.UTF16PtrFromString("")
	var module windows.Handle
	_ = windows.GetModuleHandleEx(0, nil, &module)
	child, _, _ := createWindow.Call(0, uintptr(unsafe.Pointer(static)), uintptr(unsafe.Pointer(empty)), 0x40000000|0x04000000|0x02000000, 0, 0, 1, 1, hwnd, 0, uintptr(module), 0)
	if child == 0 {
		message(hwnd, "CrystalTok", "Не удалось создать отдельную область сайта.")
		return
	}
	defer destroyWindow.Call(child)
	remote := edge.NewChromium()
	remote.DataPath = filepath.Join(root, "TikTokWebView")
	remote.SetGlobalPermission(edge.CoreWebView2PermissionStateDeny)
	if !remote.Embed(child) {
		message(hwnd, "CrystalTok", "Не удалось запустить область TikTok.")
		return
	}
	rs, e := remote.GetSettings()
	if e != nil {
		message(hwnd, "CrystalTok", "Не удалось настроить безопасную изоляцию.")
		return
	}
	if !disableRemoteMessages(rs) {
		message(hwnd, "CrystalTok", "Не удалось отключить веб-мост сайта.")
		return
	}
	_ = rs.PutAreDevToolsEnabled(false)
	_ = remote.Hide()
	showWindow.Call(child, 0)
	var prefsMu sync.Mutex
	var remoteView, roomView *edge.ICoreWebView2
	var sharing, shareAllowed, roomPending, feedPending bool
	var guestActive, guestAllowed, guestPending, guestSyncPending bool
	var guestEpoch uint64
	var guestPath, guestID string
	var shareEpoch uint64
	probe, _ := assets.ReadFile("ui/feed-probe.js")
	guestScript, _ := assets.ReadFile("ui/guest-sync.js")

	var room *edge.Chromium
	var roomChild uintptr
	var roomPreparing bool
	roomActive := false
	var stopShare func()
	stopShare = func() {
		sharing = false
		shareAllowed = false
		shareEpoch++
		if room != nil {
			room.Eval("window.ctFeedStop && window.ctFeedStop()")
		}
		shell.Eval("window.ctShareBadge && window.ctShareBadge(false)")
	}
	stopGuest := func() {
		guestActive = false
		guestAllowed = false
		guestEpoch++
		guestPath = ""
		guestID = ""
		if room != nil {
			room.Eval("window.ctGuestStop && window.ctGuestStop()")
		}
		shell.Eval("window.ctGuestBadge && window.ctGuestBadge(false)")
	}
	chooseAccent := func() string {
		p := readPreferences(root)
		if p.Accent != "" {
			return p.Accent
		}
		if c, ok := map[string]string{"liquid-chrome": "#f6f6f7", "crystal": "#ffffff", "amethyst": "#b49cff", "obsidian": "#e8d9b0", "midnight": "#68eaa6", "apple": "#ff879b", "cloud": "#ffb16d", "sakura": "#ffc2e0", "nord": "#88c0d0", "retro": "#ff78dc", "paper": "#c7c7cd", "light": "#a99aef"}[p.Theme]; ok {
			return c
		}
		return "#f6f6f7"
	}
	ensureRoom := func() error {
		if room != nil {
			return nil
		}
		if roomPreparing {
			return fmt.Errorf("комнаты ещё загружаются")
		}
		roomPreparing = true
		defer func() { roomPreparing = false }()
		page, err := assets.ReadFile("ui/room.html")
		if err != nil {
			return err
		}
		script, err := assets.ReadFile("ui/room.js")
		if err != nil {
			return err
		}
		config, err := assets.ReadFile("ui/room-config.json")
		if err != nil {
			return err
		}
		content := strings.ReplaceAll(string(page), "__ROOM_SCRIPT__", string(script))
		content = strings.ReplaceAll(content, "__ROOM_CONFIG__", string(config))
		content = strings.ReplaceAll(content, "__ROOM_ACCENT__", js(chooseAccent()))
		content = strings.ReplaceAll(content, "__OFFLINE__", js(offline))
		ch, _, _ := createWindow.Call(0, uintptr(unsafe.Pointer(static)), uintptr(unsafe.Pointer(empty)), 0x40000000|0x04000000|0x02000000, 0, 0, 1, 1, hwnd, 0, uintptr(module), 0)
		if ch == 0 {
			return fmt.Errorf("не удалось открыть область комнат")
		}
		rw := edge.NewChromium()
		rw.DataPath = filepath.Join(root, "RoomWebView")
		rw.SetGlobalPermission(edge.CoreWebView2PermissionStateDeny)
		if !rw.Embed(ch) {
			destroyWindow.Call(ch)
			return fmt.Errorf("не удалось запустить комнаты")
		}
		set, err := rw.GetSettings()
		if err != nil || !disableRemoteMessages(set) {
			destroyWindow.Call(ch)
			return fmt.Errorf("не удалось изолировать комнаты")
		}
		_ = set.PutAreDevToolsEnabled(false)
		_ = rw.Hide()
		showWindow.Call(ch, 0)
		room = rw
		roomChild = ch
		rw.NavigationCompletedCallback = func(sender *edge.ICoreWebView2, args *edge.ICoreWebView2NavigationCompletedEventArgs) {
			roomView = sender
			success := navigationSucceeded(args)
			if roomActive {
				shell.Dispatch(func() {
					shell.Eval("window.setWebOrigin && window.setWebOrigin('Комнаты CrystalTok'," + js(success) + ")")
				})
			}
		}
		rw.AcceleratorKeyCallback = func(key uint) bool {
			if key == 0x7a {
				shell.Dispatch(func() { shell.Eval("window.toggleFocus && window.toggleFocus()") })
				return true
			}
			return false
		}
		rw.NavigateToString(content)
		return nil
	}
	defer func() {
		if roomChild != 0 {
			destroyWindow.Call(roomChild)
		}
	}()

	active := false
	loaded := false
	lastTarget := routes["feed"]
	bounds := Bounds{}
	lastPosition := Bounds{}
	visible := false
	currentPane := func() (*edge.Chromium, uintptr) {
		if roomActive && room != nil {
			return room, roomChild
		}
		return remote, child
	}
	hide := func() {
		active = false
		if visible {
			pane, ch := currentPane()
			if roomActive {
				pane.Eval("window.ctVisibility && window.ctVisibility(false)")
			}
			_ = pane.Hide()
			showWindow.Call(ch, 0)
			visible = false
		}
	}
	position := func() {
		if !active {
			return
		}
		pane, ch := currentPane()
		w, h := clientSize(hwnd)
		b, ok := clampBounds(bounds, w, h)
		if !ok {
			if visible {
				_ = pane.Hide()
				showWindow.Call(ch, 0)
				visible = false
			}
			return
		}
		if !visible || lastPosition != b {
			setWindowPos.Call(ch, 0, uintptr(b.X), uintptr(b.Y), uintptr(b.W), uintptr(b.H), 0x0010|0x0040)
			if !visible || lastPosition.W != b.W || lastPosition.H != b.H {
				pane.Resize()
			}
			_ = pane.NotifyParentWindowPositionChanged()
			lastPosition = b
		}
		if !visible {
			_ = pane.Show()
			visible = true
			if roomActive {
				pane.Eval("window.ctVisibility && window.ctVisibility(true)")
				pane.Eval("window.ctAccent && window.ctAccent(" + js(chooseAccent()) + ")")
			}
		}
	}
	remote.NavigationCompletedCallback = func(sender *edge.ICoreWebView2, args *edge.ICoreWebView2NavigationCompletedEventArgs) {
		if !loaded {
			return
		}
		remoteView = sender
		success := navigationSucceeded(args)
		host := currentHost(sender)
		if offline {
			host = "Локальный тест"
		}
		if !roomActive {
			shell.Dispatch(func() {
				if !roomActive {
					shell.Eval("window.setWebOrigin && window.setWebOrigin(" + js(host) + "," + js(success) + ")")
				}
			})
		}
	}
	remote.AcceleratorKeyCallback = func(key uint) bool {
		if key == 0x7a {
			shell.Dispatch(func() { shell.Eval("window.toggleFocus && window.toggleFocus()") })
			return true
		}
		return false
	}
	roomInitErr := ensureRoom()
	// Update network work must not block WebView2's UI thread.
	var updateWorking bool
	var latest releaseinfo.Manifest
	notifyUpdate := func(state, version, note string) {
		shell.Eval("window.ctUpdateState && window.ctUpdateState(" + js(state) + "," + js(version) + "," + js(note) + ")")
	}
	_ = shell.Bind("tokUpdate", func(t, action string) error {
		if !valid(t) {
			return fmt.Errorf("недопустимый источник")
		}
		if offline {
			notifyUpdate("offline", appVersion, "Локальный тест: сеть отключена")
			return nil
		}
		if updateWorking {
			return nil
		}
		switch action {
		case "check":
			updateWorking = true
			notifyUpdate("checking", appVersion, "Проверяю подписанный канал")
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
				defer cancel()
				m, e := checkLatest(ctx)
				shell.Dispatch(func() {
					updateWorking = false
					if e != nil {
						notifyUpdate("error", appVersion, e.Error())
						return
					}
					if releaseinfo.Compare(m.Version, appVersion) > 0 {
						latest = m
						notifyUpdate("available", m.Version, "Подписанное обновление готово к установке")
					} else {
						latest = releaseinfo.Manifest{}
						notifyUpdate("current", appVersion, "Установлена последняя версия")
					}
				})
			}()
		case "install":
			if !latest.Verify(updatePub()) || releaseinfo.Compare(latest.Version, appVersion) <= 0 {
				return fmt.Errorf("Сначала проверьте наличие обновлений")
			}
			updateWorking = true
			notifyUpdate("installing", latest.Version, "Скачивание и проверка подписи…")
			m := latest
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
				defer cancel()
				e := startVerifiedUpdate(ctx, m)
				shell.Dispatch(func() {
					updateWorking = false
					if e != nil {
						notifyUpdate("error", appVersion, e.Error())
						return
					}
					if sharing || shareAllowed {
						stopShare()
					}
					notifyUpdate("restarting", m.Version, "Перезапускаю приложение")
					postMessage.Call(hwnd, 0x0010, 0, 0)
				})
			}()
		default:
			return fmt.Errorf("неизвестная команда обновления")
		}
		return nil
	})

	_ = shell.Bind("tokSettings", func(t string) (Preferences, error) {
		if !valid(t) {
			return Preferences{}, fmt.Errorf("недопустимый источник")
		}
		prefsMu.Lock()
		defer prefsMu.Unlock()
		return readPreferences(root), nil
	})
	_ = shell.Bind("tokSave", func(t string, p Preferences) error {
		if !valid(t) {
			return fmt.Errorf("недопустимый источник")
		}
		prefsMu.Lock()
		defer prefsMu.Unlock()
		return savePreferences(root, p)
	})
	_ = shell.Bind("tokLayout", func(t string, b Bounds) error {
		if !valid(t) {
			return fmt.Errorf("недопустимый источник")
		}
		bounds = b
		position()
		return nil
	})
	_ = shell.Bind("tokCommand", func(t, action, arg string) error {
		if !valid(t) {
			return fmt.Errorf("недопустимый источник")
		}
		switch action {
		case "open":
			guest := arg == "guest-video"
			if guest && (!guestAllowed || !validVideoPath(guestPath, guestID)) {
				return fmt.Errorf("сначала подключитесь к комнате")
			}
			if !guest && (guestActive || guestAllowed) {
				stopGuest()
			}
			shared := arg == "share-feed" && shareAllowed
			if arg == "share-feed" && !shared {
				return fmt.Errorf("сначала создайте комнату")
			}
			if !shared && (sharing || shareAllowed) {
				stopShare()
			}
			if shared {
				arg = "feed"
			}
			if arg == "room" {
				hide()
				if roomInitErr != nil {
					return roomInitErr
				}
				roomActive = true
				active = true
				loaded = true
				position()
				shell.Dispatch(func() {
					if roomActive {
						shell.Eval("window.setWebOrigin && window.setWebOrigin('Комнаты CrystalTok',true)")
					}
				})
				return nil
			}
			target, ok := routes[arg]
			if guest {
				target = "https://www.tiktok.com" + guestPath
				ok = true
			}
			if !ok {
				return fmt.Errorf("неизвестный раздел")
			}
			reuse := false
			if shared && remoteView != nil && !offline {
				u := currentSource(remoteView)
				if u != nil && u.Scheme == "https" && (u.Hostname() == "www.tiktok.com" || u.Hostname() == "tiktok.com") && u.User == nil && u.Port() == "" && (u.Path == "/foryou" || u.Path == "/foryou/") {
					reuse = true
				}
			}
			hide()
			roomActive = false
			lastTarget = target
			if guest {
				guestActive = true
				guestAllowed = false
				guestEpoch++
				shell.Eval("window.ctGuestBadge && window.ctGuestBadge(true)")
			}
			if shared {
				sharing = true
				shareAllowed = false
				shareEpoch++
				shell.Eval("window.ctShareBadge && window.ctShareBadge(true)")
			}
			active = true
			loaded = true
			position()
			if offline {
				if shared {
					remote.NavigateToString(offlineFeed)
				} else if guest {
					remote.NavigateToString(strings.ReplaceAll(offlinePage, "Локальный тест", "Тест просмотра ролика "+guestID))
				} else {
					remote.NavigateToString(offlinePage)
				}
			} else if !reuse {
				remote.Navigate(target)
			} else {
				shell.Eval("window.setWebOrigin && window.setWebOrigin('TikTok · Для вас',true)")
			}
		case "resume":
			if loaded {
				active = true
				position()
			}
		case "hide":
			if guestActive || guestAllowed {
				stopGuest()
			}
			if sharing || shareAllowed {
				stopShare()
			}
			hide()
		case "back":
			if guestActive {
				return nil
			}
			if !roomActive && loaded && !offline && remoteView != nil && !browserAction(remoteView, "back") {
				return fmt.Errorf("не удалось перейти назад")
			}
		case "forward":
			if guestActive {
				return nil
			}
			if !roomActive && loaded && !offline && remoteView != nil && !browserAction(remoteView, "forward") {
				return fmt.Errorf("не удалось перейти вперёд")
			}
		case "reload":
			if loaded && !roomActive {
				if offline {
					remote.NavigateToString(offlinePage)
				} else {
					if remoteView == nil {
						remote.Navigate(lastTarget)
					} else if !browserAction(remoteView, "reload") {
						return fmt.Errorf("не удалось обновить страницу")
					}
				}
			}
		case "minimize":
			showWindow.Call(hwnd, 6)
		case "maximize":
			zoomed, _, _ := isZoomed.Call(hwnd)
			if zoomed != 0 {
				showWindow.Call(hwnd, 9)
			} else {
				showWindow.Call(hwnd, 3)
			}
			position()
		case "close":
			if guestActive || guestAllowed {
				stopGuest()
			}
			if sharing || shareAllowed {
				stopShare()
			}
			postMessage.Call(hwnd, 0x0010, 0, 0)
		case "drag":
			var point struct{ X, Y int32 }
			getCursorPos.Call(uintptr(unsafe.Pointer(&point)))
			coords := uintptr(uint32(uint16(point.X)) | uint32(uint16(point.Y))<<16)
			releaseCapture.Call()
			postMessage.Call(hwnd, 0x00a1, 2, coords)

		default:
			return fmt.Errorf("неизвестная команда")
		}
		return nil
	})
	html, e := assets.ReadFile("ui/index.html")
	if e != nil {
		return
	}
	art, e := assets.ReadFile("ui/chrome.jpg")
	if e != nil {
		return
	}
	content := strings.ReplaceAll(string(html), "__TOKEN__", token)
	content = strings.ReplaceAll(content, "__CHROME__", "data:image/jpeg;base64,"+base64.StdEncoding.EncodeToString(art))
	content = strings.ReplaceAll(content, "__PREFS__", js(readPreferences(root)))
	content = strings.ReplaceAll(content, "__APP_VERSION__", appVersion)
	if offline {
		content = strings.ReplaceAll(content, "__OFFLINE__", "true")
	} else {
		content = strings.ReplaceAll(content, "__OFFLINE__", "false")
	}
	shell.SetHtml(content)
	done := make(chan struct{})
	defer close(done)
	go func() {
		ticker := time.NewTicker(650 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				shell.Dispatch(func() {
					if roomView == nil || room == nil {
						return
					}
					// Guest mode uses only the local room's validated public
					// permalink and playback state. The TikTok view remains
					// isolated with its owner's own profile. No bridge or media URL.
					if (roomActive && active || guestActive || guestAllowed) && !guestPending {
						guestPending = true
						ge := guestEpoch
						if !executeResult(roomView, "window.ctGuestRequest ? window.ctGuestRequest() : {mode:'off'}", func(raw string) {
							guestPending = false
							if guestEpoch != ge {
								return
							}
							var request struct {
								Mode   string `json:"mode"`
								ID     string `json:"id"`
								Path   string `json:"path"`
								MS     int64  `json:"ms"`
								Paused *bool  `json:"paused"`
							}
							if json.Unmarshal([]byte(raw), &request) != nil {
								return
							}
							valid := validVideoPath(request.Path, request.ID) && request.MS >= 0 && request.MS <= 86400000 && request.Paused != nil
							if request.Mode == "start" && roomActive && active && !guestActive && !guestAllowed && valid {
								guestPath = request.Path
								guestID = request.ID
								guestAllowed = true
								room.Eval("window.ctGuestStart && window.ctGuestStart()")
								shell.Eval("window.ctOpenGuestVideo && window.ctOpenGuestVideo()")
								return
							}
							if !guestActive {
								return
							}
							if request.Mode == "off" {
								stopGuest()
								shell.Eval("window.ctReturnRoom && window.ctReturnRoom()")
								return
							}
							if request.Mode != "active" {
								return
							}
							if !valid {
								shell.Eval("window.ctGuestStatus && window.ctGuestStatus('waiting')")
								if !offline && remoteView != nil && !guestSyncPending && validVideoPath(guestPath, guestID) && currentHost(remoteView) == "https://www.tiktok.com" {
									remote.Eval(string(guestScript) + "(" + js(map[string]any{"id": guestID, "path": guestPath, "ms": 0, "paused": true, "skipSeek": true}) + ")")
								}
								return
							}
							if request.Path != guestPath {
								guestPath = request.Path
								guestID = request.ID
								lastTarget = "https://www.tiktok.com" + guestPath
								shell.Eval("window.ctGuestStatus && window.ctGuestStatus('waiting')")
								if offline {
									remote.NavigateToString(strings.ReplaceAll(offlinePage, "Локальный тест", "Тест просмотра ролика "+guestID))
								} else {
									remote.Navigate(lastTarget)
								}
								return
							}
							if offline || !active || remoteView == nil || guestSyncPending {
								return
							}
							if currentHost(remoteView) != "https://www.tiktok.com" && currentHost(remoteView) != "https://tiktok.com" {
								return
							}
							eg := guestEpoch
							syncedPath := guestPath
							guestSyncPending = true
							if !executeResult(remoteView, string(guestScript)+"("+js(request)+")", func(raw string) {
								guestSyncPending = false
								if !guestActive || guestEpoch != eg || guestPath != syncedPath {
									return
								}
								var status string
								if json.Unmarshal([]byte(raw), &status) == nil {
									switch status {
									case "waiting", "gesture", "paused", "playing":
										shell.Eval("window.ctGuestStatus && window.ctGuestStatus(" + js(status) + ")")
									}
								}
							}) {
								guestSyncPending = false
							}
						}) {
							guestPending = false
						}
					}
					if (roomActive && active || sharing || shareAllowed) && !roomPending {
						roomPending = true
						if !executeResult(roomView, "window.ctFeedRequest ? window.ctFeedRequest() : 'off'", func(raw string) {
							roomPending = false
							var request string
							if json.Unmarshal([]byte(raw), &request) != nil {
								return
							}
							if request == "start" && roomActive && active && !shareAllowed && !sharing {
								shareAllowed = true
								room.Eval("window.ctFeedStart && window.ctFeedStart()")
								shell.Eval("window.ctOpenSharedFeed && window.ctOpenSharedFeed()")
							} else if (sharing || shareAllowed) && request == "off" {
								stopShare()
							}
						}) {
							roomPending = false
						}
					}
					if !sharing || roomActive || !active || feedPending || remoteView == nil {
						return
					}
					if !offline && currentHost(remoteView) != "https://www.tiktok.com" && currentHost(remoteView) != "https://tiktok.com" {
						room.Eval("window.ctFeedSample && window.ctFeedSample(null)")
						shell.Eval("window.ctShareStatus && window.ctShareStatus(false)")
						return
					}
					src := string(probe)
					if offline {
						src = "window.ctOfflineSample ? window.ctOfflineSample() : null"
					}
					e := shareEpoch
					feedPending = true
					if !executeResult(remoteView, src, func(raw string) {
						feedPending = false
						if !sharing || shareEpoch != e || roomActive || !active {
							return
						}
						type sample struct {
							ID     string `json:"id"`
							Path   string `json:"path"`
							MS     int64  `json:"ms"`
							Paused *bool  `json:"paused"`
						}
						var v sample
						if json.Unmarshal([]byte(raw), &v) != nil || !validVideoID(v.ID) || v.MS < 0 || v.MS > 86400000 || v.Paused == nil {
							room.Eval("window.ctFeedSample && window.ctFeedSample(null)")
							shell.Eval("window.ctShareStatus && window.ctShareStatus(false)")
							return
						}
						if !validVideoPath(v.Path, v.ID) {
							v.Path = ""
						}
						room.Eval("window.ctFeedSample && window.ctFeedSample(" + js(v) + ")")
						shell.Eval("window.ctShareStatus && window.ctShareStatus(true," + js(v.Path != "") + ")")
					}) {
						feedPending = false
					}
				})
			}
		}
	}()
	shell.Run()
}
