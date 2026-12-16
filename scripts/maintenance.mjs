#!/usr/bin/env node
// maintenance.mjs: update dependencies within the repo's policy, then run its gates.
// Canonical copy: design-language/templates/scripts/maintenance.mjs (copy, don't import).
// Dependency-free. Used by .github/workflows/maintenance.yml and runnable locally:
//
//   node scripts/maintenance.mjs            update + gates, report
//   node scripts/maintenance.mjs --check    gates only
//
// Policy: .github/update-policy.json (or the UPDATE_POLICY environment variable, same JSON)
//   {
//     "pins":      { "<package>": { "major": 9, "reason": "why" } },   // stay on this major (minor/patch still update)
//     "hold":      { "<package>": "reason" },                          // do not update at all
//     "npm_dirs":  [ ".", "tests" ],                                   // package.json folders to update (default ["."])
//     "vendored":  [ { "package": "three", "range": "*", "reason": "why a range",
//                      "files": [ { "from": "build/three.module.js", "to": "vendor/three/three.module.min.js", "bundle": true } ] } ],
//                  // bundle: esbuild bundles + minifies the entry into one ES module
//     "vendor_manifest": "vendor/manifest.js",                          // optional: written with version + bytes per vendored package
//     "gates":     [ "npm run lint", "npm run build" ],
//     "deploy_workflow": "deploy.yml",                                // dispatched after a green update or on rebuild
//     "node":      24,
//     "restricted_to": [ "package.json", "package-lock.json", ".github/workflows/" ]   // optional: allowed changed paths
//   }
// Exit code 0 = green (changes, if any, are safe to ship), 1 = a gate failed, 2 = policy violation.
// Writes `changed=true|false` and `green=true|false` to $GITHUB_OUTPUT when present.

import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NCU = "npm-check-updates@19";
const ESBUILD = "esbuild@0.28";
const root = process.cwd();
// The policy file, or UPDATE_POLICY (JSON) for repos that keep no policy file of their own.
const policyPath = path.join(root, ".github", "update-policy.json");
const policy = process.env.UPDATE_POLICY
  ? JSON.parse(process.env.UPDATE_POLICY)
  : fs.existsSync(policyPath)
    ? JSON.parse(fs.readFileSync(policyPath, "utf8"))
    : {};
const pins = policy.pins ?? {};
const hold = policy.hold ?? {};
const gates = policy.gates ?? [];
const checkOnly = process.argv.includes("--check");
const log = [];

function sh(cmd, opts = {}) {
  log.push(`$ ${cmd}`);
  const r = spawnSync(cmd, { shell: true, cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, CI: process.env.CI ?? "1" }, ...opts });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  log.push(out.trim());
  return { code: r.status ?? 1, out };
}

function output(values) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(""));
}

function changedFiles() {
  return execSync("git status --porcelain", { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^"|"$/g, ""));
}

function npmDirs() {
  return (policy.npm_dirs ?? ["."]).filter((d) => fs.existsSync(path.join(root, d, "package.json")));
}

function updateVendored() {
  const manifest = {};
  for (const v of policy.vendored ?? []) {
    // `npm view pkg@range version --json` gives a string for one match, an array for several.
    const found = JSON.parse(execSync(`npm view "${v.package}@${v.range ?? "latest"}" version --json`, { encoding: "utf8" }));
    const version = Array.isArray(found) ? found.at(-1) : found;
    if (!version) throw new Error(`no version of ${v.package} matches ${v.range}`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vendor-"));
    execSync(`npm pack ${v.package}@${version} --silent`, { cwd: tmp, stdio: "pipe" });
    const tgz = fs.readdirSync(tmp).find((f) => f.endsWith(".tgz"));
    execSync(`tar -xzf "${tgz}"`, { cwd: tmp, stdio: "pipe" });
    const entry = { version, files: {} };
    for (const f of v.files) {
      const from = path.join(tmp, "package", f.from);
      if (!fs.existsSync(from)) throw new Error(`${v.package}@${version} has no ${f.from}`);
      fs.mkdirSync(path.dirname(path.join(root, f.to)), { recursive: true });
      const to = path.join(root, f.to);
      if (f.bundle) execSync(`npx -y ${ESBUILD} "${from}" --bundle --minify --format=esm --legal-comments=eof --log-level=warning --outfile="${to}"`, { stdio: "pipe" });
      else fs.copyFileSync(from, to);
      entry.files[f.to] = fs.statSync(to).size;
    }
    const lic = path.join(tmp, "package", "LICENSE");
    if (fs.existsSync(lic) && v.files[0]) fs.copyFileSync(lic, path.join(root, path.dirname(v.files[0].to), "LICENSE"));
    manifest[v.package] = entry;
    fs.rmSync(tmp, { recursive: true, force: true });
    log.push(`vendored ${v.package}@${version}`);
  }
  if (policy.vendor_manifest && Object.keys(manifest).length) {
    const body = `// Generated by scripts/maintenance.mjs from .github/update-policy.json. Do not edit.\nexport const VENDOR_MANIFEST = ${JSON.stringify(manifest, null, 2)};\n`;
    fs.writeFileSync(path.join(root, policy.vendor_manifest), body);
  }
}

function update() {
  for (const dir of npmDirs()) {
    const cwd = path.join(root, dir);
    const reject = [...Object.keys(pins), ...Object.keys(hold)];
    sh(`npx -y ${NCU} -u${reject.length ? ` --reject ${reject.join(",")}` : ""}`, { cwd });
    if (Object.keys(pins).length) sh(`npx -y ${NCU} -u --filter ${Object.keys(pins).join(",")} --target minor`, { cwd });
    if (sh("npm install --no-audit --no-fund", { cwd }).code !== 0) return false;
    sh("npm audit fix --no-fund", { cwd });
  }
  updateVendored();
  return true;
}

function runGates() {
  for (const g of gates) {
    const r = sh(g);
    if (r.code !== 0) {
      console.error(`gate failed: ${g}`);
      return false;
    }
    console.log(`gate ok: ${g}`);
  }
  for (const dir of npmDirs()) {
    if (sh("npm audit --audit-level=low", { cwd: path.join(root, dir) }).code !== 0) {
      console.error(`gate failed: npm audit (${dir})`);
      return false;
    }
  }
  return true;
}

let exit = 0;
try {
  if (!checkOnly && !update()) exit = 1;
  const changed = changedFiles();
  if (policy.restricted_to?.length) {
    // The shared funding file is synced into every repo by maintenance.yml, restricted or not.
    const allowed = [...policy.restricted_to, ".github/FUNDING.yml"];
    const bad = changed.filter((f) => !allowed.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)));
    if (bad.length) {
      console.error(`policy violation: maintenance may only change ${policy.restricted_to.join(", ")}; also changed: ${bad.join(", ")}`);
      exit = 2;
    }
  }
  if (exit === 0 && !runGates()) exit = 1;
  output({ changed: changed.length ? "true" : "false", green: exit === 0 ? "true" : "false" });
  console.log(exit === 0 ? `green (${changed.length} changed files)` : "red");
} catch (e) {
  console.error(e.message);
  exit = 1;
}
fs.writeFileSync(process.env.MAINTENANCE_LOG ?? path.join(os.tmpdir(), "maintenance.log"), log.join("\n"));
process.exit(exit);
