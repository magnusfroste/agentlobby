// Search: what the review tells an agent, and what every page sends a crawler.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { lintSite } = require('../lint');

const FILL = 'Braided in Gothenburg since 1904, our rope is pull-tested to failure in batches, stamped with the batch number and sold by the metre to riggers, sailors, climbers and anyone who needs a line that holds. We keep twelve diameters in stock, cut to length the same day, and ship anywhere in the EU within two working days. Every order comes with the test sheet for its batch, so you know the breaking load of the rope you hold.';
const DESC = 'Braided rope from Gothenburg, pull-tested to failure and sold by the metre.';
const doc = (front, body) => `---\ntitle: Rope that holds\ndescription: ${DESC}\n${front}---\n\n${body}`;
const search = src => lintSite(src).warnings.filter(w => /search|title is|description is/.test(w));

test('a page written for search gets no search advice', () => {
  assert.deepStrictEqual(search(doc('', `::hero\n# Rope that holds\n::\n\n::text\n## Why\n${FILL}\n::`)), []);
});

test('title, description, headline, heading order, thin page and link text are named', () => {
  const long = 'A title that keeps going and going well past where a search result cuts it off';
  assert.match(search(`---\ntitle: ${long}\ndescription: ${DESC}\n---\n\n::hero\n# H\n::\n\n::text\n${FILL}\n::`).join('\n'), /title is \d+ characters/);
  assert.match(search(`---\ntitle: T\ndescription: Short.\n---\n\n::hero\n# H\n::\n\n::text\n${FILL}\n::`).join('\n'), /description is 6 characters; search results show about 150/);
  assert.match(search(doc('', `::hero\n## No h1 here\n::\n\n::text\n${FILL}\n::`)).join('\n'), /no # headline/);
  assert.match(search(doc('', `::hero\n# One\n::\n\n::text\n# Two\n${FILL}\n::`)).join('\n'), /2 # headlines/);
  assert.match(search(doc('', `::hero\n# One\n::\n\n::text\n#### Deep\n${FILL}\n::`)).join('\n'), /jumps from h1 to h4/);
  assert.match(search(doc('', '::hero\n# One\n::')).join('\n'), /only about \d+ words/);
  assert.match(search(doc('', `::hero\n# One\n[click here](#x)\n::\n\n::text{id=x}\n${FILL}\n::`)).join('\n'), /link text "click here"/);
});

test('a Swedish page without lang: sv is told to say so', () => {
  const sv = 'Vi bakar på natten så att du kan köpa bröd på morgonen, och det är inte svårt att hitta hit. Det som tar tid är degen, som får jäsa i tre dagar innan den går in i ugnen. Vi använder bara mjöl, vatten och salt, och levainen är från 1997. '.repeat(2);
  assert.match(search(doc('', `::hero\n# Surdeg\n::\n\n::text\n${sv}\n::`)).join('\n'), /looks Swedish but has no lang:/);
  assert.deepStrictEqual(search(doc('lang: sv\n', `::hero\n# Surdeg\n::\n\n::text\n${sv}\n::`)), []);
});

// The rest runs a real server with a few sites.
const PORT = 20000 + Math.floor(Math.random() * 1000);
let dir;
let child;

function get(pathname, headers = {}, host = 'rope.example') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, headers: { Host: host, ...headers } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}
const text = r => r.raw.toString('utf8');

async function mcp(name, args) {
  const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
    method: 'POST',
    headers: { Host: 'rope.example', Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  });
  return JSON.parse((await r.json()).result.content[0].text);
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-seo-'));
  fs.writeFileSync(path.join(dir, 'rope.example.md'), doc('theme: swiss\norganization: Rope AB\n',
    `::hero{image="https://img.example/hero.jpg" imageAlt="Coiled rope"}\n# Rope that holds\n::\n\n::gallery\n- image: https://img.example/2.jpg\n  alt: More rope\n::\n\n::text\n${FILL}\n::`));
  fs.writeFileSync(path.join(dir, 'plain.example.md'), doc('image: https://img.example/share.png\nicon: https://img.example/icon.png\n', `::hero\n# Plain\n::\n\n::text\n${FILL}\n::`));
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SITES_DIR: dir, CANONICAL_SCHEME: 'https', LOBBY_API_TOKEN: 't', LOBBY_CHECK_IMAGES: 'off', LOBBY_STARTER: 'off' },
    stdio: 'ignore'
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/healthz`); return; } catch (_) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
});
after(() => child && child.kill());

test('the page is compressed when the crawler asks, and says it varies on that', async () => {
  const br = await get('/', { 'Accept-Encoding': 'gzip, br' });
  assert.strictEqual(br.headers['content-encoding'], 'br');
  assert.match(zlib.brotliDecompressSync(br.raw).toString(), /Rope that holds/);
  assert.match(br.headers.vary, /Accept-Encoding/);
  assert.match(br.headers.vary, /Accept\b/);
  const gz = await get('/', { 'Accept-Encoding': 'gzip' });
  assert.strictEqual(gz.headers['content-encoding'], 'gzip');
  assert.match(zlib.gunzipSync(gz.raw).toString(), /Rope that holds/);
  assert.strictEqual((await get('/')).headers['content-encoding'], undefined);
});

test('an unchanged page costs a 304', async () => {
  const first = await get('/');
  assert.match(first.headers.etag, /^"[0-9a-f]{16}"$/);
  assert.ok(first.headers['last-modified']);
  const again = await get('/', { 'If-None-Match': first.headers.etag });
  assert.strictEqual(again.status, 304);
  assert.strictEqual(again.raw.length, 0);
  assert.strictEqual((await get('/', { 'If-None-Match': '"other"' })).status, 200);
});

test('without image: the first picture is the share image, and it is fetched first', async () => {
  const html = text(await get('/'));
  assert.match(html, /<meta property="og:image" content="https:\/\/img\.example\/hero\.jpg">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<meta property="og:site_name" content="Rope AB">/);
  assert.match(html, /<img[^>]*hero\.jpg"[^>]*fetchpriority="high">/);
  assert.match(html, /<img[^>]*2\.jpg"[^>]*loading="lazy">/, 'the rest stay lazy');
  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1]);
  const page = ld['@graph'].find(n => n['@type'] === 'WebPage');
  assert.strictEqual(page.primaryImageOfPage, 'https://img.example/hero.jpg');
  assert.match(page.dateModified, /^\d{4}-\d\d-\d\dT/);
});

test('a drawn icon and theme colours, or the page\'s own icon', async () => {
  const html = text(await get('/'));
  assert.match(html, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)"/);
  const svg = await get('/favicon.svg');
  assert.strictEqual(svg.headers['content-type'], 'image/svg+xml');
  assert.match(text(svg), /<svg[^>]*>.*>R<\/text><\/svg>$/, 'the initial of Rope AB');
  const ico = await get('/favicon.ico');
  assert.strictEqual(ico.status, 301);
  assert.strictEqual(ico.headers.location, 'favicon.svg');
  const own = text(await get('/', {}, 'plain.example'));
  assert.match(own, /<link rel="icon" href="https:\/\/img\.example\/icon\.png">/);
  assert.match(own, /og:image" content="https:\/\/img\.example\/share\.png"/);
});

test('a title or description another site already has is named on save and check', async () => {
  const content = doc('', `::hero\n# Again\n::\n\n::text\n${FILL}\n::`);
  const saved = await mcp('write_site', { host: 'copy.example', content });
  assert.ok(saved.warnings.some(w => /search: (rope|plain)\.example has the same title/.test(w)), saved.warnings.join('\n'));
  assert.ok(saved.warnings.some(w => /has the same description/.test(w)));
  const own = await mcp('check_site', { host: 'rope.example', content: fs.readFileSync(path.join(dir, 'rope.example.md'), 'utf8') });
  assert.ok(!own.warnings.some(w => /rope\.example has the same/.test(w)), 'a page is not compared with itself');
});
