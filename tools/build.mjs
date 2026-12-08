#!/usr/bin/env node
// Build the GitHub Pages edition of the GDLT site from the single source in site/.
//
//   node tools/build.mjs [--base /gdlt/] [--canonical URL] [--out build/] [--media-base https://host/path/]
//
// Node >= 18, standard library only (no package.json, no npm dependencies).
//
// Output: <out>/github-pages/   site + edition.js + .nojekyll + 404.html (with <base href>)
//                               + sitemap.xml and robots.txt (absolute URLs from --canonical)
//
// --base is the path Pages serves the site under: /<repo>/ for a project site, default /gdlt/ (the
// repository "gdlt"). --canonical is the public URL, default https://ai-edge-institute.github.io<base>.
// The workflow (.github/workflows/pages.yml) passes both.
// The build also (re)writes site/edition.js, the "source" edition used when site/ is served directly
// (python3 tools/serve.py site); its content is fixed, so rebuilding does not change it.
// Prints a size report and fails if any file is larger than 50 MB.
//
// --media-base (default "" = not set) serves the recordings from another origin, e.g. a GitHub release
// (https://github.com/<owner>/<repo>/releases/download/<tag>/). It must be an https URL ending in "/".
// When set, media/*.mp4 is not copied into the edition (the posters are), and in every *.html of the
// output src="media/<name>.mp4" / href="media/<name>.mp4" become "<media-base><name>.mp4".
// Without it the build prints a NOTE with the video size it will ship.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const MAX_FILE = 50 * 1024 * 1024;           // hard limit per file
const GH_SITE_BUDGET = 50 * 1024 * 1024;     // soft budget: warn when the GitHub Pages site passes 50 MB
const PAGES = ['index.html', 'telemetry.html'];

function usage(msg) {
  if (msg) console.error(`error: ${msg}`);
  console.error('usage: node tools/build.mjs '
    + '[--base /gdlt/] [--canonical URL] [--out build/] [--media-base https://host/path/]');
  process.exit(2);
}

function parseArgs(argv) {
  const a = { out: 'build', base: '/gdlt/', canonical: null, mediaBase: '' };
  for (let i = 0; i < argv.length; i++) {
    const [k, inline] = argv[i].split(/=(.*)/s, 2);
    const val = () => {
      const v = inline !== undefined ? inline : argv[++i];
      if (v === undefined) usage(`${k} needs a value`);
      return v;
    };
    if (k === '--out') a.out = val();
    else if (k === '--base') a.base = val();
    else if (k === '--canonical') a.canonical = val();
    else if (k === '--media-base') a.mediaBase = val().trim();   // "" = not set, so a workflow can always pass it
    else if (k === '-h' || k === '--help') usage();
    else usage(`unknown argument ${argv[i]}`);
  }
  // normalise the base path to "/x/y/" ("" or "/" -> "/")
  a.base = '/' + a.base.replace(/^\/+|\/+$/g, '');
  if (!a.base.endsWith('/')) a.base += '/';
  if (a.canonical && !/^https?:\/\/[^/]+/.test(a.canonical)) usage('--canonical must be an absolute http(s) URL');
  if (a.canonical && !a.canonical.endsWith('/')) a.canonical += '/';
  // the value goes verbatim into HTML attributes: an https origin, a path ending in "/", no quotes or spaces
  if (a.mediaBase && !/^https:\/\/[^/\s"'<>]+\/([^\s"'<>]*\/)?$/.test(a.mediaBase)) {
    usage(`--media-base must be an https:// URL ending in "/" (got "${a.mediaBase}")`);
  }
  return a;
}

// ------------------------------------------------------------------ copy
// skipped: dot files and dot folders, editor backups, Python caches, scratch folders, the source edition.js
function skip(name, rel) {
  if (name.startsWith('.')) return true;
  if (name.endsWith('~') || name.endsWith('.swp') || name === 'Thumbs.db' || name === '__pycache__') return true;
  if (/^(tmp|scratch)$/i.test(name) || name.startsWith('.tmp')) return true;
  if (rel === 'edition.js') return true;   // written per edition below
  return false;
}

// files for which leaveOut(rel) is true are not copied; they are returned as [{ rel, size }]
function copyTree(src, dst, leaveOut = () => false, rel = '', left = []) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (skip(ent.name, r)) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    const dir = ent.isDirectory() || (ent.isSymbolicLink() && fs.statSync(s).isDirectory());
    if (dir) copyTree(s, d, leaveOut, r, left);
    else if (!ent.isFile() && !ent.isSymbolicLink()) continue;
    else if (leaveOut(r)) left.push({ rel: r, size: fs.statSync(s).size });
    else fs.copyFileSync(s, d);
  }
  return left;
}

// ------------------------------------------------------------------ video on another origin (--media-base)
const VIDEO_FILE = /^media\/[^/]+\.mp4$/;
// src="media/<name>.mp4" / href="media/<name>.mp4" (a ?query or #fragment after .mp4 is kept)
const VIDEO_URL = /(\s(?:src|href)=")media\/([^"/?#]+\.mp4)(?=[?#"])/g;

// copy site/ into out; with a media base, leave media/*.mp4 out and point every page at the media base.
// Returns { base, bytes } of the video left out, or null.
function copySite(out, mediaBase) {
  if (!mediaBase) {
    copyTree(SITE, out);
    return null;
  }
  const left = copyTree(SITE, out, (rel) => VIDEO_FILE.test(rel));
  for (const f of walk(out)) {
    if (!f.rel.endsWith('.html')) continue;
    const file = path.join(out, f.rel);
    const html = fs.readFileSync(file, 'utf8');
    const next = html.replace(VIDEO_URL, (m, attr, name) => `${attr}${mediaBase}${name}`);
    if (next !== html) fs.writeFileSync(file, next);
  }
  return { base: mediaBase, bytes: left.reduce((sum, f) => sum + f.size, 0) };
}

function emptyDir(dir) {
  // only ever called on <out>/github-pages, which this script owns
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

// ------------------------------------------------------------------ generated files
function editionJs(obj) {
  return '// GENERATED by tools/build.mjs; do not edit by hand.\n'
    + `window.GDLT_EDITION = ${JSON.stringify(obj)};\n`;
}

function sitemap(canonical) {
  const urls = ['', 'telemetry.html'].map((p) => canonical + p);
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map((u) => `  <url><loc>${u}</loc></url>\n`).join('')
    + '</urlset>\n';
}

function robots(canonical) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${canonical}sitemap.xml\n`;
}

// GitHub Pages serves 404.html for a missing path at any depth (/<repo>/a/b/c), and nginx's
// error_page does the same internally, so the page's relative URLs must resolve against the site root.
function inject404Base(file, base) {
  let html = fs.readFileSync(file, 'utf8');
  if (/<base\s/i.test(html)) throw new Error(`${file} already has a <base>`);
  const m = html.match(/<meta charset=[^>]*>\n?/i);
  if (!m) throw new Error(`${file}: no <meta charset> to anchor the <base> after`);
  html = html.replace(m[0], `${m[0]}<base href="${base}">\n`);
  // with a <base>, a bare "#id" link would point at the base URL; keep in-page links on the 404 page
  html = html.replace(/href="#/g, 'href="404.html#');
  fs.writeFileSync(file, html);
}

function checkPagesLoadEdition(dir) {
  for (const p of PAGES) {
    const html = fs.readFileSync(path.join(dir, p), 'utf8');
    const e = html.indexOf('<script src="edition.js">');
    const m = html.search(/<script[^>]+type="module"/);
    if (e < 0) throw new Error(`${p} does not load edition.js`);
    if (m >= 0 && m < e) throw new Error(`${p} loads a module before edition.js`);
  }
}

// ------------------------------------------------------------------ size report
function walk(dir, rel = '', acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, r, acc);
    else acc.push({ rel: r, size: fs.statSync(p).size });
  }
  return acc;
}

const mib = (n) => `${(n / 1048576).toFixed(2)} MiB`;

function sizeReport(label, dir, offloaded = null) {
  const files = walk(dir);
  const total = files.reduce((s, f) => s + f.size, 0);
  const big = files.filter((f) => f.size > MAX_FILE);
  console.log(`\n${label}: ${path.relative(ROOT, dir) || '.'}`);
  console.log(`  files: ${files.length}   total: ${mib(total)}`);
  if (offloaded) console.log(`  video offloaded to ${offloaded.base}: ${mib(offloaded.bytes)} not shipped`);
  console.log('  largest:');
  for (const f of [...files].sort((a, b) => b.size - a.size).slice(0, 8)) {
    console.log(`    ${mib(f.size).padStart(11)}  ${f.rel}`);
  }
  return { total, big, files };
}

// ------------------------------------------------------------------ editions
function writeSourceEdition() {
  const f = path.join(SITE, 'edition.js');
  const body = editionJs({ edition: 'source', runsIndex: 'runs/index.json' });
  if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== body) fs.writeFileSync(f, body);
}

function buildGithub(a) {
  const out = path.resolve(ROOT, a.out, 'github-pages');
  const canonical = a.canonical || `https://ai-edge-institute.github.io${a.base}`;
  emptyDir(out);
  const offloaded = copySite(out, a.mediaBase);
  fs.writeFileSync(path.join(out, 'edition.js'), editionJs({ edition: 'github-pages', runsIndex: 'runs/index.json' }));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  if (!fs.existsSync(path.join(out, '404.html'))) throw new Error('site/404.html is missing');
  inject404Base(path.join(out, '404.html'), a.base);
  fs.writeFileSync(path.join(out, 'sitemap.xml'), sitemap(canonical));
  fs.writeFileSync(path.join(out, 'robots.txt'), robots(canonical));
  checkPagesLoadEdition(out);
  console.log(`github-pages: base path ${a.base}, canonical ${canonical}`);
  const r = sizeReport('github-pages edition', out, offloaded);
  if (r.total > GH_SITE_BUDGET) console.log(`  WARNING: over the ${mib(GH_SITE_BUDGET)} budget for GitHub Pages`);
  const video = r.files.filter((f) => VIDEO_FILE.test(f.rel)).reduce((sum, f) => sum + f.size, 0);
  if (!a.mediaBase && video > 0) {
    console.log(`  NOTE: ${mib(video)} of video will be served from GitHub Pages (soft limit 100 GB/month); `
      + 'pass --media-base (in the workflow: the variable GDLT_MEDIA_BASE) to serve it from a GitHub release or another host');
  }
  return r;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  writeSourceEdition();
  const { big } = buildGithub(a);
  if (big.length) {
    for (const f of big) console.error(`FAIL: ${f.rel} is ${mib(f.size)} (limit ${mib(MAX_FILE)})`);
    process.exit(1);
  }
  console.log('\nbuild ok');
}

try {
  main();
} catch (e) {
  console.error(`build failed: ${e.message}`);
  process.exit(1);
}
