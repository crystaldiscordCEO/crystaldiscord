//go:build windows

package main

import (
	"github.com/jchv/go-webview2/pkg/edge"
	"golang.org/x/sys/windows"
	"sync"
	"syscall"
	"unsafe"
)

// The only cross-view communication is a fixed script's JSON result, via the
// documented ExecuteScript completion handler. No remote native message bridge.
type scriptHandler struct{ Vtbl *[4]uintptr }
type scriptCall struct {
	handler *scriptHandler
	fn      func(string)
	refs    uintptr
}

var scriptCalls = map[uintptr]*scriptCall{}
var scriptMu sync.Mutex
var scriptVtbl = [4]uintptr{
	windows.NewCallback(func(self, iid, obj uintptr) uintptr {
		if obj == 0 {
			return 0x80004003
		}
		if iid == 0 {
			*(*uintptr)(unsafe.Pointer(obj)) = 0
			return 0x80004002
		}
		// IUnknown and ICoreWebView2ExecuteScriptCompletedHandler.
		u := *(*windows.GUID)(unsafe.Pointer(iid))
		unknown := windows.GUID{Data4: [8]byte{0xc0, 0, 0, 0, 0, 0, 0, 0x46}}
		completed := windows.GUID{Data1: 0x49511172, Data2: 0xcc67, Data3: 0x4bca, Data4: [8]byte{0x99, 0x23, 0x13, 0x71, 0x12, 0xf4, 0xc4, 0xcc}}
		if u != unknown && u != completed {
			*(*uintptr)(unsafe.Pointer(obj)) = 0
			return 0x80004002
		}
		scriptMu.Lock()
		defer scriptMu.Unlock()
		c := scriptCalls[self]
		if c == nil {
			return 0x80004002
		}
		c.refs++
		*(*uintptr)(unsafe.Pointer(obj)) = self
		return 0
	}),
	windows.NewCallback(func(self uintptr) uintptr {
		scriptMu.Lock()
		defer scriptMu.Unlock()
		if c := scriptCalls[self]; c != nil {
			c.refs++
			return c.refs
		}
		return 0
	}),
	windows.NewCallback(func(self uintptr) uintptr { return releaseScript(self) }),
	windows.NewCallback(func(self, hr, raw uintptr) uintptr {
		scriptMu.Lock()
		c := scriptCalls[self]
		scriptMu.Unlock()
		if c != nil {
			result := "null"
			if int32(hr) >= 0 && raw != 0 {
				result = windows.UTF16PtrToString((*uint16)(unsafe.Pointer(raw)))
			}
			if len(result) > 1024 {
				result = "null"
			}
			c.fn(result)
		}
		return 0
	}),
}

func releaseScript(self uintptr) uintptr {
	scriptMu.Lock()
	defer scriptMu.Unlock()
	c := scriptCalls[self]
	if c == nil {
		return 0
	}
	c.refs--
	n := c.refs
	if n == 0 {
		delete(scriptCalls, self)
	}
	return n
}
func executeResult(view *edge.ICoreWebView2, source string, done func(string)) bool {
	if view == nil {
		return false
	}
	ptr, err := windows.UTF16PtrFromString(source)
	if err != nil {
		return false
	}
	h := &scriptHandler{Vtbl: &scriptVtbl}
	self := uintptr(unsafe.Pointer(h))
	scriptMu.Lock()
	scriptCalls[self] = &scriptCall{handler: h, fn: done, refs: 1}
	scriptMu.Unlock()
	// ICoreWebView2::ExecuteScript, index 29 (base ABI).
	v := *(**[30]uintptr)(unsafe.Pointer(view))
	hr, _, _ := syscall.SyscallN(v[29], uintptr(unsafe.Pointer(view)), uintptr(unsafe.Pointer(ptr)), self)
	releaseScript(self)
	return int32(hr) >= 0
}
