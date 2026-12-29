// Same sources and storage keys. Older hosts reject manifests declaring shortcuts.
import { readdirSync, statSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

function copy(from, to) {
  if (statSync(from).isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from)) copy(resolve(from, entry), resolve(to, entry));
  } else {
    writeFileSync(to, readFileSync(from));
  }
}
const dir = resolve("dist/compat");
mkdirSync(dir, { recursive: true });
const manifest = JSON.parse(readFileSync("plugin.json", "utf8"));
manifest.api = "1.7";
delete manifest.shortcuts;
delete manifest.agent.keywords;
writeFileSync(resolve(dir, "plugin.json"), JSON.stringify(manifest, null, 2));
for (const file of [
  "src",
  "index.html",
  "settings.html",
  "background.html",
  "cards.css",
  "icon.svg",
  "screenshots",
  "README.md",
  "README.en.md",
]) {
  copy(file, resolve(dir, file));
}
const cli = resolve("node_modules/@nexttodo/plugin/bin/nexttodo-plugin.js");
for (const args of [["build"], ["check", "--strict"]]) {
  execFileSync(process.execPath, [cli, ...args], { cwd: dir, stdio: "inherit" });
}
copy(resolve(dir, "dist/plugin.zip"), resolve("dist/plugin-compat.zip"));
