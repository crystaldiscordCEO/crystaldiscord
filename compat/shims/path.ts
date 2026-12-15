const isSlash = (c: string) => c === "/" || c === "\\";

function split(input: string) {
    const drive = /^[a-z]:/i.exec(input)?.[0] ?? "";
    const rest = input.slice(drive.length);
    const rooted = !!rest && isSlash(rest[0]);
    return {drive, rooted, parts: rest.split(/[\\/]+/).filter(Boolean)};
}

function collapse(parts: string[], rooted: boolean) {
    const out: string[] = [];
    for (const part of parts) {
        if (part === ".") continue;
        if (part === "..") {
            if (out.length && out[out.length - 1] !== "..") out.pop();
            else if (!rooted) out.push("..");
            continue;
        }
        out.push(part);
    }
    return out;
}

export const sep = "\\";
export const delimiter = ";";

export function normalize(input: string) {
    const {drive, rooted, parts} = split(String(input));
    const tail = /[\\/]$/.test(input) && parts.length ? sep : "";
    return (drive + (rooted ? sep : "") + collapse(parts, rooted).join(sep) + tail) || ".";
}

export const isAbsolute = (input: string) => split(String(input)).rooted;
export const join = (...parts: string[]) => normalize(parts.filter(Boolean).join(sep) || ".");

export function resolve(...parts: string[]) {
    let result = "";
    for (const part of [(window as any).__crystalCwd ?? "C:\\", ...parts]) {
        if (!part) continue;
        const next = split(part);
        if (next.rooted) result = (next.drive || split(result).drive) + part.slice(next.drive.length);
        else result = result + sep + part.slice(next.drive.length);
    }
    const full = normalize(result);
    return full.length > 3 ? full.replace(/[\\/]+$/, "") : full;
}

export function basename(input: string, suffix = "") {
    const name = split(String(input)).parts.pop() ?? "";
    return suffix && name !== suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

export function dirname(input: string) {
    const {drive, rooted, parts} = split(String(input));
    parts.pop();
    return (drive + (rooted ? sep : "") + parts.join(sep)) || ".";
}

export function extname(input: string) {
    const name = basename(input);
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot) : "";
}

export function relative(from: string, to: string) {
    const a = split(resolve(from)), b = split(resolve(to));
    if (a.drive.toLowerCase() !== b.drive.toLowerCase()) return resolve(to);
    let same = 0;
    while (same < a.parts.length && same < b.parts.length && a.parts[same].toLowerCase() === b.parts[same].toLowerCase()) same++;
    return [...a.parts.slice(same).map(() => ".."), ...b.parts.slice(same)].join(sep);
}

export function parse(input: string) {
    const {drive, rooted} = split(input);
    const base = basename(input), ext = extname(input);
    return {root: drive + (rooted ? sep : ""), dir: dirname(input), base, ext, name: ext ? base.slice(0, -ext.length) : base};
}

export function format(value: {root?: string; dir?: string; base?: string; name?: string; ext?: string;}) {
    const base = value.base ?? (value.name ?? "") + (value.ext ?? "");
    return value.dir ? (value.dir === value.root ? value.dir + base : value.dir + sep + base) : (value.root ?? "") + base;
}

const path: any = {sep, delimiter, normalize, isAbsolute, join, resolve, basename, dirname, extname, relative, parse, format};
path.win32 = path;
path.posix = path;
path.default = path;
export default path;
