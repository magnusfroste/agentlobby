// Tools for an agent that runs thousands of pages: paging, copies, one change
// on many pages, and undo.
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let dir;
let mcp;
const FILL = 'Braided in Gothenburg since 1904, our rope is pull-tested to failure in batches, stamped with the batch number and sold by the metre to riggers, sailors, climbers and anyone who needs a line that holds. We keep twelve diameters in stock, cut to length the same day, and ship anywhere in the EU within two working days. Every order comes with the test sheet for its batch, so you know the breaking load.';
const page = (n, tags = 'campaign') => `---\ntitle: Page number ${n}\ndescription: Landing page number ${n}, one of many, each with its own words for search.\ntags: ${tags}\nfooter: "© 2026 Old Name"\n---\n\n::hero\n# Page ${n}\n::\n\n::text\n${FILL}\n::\n`;

async function tool(name, args = {}) {
  const res = await new Promise(resolve => {
    const out = { statusCode: 0, body: '' };
    const fake = { writeHead(code) { out.statusCode = code; }, end(b) { out.body = b; resolve(out); } };
    mcp.handle({ headers: { authorization: 'Bearer t' } }, fake, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), { sitesDir: dir, token: 't' });
  });
  const result = JSON.parse(res.body).result;
  return { isError: !!result.isError, data: JSON.parse(result.content[0].text) };
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-scale-'));
  process.env.SITES_DIR = dir;
  process.env.AGENTHOTEL_DOMAINS = '*.lobby.example';
  process.env.LOBBY_CHECK_IMAGES = 'off';
  for (let i = 1; i <= 25; i++) fs.writeFileSync(path.join(dir, `p${String(i).padStart(2, '0')}.lobby.example.md`), page(i, i <= 5 ? 'campaign, spring' : 'other'));
  mcp = require('../mcp');
});

test('list_sites comes in pages, with the total and where to go on', async () => {
  const first = (await tool('list_sites', { limit: 10 })).data;
  assert.strictEqual(first.total, 25);
  assert.strictEqual(first.sites.length, 10);
  assert.strictEqual(first.next_offset, 10);
  const last = (await tool('list_sites', { limit: 10, offset: 20 })).data;
  assert.strictEqual(last.sites.length, 5);
  assert.strictEqual(last.next_offset, null);
  const found = (await tool('list_sites', { query: 'p07 number' })).data;
  assert.deepStrictEqual(found.sites.map(s => s.host), ['p07.lobby.example']);
  assert.strictEqual((await tool('list_sites', { tag: 'spring', limit: 2 })).data.total, 5);
});

test('copy_site starts a page from another, and will not replace one', async () => {
  const c = (await tool('copy_site', { from: 'p01.lobby.example', to: 'new.lobby.example', frontmatter: { title: 'A new page', description: 'Started from page one and then given words of its own for search.', tags: 'copy' } })).data;
  assert.strictEqual(c.created, true);
  assert.match(c.note, /^Copied from p01\.lobby\.example\./);
  const now = (await tool('read_site', { host: 'new.lobby.example' })).data.content;
  assert.match(now, /title: A new page/);
  assert.match(now, /# Page 1/);
  const again = await tool('copy_site', { from: 'p01.lobby.example', to: 'new.lobby.example' });
  assert.ok(again.isError);
  assert.match(again.data.error, /exists already/);
});

test('patch_sites makes one change on every page with a tag, after a dry run', async () => {
  const dry = (await tool('patch_sites', { tag: 'spring', old: '© 2026 Old Name', new: '© 2026 New Name', dry_run: true })).data;
  assert.strictEqual(dry.changed.length, 5);
  assert.match(dry.note, /^Would change 5 of 5/);
  assert.match(fs.readFileSync(path.join(dir, 'p01.lobby.example.md'), 'utf8'), /Old Name/, 'a dry run saves nothing');

  fs.writeFileSync(path.join(dir, 'p05.lobby.example.md'), page(5, 'campaign, spring').replace('© 2026 Old Name', '© 2026 Someone else'));
  const run = (await tool('patch_sites', { tag: 'spring', old: '© 2026 Old Name', new: '© 2026 New Name' })).data;
  assert.strictEqual(run.changed.length, 4);
  assert.deepStrictEqual(run.skipped.map(s => s.host), ['p05.lobby.example']);
  assert.match(run.skipped[0].reason, /old was not found/);
  assert.match(fs.readFileSync(path.join(dir, 'p02.lobby.example.md'), 'utf8'), /New Name/);
  assert.match(fs.readFileSync(path.join(dir, 'p06.lobby.example.md'), 'utf8'), /Old Name/, 'other tags untouched');

  const keys = (await tool('patch_sites', { tag: 'spring', frontmatter: { theme: 'warm' } })).data;
  assert.strictEqual(keys.changed.length, 5);
});

test('every write keeps the version before it, and restore_site puts one back', async () => {
  const host = 'p03.lobby.example';
  const before = (await tool('read_site', { host })).data;
  await tool('write_site', { host, content: page(3).replace('# Page 3', '# Rewritten') });
  const v = (await tool('list_versions', { host })).data.versions;
  assert.ok(v.length >= 1);
  assert.strictEqual(v[0].by, 'write');
  assert.ok(v.some(x => x.by === 'patch'), 'the bulk patch kept one too');
  const r = (await tool('restore_site', { host, version: v[0].version })).data;
  assert.match(r.note, /^Restored version/);
  assert.strictEqual((await tool('read_site', { host })).data.content, before.content);
  assert.strictEqual((await tool('list_versions', { host })).data.versions[0].by, 'restore', 'the restore is undoable too');
});

test('a deleted site can be brought back', async () => {
  const host = 'p10.lobby.example';
  const was = (await tool('read_site', { host })).data.content;
  await tool('delete_site', { host });
  assert.ok((await tool('read_site', { host })).isError);
  const v = (await tool('list_versions', { host })).data.versions;
  assert.strictEqual(v[0].by, 'delete');
  await tool('restore_site', { host, version: v[0].version });
  assert.strictEqual((await tool('read_site', { host })).data.content, was);
  assert.match((await tool('restore_site', { host, version: 'nope' })).data.error, /No kept version/);
});

test('only the newest versions are kept, and the folder is not a site', async () => {
  const host = 'p20.lobby.example';
  for (let i = 0; i < 24; i++) await tool('write_site', { host, content: page(20).replace('# Page 20', `# Take ${i}`) });
  assert.strictEqual((await tool('list_versions', { host })).data.versions.length, 20);
  assert.ok(!(await tool('list_sites', { limit: 500 })).data.sites.some(s => s.host.startsWith('.')));
});
