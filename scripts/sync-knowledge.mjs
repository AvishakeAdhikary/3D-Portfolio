#!/usr/bin/env node
// sync-knowledge.mjs: fetch approved public knowledge for a site build.
// Dependency-free; copy this file into a consumer repo (scripts/sync-knowledge.mjs).
//
//   node scripts/sync-knowledge.mjs --out .knowledge v1/person.json v1/experience.json ...
//   node scripts/sync-knowledge.mjs --out .knowledge --all
//   node scripts/sync-knowledge.mjs --out .knowledge --copy v1/documents/resume.pdf=public/resume.pdf
//
// --copy <export path>=<destination>: fetch and verify a file, then write it to an exact path
// (relative to the working directory, which it may not leave) instead of under --out. Use it for
// files a site serves at a fixed URL, such as the generated résumé. Repeatable.
//
// Source: $PKB_SOURCE (an https URL or a local folder, e.g. ../personal-knowledge-public),
// default https://avishakeadhikary.github.io/personal-knowledge-public/.
// Every file is checked against the manifest's sha256 and the format version.
// A preview export (built locally before the owner approved it) is refused unless
// PKB_ALLOW_PREVIEW=1 is set, and always refused in CI, so unapproved data never ships.
// Any failure exits non-zero, so the build fails and the last deployment stays live.
// Nothing fetched is meant to be committed: add the --out folder to .gitignore.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CLIENT_VERSION = 1;
const FORMAT = "pkb-public/1";
const DEFAULT_SOURCE = "https://avishakeadhikary.github.io/personal-knowledge-public/";

function parseArgs(argv) {
  const opts = { out: ".knowledge", all: false, files: [], copies: [], source: process.env.PKB_SOURCE || DEFAULT_SOURCE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") opts.out = argv[++i];
    else if (a === "--all") opts.all = true;
    else if (a === "--source") opts.source = argv[++i];
    else if (a === "--copy") {
      const spec = argv[++i] ?? "";
      const eq = spec.indexOf("=");
      if (eq <= 0 || eq === spec.length - 1) throw new Error(`--copy needs <export path>=<destination>, got "${spec}"`);
      opts.copies.push({ from: spec.slice(0, eq), to: spec.slice(eq + 1) });
    }
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else opts.files.push(a);
  }
  if (!opts.all && !opts.files.length && !opts.copies.length) throw new Error("name the files to sync, or pass --all");
  return opts;
}

function isUrl(s) {
  return /^https?:\/\//.test(s);
}

async function read(source, rel) {
  if (isUrl(source)) {
    const url = new URL(rel, source.endsWith("/") ? source : `${source}/`);
    let last;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, { headers: { accept: "application/json, text/plain, */*" }, cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return Buffer.from(await res.arrayBuffer());
      } catch (e) {
        last = e;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
    throw last;
  }
  const full = path.resolve(source, ...rel.split("/"));
  const root = path.resolve(source);
  if (!full.startsWith(root + path.sep)) throw new Error(`path escapes the source folder: ${rel}`);
  return fs.readFileSync(full);
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

export async function syncKnowledge({ source, out, files = [], all = false, copies = [] }) {
  const manifestBuf = await read(source, "v1/manifest.json");
  const manifest = JSON.parse(manifestBuf.toString("utf8"));
  if (manifest.format !== FORMAT) throw new Error(`unsupported knowledge format ${manifest.format} (this client reads ${FORMAT})`);
  if (manifest.preview === true) {
    const ci = !!(process.env.CI || process.env.GITHUB_ACTIONS);
    if (ci || process.env.PKB_ALLOW_PREVIEW !== "1") {
      throw new Error(`${source} is an unapproved local preview; ${ci ? "CI never builds from a preview" : "set PKB_ALLOW_PREVIEW=1 to use it on a local dev server"}`);
    }
  }
  const wanted = all ? Object.keys(manifest.files) : files;
  const outDir = path.resolve(out);
  const cwd = path.resolve(".");
  const jobs = [
    ...wanted.map((rel) => ({ rel, dest: path.join(outDir, ...rel.split("/")) })),
    ...copies.map(({ from, to }) => {
      const dest = path.resolve(to);
      if (!dest.startsWith(cwd + path.sep)) throw new Error(`--copy destination leaves the working directory: ${to}`);
      return { rel: from, dest };
    }),
  ];
  const results = [];
  for (const { rel, dest } of jobs) {
    const meta = manifest.files[rel];
    if (!meta) throw new Error(`${rel} is not in the published manifest`);
    const buf = await read(source, rel);
    const got = sha256(buf);
    if (got !== meta.sha256) throw new Error(`${rel}: checksum mismatch (expected ${meta.sha256.slice(0, 12)}…, got ${got.slice(0, 12)}…)`);
    if (rel.endsWith(".json")) {
      const data = JSON.parse(buf.toString("utf8"));
      if (data.format !== undefined && data.format !== FORMAT) throw new Error(`${rel}: unsupported format ${data.format}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    results.push(rel);
  }
  fs.mkdirSync(path.join(outDir, "v1"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "v1", "manifest.json"), manifestBuf);
  return { files: results, content_hash: manifest.content_hash };
}

const invokedDirectly = !!process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (invokedDirectly) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const res = await syncKnowledge(opts);
    console.log(`knowledge: ${res.files.length} files from ${isUrl(opts.source) ? opts.source : path.resolve(opts.source)} (${res.content_hash})`);
  } catch (e) {
    console.error(`knowledge sync failed: ${e.message}`);
    process.exit(1);
  }
}
