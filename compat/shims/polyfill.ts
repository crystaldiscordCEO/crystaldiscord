import EventEmitter from "./events";
import path from "./path";
import Remote from "./remote";
import fs from "@polyfill/fs";
import request from "@polyfill/request";
import https from "@polyfill/https";
import crypto from "@polyfill/crypto";
import vm from "@polyfill/vm";
import {Buffer as BufferClass, kMaxLength} from "buffer";

const inspect = (value: any): string => {
    try {return typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? String(value);}
    catch {return String(value);}
};
const format = (first: any, ...rest: any[]) => {
    if (typeof first !== "string") return [first, ...rest].map(inspect).join(" ");
    const text = first.replace(/%[sdifjoO%]/g, (mark) => mark === "%%" ? "%" : rest.length ? (mark === "%s" ? String(rest.shift()) : /%[dif]/.test(mark) ? String(Number(rest.shift())) : inspect(rest.shift())) : mark);
    return [text, ...rest.map(inspect)].join(" ");
};
const util = {
    inspect, format,
    promisify: (fn: any) => (...args: any[]) => new Promise((resolve, reject) => fn(...args, (error: any, value: any) => error ? reject(error) : resolve(value))),
    inherits(child: any, parent: any) {Object.setPrototypeOf(child.prototype, parent.prototype); child.super_ = parent;},
    deprecate: (fn: any) => fn,
    isDeepStrictEqual: (a: any, b: any) => inspect(a) === inspect(b),
    types: {isPromise: (v: any) => v instanceof Promise, isRegExp: (v: any) => v instanceof RegExp, isDate: (v: any) => v instanceof Date},
    TextEncoder, TextDecoder
};
const url = {
    URL, URLSearchParams,
    parse: (value: string) => {
        const u = new URL(value, location.href);
        return {href: u.href, protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, query: u.search.slice(1), hash: u.hash, path: u.pathname + u.search};
    },
    format: (value: any) => value?.href ?? String(value),
    resolve: (from: string, to: string) => new URL(to, from).href,
    fileURLToPath: (value: string) => decodeURIComponent(new URL(value).pathname.slice(1)).replace(/\//g, "\\"),
    pathToFileURL: (value: string) => new URL("file:///" + value.replace(/\\/g, "/"))
};
const querystring = {
    parse: (value: string) => Object.fromEntries(new URLSearchParams(value)),
    stringify: (value: any) => new URLSearchParams(value).toString(),
    escape: encodeURIComponent, unescape: decodeURIComponent
};
const blocked = (name: string) => new Proxy({}, {
    get: (_, key) => typeof key === "symbol" || key === "default" || key === "__esModule" || key === "then" ? undefined : () => {throw new Error(`${name}.${String(key)}() недоступно в CrystalDiscord`);}
});

const fsPromises = Object.fromEntries(Object.entries(fs as any).filter(([key]) => key.endsWith("Sync")).map(([key, fn]) => [key.slice(0, -4), async (...args: any[]) => (fn as any)(...args)]));
const fsModule: any = {
    ...(fs as any),
    appendFileSync: (file: string, data: any) => Remote.filesystem.writeFile(file, data, {flag: "a"}),
    accessSync(file: string) {if (!Remote.filesystem.exists(file)) throw Object.assign(new Error("ENOENT: " + file), {code: "ENOENT"});},
    copyFileSync: (from: string, to: string) => Remote.filesystem.writeFile(to, Remote.filesystem.readFile(from, null)),
    readFileSync: (file: string, options?: any) => Remote.filesystem.readFile(file, options ?? null),
    readFile(file: string, options: any, callback?: any) {
        if (typeof options === "function") {callback = options; options = null;}
        try {callback(null, Remote.filesystem.readFile(file, options));}
        catch (error) {callback(error);}
    },
    promises: fsPromises,
    constants: {F_OK: 0, R_OK: 4, W_OK: 2}
};
fsPromises.readFile = async (file: string, options?: any) => fsModule.readFileSync(file, options);

export const processShim = {
    platform: "win32", arch: "x64", pid: 0, argv: [], versions: {electron: "0", node: "20.0.0", chrome: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? "0"}, version: "v20.0.0",
    env: {NODE_ENV: "production", APPDATA: "", HOME: "", USERPROFILE: "", BETTERDISCORD_DATA_PATH: ""} as Record<string, string>,
    cwd: () => "C:\\", nextTick: (fn: any, ...args: any[]) => queueMicrotask(() => fn(...args)), hrtime: () => [performance.now() / 1000 | 0, 0], uptime: () => performance.now() / 1000,
    on() {return this;}, off() {return this;}, once() {return this;}, emit() {return false;}, exit() {}, memoryUsage: () => ({heapUsed: 0, heapTotal: 0, rss: 0, external: 0})
};

const table: Record<string, any> = {
    events: EventEmitter, path, util, url, querystring, vm, os: Remote.os, process: processShim, electron: Remote.electron,
    fs: fsModule, "original-fs": fsModule, "fs/promises": fsPromises, request, https, http: https, crypto: {...crypto, ...Remote.crypto, randomBytes: crypto.randomBytes},
    buffer: {Buffer: BufferClass, kMaxLength, Blob, File}, timers: {setTimeout, setInterval, clearTimeout, clearInterval, setImmediate: (fn: any, ...args: any[]) => setTimeout(fn, 0, ...args)},
    assert: Object.assign((ok: any, message?: string) => {if (!ok) throw new Error(message ?? "Assertion failed");}, {ok(value: any) {if (!value) throw new Error("Assertion failed");}}),
    module: {}, child_process: blocked("child_process"), net: blocked("net"), tls: blocked("tls"), dgram: blocked("dgram"), worker_threads: blocked("worker_threads"), zlib: blocked("zlib"), stream: blocked("stream"), "@electron/remote": blocked("@electron/remote")
};

export const createRequire = (base: string) => {
    const cache: Record<string, any> = {};
    const load = (name: string): any => {
        const id = String(name).replace(/^node:/, "");
        if (Object.hasOwn(table, id)) return table[id];
        if (/^\.{0,2}[\\/]|^[a-z]:[\\/]/i.test(id)) {
            let file = path.resolve(base, id);
            if (!Remote.filesystem.exists(file)) file = [file + ".js", file + ".json"].find((x) => Remote.filesystem.exists(x)) ?? file;
            if (cache[file]) return cache[file].exports;
            const text = Remote.filesystem.readFile(file, "utf8") as string;
            const module: any = cache[file] = {exports: {}, filename: file};
            if (file.endsWith(".json")) module.exports = JSON.parse(text);
            else new Function("require", "module", "exports", "__filename", "__dirname", text)(createRequire(path.dirname(file)), module, module.exports, file, path.dirname(file));
            return module.exports;
        }
        throw Object.assign(new Error(`Cannot find module '${name}'`), {code: "MODULE_NOT_FOUND"});
    };
    return Object.assign(load, {cache, resolve: (name: string) => path.resolve(base, name)});
};

export default createRequire(".");
