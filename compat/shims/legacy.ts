import {webpackRequire} from "./require";

const FORWARD = Symbol.for("react.forward_ref");
const MEMO = Symbol.for("react.memo");
const FILTER = Symbol.for("BetterDiscord.Filter");
const PROBES_OLD = /\.\s*(render|type)\b/;
const CANDIDATES_TTL = 3000;
const TIME_BUDGET = 4000;

type Filter = (exports: any, module?: any, id?: any) => boolean;
interface Candidate {owner: any; key: string; value: any}
interface Query {filter: Filter; options: any}

const originalOf = (filter: any) => filter?.__originalFilter ?? filter;
const detailsOf = (filter: any) => originalOf(filter)?.[FILTER] ?? {};
const passes = (filter: Filter, value: any) => {
    try {return Boolean(filter(value));}
    catch {return false;}
};

function adapter(fn: any) {
    const render = (props: any, ref: any) => fn(ref ? {...props, ref} : props);
    render.toString = () => String(fn);
    return render;
}

function forwardView(owner: any, key: string, fn: any) {
    const base = adapter(fn);
    let current: any = base;
    return {
        $$typeof: FORWARD,
        get render() {return current;},
        set render(next) {
            current = next;
            owner[key] = next === base ? fn : Object.assign((props: any) => next(props, props?.ref ?? null), {toString: () => String(fn)});
        }
    };
}

function memoView(owner: any, key: string, fn: any) {
    let current = fn;
    return {
        $$typeof: MEMO,
        compare: null,
        get type() {return current;},
        set type(next) {
            current = next;
            owner[key] = next;
        }
    };
}

const isPlainFunction = (value: any) => typeof value === "function" && !value.prototype?.isReactComponent;

let cached: Candidate[] = [];
let cachedAt = 0;
function candidates() {
    if (Date.now() - cachedAt < CANDIDATES_TTL) return cached;
    cached = [];
    for (const id in webpackRequire.c) {
        const exports = webpackRequire.c[id]?.exports;
        if (!exports || typeof exports !== "object" || exports === window) continue;
        for (const key of Object.keys(exports)) {
            let value;
            try {value = exports[key];}
            catch {continue;}
            if (isPlainFunction(value) || (value?.$$typeof === MEMO && isPlainFunction(value.type))) cached.push({owner: exports, key, value});
        }
    }
    cachedAt = Date.now();
    return cached;
}

function viewFor(filter: Filter, {owner, key, value}: Candidate) {
    if (typeof value !== "function") return passes(filter, {type: {render: value.type}}) ? {$$typeof: MEMO, compare: value.compare, type: forwardView(value, "type", value.type)} : undefined;
    if (passes(filter, {render: value})) return forwardView(owner, key, value);
    if (passes(filter, {type: value})) return memoView(owner, key, value);
    if (passes(filter, {type: {render: value}})) return {$$typeof: MEMO, compare: null, type: forwardView(owner, key, value)};
}

function findComponents(queries: Query[]) {
    const found = new Map<Query, any>();
    const open = queries.filter(({filter, options}) => !options.map && !options.raw && !options.withKey && !options.declarationFilter && PROBES_OLD.test(String(originalOf(filter))));
    if (!open.length) return found;
    for (const candidate of candidates()) {
        for (const query of open) {
            if (found.has(query)) continue;
            const view = viewFor(originalOf(query.filter), candidate);
            if (view) found.set(query, view);
        }
        if (found.size === open.length) break;
    }
    return found;
}

const exported = (test: (value: any) => boolean) => {
    for (const id in webpackRequire.c) {
        const exports = webpackRequire.c[id]?.exports;
        if (!exports || typeof exports !== "object" || exports === window) continue;
        for (const key of Object.keys(exports)) {
            try {if (test(exports[key])) return exports[key];}
            catch {continue;}
        }
    }
};
const bySourceText = (value: any, ...parts: string[]) => typeof value === "function" && parts.every((part) => String(value).includes(part));
const el = (...args: any[]) => (window as any).BdApi.React.createElement(...args);

const TONES: Record<string, string> = {info: "#7c9cff", warn: "#ffb84d", danger: "#ff7a7a", positive: "#7fe0b4"};
const AlertTypes = {INFO: "info", WARNING: "warn", WARN: "warn", ERROR: "danger", POSITIVE: "positive"};
const Alert = ({messageType = "info", children, className}: any) => el("div", {
    className,
    style: {padding: "12px 14px", borderRadius: 8, borderInlineStart: `3px solid ${TONES[messageType] ?? TONES.info}`, background: "var(--background-base-lowest, #00000033)", color: "var(--text-default)"}
}, children);
const Badge = ({type}: any) => el("span", {
    style: {padding: "2px 8px", borderRadius: 999, fontSize: 12, fontWeight: 600, background: "var(--brand-500, #5865f2)", color: "#fff"}
}, typeof type === "string" ? type : type?.text);

const same = (list: any, ...parts: string[]) => Array.isArray(list) && parts.every((part) => list.includes(part));
const KNOWN: Array<[(details: any) => boolean, () => any]> = [
    [(d) => same(d.searches, "messageType", "\"warn\""), () => ({Alert, AlertTypes})],
    [(d) => same(d.searches, "\"eyebrow\"", "EARLY_ACCESS"), () => ({Badge})],
    [(d) => same(d.strings, "checked", ".controlId"), () => exported((value) => bySourceText(value, "switchIconsEnabled", "hasIcon"))],
    [(d) => same(d.props, "VIEW_THREAD", "VIEW_MOD_REPORT"), () => {
        const types = exported((value) => value && typeof value === "object" && "VIEW_MOD_REPORT" in value && "VIEW_CHANNEL" in value);
        return types && {...types, VIEW_THREAD: types.VIEW_CHANNEL};
    }]
];

function richestMap(query: Query, match: (module: any, filter: Filter, options: any) => any) {
    let best: any, size = 0;
    for (const id in webpackRequire.c) {
        const mapped = match(webpackRequire.c[id], query.filter, query.options);
        const count = mapped ? Object.keys(mapped).length : 0;
        if (count > size) [best, size] = [mapped, count];
        if (size === Object.keys(query.options.map).length) break;
    }
    return best;
}

const attempted = new Set<string>();
function loadBySource(filter: Filter) {
    const {searches} = detailsOf(filter);
    if (!Array.isArray(searches)) return;
    const signature = searches.map(String).join("\n");
    if (attempted.has(signature)) return;
    attempted.add(signature);
    const hits: string[] = [];
    for (const id in webpackRequire.m) {
        if (webpackRequire.c[id]) continue;
        const source = String(webpackRequire.m[id]);
        if (!searches.every((part: any) => typeof part === "string" ? source.includes(part) : part.test(source))) continue;
        hits.push(id);
        if (hits.length > 1) return;
    }
    if (!hits.length) return;
    try {
        webpackRequire(hits[0]);
        return webpackRequire.c[hits[0]];
    }
    catch {return undefined;}
}

let spent = 0;
export const isIncomplete = (options: any, value: any) => Boolean(options.map) && Object.keys(options.map).some((key) => value?.[key] === undefined);

export function legacyBulk(queries: Query[], match: (module: any, filter: Filter, options: any) => any) {
    const results = new Map<Query, any>();
    if (!queries.length || spent > TIME_BUDGET) return results;
    const started = performance.now();
    const rest: Query[] = [];
    for (const query of queries) {
        const details = detailsOf(query.filter);
        const known = KNOWN.find(([test]) => test(details))?.[1]();
        const value = known ?? (query.options.map ? richestMap(query, match) : undefined) ?? (() => {
            const module = loadBySource(query.filter);
            return module && match(module, query.filter, query.options);
        })();
        if (value) results.set(query, value);
        else rest.push(query);
    }
    for (const [query, view] of findComponents(rest)) results.set(query, view);
    spent += performance.now() - started;
    return results;
}

export function legacyMatch(filter: Filter, options: any, match: (module: any, filter: Filter, options: any) => any) {
    const query = {filter, options};
    return legacyBulk([query], match).get(query);
}

export function safeReact(React: any) {
    const reported = new Set<string>();
    const createElement = (type: any, props: any, ...children: any[]) => {
        if (type !== undefined && type !== null) return React.createElement(type, props, ...children);
        const place = String(new Error().stack).split("\n")[2] ?? "";
        if (!reported.has(place)) {
            reported.add(place);
            console.warn("[CrystalDiscord] плагин рисует компонент, которого больше нет в Discord", place.trim());
        }
        const visible = (children.length ? children : [props?.children]).flat().filter((child) => typeof child !== "function");
        return React.createElement(React.Fragment, props?.key === undefined ? null : {key: props.key}, ...visible);
    };
    return Object.freeze({...React, createElement});
}
