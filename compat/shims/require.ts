import Logger from "@common/logger";
import {restoreClassNames} from "./classnames";

declare const __CRYSTAL__: any;

export const webpackRequire: any = __CRYSTAL__.webpack();
export const lazyListeners = new Set<(exports: any, module: any, id: any) => any>();

for (const id in webpackRequire.c) restoreClassNames(webpackRequire.c[id]?.exports);

const notify = (module: any) => {
    restoreClassNames(module.exports);
    for (const listener of [...lazyListeners]) {
        try {listener(module.exports, module, module.id);}
        catch (error) {Logger.stacktrace("Webpack", "Listener failed", error as Error);}
    }
};

const early = (window as any).__crystalVC;
if (early?.compat) {
    early.listeners.add(notify);
}
else {
    const known = new Set(Object.keys(webpackRequire.c));
    setInterval(() => {
        if (document.hidden) return;
        for (const id in webpackRequire.c) {
            if (known.has(id)) continue;
            known.add(id);
            notify(webpackRequire.c[id]);
        }
    }, 400);
}

export const allModulesLoaded = new Promise<void>((done) => {
    requestIdleCallback(() => done(), {timeout: 8000});
});

export const modules = new Proxy({} as Record<PropertyKey, any>, {
    ownKeys: () => Object.keys(webpackRequire.m),
    getOwnPropertyDescriptor: () => ({enumerable: true, configurable: true}),
    get: (_, key) => webpackRequire.m[key],
    set() {throw new Error("Setting modules is not allowed.");}
});
