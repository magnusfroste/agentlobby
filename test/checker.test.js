// What the review tells an agent that it cannot see for itself: quoted values,
// faint accents, missing pictures, and what only a real source can confirm.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { parseItems, renderBlocks, parseBlocks } = require('../render');
const { lintSite } = require('../lint');
const { imageWarnings, imageUrls } = require('../images');

const FILL = 'Braided in Gothenburg since 1904, our rope is pull-tested to failure in batches, stamped with the batch number and sold by the metre to riggers, sailors, climbers and anyone who needs a line that holds. We keep twelve diameters in stock, cut to length the same day, and ship anywhere in the EU within two working days. Every order comes with the test sheet for its batch, so you know the breaking load of the rope you hold, not of rope in general. Ask us about splicing, whipping and custom colours.';
const page = (front, body) => `---\ntitle: T\ndescription: A page long enough to say what it offers in a search result.\n${front}---\n\n::hero\n# Hi\n::\n\n::text\n${FILL}\n::\n\n${body}`;

test('a quoted list value means the words inside', () => {
  const items = parseItems([
    '- title: "Step one"',
    '  body: "`describe_format` lists every block"',
    "- title: 'single'",
    '  body: "Hi," she said, "bye"',
    "- title: 'it''s'",
    '  body: "an \\"escaped\\" quote"'
  ].join('\n'));
  assert.strictEqual(items[0].title, 'Step one');
  assert.strictEqual(items[0].body, '`describe_format` lists every block');
  assert.strictEqual(items[1].title, 'single');
  assert.strictEqual(items[1].body, '"Hi," she said, "bye"', 'not wrapped whole, so kept');
  assert.strictEqual(items[2].title, "it's");
  assert.strictEqual(items[2].body, 'an "escaped" quote');
  const html = renderBlocks(parseBlocks('::steps\n- title: "A"\n  body: "`x` y"\n::'));
  assert.ok(!html.includes('&quot;'), html);
});

test('a faint accent is named with its contrast and the theme\'s backgrounds', () => {
  const w = lintSite(page('theme: midnight\naccent: "#1a1f2e"\n', '')).warnings.join('\n');
  assert.match(w, /accent #1a1f2e has contrast 1\.\d\d:1 on the background/);
  const light = lintSite(page('theme: default\naccent: "#fde047"\n', '')).warnings.join('\n');
  assert.match(light, /on the light background \(#ffffff\)/);
  assert.ok(!/dark background/.test(light), 'yellow is fine on the dark one');
  assert.deepStrictEqual(lintSite(page('theme: default\naccent: "#c2410c"\n', '')).warnings, []);
});

test('contact details and quoted people come back to be confirmed, not as warnings', () => {
  const r = lintSite(page('', [
    '::cta\n[Mail](mailto:hi@acme.example){.primary} [Call](tel:+46701740605){.ghost}\n::',
    '::quote{by="Ann Berg" role="CEO, Acme"}\nGood.\n::',
    '::testimonials\n- quote: Fine.\n  by: Bo\n::'
  ].join('\n\n')));
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.verify.contacts, ['mailto:hi@acme.example', 'tel:+46701740605']);
  assert.deepStrictEqual(r.verify.quoted, ['Ann Berg (CEO, Acme)', 'Bo']);
});

// A tiny picture host: one that works, one gone, one that is a web page, and
// one that refuses HEAD like some CDNs do.
let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/ok.jpg') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(req.method === 'HEAD' ? undefined : 'x'); }
    if (req.url === '/page') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>'); }
    if (req.url === '/nohead.png') {
      if (req.method === 'HEAD') { res.writeHead(405); return res.end(); }
      res.writeHead(206, { 'Content-Type': 'image/png' }); return res.end('x');
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('every picture on a page is found, once', () => {
  const urls = imageUrls(page(`image: ${'https://a.example/og.png'}\n`, [
    '::two-column{image="https://a.example/1.jpg" imageAlt="x"}\nText\n::',
    '::gallery\n- image: https://a.example/2.jpg\n  alt: y\n- image: https://a.example/1.jpg\n  alt: again\n::',
    '![inline](https://a.example/3.jpg)'
  ].join('\n\n')));
  assert.deepStrictEqual(urls, ['https://a.example/og.png', 'https://a.example/1.jpg', 'https://a.example/2.jpg', 'https://a.example/3.jpg']);
});

test('a picture that is gone or is not a picture is a warning; HEAD refusals are retried', async () => {
  const w = await imageWarnings(page('', [
    `::gallery\n- image: ${base}/ok.jpg\n  alt: a\n- image: ${base}/gone.jpg\n  alt: b\n- image: ${base}/page\n  alt: c\n- image: ${base}/nohead.png\n  alt: d\n::`
  ].join('')));
  assert.strictEqual(w.length, 2, w.join('\n'));
  assert.match(w[0], /gone\.jpg answered 404/);
  assert.match(w[1], /\/page is text\/html, not a picture/);
});

test('when no picture can be reached at all, one line blames the server, not the page', async () => {
  const w = await imageWarnings(page('', '::gallery\n- image: http://127.0.0.1:1/a.jpg\n  alt: a\n- image: http://127.0.0.1:1/b.jpg\n  alt: b\n::'));
  assert.deepStrictEqual(w, ['images: none of the 2 pictures could be reached from this server, so they were not checked.']);
});

test('LOBBY_CHECK_IMAGES=off checks nothing', async () => {
  process.env.LOBBY_CHECK_IMAGES = 'off';
  try {
    assert.deepStrictEqual(await imageWarnings(page('', `::gallery\n- image: ${base}/gone.jpg\n  alt: b\n::`)), []);
  } finally {
    delete process.env.LOBBY_CHECK_IMAGES;
  }
});
