import path from "path";

declare const __CRYSTAL__: any;
const bridge = __CRYSTAL__.bridge;

const call = (op: string, ...args: any[]) => {
    const result = bridge.fs(op, args);
    if (!result || result.error) throw Object.assign(new Error(result?.error ?? "fs: no answer"), {code: result?.code});
    return result.value;
};

const encodingOf = (options: any) => typeof options === "string" ? options : options?.encoding;
const toBytes = (content: any) => content instanceof Uint8Array ? new Uint8Array(content) : content instanceof ArrayBuffer ? new Uint8Array(content) : new TextEncoder().encode(String(content));

const statsOf = (raw: any) => ({
    ...raw,
    atime: new Date(raw.atimeMs),
    mtime: new Date(raw.mtimeMs),
    ctime: new Date(raw.ctimeMs),
    birthtime: new Date(raw.birthtimeMs),
    isFile: () => raw.kind === "file",
    isDirectory: () => raw.kind === "dir",
    isSymbolicLink: () => raw.kind === "link"
});

const filesystem = {
    readFile(file: string, options: any = "utf8") {
        const bytes = call("read", file);
        const encoding = encodingOf(options);
        if (!encoding) return Buffer.from(bytes);
        return Buffer.from(bytes).toString(encoding);
    },
    writeFile(file: string, content: any, options?: any) {
        return call("write", file, toBytes(content), options?.flag === "a");
    },
    readDirectory(dir: string, options?: any) {
        const list = call("readdir", dir);
        if (!options?.withFileTypes) return list.map((item: any) => item.name);
        return list.map((item: any) => ({name: item.name, parentPath: dir, isFile: () => item.kind === "file", isDirectory: () => item.kind === "dir", isSymbolicLink: () => item.kind === "link"}));
    },
    createDirectory: (dir: string, options?: any) => call("mkdir", dir, !!options?.recursive),
    deleteDirectory: (dir: string, options?: any) => call("rm", dir, !!options?.recursive, false),
    rmSync: (file: string, options?: any) => call("rm", file, !!options?.recursive, !!options?.force),
    unlinkSync: (file: string) => call("rm", file, false, false),
    renameSync: (from: string, to: string) => call("rename", from, to),
    exists(file: string) {
        try {return call("exists", file);}
        catch {return false;}
    },
    getRealPath: (file: string) => path.resolve(file),
    getStats: (file: string, options?: any) => {
        try {return statsOf(call("stat", file));}
        catch (error) {
            if (options?.throwIfNoEntry === false) return undefined;
            throw error;
        }
    },
    watch(target: string, options: any, listener?: any) {
        const callback = typeof options === "function" ? options : listener;
        const stop = bridge.watch(target, (event: string, name: string) => {
            try {callback?.(event, name);}
            catch (error) {console.error("[CrystalDiscord] fs.watch", error);}
        });
        return {close: () => stop?.(), on() {return this;}};
    },
    createWriteStream(file: string) {
        const chunks: Uint8Array[] = [];
        const done: Array<() => void> = [];
        return {
            write(chunk: any) {chunks.push(toBytes(chunk)); return true;},
            end(chunk?: any) {
                if (chunk && typeof chunk !== "function") chunks.push(toBytes(chunk));
                call("write", file, new Uint8Array(Buffer.concat(chunks as any)), false);
                for (const callback of done) callback();
            },
            on(event: string, callback: () => void) {
                if (event === "finish" || event === "close") done.push(callback);
                return this;
            }
        };
    }
};

async function nativeFetch(request: any) {
    let body: Uint8Array | undefined;
    if (request.body) {
        const chunks: Uint8Array[] = [];
        while (true) {
            const {done, value} = await request.body.read();
            if (done) break;
            chunks.push(value);
        }
        body = new Uint8Array(Buffer.concat(chunks as any));
    }
    const answer = await bridge.net(request.url, {method: request.method, headers: request.headers, body, timeout: request.timeout ?? undefined});
    const empty = [101, 204, 205, 304].includes(answer.status);
    let sent = false;
    return {
        url: answer.url,
        status: answer.status,
        statusText: answer.statusText,
        headers: answer.headers,
        redirected: answer.url !== request.url,
        body: empty ? null : {
            async read() {
                if (sent || !answer.body.length) return {done: true, value: undefined};
                sent = true;
                return {done: false, value: new Uint8Array(answer.body)};
            },
            async cancel() {}
        }
    };
}

function send(method: string | null) {
    return (url: any, options: any, callback?: any) => {
        if (typeof options === "function") {callback = options; options = {};}
        const controller = new AbortController();
        const body = options?.form ? new URLSearchParams(options.form).toString() : options?.body ?? (options?.formData ? String(options.formData) : undefined);
        const headers = {...options?.headers};
        if (options?.form) headers["content-type"] ??= "application/x-www-form-urlencoded";
        bridge.net(String(url), {method: (method ?? options?.method ?? "GET").toUpperCase(), headers, body: body === undefined ? undefined : toBytes(body)})
            .then((answer: any) => {
                if (controller.signal.aborted) return;
                callback?.(null, {statusCode: answer.status, statusMessage: answer.statusText, headers: answer.headers, url: answer.url, aborted: false, complete: true}, answer.body);
            })
            .catch((error: Error) => callback?.(error));
        return {abort: () => controller.abort(), end() {}, on() {return this;}};
    };
}

const https = {request: send(null), get: send("GET"), put: send("PUT"), post: send("POST"), delete: send("DELETE"), head: send("HEAD"), createServer() {throw new Error("https.createServer is not available");}};

const electron = {
    shell: {
        openExternal: (url: string) => bridge.openExternal(String(url)),
        openPath: (target: string) => bridge.openPath(String(target)),
        showItemInFolder: (target: string) => bridge.openPath(path.dirname(String(target)))
    },
    clipboard: {
        writeText: (text: string) => void navigator.clipboard.writeText(String(text)),
        readText: () => ""
    },
    ipcRenderer: {send() {}, sendSync() {}, sendToHost() {}, invoke: async () => undefined, on() {return this;}, off() {return this;}, once() {return this;}, removeListener() {return this;}},
    webUtils: {getPathForFile: () => ""},
    remote: {}
};

const crypto = {
    randomBytes: (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
    randomUUID: () => globalThis.crypto.randomUUID(),
    getRandomValues: (array: any) => globalThis.crypto.getRandomValues(array),
    webcrypto: globalThis.crypto,
    createHash(algorithm: string) {
        const chunks: Uint8Array[] = [];
        return {
            update(chunk: any) {chunks.push(toBytes(chunk)); return this;},
            digest(encoding?: any) {
                const hash = Buffer.from(bridge.hash(algorithm, new Uint8Array(Buffer.concat(chunks as any))));
                return encoding ? hash.toString(encoding) : hash;
            }
        };
    }
};

const vm = {
    compileFunction(code: string, params: string[]) {
        try {return new Function(...params, code);}
        catch (error) {return {message: (error as Error).message, stack: (error as Error).stack};}
    }
};

const os = {platform: () => "win32", type: () => "Windows_NT", release: () => "10.0.0", arch: () => "x64", homedir: () => "C:\\", tmpdir: () => "C:\\", hostname: () => "localhost", cpus: () => Array.from({length: navigator.hardwareConcurrency || 4}, () => ({model: "", speed: 0})), totalmem: () => 8 * 2 ** 30, freemem: () => 4 * 2 ** 30, uptime: () => performance.now() / 1000, EOL: "\r\n"};

export default {filesystem, https, electron, crypto, vm, nativeFetch, path, os, net: {}, editor: {}};
