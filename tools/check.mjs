#!/usr/bin/env node
// Static checks of the GDLT site source and of the built GitHub Pages edition.
//
//   node tools/check.mjs                      # site/, plus build/github-pages when it exists
//   node tools/check.mjs build/github-pages   # only this tree
//
// Node >= 18, standard library only. Checks, per tree:
//   - every internal href / src / poster / data-lightbox / url() / @import / import resolves to a file,
//     and every "page.html#id" fragment to an element id of that page;
//   - no "/"-rooted URL and no http(s) URL outside the allowed hosts (the external links the visitor
//     clicks: arxiv.org, github.com, doi.org, nsf.gov, the AI-EDGE institute site; github.com is also
//     the host a build with --media-base loads the recordings from, as GitHub release assets). An
//     absolute .mp4 URL in a page is noted as "video: external (<host>)"; a local media/*.mp4 must exist
//     like any other file;
//   - no file larger than 50 MB; the total size is printed;
//   - runs/index.json entries point to existing files whose schema is gdlt-run/1;
//   - every HTML page has <title>, <meta name="viewport"> and <html lang>;
//   - the two pages load edition.js before their modules; the edition's own files are present.
// Prints a summary and exits 1 on any failure.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FILE = 50 * 1024 * 1024;
const ALLOWED_HOSTS = ['arxiv.org', 'github.com', 'doi.org', 'nsf.gov', 'aiedge.osu.edu', 'ai-edge.osu.edu'];
// namespace URIs that appear as strings in JS/SVG; they are identifiers, never fetched
const NAMESPACES = ['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xlink', 'http://www.w3.org/1999/xhtml'];
const PAGES = ['index.html', 'telemetry.html'];

const hostAllowed = (h) => ALLOWED_HOSTS.some((a) => h === a || h.endsWith('.' + a));
const rel = (p) => path.relative(ROOT, p) || '.';
const mib = (n) => `${(n / 1048576).toFixed(2)} MiB`;

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

class Tree {
  constructor(label, dir, kind) {
    Object.assign(this, { label, dir, kind, errors: [], notes: [], refs: 0, external: new Map(), videoHosts: new Set(),
      idCache: new Map() });
  }
  fail(msg) { this.errors.push(msg); }

  ids(file) {
    if (!this.idCache.has(file)) {
      const html = fs.readFileSync(file, 'utf8');
      this.idCache.set(file, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
    }
    return this.idCache.get(file);
  }

  // check one URL found in `from`; `baseDir` is the directory relative URLs resolve against
  check(url, from, baseDir, what) {
    url = decode(url.trim());
    if (!url || url.startsWith('data:') || url.startsWith('mailto:') || url.startsWith('javascript:')) return;
    const where = `${rel(from)} (${what} ${url})`;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      if (!/^https?:/i.test(url)) return this.fail(`unexpected scheme: ${where}`);
      if (NAMESPACES.includes(url)) return;
      let u;
      try { u = new URL(url); } catch { return this.fail(`bad URL: ${where}`); }
      const host = u.hostname;
      this.external.set(host, (this.external.get(host) || 0) + 1);
      // a recording served from another origin (build --media-base): nothing to find locally
      if (from.endsWith('.html') && /\.mp4$/i.test(u.pathname)) this.videoHosts.add(host);
      if (!hostAllowed(host)) this.fail(`external URL to a host outside the allow list: ${where}`);
      return;
    }
    if (url.startsWith('//')) return this.fail(`protocol-relative URL: ${where}`);
    if (url.startsWith('/')) return this.fail(`root-relative URL: ${where}`);
    this.refs++;
    const [pathPart, frag] = url.split('#', 2);
    const clean = pathPart.split('?')[0];
    let target = clean ? path.resolve(baseDir, decodeURIComponent(clean)) : from;
    if (!target.startsWith(this.dir)) return this.fail(`URL leaves the site root: ${where}`);
    if (clean && fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
    if (!fs.existsSync(target)) return this.fail(`missing file: ${where}`);
    if (frag && target.endsWith('.html') && !this.ids(target).has(decodeURIComponent(frag))) {
      this.fail(`missing anchor #${frag} in ${rel(target)}: ${where}`);
    }
  }

  html(file) {
    const src = fs.readFileSync(file, 'utf8');
    const name = path.relative(this.dir, file);
    if (!/<html[^>]*\slang="[^"]+"/i.test(src)) this.fail(`${rel(file)}: <html> has no lang`);
    if (!/<title>[^<]+<\/title>/i.test(src)) this.fail(`${rel(file)}: no <title>`);
    if (!/<meta\s+name="viewport"/i.test(src)) this.fail(`${rel(file)}: no <meta name="viewport">`);
    let baseDir = path.dirname(file);
    const base = src.match(/<base\s+href="([^"]*)"/i);
    if (base) {
      // allowed only on 404.html of a built edition; it names the edition root
      if (name !== '404.html' || this.kind === 'site') this.fail(`${rel(file)}: unexpected <base href="${base[1]}">`);
      if (!base[1].startsWith('/') || !base[1].endsWith('/')) this.fail(`${rel(file)}: <base> must be an absolute path ending in "/"`);
      baseDir = this.dir;
    }
    const body = src.replace(/<base\s+href="[^"]*"\s*\/?>/i, '');
    for (const m of body.matchAll(/\s(?:xlink:)?(href|src|poster|data-lightbox)="([^"]*)"/gi)) this.check(m[2], file, baseDir, m[1]);
    for (const m of body.matchAll(/\ssrcset="([^"]*)"/gi)) {
      for (const part of m[1].split(',')) this.check(part.trim().split(/\s+/)[0], file, baseDir, 'srcset');
    }
    for (const m of body.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) this.check(m[2], file, baseDir, 'url()');
    for (const m of body.matchAll(/<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/gi)) this.jsText(m[1], file, baseDir);
    return src;
  }

  css(file) {
    const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) this.check(m[2], file, path.dirname(file), 'url()');
    for (const m of src.matchAll(/@import\s+(['"])([^'"]+)\1/gi)) this.check(m[2], file, path.dirname(file), '@import');
  }

  jsText(src, file, dir) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
    for (const m of code.matchAll(/\b(?:import|export)\s[^'";]*?\bfrom\s*(['"])([^'"]+)\1/g)) this.check(m[2], file, dir, 'import');
    for (const m of code.matchAll(/\bimport\s*(['"])([^'"]+)\1/g)) this.check(m[2], file, dir, 'import');
    for (const m of code.matchAll(/\bimport\(\s*(['"])([^'"]+)\1\s*\)/g)) this.check(m[2], file, dir, 'import()');
    // page-relative asset strings (resolved against the page, i.e. the site root)
    for (const m of code.matchAll(/(['"`])((?:assets|runs|media)\/[\w./-]+)\1/g)) this.check(m[2], file, this.dir, 'string');
    for (const m of code.matchAll(/(['"`])(\/(?:assets|runs|media|edition)[\w./-]*)\1/g)) this.fail(`root-relative URL: ${rel(file)} (string ${m[2]})`);
    for (const m of code.matchAll(/(['"`])(https?:\/\/[^'"`\s$]+)/g)) this.check(m[2], file, dir, 'string');
  }

  js(file) {
    // edition.js holds data (the edition name and the runs index), checked in edition()
    if (path.relative(this.dir, file) === 'edition.js') return;
    this.jsText(fs.readFileSync(file, 'utf8'), file, path.dirname(file));
  }

  svg(file) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\s(?:xlink:)?href="([^"]*)"/gi)) this.check(m[1], file, path.dirname(file), 'href');
    for (const m of src.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
      if (!m[2].startsWith('#')) this.check(m[2], file, path.dirname(file), 'url()');
    }
  }

  runsIndex() {
    const f = path.join(this.dir, 'runs', 'index.json');
    if (!fs.existsSync(f)) return this.fail(`${rel(f)} is missing`);
    let idx;
    try { idx = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return this.fail(`${rel(f)}: ${e.message}`); }
    const runs = idx.runs || [];
    if (!runs.length) this.fail(`${rel(f)}: no runs`);
    if (runs.filter((r) => r.default).length !== 1) this.fail(`${rel(f)}: expected exactly one default run`);
    for (const r of runs) {
      const rf = path.join(this.dir, r.file || '');
      if (!r.file || r.file.startsWith('/') || !fs.existsSync(rf)) { this.fail(`${rel(f)}: ${r.name}: missing file ${r.file}`); continue; }
      try {
        const run = JSON.parse(fs.readFileSync(rf, 'utf8'));
        if (run.schema !== 'gdlt-run/1') this.fail(`${rel(rf)}: schema ${run.schema}, expected gdlt-run/1`);
      } catch (e) { this.fail(`${rel(rf)}: ${e.message}`); }
    }
    this.notes.push(`runs/index.json: ${runs.length} runs checked`);
  }

  edition() {
    const ed = path.join(this.dir, 'edition.js');
    if (!fs.existsSync(ed)) return this.fail(`${rel(ed)} is missing`);
    const txt = fs.readFileSync(ed, 'utf8');
    const m = txt.match(/window\.GDLT_EDITION\s*=\s*(\{.*\});/);
    if (!m) return this.fail(`${rel(ed)}: no window.GDLT_EDITION = {...}`);
    const obj = JSON.parse(m[1]);
    const want = { site: 'source', 'github-pages': 'github-pages' }[this.kind];
    if (obj.edition !== want) this.fail(`${rel(ed)}: edition "${obj.edition}", expected "${want}"`);
    if (!obj.runsIndex || !fs.existsSync(path.join(this.dir, obj.runsIndex))) this.fail(`${rel(ed)}: runsIndex ${obj.runsIndex} does not exist`);
    if (obj.canonical !== undefined && !/^https:\/\/[^/]+\/(.*\/)?$/.test(obj.canonical)) this.fail(`${rel(ed)}: canonical ${obj.canonical} is not an https URL ending in /`);
    for (const p of PAGES) {
      const f = path.join(this.dir, p);
      if (!fs.existsSync(f)) { this.fail(`${rel(f)} is missing`); continue; }
      const html = fs.readFileSync(f, 'utf8');
      const e = html.indexOf('<script src="edition.js">');
      const mod = html.search(/<script[^>]+type="module"/);
      if (e < 0) this.fail(`${rel(f)}: does not load edition.js`);
      else if (mod >= 0 && mod < e) this.fail(`${rel(f)}: a module loads before edition.js`);
    }
    if (!fs.existsSync(path.join(this.dir, '404.html'))) this.fail(`${rel(this.dir)}/404.html is missing`);
    if (this.kind === 'github-pages') {
      if (!fs.existsSync(path.join(this.dir, '.nojekyll'))) this.fail(`${rel(this.dir)}/.nojekyll is missing`);
      if (!/<base\s+href="\/[^"]*"/.test(fs.readFileSync(path.join(this.dir, '404.html'), 'utf8'))) this.fail('github-pages 404.html has no <base href>');
    }
    if (this.kind !== 'site') {
      for (const f of ['sitemap.xml', 'robots.txt']) if (!fs.existsSync(path.join(this.dir, f))) this.fail(`${rel(this.dir)}/${f} is missing`);
    }
    this.notes.push(`edition.js: ${JSON.stringify(obj)}`);
  }

  run() {
    const files = walk(this.dir);
    let total = 0;
    for (const f of files) {
      const size = fs.statSync(f).size;
      total += size;
      if (size > MAX_FILE) this.fail(`${rel(f)} is ${mib(size)} (> 50 MB)`);
      const b = path.basename(f);
      if (b.startsWith('.') && b !== '.nojekyll') this.fail(`dot file in the tree: ${rel(f)}`);
      if (f.endsWith('.html')) this.html(f);
      else if (f.endsWith('.css')) this.css(f);
      else if (f.endsWith('.js') || f.endsWith('.mjs')) this.js(f);
      else if (f.endsWith('.svg')) this.svg(f);
    }
    this.runsIndex();
    this.edition();
    this.files = files.length;
    this.total = total;
    return this;
  }
}

function kindOf(dir) {
  return path.basename(dir) === 'github-pages' ? 'github-pages' : 'site';
}

function targets(argv) {
  const list = argv.length ? argv : ['site', 'build/github-pages'].filter((t, i) => i === 0 || fs.existsSync(path.join(ROOT, t)));
  return list.map((t) => {
    const dir = path.resolve(ROOT, t);
    const kind = kindOf(dir);
    if (!fs.existsSync(dir)) { console.error(`no such directory: ${rel(dir)}`); process.exit(2); }
    return new Tree(t, dir, kind);
  });
}

let failed = 0;
for (const t of targets(process.argv.slice(2))) {
  t.run();
  const hosts = [...t.external.entries()].sort().map(([h, n]) => `${h} ${n}`).join(', ') || 'none';
  const video = t.videoHosts.size ? `, video: external (${[...t.videoHosts].sort().join(', ')})` : '';
  console.log(`\n== ${rel(t.dir)} (${t.kind})`);
  console.log(`  files ${t.files}, total ${mib(t.total)}, internal refs ${t.refs}, external links: ${hosts}${video}`);
  for (const n of t.notes) console.log(`  ${n}`);
  if (t.errors.length) {
    failed += t.errors.length;
    for (const e of t.errors) console.log(`  FAIL ${e}`);
  } else {
    console.log('  ok');
  }
}
console.log(failed ? `\ncheck FAILED: ${failed} problem(s)` : '\ncheck passed');
process.exit(failed ? 1 : 0);
