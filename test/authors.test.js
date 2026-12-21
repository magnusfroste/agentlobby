// Who wrote a page: a hotel guest named by the reception, a person in the
// admin, or "token". It is recorded, never enforced.
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let dir;
let mcp;
let store;
const PAGE = n => `---\ntitle: Page ${n}\ndescription: A page with enough of a description to say what it is about here.\n---\n\n::hero\n# Page ${n}\n::\n`;

async function tool(name, args = {}, guest) {
  const headers = { authorization: 'Bearer t', ...(guest !== undefined ? { 'x-hotel-guest': guest } : {}) };
  const res = await new Promise(resolve => {
    const out = {};
    const fake = { writeHead(code) { out.code = code; }, end(b) { out.body = b; resolve(out); } };
    mcp.handle({ headers }, fake, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), { sitesDir: dir, token: 't' });
  });
  const result = JSON.parse(res.body).result;
  return { isError: !!result.isError, data: JSON.parse(result.content[0].text) };
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-authors-'));
  process.env.SITES_DIR = dir;
  process.env.AGENTHOTEL_DOMAINS = '*.lobby.example';
  process.env.LOBBY_CHECK_IMAGES = 'off';
  mcp = require('../mcp');
  store = require('../store');
});

test('each change says who made it, and read_site and list_sites show the last one', async () => {
  const host = 'a.lobby.example';
  await tool('write_site', { host, content: PAGE(1) }, 'davida');
  assert.deepStrictEqual((await tool('read_site', { host })).data.last_change.who, 'davida');
  assert.strictEqual((await tool('read_site', { host })).data.last_change.action, 'create');
  await tool('patch_site', { host, frontmatter: { title: 'Page one' } }, 'Enzo');
  const listed = (await tool('list_sites')).data.sites.find(s => s.host === host);
  assert.strictEqual(listed.last_change.who, 'enzo', 'names are lower-cased');
  assert.strictEqual(listed.last_change.action, 'patch');
  await tool('write_site', { host, content: PAGE(3) });
  assert.strictEqual((await tool('read_site', { host })).data.last_change.who, 'token', 'no guest named: the token');
  await tool('write_site', { host, content: PAGE(4) }, 'two words');
  assert.strictEqual((await tool('read_site', { host })).data.last_change.who, 'token', 'a bad name is not taken');
});

test('versions say who wrote them and who replaced them', async () => {
  const host = 'b.lobby.example';
  await tool('write_site', { host, content: PAGE(1) }, 'davida');
  await tool('write_site', { host, content: PAGE(2) }, 'hane');
  await tool('delete_site', { host }, 'enzo');
  const v = (await tool('list_versions', { host })).data.versions;
  assert.deepStrictEqual(v.map(x => [x.by, x.replaced_by, x.written_by]), [['delete', 'enzo', 'hane'], ['write', 'hane', 'davida']]);
  await tool('restore_site', { host, version: v[0].version }, 'davida');
  const back = (await tool('read_site', { host })).data.last_change;
  assert.deepStrictEqual([back.who, back.action], ['davida', 'restore']);
});

test('nothing is locked: another guest can still change a page', async () => {
  const host = 'c.lobby.example';
  await tool('write_site', { host, content: PAGE(1) }, 'davida');
  const other = await tool('write_site', { host, content: PAGE(2) }, 'hane');
  assert.strictEqual(other.isError, false);
});

test('an old page with no record says nothing, and the log stays short', async () => {
  fs.writeFileSync(path.join(dir, 'old.lobby.example.md'), PAGE(0));
  assert.strictEqual(store.lastChange('old.lobby.example'), null);
  const host = 'd.lobby.example';
  for (let i = 0; i < 420; i++) store.write(host, PAGE(i), undefined, 'write', 'davida');
  assert.ok(store.history(host).length <= 400);
  assert.strictEqual(store.lastChange(host).who, 'davida');
});
