// Builds the public website around the tools:
//  - English pages at the root, German copies in de/ (same bundles, lang="de"),
//    with title, description, Open Graph, canonical and hreflang links
//  - landing pages of the trace tool for single topics (microstrip, stripline,
//    differential pair) that start a first visit in that topology
//  - the info pages (method & validation, disclaimer, imprint, privacy)
//  - sitemap.xml, robots.txt and a service worker for offline use
// The dev server serves the same addresses, so links behave as on the site.
import type { Plugin } from 'vite';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { SITE } from '../src/site.config';
import { setLang } from '../src/i18n';
import { DISCLAIMER, DISCLAIMER_SHORT } from '../src/suite/disclaimer';
import { TOOL_PAGES, INFO_PAGES, LANGS, type Lang, type ToolPage, type InfoPage } from './content';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dir = (l: Lang) => (l === 'de' ? 'de/' : '');
/** public address of the site: SITE.url, or SITE_URL from the environment of the build */
const URL_BASE = (process.env.SITE_URL || SITE.url).replace(/\/+$/, '');
/** the host serves pages without .html and redirects there (Cloudflare Pages builds set CF_PAGES=1) */
const CLEAN = SITE.cleanUrls ?? process.env.CF_PAGES === '1';
/** a page's path from the site's root, as the host keeps it: '' for the start page */
const pagePath = (l: Lang, file: string) => dir(l) + (file === 'index.html' ? '' : CLEAN ? file.replace(/\.html$/, '') : file);
/** absolute address of a page, or '' without a site address */
const abs = (l: Lang, file: string) => (URL_BASE ? `${URL_BASE}/${pagePath(l, file)}` : '');

function disclaimer(l: Lang, short = false): string {
  setLang(l);
  return short ? DISCLAIMER_SHORT() : DISCLAIMER();
}

/**
 * Sends German-speaking first-time visitors to the German copy, and anyone who
 * picked a language with the switch to that language. ?lang=… in the address wins
 * and counts as a pick, so that the next page (another tool) keeps the language.
 */
function redirectScript(l: Lang): string {
  const fromAddress = `var s=location.search,q=/[?&]lang=(de|en)(?![^&#])/.exec(s);if(q){localStorage.setItem('lang',q[1]);return}if(/[?&]lang=/.test(s))return;`;
  return l === 'en'
    ? `(function(){try{${fromAddress}var p=localStorage.getItem('lang'),n=((navigator.languages&&navigator.languages[0])||navigator.language||'').toLowerCase();if(p==='de'||(!p&&n.slice(0,2)==='de'))location.replace('de/'+location.pathname.split('/').pop()+s+location.hash)}catch(e){}})();`
    : `(function(){try{${fromAddress}if(localStorage.getItem('lang')==='en')location.replace('../'+location.pathname.split('/').pop()+s+location.hash)}catch(e){}})();`;
}

const OG_ALT: Record<Lang, string> = {
  en: 'Impedance Studio: field picture of a differential microstrip pair with field lines, differential impedance 102.39 Ω',
  de: 'Impedance Studio: Feldbild eines differenziellen Microstrip-Paars mit Feldlinien, differenzielle Impedanz 102.39 Ω',
};

function headBlock(l: Lang, file: string, title: string, desc: string, preset?: string): string {
  const up = l === 'de' ? '../' : './';
  const lines = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Impedance Studio" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:locale" content="${l === 'de' ? 'de_DE' : 'en_GB'}" />`,
  ];
  if (URL_BASE) {
    lines.push(`<link rel="canonical" href="${abs(l, file)}" />`, `<meta property="og:url" content="${abs(l, file)}" />`);
    // the preview image of shared links (made with site/og-card.cjs); it needs an absolute address
    lines.push(
      `<meta property="og:image" content="${URL_BASE}/og-${l}.jpg" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="${esc(OG_ALT[l])}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
    );
  } else lines.push(`<meta name="twitter:card" content="summary" />`);
  if (URL_BASE) {
    for (const x of LANGS) lines.push(`<link rel="alternate" hreflang="${x}" href="${abs(x, file)}" />`);
    lines.push(`<link rel="alternate" hreflang="x-default" href="${abs('en', file)}" />`);
  }
  lines.push(
    `<meta name="theme-color" content="#0a0e14" />`,
    `<link rel="manifest" href="${up}manifest.webmanifest" />`,
    `<link rel="apple-touch-icon" href="${up}icon-192.png" />`,
  );
  if (preset) lines.push(`<meta name="tool-preset" content="${esc(preset)}" />`);
  lines.push(`<script>${redirectScript(l)}</script>`);
  return `<!--seo-->\n    ${lines.join('\n    ')}\n    <!--/seo-->`;
}

/** links to all tool pages, for readers and crawlers without JavaScript */
function pageLinks(l: Lang): string {
  return TOOL_PAGES.map((p) => `<li><a href="${p.file}">${esc(p.meta[l].h1)}</a></li>`).join('');
}

function bodyBlock(l: Lang, p: ToolPage): string {
  const m = p.meta[l];
  const js = l === 'en' ? 'This calculator runs in your browser and needs JavaScript.' : 'Dieser Rechner läuft in deinem Browser und braucht JavaScript.';
  const info = INFO_PAGES.map((i) => `<a href="${i.name}.html">${esc(i.title[l])}</a>`).join(' · ');
  return `<!--seo-body--><h1 class="sr-only">${esc(m.h1)}</h1><noscript><div style="max-width:720px;margin:40px auto;padding:0 20px;font:16px/1.55 system-ui,sans-serif;color:#e6edf3"><p><b>${esc(m.h1)}</b> – ${esc(m.intro)}</p><p>${js}</p><ul>${pageLinks(l)}</ul><p style="color:#fbbf24">${esc(disclaimer(l, true))}</p><p>${info}</p></div></noscript><!--/seo-body-->`;
}

function setBlock(html: string, name: string, block: string, where: 'head' | 'body'): string {
  const re = new RegExp(`<!--${name}-->[\\s\\S]*?<!--/${name}-->`);
  if (re.test(html)) return html.replace(re, () => block);
  if (where === 'head') return html.replace('</head>', () => `    ${block}\n  </head>`);
  return html.replace(/<body[^>]*>/, (b) => `${b}\n    ${block}`);
}

function toolHtml(html: string, p: ToolPage, l: Lang): string {
  const m = p.meta[l];
  html = html.replace(/<html lang="[^"]*"/, `<html lang="${l}"`);
  html = setBlock(html, 'seo', headBlock(l, p.file, m.title, m.desc, p.preset), 'head');
  return setBlock(html, 'seo-body', bodyBlock(l, p), 'body');
}

// ------------------------------------------------------------------ info pages
const INFO_CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0a0e14;color:#e6edf3;font:16px/1.6 Inter,'Segoe UI',system-ui,-apple-system,Roboto,Arial,sans-serif}
a{color:#5fd4ff}
header{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:14px 24px;border-bottom:1px solid #222d3b;background:#0e141c}
header .brand{font-weight:700;color:#e6edf3;text-decoration:none;font-size:17px}
header nav{display:flex;gap:14px;flex-wrap:wrap;font-size:14px}
header nav a{color:#8796a8;text-decoration:none}
header nav a:hover{color:#e6edf3}
header .lang{margin-left:auto;font-size:13px;display:flex;gap:4px}
header .lang a,header .lang span{padding:3px 8px;border-radius:6px;border:1px solid #2c3a4c;text-decoration:none;color:#8796a8}
header .lang span{color:#5fd4ff;border-color:#2aa8e0;background:rgba(95,212,255,.12)}
main{max-width:860px;margin:0 auto;padding:28px 24px 60px}
h1{font-size:30px;line-height:1.2;margin:10px 0 18px}
h2{font-size:20px;margin:34px 0 10px}
.lead{font-size:18px;color:#c9d4df}
.warn{border:1px solid rgba(251,191,36,.45);background:rgba(251,191,36,.08);color:#fde68a;border-radius:10px;padding:12px 16px;margin:18px 0}
.todo{border:1px dashed #f87171;color:#fecaca;border-radius:10px;padding:12px 16px;margin:18px 0}
.ph{color:#f87171}
table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}
@media (max-width:420px){table{font-size:12.5px}th,td{padding:6px 5px;overflow-wrap:anywhere}}
th,td{border-bottom:1px solid #222d3b;padding:7px 8px;text-align:left;vertical-align:top}
th{color:#8796a8;font-weight:600}
.refs{font-size:14px;color:#8796a8}
code{font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;font-size:.9em;background:#161f2a;padding:1px 5px;border-radius:5px}
footer{border-top:1px solid #222d3b;padding:16px 24px;font-size:13px;color:#8796a8;display:flex;gap:16px;flex-wrap:wrap;justify-content:space-between}
footer .w{color:#e0b25c}
footer nav{display:flex;gap:12px;flex-wrap:wrap}
footer a{color:#8796a8}
`;

function infoHtml(p: InfoPage, l: Lang): string {
  const title = `${p.title[l]} | Impedance Studio`;
  const file = `${p.name}.html`;
  const desc =
    p.name === 'method'
      ? l === 'en'
        ? 'How Impedance Studio computes trace, via, crosstalk and channel results, how accurate the field solver is, and how to validate a design.'
        : 'Wie Impedance Studio Leiterbahn-, Via-, Crosstalk- und Kanalergebnisse rechnet, wie genau der Feldlöser ist und wie man ein Design validiert.'
      : p.title[l];
  const tools = (l === 'en'
    ? [['stack.html', 'Stackup'], ['index.html', 'Trace'], ['via.html', 'Via'], ['xtalk.html', 'Crosstalk'], ['channel.html', 'Channel'], ['board.html', 'Layout']]
    : [['stack.html', 'Lagenaufbau'], ['index.html', 'Leiterbahn'], ['via.html', 'Via'], ['xtalk.html', 'Crosstalk'], ['channel.html', 'Kanal'], ['board.html', 'Layout']]
  )
    .map(([f, n]) => `<a href="${f}">${n}</a>`)
    .join('');
  const other: Lang = l === 'en' ? 'de' : 'en';
  const otherHref = l === 'en' ? `de/${file}` : `../${file}`;
  const pick = (x: Lang) => `try{localStorage.setItem('lang','${x}')}catch(e){}`;
  const langs = LANGS.map((x) => (x === l ? `<span>${x.toUpperCase()}</span>` : `<a href="${otherHref}" hreflang="${other}" onclick="${pick(x)}">${x.toUpperCase()}</a>`)).join('');
  const foot = INFO_PAGES.map((i) => `<a href="${i.name}.html">${esc(i.title[l])}</a>`).join('');
  return `<!doctype html>
<html lang="${l}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${headBlock(l, file, title, desc)}
    <link rel="icon" href="${FAVICON}" />
    <style>${INFO_CSS.trim()}</style>
  </head>
  <body>
    <header><a class="brand" href="index.html">Impedance Studio</a><nav>${tools}</nav><div class="lang">${langs}</div></header>
    <main>
      <h1>${esc(p.title[l])}</h1>
      ${p.body(l, disclaimer(l))}
    </main>
    <footer><span class="w">⚠ ${esc(disclaimer(l, true))}</span><nav>${foot}</nav></footer>
  </body>
</html>
`;
}

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230f1720'/%3E%3Cpath d='M4 25h24' stroke='%23d4924f' stroke-width='3'/%3E%3Cpath d='M10 21l2-7h8l2 7z' fill='%23d4924f'/%3E%3Cpath d='M4 10c4 0 4-4 8-4s4 4 8 4 4-4 8-4' stroke='%235fd4ff' stroke-width='2' fill='none'/%3E%3C/svg%3E";

/**
 * The page hosts show for an address that does not exist (404.html at the root:
 * Cloudflare Pages, Netlify, GitHub Pages). Without it Cloudflare Pages answers
 * every unknown address with the start page and status 200. It can be served at
 * any depth, so its links start at the site's root; it speaks both languages.
 */
function notFoundHtml(): string {
  const root = URL_BASE ? `${URL_BASE}/` : '/';
  const tools = (l: Lang) =>
    (l === 'en'
      ? [['stack.html', 'Stackup'], ['index.html', 'Trace impedance'], ['via.html', 'Via'], ['xtalk.html', 'Crosstalk'], ['channel.html', 'Channel'], ['board.html', 'Layout']]
      : [['stack.html', 'Lagenaufbau'], ['index.html', 'Leiterbahn-Impedanz'], ['via.html', 'Via'], ['xtalk.html', 'Crosstalk'], ['channel.html', 'Kanal'], ['board.html', 'Layout']]
    )
      .map(([f, n]) => `<a href="${root}${pagePath(l, f)}">${n}</a>`)
      .join(' · ');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <title>Page not found | Impedance Studio</title>
    <link rel="icon" href="${FAVICON}" />
    <style>${INFO_CSS.trim()}</style>
  </head>
  <body>
    <header><a class="brand" href="${root}">Impedance Studio</a></header>
    <main>
      <h1>Page not found</h1>
      <p>This address does not exist (any more). The tools: ${tools('en')}</p>
      <div lang="de">
        <h2>Seite nicht gefunden</h2>
        <p>Diese Adresse gibt es nicht (mehr). Die Werkzeuge: ${tools('de')}</p>
      </div>
    </main>
  </body>
</html>
`;
}

// ------------------------------------------------------------------ sitemap, robots, offline
function sitemap(): string {
  const pages = [...TOOL_PAGES.map((p) => p.file), ...INFO_PAGES.map((p) => `${p.name}.html`)];
  const urls = pages.flatMap((f) =>
    LANGS.map(
      (l) =>
        `  <url><loc>${abs(l, f)}</loc>${LANGS.map((x) => `<xhtml:link rel="alternate" hreflang="${x}" href="${abs(x, f)}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${abs('en', f)}"/></url>`,
    ),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

const robots = () => `User-agent: *\nAllow: /\n${URL_BASE ? `Sitemap: ${URL_BASE}/sitemap.xml\n` : ''}`;

/**
 * Keeps the program files on the device: assets come from the cache (their
 * names change with their content), pages from the network first, so a new
 * version arrives on the next visit, with the cached copy as fallback offline.
 */
function serviceWorker(files: string[], pages: string[], version: string): string {
  return `// generated by site/plugin.ts
const CACHE = 'impedance-studio-${version}';
const FILES = ${JSON.stringify(files)};
// pages are kept too, unless the host redirects them (clean URLs): a redirected copy cannot answer a navigation
const PAGES = ${JSON.stringify(pages)};
const keepPage = (c, u) => fetch(u).then((res) => (res.ok && !res.redirected ? c.put(u, res) : undefined)).catch(() => undefined);
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(FILES).then(() => Promise.all(PAGES.map((u) => keepPage(c, u))))).then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('impedance-studio-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(
      fetch(r)
        .then((res) => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(r, copy));
          }
          return res;
        })
        .catch(() => caches.match(r, { ignoreSearch: true, ignoreVary: true }).then((m) => m || Response.error())),
    );
    return;
  }
  // module scripts ask with an Origin header; a Vary: Origin of the server must not hide the cached copy
  e.respondWith(caches.match(r, { ignoreVary: true }).then((m) => m || fetch(r)));
});
`;
}

function listFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  (function walk(d: string) {
    for (const f of readdirSync(d)) {
      const p = resolve(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(root, p).split('\\').join('/'));
    }
  })(root);
  return out;
}

/** page and language of a request path ('/de/via.html', '/', '/microstrip.html') */
function route(path: string): { l: Lang; file: string } | null {
  const m = /^\/(de\/)?([\w-]+\.html)?$/.exec(path.split('?')[0]);
  return m ? { l: m[1] ? 'de' : 'en', file: m[2] ?? 'index.html' } : null;
}

export function sitePlugin(): Plugin {
  let root = process.cwd();
  let publicDir = '';
  return {
    name: 'impedance-site',
    enforce: 'post',
    configResolved(c) {
      root = c.root;
      publicDir = c.publicDir;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const r = route(ctx.path);
        const page = r && TOOL_PAGES.find((p) => p.file === r.file);
        return page ? toolHtml(html, page, r!.l) : html;
      },
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const r = route(req.url ?? '/');
        if (!r) {
          if ((req.url ?? '').split('?')[0] === '/robots.txt') {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            return res.end(robots());
          }
          return next();
        }
        const info = INFO_PAGES.find((p) => `${p.name}.html` === r.file);
        if (info) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.end(infoHtml(info, r.l));
        }
        const page = TOOL_PAGES.find((p) => p.file === r.file);
        // the English pages Vite builds are served by Vite itself
        if (!page || (r.l === 'en' && page.file === page.src)) return next();
        const raw = readFileSync(resolve(root, page.src), 'utf8');
        server
          .transformIndexHtml(req.url ?? '/', raw, req.originalUrl)
          .then((html) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
          })
          .catch(next);
      });
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        for (const p of TOOL_PAGES) {
          const src = bundle[p.src];
          if (!src || src.type !== 'asset') continue;
          const html = String(src.source);
          for (const l of LANGS) {
            if (l === 'en' && p.file === p.src) continue;
            // the German copies lie one folder down
            const h = l === 'de' ? html.replace(/(\s(?:src|href)=")\.\//g, '$1../') : html;
            this.emitFile({ type: 'asset', fileName: dir(l) + p.file, source: toolHtml(h, p, l) });
          }
        }
        for (const p of INFO_PAGES) for (const l of LANGS) this.emitFile({ type: 'asset', fileName: `${dir(l)}${p.name}.html`, source: infoHtml(p, l) });
        if (URL_BASE) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() });
        this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots() });
        this.emitFile({ type: 'asset', fileName: '404.html', source: notFoundHtml() });

        // offline: every program file and the public files; pages are cached as they are visited
        // (not the host's own files such as _headers, which it does not serve, nor the link preview images)
        const files = [...Object.keys(bundle), ...listFiles(publicDir)]
          .filter((f) => !/\.(html|map|xml|txt)$/.test(f) && f !== 'sw.js' && !/(^|\/)_/.test(f) && !/^og-/.test(f))
          .sort();
        const hash = createHash('sha256');
        for (const f of Object.keys(bundle).sort()) {
          const o = bundle[f];
          hash.update(f).update(o.type === 'asset' ? (typeof o.source === 'string' ? o.source : Buffer.from(o.source)) : o.code);
        }
        const pages = Object.keys(bundle).filter((f) => f.endsWith('.html') && f !== '404.html').sort();
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker(files.map((f) => './' + f), pages.map((f) => './' + f), hash.digest('hex').slice(0, 12)) });
      },
    },
  };
}
