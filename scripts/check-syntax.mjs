// Dependency-free gate: every module parses, and every file the import map and
// the vendor manifest name exists with the recorded size.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { VENDOR_MANIFEST } from "../vendor/manifest.js";

const root = path.resolve(import.meta.dirname, "..");
const failures = [];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.m?js$/.test(e.name) ? [p] : [];
  });
}

for (const file of [...walk(path.join(root, "src")), ...walk(path.join(root, "scripts")), path.join(root, "vendor/manifest.js")]) {
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status !== 0) failures.push(`${path.relative(root, file)}: ${r.stderr.trim().split("\n").slice(0, 4).join(" ")}`);
}

const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const importMap = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
for (const [name, url] of Object.entries(importMap.imports)) {
  if (!fs.existsSync(path.join(root, url))) failures.push(`import map "${name}" -> ${url} is missing`);
}

for (const [pkg, entry] of Object.entries(VENDOR_MANIFEST)) {
  for (const [file, bytes] of Object.entries(entry.files)) {
    const p = path.join(root, file);
    if (!fs.existsSync(p)) failures.push(`${pkg}: ${file} is missing`);
    else if (fs.statSync(p).size !== bytes) failures.push(`${pkg}: ${file} is ${fs.statSync(p).size} bytes, manifest says ${bytes}`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("syntax and vendor integrity ok");
