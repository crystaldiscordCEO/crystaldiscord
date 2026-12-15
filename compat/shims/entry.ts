import BdApi from "@api/index";
import PluginManager from "@modules/pluginmanager";
import Config from "@stores/config";
import Settings from "@stores/settings";
import i18n from "@common/i18n";
import Locales from "@assets/locales";
import LocaleManager from "@modules/localemanager";
import DOMManager from "@modules/dommanager";
import CommandManager from "@modules/commandmanager";
import FloatingWindows from "@ui/floatingwindows";
import Toasts from "@ui/toasts";
import Modals from "@ui/modals";
import {initNotificationUI} from "@ui/notifications";
import Styles from "@styles/index.css";
import Remote from "@polyfill/remote";
import path from "path";
import {createRequire, processShim} from "./polyfill";
import {fixSource} from "./fixes";

declare const __CRYSTAL__: any;
const bridge = __CRYSTAL__.bridge;

const attempt = (name: string, fn: () => any) => {
    try {return fn();}
    catch (error) {bridge.log(`bd ${name}: ${(error as Error)?.message}`);}
};

attempt("i18n", () => i18n.init({locale: "en-US" as any, translations: Locales}));
attempt("styles", () => DOMManager.injectStyle("bd-stylesheet", String(Styles)));
attempt("locale", () => LocaleManager.initialize());
attempt("settings", () => Settings.initialize());
attempt("commands", () => CommandManager.initialize());
attempt("floating", () => FloatingWindows.initialize());
attempt("toasts", () => Toasts.initialize());
attempt("notifications", () => initNotificationUI());

const folder = Config.get("pluginsPath");
processShim.env.BETTERDISCORD_DATA_PATH = Config.get("bdPath");
processShim.env.APPDATA = path.dirname(Config.get("bdPath"));
(window as any).BdApi = BdApi;
(window as any).global ??= window;

const sameOrigin = (url: string) => {
    try {
        const target = new URL(url, location.href);
        return !/^https?:$/.test(target.protocol) || target.origin === location.origin || /(^|\.)(discord\.com|discordapp\.com|discordapp\.net)$/.test(target.hostname);
    }
    catch {return true;}
};
const pluginFetch = (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    return sameOrigin(url) ? window.fetch(input, init) : (BdApi as any).Net.fetch(input, init);
};

const running = new Map<string, any>();
const observers = new Set<any>();
let observer: MutationObserver | null = null;

const syncObserver = () => {
    if (observers.size && !observer) {
        observer = new MutationObserver((list) => {
            for (const mutation of list) for (const instance of observers) attempt("observer", () => instance.observer(mutation));
        });
        observer.observe(document, {childList: true, subtree: true});
    }
    else if (!observers.size && observer) {
        observer.disconnect();
        observer = null;
    }
};
(window as any).navigation?.addEventListener?.("navigatesuccess", () => {
    for (const {instance} of running.values()) if (typeof instance?.onSwitch === "function") attempt("onSwitch", () => instance.onSwitch());
});

const describe = (error: any) => String(error?.message ?? error);
const metaOf = (source: string, file: string) => {
    const meta: Record<string, any> = {};
    const block = /\/\*\*([\s\S]*?)\*\//.exec(source)?.[1] ?? "";
    let key = "";
    for (const line of block.split(/\r?\n/)) {
        const text = line.replace(/^\s*\*\s?/, "").trim();
        const tag = /^@(\S+)\s*(.*)$/.exec(text);
        if (tag) {key = tag[1]; meta[key] = tag[2].trim();}
        else if (key && text) meta[key] += " " + text;
    }
    meta.name ||= file.replace(/\.plugin\.js$/i, "");
    meta.author ||= "";
    meta.description ||= "";
    meta.version ||= "1.0.0";
    return meta;
};

function migrate(name: string) {
    const file = path.join(folder, name + ".config.json");
    if (Remote.filesystem.exists(file)) return;
    const old = bridge.legacyData(name);
    if (old && Object.keys(old).length) Remote.filesystem.writeFile(file, JSON.stringify(old, null, 4));
}

let chain: Promise<any> = Promise.resolve();

async function start(file: string, source: string) {
    if (running.has(file)) return {ok: true, kind: running.get(file).kind};
    const meta = metaOf(source, file);
    const filename = path.join(folder, file);
    const module: any = {exports: {}, filename};
    attempt("migrate", () => migrate(meta.name));
    try {
        const factory = new Function("BdApi", "process", "Buffer", "global", "fetch", "return (function(require,module,exports,__filename,__dirname){" + fixSource(meta, source) + "\n})\n//# sourceURL=CrystalDiscord/plugins/" + encodeURIComponent(file));
        factory(BdApi, processShim, Buffer, window, pluginFetch).call(window, createRequire(folder), module, module.exports, filename, folder);
    }
    catch (error) {
        console.error("[CrystalDiscord]", file, error);
        return {ok: false, error: "ошибка в коде: " + describe(error), stack: String((error as Error)?.stack ?? "").slice(0, 600)};
    }
    let exported = module.exports?.default ?? module.exports;
    if (typeof exported !== "function" && typeof exported?.start !== "function") {
        exported = (window as any)[meta.name];
        if (typeof exported !== "function") {
            running.set(file, {kind: "crystal", meta});
            return {ok: true, kind: "crystal"};
        }
    }
    const addon: any = {...meta, id: meta.name, filename, filename_: file, added: Date.now(), modified: Date.now(), size: source.length, exports: exported};
    addon.filename = file;
    let instance: any;
    try {
        instance = typeof exported === "function" ? (exported.prototype ? new exported(addon) : exported(addon)) : exported;
        if (typeof instance?.start !== "function") throw new Error("у плагина нет функции start()");
        addon.instance = instance;
        PluginManager.put(addon, true);
        if (typeof instance.load === "function") await instance.load();
        await instance.start();
    }
    catch (error) {
        console.error("[CrystalDiscord]", file, error);
        attempt("stop", () => instance?.stop?.());
        attempt("unpatch", () => (BdApi as any).Patcher.unpatchAll(meta.name));
        PluginManager.put(addon, false);
        return {ok: false, error: "ошибка при запуске: " + describe(error), stack: String((error as Error)?.stack ?? "").slice(0, 600)};
    }
    if (typeof instance.observer === "function") observers.add(instance);
    syncObserver();
    running.set(file, {kind: "bd", meta, instance, addon});
    return {ok: true, kind: "bd"};
}

const host = {
    run(file: string, source: string) {
        const result = chain.then(() => start(file, source));
        chain = result.catch(() => {});
        return result;
    },
    async stop(file: string) {
        const item = running.get(file);
        if (!item) return {ok: true};
        running.delete(file);
        if (item.kind !== "bd") return {ok: true, restart: true};
        observers.delete(item.instance);
        syncObserver();
        PluginManager.put(item.addon, false);
        try {await item.instance.stop?.();}
        catch (error) {return {ok: false, error: "ошибка при остановке: " + describe(error)};}
        finally {attempt("unpatch", () => (BdApi as any).Patcher.unpatchAll(item.meta.name));}
        return {ok: true};
    },
    hasSettings: (file: string) => typeof running.get(file)?.instance?.getSettingsPanel === "function",
    openSettings(file: string) {
        const item = running.get(file);
        if (typeof item?.instance?.getSettingsPanel !== "function") return false;
        try {
            const panel = item.instance.getSettingsPanel();
            if (panel) Modals.showAddonSettingsModal(item.meta.name, panel);
            return true;
        }
        catch (error) {
            (BdApi as any).UI.showToast("Настройки плагина не открылись: " + describe(error), {type: "error"});
            return false;
        }
    }
};
__CRYSTAL__.resolve(host);
