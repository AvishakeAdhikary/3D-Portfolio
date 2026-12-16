// Dependency-free static server that mimics GitHub Pages for a project site:
// files under `root` are served at `/<base>/`, directories resolve to index.html,
// unknown paths get 404.html when present. Canonical copy: design-language/templates/tests/serve.mjs.
//
//   node serve.mjs <root> <port> <base>      e.g. node tests/serve.mjs . 4173 /3D-Portfolio/
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const [rootArg = ".", portArg = "4173", baseArg = "/"] = process.argv.slice(2);
const root = path.resolve(rootArg);
const base = baseArg.endsWith("/") ? baseArg : `${baseArg}/`;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp4": "video/mp4",
  ".webm": "video/webm", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".pdf": "application/pdf",
  ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
};

function send(res, status, file) {
  const body = fs.readFileSync(file);
  res.writeHead(status, { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "content-length": body.length });
  res.end(body);
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/" && base !== "/") {
      res.writeHead(302, { location: base });
      return res.end();
    }
    if (!url.pathname.startsWith(base)) {
      res.writeHead(404);
      return res.end("not found");
    }
    const rel = decodeURIComponent(url.pathname.slice(base.length));
    let file = path.resolve(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end();
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    else if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, 200, file);
    const notFound = path.join(root, "404.html");
    if (fs.existsSync(notFound)) return send(res, 404, notFound);
    res.writeHead(404);
    res.end("not found");
  })
  .listen(Number(portArg), () => console.log(`serving ${root} at http://localhost:${portArg}${base}`));
