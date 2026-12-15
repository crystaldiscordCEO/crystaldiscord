import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = process.env.BD_SRC;
if (!root) throw new Error("Укажи BD_SRC: папку с исходниками BetterDiscord");
const here = import.meta.dirname;
const shim = (name) => path.join(here, "shims", name);
const bd = (name) => path.join(root, "src/betterdiscord", name);

const folders = { common: "src/common", builtins: "src/betterdiscord/builtins", data: "src/betterdiscord/data", api: "src/betterdiscord/api", modules: "src/betterdiscord/modules", polyfill: "src/betterdiscord/polyfill", stores: "src/betterdiscord/stores", structs: "src/betterdiscord/structs", styles: "src/betterdiscord/styles", ui: "src/betterdiscord/ui", utils: "src/betterdiscord/utils", typed: "src/betterdiscord/types", webpack: "src/betterdiscord/webpack", assets: "assets" };
const replace = new Map([
  [bd("webpack/require.ts"), shim("require.ts")],
  [bd("webpack/cache.ts"), shim("cache.ts")],
  [bd("polyfill/remote.ts"), shim("remote.ts")],
  [bd("polyfill/index.ts"), shim("polyfill.ts")],
  [bd("modules/pluginmanager.ts"), shim("pluginmanager.ts")],
  [bd("modules/thememanager.ts"), shim("thememanager.ts")],
  [bd("modules/ipc.ts"), shim("ipc.ts")],
  [bd("ui/settings.tsx"), shim("settingsui.ts")],
  [path.join(root, "assets/locales/index.ts"), shim("locales.ts")],
]);

const patch = (file, from, to) => {
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error("В " + file + " не найдено: " + from);
  return text.replaceAll(from, to);
};

const css = await esbuild.build({ entryPoints: [bd("styles/index.css")], bundle: true, write: false, minify: true, external: ["*.svg", "*.png", "*.woff2"], logLevel: "error" });
const styles = css.outputFiles[0].text;

const result = await esbuild.build({
  entryPoints: [shim("entry.ts")],
  bundle: true,
  write: false,
  metafile: true,
  format: "iife",
  jsx: "transform",
  inject: [shim("buffer-global.ts")],
  tsconfigRaw: { compilerOptions: { jsx: "react", target: "ESNext", verbatimModuleSyntax: true } },
  nodePaths: [path.join(here, "node_modules")],
  loader: { ".svg": "text" },
  target: "chrome128",
  charset: "utf8",
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: "none",
  define: {
    "process.env.__VERSION__": '"1.14.6"', "process.env.__BRANCH__": '"main"', "process.env.__COMMIT__": '"crystal"', "process.env.__BUILD__": '"production"',
    "process.env.DISCORD_APP_PATH": '""', "process.env.DISCORD_USER_DATA": '""', "process.env.BETTERDISCORD_DATA_PATH": "__CRYSTAL__.dataPath",
    "process.env.NODE_ENV": '"production"', "process.platform": '"win32"',
  },
  plugins: [{
    name: "crystal",
    setup(b) {
      const swap = (r) => (r.path && replace.has(r.path) ? { ...r, path: replace.get(r.path) } : r);
      b.onResolve({ filter: /^@react-spring\/web$/ }, () => ({ path: "spring", namespace: "empty" }));
      b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export {}", loader: "js" }));
      b.onResolve({ filter: /^react(-dom)?$/ }, (a) => ({ path: bd(a.path === "react" ? "modules/react.ts" : "modules/reactdom.ts") }));
      b.onResolve({ filter: /^(path|events|electron)$/ }, (a) => ({ path: shim(a.path + ".ts") }));
      b.onResolve({ filter: /^@(common|builtins|data|api|modules|polyfill|stores|structs|styles|ui|utils|typed|webpack|assets)(\/|$)/ }, async (a) => {
        const [head, ...tail] = a.path.slice(1).split("/");
        return swap(await b.resolve("./" + path.join(folders[head], ...tail), { resolveDir: root, kind: a.kind, pluginData: "inner" }));
      });
      b.onResolve({ filter: /^\.{1,2}\// }, async (a) => {
        if (a.pluginData === "inner") return undefined;
        return swap(await b.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: "inner" }));
      });
      b.onLoad({ filter: /utils[\\/]object\.ts$/ }, (a) => ({ contents: patch(a.path, "Object.keys(module)", "Object.keys(module ?? {})"), loader: "ts" }));
      b.onLoad({ filter: /api[\\/]contextmenu\.ts$/ }, (a) => ({ contents: patch(a.path, "= webpackRequire(menuItemsId!);", "= menuItemsId ? webpackRequire(menuItemsId) : {};"), loader: "ts" }));
      b.onLoad({ filter: /ui[\\/]modals\.ts$/ }, (a) => ({ contents: patch(a.path, "this.ModalActions.", "this.ModalActions?."), loader: "ts" }));
      b.onLoad({ filter: /betterdiscord[\\/]api[\\/]index\.ts$/ }, (a) => ({ contents: 'import {safeReact} from ' + JSON.stringify(shim("legacy.ts")) + ";\n" + patch(a.path, "DiscordModules.React;", "pluginReact;").replace("const ReactUtilsInstance", "const pluginReact = safeReact(DiscordModules.React);\nconst ReactUtilsInstance"), loader: "ts" }));
      b.onLoad({ filter: /webpack[\\/]searching\.ts$/ }, (a) => ({ contents: 'import {legacyMatch} from ' + JSON.stringify(shim("legacy.ts")) + ";\n" + patch(a.path, "    if (options.fatal) throw makeException();\n    return undefined;", "    const legacy = isFromLazySearch() ? undefined : legacyMatch(filter, options, getMatched);\n    if (legacy) return legacy;\n\n    if (options.fatal) throw makeException();\n    return undefined;").replace('import WebpackCache from "./cache";', 'import WebpackCache from "./cache";\nimport {isFromLazySearch} from "./lazy";'), loader: "ts" }));
      b.onLoad({ filter: /webpack[\\/]utilities\.ts$/ }, (a) => ({ contents: 'import {legacyBulk, isIncomplete} from ' + JSON.stringify(shim("legacy.ts")) + ";\n" + patch(a.path, "    if (!isFromLazySearch()) {\n", "    if (!isFromLazySearch()) {\n        const missing = queries.map((options, index) => ({filter: options.filter, options, index})).filter(({options, index}) => !options.all && (!(index in returnedModules) || isIncomplete(options, returnedModules[index])));\n        for (const [query, value] of legacyBulk(missing, getMatched)) {\n            const index = (query as any).index;\n            if (!isIncomplete(query.options, value) || !(index in returnedModules)) returnedModules[index] = value;\n        }\n"), loader: "ts" }));
      b.onLoad({ filter: /webpack[\\/]shared\.ts$/ }, (a) => ({ contents: patch(a.path, "        return module.declarations[name];\n    }\n", "        return module.declarations[name];\n    }\n    for (const name of Object.keys(module.exports ?? {})) {\n        if (!wrappedFilter(module.exports[name])) continue;\n        return withKey ? [module.exports, name] : module.exports[name];\n    }\n"), loader: "ts" }));
      b.onLoad({ filter: /styles[\\/]index\.css$/ }, () => ({ contents: "export default " + JSON.stringify(styles), loader: "js" }));
    },
  }],
  logLevel: "warning",
});

const parser = await esbuild.build({ entryPoints: [path.join(root, "src/common/parseDeclarations.ts")], bundle: true, write: false, format: "iife", globalName: "x", minify: true, target: "chrome128" });
const runtime = "(function(__CRYSTAL__){" + result.outputFiles[0].text + "\n})\n//# sourceURL=CrystalDiscord/bd-compat.js";
const parse = "(function(){" + parser.outputFiles[0].text + "return x.default})()";

const target = path.join(here, "../mod/preload.js");
const mark = (name, value, text) => {
  const line = new RegExp("^  const " + name + " = .*;$", "m");
  if (!line.test(text)) throw new Error("В preload.js нет строки " + name);
  return text.replace(line, () => "  const " + name + " = " + JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + ";");
};
if (process.argv.includes("--print")) {
  const inputs = Object.values(result.metafile.outputs)[0].inputs;
  console.log(Object.entries(inputs).sort((a, b) => b[1].bytesInOutput - a[1].bytesInOutput).slice(0, 45).map(([k, v]) => v.bytesInOutput + " " + k.split("BetterDiscord/").pop()).join("\n"));
  fs.writeFileSync("/home/claude/work/runtime.js", runtime);
} else {
  let text = fs.readFileSync(target, "utf8");
  text = mark("BD_RUNTIME", runtime, text);
  text = mark("BD_PARSER", parse, text);
  fs.writeFileSync(target, text);
}
console.log("runtime", runtime.length, "css", styles.length, "parser", parse.length);
