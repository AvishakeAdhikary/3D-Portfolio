// og.mjs: social-card (Open Graph + Twitter) checks for built pages.
// Canonical copy: design-language/templates/tests/og.mjs (components/opengraph.md).
//
//   import { checkSocialCard } from "./og.mjs";
//   test("every page has a social card", async ({ request }) => {
//     for (const route of routes) await checkSocialCard(request, route, { site: "https://avishakeadhikary.github.io/<repo>" });
//   });
//
// A page passes when it has og:title, og:description, an absolute og:image on the site's own
// address, twitter:card = summary_large_image, and the image itself (fetched from the local
// server at the same path under the base URL) is served as image/png or image/jpeg and is a
// PNG or JPEG of 1200 × 630.

/** Meta tags of an HTML document: { "og:title": "…", "twitter:card": "…" } (first value wins). */
export function metaTags(html) {
  const out = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = /\b(?:property|name)="([^"]+)"/i.exec(tag)?.[1];
    const content = /\bcontent="([^"]*)"/i.exec(tag)?.[1];
    if (key && content !== undefined && !(key in out)) out[key] = content.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'");
  }
  return out;
}

/** Width and height of a PNG or JPEG (null for anything else). @param {Uint8Array} b */
export function imageSize(b) {
  const buf = Buffer.from(b);
  if (buf.length > 24 && buf.toString("latin1", 1, 4) === "PNG") return { type: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length; ) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: "jpeg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/**
 * @param {{ get(url: string): Promise<{ ok(): boolean, status(): number, text(): Promise<string>, body(): Promise<Buffer> }> }} request
 *   Playwright's APIRequestContext (baseURL = the local server, base path included)
 * @param {string} route a path relative to baseURL ("./", "about/")
 * @param {{ site: string, width?: number, height?: number }} opts site = the public address, e.g. https://avishakeadhikary.github.io/blog
 * @returns {Promise<Record<string, string>>} the page's meta tags
 */
export async function checkSocialCard(request, route, { site, width = 1200, height = 630 }) {
  const res = await request.get(route);
  if (!res.ok()) throw new Error(`${route}: HTTP ${res.status()}`);
  const tags = metaTags(await res.text());
  for (const k of ["og:title", "og:description", "og:image"]) if (!tags[k]) throw new Error(`${route}: no ${k}`);
  if (tags["twitter:card"] !== "summary_large_image") throw new Error(`${route}: twitter:card is ${tags["twitter:card"] ?? "missing"}, expected summary_large_image`);
  const img = tags["og:image"];
  if (!img.startsWith(`${site.replace(/\/$/, "")}/`)) throw new Error(`${route}: og:image ${img} is not an absolute URL on ${site}`);
  // Fetched from the local server relative to its base path (local builds may serve at "/").
  const local = `./${img.slice(site.replace(/\/$/, "").length + 1)}`;
  const ir = await request.get(local);
  if (!ir.ok()) throw new Error(`${route}: og:image ${local} is HTTP ${ir.status()} locally`);
  // Served by file extension (GitHub Pages does the same): an extensionless file is
  // application/octet-stream, which link previewers may refuse.
  const type = ir.headers()["content-type"] ?? "";
  if (!/^image\/(png|jpeg)\b/.test(type)) throw new Error(`${route}: og:image ${local} is served as "${type}", not image/png or image/jpeg`);
  const size = imageSize(await ir.body());
  if (!size) throw new Error(`${route}: og:image ${local} is not a PNG or JPEG (link previews do not accept SVG)`);
  if (size.width !== width || size.height !== height) throw new Error(`${route}: og:image is ${size.width}×${size.height}, expected ${width}×${height}`);
  return tags;
}
