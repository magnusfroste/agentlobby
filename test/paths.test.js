// Sites one label below the Lobby's own name, served at a path on it when no
// wildcard routes their own hostname. Two real servers: one without the
// wildcard, one with it.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const OWN = 'lobby.test';
const servers = [];

function start(domains) {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-paths-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), SITES_DIR: dir, CANONICAL_SCHEME: 'https', AGENTHOTEL_DOMAINS: domains },
    stdio: 'ignore'
  });
  const s = { port, dir, child };
  servers.push(s);
  return s;
}

async function ready(s) {
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${s.port}/healthz`); return; } catch (_) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
}

function get(s, pathname, host = OWN) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: pathname, headers: { Host: host } }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

let plain;
let wild;
before(async () => {
  plain = start(OWN);
  wild = start(`${OWN},*.${OWN}`);
  await Promise.all([ready(plain), ready(wild)]);
});
after(() => servers.forEach(s => s.child.kill()));

test('without a wildcard an example answers at a path on the Lobby\'s name', async () => {
  const r = await get(plain, '/lumen/');
  assert.strictEqual(r.status, 200);
  assert.match(r.body, /Lumen Week/);
  assert.match(r.body, /<link rel="canonical" href="https:\/\/lobby\.test\/lumen\/">/);
  assert.match(r.body, /href="site\.md"/, 'the markdown link resolves below the page');
});

test('the path without its slash redirects to the one with it', async () => {
  const r = await get(plain, '/lumen');
  assert.strictEqual(r.status, 301);
  assert.strictEqual(r.headers.location, '/lumen/');
});

test('the source and llms.txt are there too, robots.txt is not', async () => {
  const md = await get(plain, '/lumen/site.md');
  assert.strictEqual(md.status, 200);
  assert.match(md.headers['content-type'], /markdown/);
  assert.strictEqual(md.headers.link, '<https://lobby.test/lumen/>; rel="canonical"');
  const llms = await get(plain, '/lumen/llms.txt');
  assert.match(llms.body, /https:\/\/lobby\.test\/lumen\/site\.md/);
  assert.strictEqual((await get(plain, '/lumen/robots.txt')).status, 404);
  assert.strictEqual((await get(plain, '/lumen/other')).status, 404);
});

test('an unknown path is still a 404, and the front page still answers', async () => {
  assert.strictEqual((await get(plain, '/nobody/')).status, 404);
  const front = await get(plain, '/');
  assert.strictEqual(front.status, 200);
  assert.match(front.body, /href="https:\/\/lobby\.test\/lumen\/"/, 'the directory links the path');
});

test('the sitemap of the Lobby\'s name lists the sites at paths', async () => {
  const r = await get(plain, '/sitemap.xml');
  assert.match(r.body, /<loc>https:\/\/lobby\.test\/lumen\/<\/loc>/);
});

test('with the wildcard routed the hostname is the address and the path redirects to it', async () => {
  const r = await get(wild, '/lumen/');
  assert.strictEqual(r.status, 301);
  assert.strictEqual(r.headers.location, 'https://lumen.lobby.test/');
  const site = await get(wild, '/', 'lumen.lobby.test');
  assert.strictEqual(site.status, 200);
  const front = await get(wild, '/');
  assert.match(front.body, /href="https:\/\/lumen\.lobby\.test\/"/);
  assert.ok(!(await get(wild, '/sitemap.xml')).body.includes('/lumen/'));
});
