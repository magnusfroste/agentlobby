// The front page and examples a new Lobby writes on its own domain.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { seed, pages, STARTER_DIR } = require('../starter');
const { lintSite } = require('../lint');
const { parseFrontmatter, parseBlocks, renderBlocks } = require('../render');

const quiet = () => {};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-starter-'));
const run = (dir, domains, env = {}) => seed({ dir, domains, env, log: quiet });
const files = dir => fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();

test('a Lobby with a domain and a wildcard gets a front page and ten examples', () => {
  const dir = tmp();
  const r = run(dir, ['lobby.example.org', '*.lobby.example.org']);
  assert.strictEqual(r.written.length, 11);
  assert.ok(fs.existsSync(path.join(dir, 'lobby.example.org.md')));
  const examples = files(dir).filter(f => f !== 'lobby.example.org.md');
  assert.strictEqual(examples.length, 10);
  assert.ok(examples.every(f => f.endsWith('.lobby.example.org.md')));
  const landing = fs.readFileSync(path.join(dir, 'lobby.example.org.md'), 'utf8');
  assert.ok(!landing.includes('{{domain}}'), 'the placeholder is filled in');
  assert.match(landing, /https:\/\/lobby\.example\.org\/mcp/);
});

test('without a domain nothing is written, and it seeds once one arrives', () => {
  const dir = tmp();
  assert.strictEqual(run(dir, []).skipped, 'no-domain');
  assert.deepStrictEqual(files(dir), []);
  assert.strictEqual(run(dir, ['lobby.example.org', '*.lobby.example.org']).written.length, 11);
});

test('a deleted example stays deleted', () => {
  const dir = tmp();
  const domains = ['lobby.example.org', '*.lobby.example.org'];
  run(dir, domains);
  fs.unlinkSync(path.join(dir, 'lumen.lobby.example.org.md'));
  assert.strictEqual(run(dir, domains).skipped, 'already');
  assert.ok(!fs.existsSync(path.join(dir, 'lumen.lobby.example.org.md')));
});

test('an existing site is never overwritten', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'lobby.example.org.md'), 'mine');
  const r = run(dir, ['lobby.example.org', '*.lobby.example.org']);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lobby.example.org.md'), 'utf8'), 'mine');
  assert.strictEqual(r.written.length, 10);
});

test('a Lobby that moves to a new domain gets the pages under the new name', () => {
  const dir = tmp();
  run(dir, ['lobby.old.example', '*.lobby.old.example']);
  const r = run(dir, ['lobby.new.example', '*.lobby.new.example']);
  assert.strictEqual(r.written.length, 11);
  assert.ok(fs.existsSync(path.join(dir, 'lobby.new.example.md')));
  assert.ok(fs.existsSync(path.join(dir, 'lobby.old.example.md')), 'nothing is removed');
});

test('without a wildcard only the front page is written, since examples could not be reached', () => {
  const dir = tmp();
  const r = run(dir, ['lobby.example.org']);
  assert.deepStrictEqual(r.written, ['lobby.example.org']);
});

test('LOBBY_STARTER=off writes nothing', () => {
  const dir = tmp();
  assert.strictEqual(run(dir, ['lobby.example.org', '*.lobby.example.org'], { LOBBY_STARTER: 'off' }).skipped, 'off');
  assert.deepStrictEqual(files(dir), []);
});

test('every starter page passes the review an agent gets from check_site', () => {
  for (const p of pages('lobby.example.org', true)) {
    const { warnings } = lintSite(p.content);
    assert.deepStrictEqual(warnings, [], `${p.host}: ${JSON.stringify(warnings, null, 1)}`);
  }
});

test('exactly the ten examples carry the example tag, and the front page lists them', () => {
  const tagged = pages('lobby.example.org', true)
    .filter(p => String(parseFrontmatter(p.content).meta.tags || '').split(',').map(t => t.trim()).includes('example'));
  assert.strictEqual(tagged.length, 10);
  assert.ok(!tagged.some(p => p.host === 'lobby.example.org'));
  assert.match(fs.readFileSync(path.join(STARTER_DIR, 'landing.md'), 'utf8'), /::sites\{[^}]*tag=example/);
});

test('::sites with tag= lists only that group, with descriptions and links on the page\'s own scheme', () => {
  const dir = tmp();
  run(dir, ['lobby.example.org', '*.lobby.example.org']);
  fs.writeFileSync(path.join(dir, 'customer.lobby.example.org.md'), '---\ntitle: A customer\ndescription: Not an example\n---\n# Hi\n');
  const before = process.env.SITES_DIR;
  process.env.SITES_DIR = dir;
  try {
    const html = renderBlocks(parseBlocks('::sites{tag=example}\n::'), { scheme: 'http', port: '8080' });
    assert.strictEqual((html.match(/class="card"/g) || []).length, 10);
    assert.ok(!html.includes('customer.lobby.example.org'));
    assert.match(html, /href="http:\/\/lumen\.lobby\.example\.org:8080\/"/);
    assert.match(html, /class="card-desc"/);
    const all = renderBlocks(parseBlocks('::sites\n::'), {});
    assert.ok(all.includes('https://customer.lobby.example.org/'));
  } finally {
    if (before === undefined) delete process.env.SITES_DIR; else process.env.SITES_DIR = before;
  }
});
