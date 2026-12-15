import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const here = import.meta.dirname;
const { plugins, libraries } = JSON.parse(fs.readFileSync(path.join(here, "plugins.json"), "utf8"));
const commits = new Map();

const headOf = (repo) => {
  if (!commits.has(repo)) commits.set(repo, execFileSync("git", ["ls-remote", "https://github.com/" + repo, "HEAD"], { encoding: "utf8" }).split(/\s/)[0]);
  return commits.get(repo);
};

const read = async ({ repo, path: file, url = "https://raw.githubusercontent.com/" + repo + "/" + headOf(repo) + "/" + file }) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ": HTTP " + response.status);
  const source = Buffer.from(await response.arrayBuffer());
  const meta = (key) => new RegExp("@" + key + "\\s+(.+)").exec(source.toString("utf8"))?.[1].trim() ?? "";
  return { url, sha256: crypto.createHash("sha256").update(source).digest("hex"), version: meta("version"), size: source.length, author: meta("author") };
};

const result = { updated: new Date().toISOString().slice(0, 10), plugins: [], libraries: {} };
for (const entry of plugins) {
  const { repo, path: _path, url: _url, ...info } = entry;
  const { url, sha256, version, size, author } = await read(entry);
  result.plugins.push({ id: path.basename(url, ".plugin.js"), file: path.basename(url), ...info, author, version, size, url, sha256, source: "https://github.com/" + repo });
}
for (const [name, entry] of Object.entries(libraries)) {
  const { url, sha256, version } = await read(entry);
  result.libraries[name] = { url, sha256, version };
}
fs.writeFileSync(path.join(here, "../mod/catalog.json"), JSON.stringify(result, null, 1) + "\n");
console.log(result.plugins.map((p) => p.id + " " + p.version).join("\n"), Object.keys(result.libraries));
