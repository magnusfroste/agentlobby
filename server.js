// A hotel for landing pages: one process, many domains.
//
// The request's Host decides which markdown file is the site, exactly the way
// AgentHotel's Caddy picks a guest by hostname. There is no database — a site
// is a file, so publishing is writing one, and backing up is copying a folder.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter, parseBlocks, parseItems, renderBlocks, escapeHtml } = require('./render');
const aeo = require('./aeo');
const styles = require('./styles');
const { siteCss } = require('./themes');
const mcp = require('./mcp');
const admin = require('./admin');
const store = require('./store');

const SITES_DIR = process.env.SITES_DIR || path.join(__dirname, 'sites');
const PORT = parseInt(process.env.PORT) || 8080;
// Unknown hostnames answer 404. A catch-all is available by naming a file in
// DEFAULT_SITE, but it is not the default behaviour: with a wildcard route
// every possible subdomain reaches this process, so falling back silently
// means a typo in a link always renders a page and never a mistake.
const DEFAULT_SITE = process.env.DEFAULT_SITE || '';
// Writing a site publishes it, so the MCP endpoint stays closed until an
// operator sets a token. Absent one there is nothing to guess at.
const API_TOKEN = process.env.LOBBY_API_TOKEN || '';

// A fresh deploy gets a front page and ten example sites under its own domain,
// once per domain, never over an existing file (starter.js says why).
function ensureSitesDir() {
  if (!fs.existsSync(SITES_DIR)) fs.mkdirSync(SITES_DIR, { recursive: true });
  try {
    require('./starter').seed({ dir: SITES_DIR });
  } catch (err) {
    console.error(`[starter] ${err.message}`);
  }
}

// A hostname reaches the filesystem, so it is treated as hostile: lowercased,
// port stripped, and restricted to what a domain may actually contain. Without
// this a Host header of "../../etc/passwd" is a file read.
function siteNameFor(host) {
  const bare = String(host || '').toLowerCase().split(':')[0].replace(/\.$/, '');
  if (!/^[a-z0-9.-]+$/.test(bare) || bare.includes('..')) return null;
  return bare;
}

function findSiteFile(host) {
  const name = siteNameFor(host);
  const candidates = [];
  if (name) {
    candidates.push(`${name}.md`);
    // www.example.com falls back to example.com, so one file serves both.
    if (name.startsWith('www.')) candidates.push(`${name.slice(4)}.md`);
  }
  if (DEFAULT_SITE) candidates.push(`${DEFAULT_SITE}.md`);
  for (const c of candidates) {
    const p = path.join(SITES_DIR, c);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

// Which scheme belongs in a canonical URL.
//
// The forwarded header is the right answer when there is one, but behind a
// Cloudflare tunnel there often is not: TLS terminates at the edge, cloudflared
// speaks plain HTTP to Caddy, and Caddy forwards the scheme it actually saw.
// The page then advertised http:// to every crawler — invisible in a browser,
// because Cloudflare rewrites href attributes to https and leaves meta content
// alone, so the canonical link looked right while og:url did not.
//
// So a request for a real hostname is assumed to be https, which is true of
// every site this serves; only localhost and bare IPs fall back to http.
// CANONICAL_SCHEME overrides both for anyone running it plainly.
function scheme(req) {
  const forced = (process.env.CANONICAL_SCHEME || '').trim();
  if (forced) return forced;
  const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (fwd) return fwd;
  if (req.socket.encrypted) return 'https';
  const host = String(req.headers.host || '').split(':')[0];
  const local = host === 'localhost' || host === '127.0.0.1' || /^\d+(\.\d+){3}$/.test(host) || !host.includes('.');
  return local ? 'http' : 'https';
}

function page(meta, bodyHtml, siteName, opts = {}) {
  const title = meta.title || siteName;
  const desc = meta.description || '';
  // The canonical URL settles which address is the page. Without it a site
  // reachable as both example.com and www.example.com looks like two pages
  // with the same words, which is the one SEO mistake this format could
  // otherwise not make.
  const canonical = opts.canonical || '';
  const image = meta.image || '';
  const noindex = String(meta.noindex || '').toLowerCase() === 'true' || opts.noindex;
  return `<!doctype html>
<html lang="${escapeHtml(meta.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${desc ? `<meta name="description" content="${escapeHtml(desc)}">` : ''}
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ''}
${opts.markdown ? '<link rel="alternate" type="text/markdown" href="site.md">' : ''}
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
${desc ? `<meta property="og:description" content="${escapeHtml(desc)}">` : ''}
${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : ''}
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
${opts.jsonLd || ''}
<style>${styles}</style>
<style>${siteCss(meta)}</style>
</head>
<body>
<main>
${bodyHtml}
</main>
${meta.footer ? `<footer>${escapeHtml(meta.footer)}</footer>` : ''}
</body>
</html>`;
}

// A missing site is a real 404, and the page says which hostname was asked
// for — the useful fact when a link is wrong. An admin who is signed in gets
// the one thing they would otherwise go looking for: a link that creates it.
function notFound(req, res) {
  const host = siteNameFor(req.headers.host) || '';
  const canCreate = host && admin.enabled() && admin.isLoggedIn(req);
  const body = `<section class="block hero">
    <p class="eyebrow">404</p>
    <h1>No site lives here.</h1>
    <h2>Nothing is published for <code>${escapeHtml(host || 'this hostname')}</code>.</h2>
    ${canCreate ? `<p class="actions"><a class="btn btn-primary" href="/admin/edit?host=${encodeURIComponent(host)}&new=1">Create this site</a></p>` : ''}
  </section>`;
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page({ title: `No site for ${host}` }, body, host, { noindex: true }));
}

// The sites served at paths on the Lobby's own name, for its sitemap: they
// have no hostname of their own to carry one.
function pathSites(base) {
  return store.list()
    .filter(s => store.address(s.host).path)
    .map(s => `  <url><loc>${base}/${store.pathSlug(s.host)}/</loc><lastmod>${s.updated.slice(0, 10)}</lastmod></url>\n`)
    .join('');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  // The human half of the same job. Agents write over /mcp, people click here,
  // and both go through the same store so neither has a private copy.
  if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2_000_000) req.destroy(); });
    req.on('end', () => admin.handle(req, res, url, body));
    return;
  }

  // An agent operates the hotel here. It is host-independent on purpose: the
  // endpoint manages every site, so which hostname the request arrived on is
  // irrelevant.
  if (url.pathname === '/mcp') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      return res.end(JSON.stringify({ error: 'POST a JSON-RPC request' }));
    }
    let body = '';
    req.on('data', c => {
      body += c;
      // A CMS write is small. Anything enormous is a mistake or an attack.
      if (body.length > 2_000_000) { req.destroy(); }
    });
    req.on('end', () => mcp.handle(req, res, body, { sitesDir: SITES_DIR, token: API_TOKEN }));
    return;
  }

  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok\n');
  }

  // A site one label below the Lobby's own name is also served at a path on
  // it: lobby.example.com/lumen/ is lumen.lobby.example.com.md. That gives
  // every such site an address without a wildcard route. When the wildcard is
  // routed the site's own hostname is the one address, so the path redirects.
  let pathname = url.pathname;
  let file = null;
  let base = '';
  const own = store.lobbyDomain();
  const asked = siteNameFor(req.headers.host);
  const atPath = own && asked === own ? /^\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(\/.*)?$/.exec(pathname) : null;
  if (atPath) {
    const siteHost = `${atPath[1]}.${own}`;
    const candidate = path.join(SITES_DIR, `${siteHost}.md`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      if (store.isRouted(siteHost)) {
        res.writeHead(301, { Location: `${scheme(req)}://${siteHost}${atPath[2] || '/'}${url.search}` });
        return res.end();
      }
      // One address per page: /lumen and /lumen/ would otherwise be two, and
      // only the one with the slash resolves the page's relative links.
      if (!atPath[2]) {
        res.writeHead(301, { Location: `/${atPath[1]}/${url.search}` });
        return res.end();
      }
      // robots.txt and sitemap.xml belong to the hostname, not to a page on it.
      if (atPath[2] === '/robots.txt' || atPath[2] === '/sitemap.xml') return notFound(req, res);
      file = candidate;
      pathname = atPath[2];
      base = `${scheme(req)}://${own}/${atPath[1]}`;
    }
  }
  if (!file) {
    file = findSiteFile(req.headers.host);
    if (!file) return notFound(req, res);
    base = `${scheme(req)}://${path.basename(file, '.md')}`;
  }
  const host = path.basename(file, '.md');

  if (pathname === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(`User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${base}/sitemap.xml\n`);
  }

  // One host, one page — so the sitemap is short. It exists anyway, because a
  // crawler that finds one tells the next.
  if (pathname === '/sitemap.xml') {
    let lastmod = '';
    try { lastmod = fs.statSync(file).mtime.toISOString().slice(0, 10); } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    return res.end(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>
${host === own ? pathSites(base) : ''}</urlset>
`);
  }

  // The markdown is a second rendering of the same page, so it names the HTML
  // as canonical — a search engine that finds both counts one page, not two.
  const sourceHeaders = {
    'Content-Type': 'text/markdown; charset=utf-8',
    Link: `<${base}/>; rel="canonical"`
  };

  // Serving the source verbatim is the point of the format, not a debug hatch:
  // an agent or an LLM reads the same text a human edits.
  if (pathname === '/site.md') {
    res.writeHead(200, sourceHeaders);
    return res.end(fs.readFileSync(file));
  }

  // Where an agent looks first for the version of a site meant for it.
  if (pathname === '/llms.txt') {
    const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(aeo.llmsTxt({ meta, base, siteName: host }));
  }

  // A site is one page. Serving it at every path produced an unlimited supply
  // of URLs that all answered 200 with the same words — duplicate content by
  // construction, and no way for anything to be genuinely missing.
  if (pathname !== '/') return notFound(req, res);

  // An agent that asks for markdown gets the source at the page's own address.
  // Vary tells a cache in front that the same URL has two answers.
  if (aeo.wantsMarkdown(req.headers.accept)) {
    res.writeHead(200, { ...sourceHeaders, Vary: 'Accept', 'Cache-Control': 'no-cache' });
    return res.end(fs.readFileSync(file));
  }

  try {
    const src = fs.readFileSync(file, 'utf8');
    const { meta, body } = parseFrontmatter(src);
    const isAdmin = admin.enabled() && admin.isLoggedIn(req);
    const blocks = parseBlocks(body);
    const port = String(req.headers.host || '').split(':')[1] || '';
    const html = renderBlocks(blocks, { isAdmin, scheme: scheme(req), port });
    const editable = isAdmin
      ? `<a href="/admin/edit?host=${encodeURIComponent(path.basename(file, '.md'))}" style="position:fixed;right:1rem;bottom:1rem;z-index:9;background:#111;color:#fff;padding:.55rem 1rem;border-radius:999px;text-decoration:none;font:600 14px/1 ui-sans-serif,system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3)">Edit this page</a>`
      : '';
    const requested = siteNameFor(req.headers.host);
    const canonical = requested ? `${base}/` : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept' });
    res.end(page(meta, html + editable, host, {
      canonical,
      markdown: true,
      jsonLd: aeo.jsonLd({ meta, canonical, siteName: host, faqs: aeo.faqPairs(blocks, parseItems) })
    }));
  } catch (err) {
    console.error(`[render] ${file}: ${err.message}`);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Could not render this site\n');
  }
});

ensureSitesDir();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`markdown-hotel listening on ${PORT}, sites in ${SITES_DIR}`);
});
