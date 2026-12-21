// Sites are files. This is the whole storage layer.
//
// A database would buy transactions, indexes and concurrent writes. A web
// hotel with a hundred landing pages needs none of those, and paying for them
// costs the thing that makes the format worth using: the source you edit with
// any tool, version with git, back up with cp, and hand to a language model
// verbatim.
//
// The one real risk files have is two writers clobbering each other, and that
// is solved here rather than by moving to a database: writes are atomic, and a
// caller may pass the version it read to be told when it has gone stale.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sitesDir() {
  return process.env.SITES_DIR || path.join(__dirname, 'sites');
}

// A hostname becomes a filename, so it is validated rather than trusted.
function safeHost(host) {
  const bare = String(host || '').toLowerCase().trim().replace(/\.$/, '');
  if (!bare || bare.length > 253) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(bare)) return null;
  if (bare.includes('..')) return null;
  return bare;
}

function fileFor(host) {
  return path.join(sitesDir(), `${host}.md`);
}

// Every write and delete keeps what was there before, so an agent that
// overwrites the wrong page, or a bulk edit that goes wrong on page 2,000, can
// be undone. The copies are files too: .versions/<host>/<time>-<version>.md,
// the newest KEEP per site.
const KEEP = Number(process.env.LOBBY_KEEP_VERSIONS) || 20;

function versionsDir(host) {
  return path.join(sitesDir(), '.versions', host);
}

// Who did it. A guest of an AgentHotel is named by the reception in
// X-Hotel-Guest; a person in /admin is "admin"; anything else that holds the
// token is "token". It records, it does not lock: one agent may run the whole
// lobby, and anyone with the token can still change any page.
const WHO = /^[a-z0-9][a-z0-9._-]{0,62}$/;
function whoOf(name) {
  const n = String(name || '').trim().toLowerCase();
  return WHO.test(n) ? n : 'token';
}

// One line per change of a site, in .versions/<host>/log.jsonl: when, what,
// who, and the version it left. The newest LOG_LINES are kept.
const LOG_LINES = 200;
function logChange(host, action, who, version) {
  const dir = versionsDir(host);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'log.jsonl');
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), action, who: whoOf(who), version: version || null }) + '\n');
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  if (lines.length > LOG_LINES * 2) fs.writeFileSync(file, lines.slice(-LOG_LINES).join('\n') + '\n');
}

function history(host) {
  const safe = safeHost(host);
  if (!safe) return [];
  const file = path.join(versionsDir(safe), 'log.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}

// The last change to a page that is there now: { who, at, action }, or null
// for a page written before authors were kept.
function lastChange(host) {
  const h = history(host);
  const last = h[h.length - 1];
  return last && last.action !== 'delete' ? { who: last.who, at: last.at, action: last.action } : null;
}

function keep(host, content, reason, who) {
  const dir = versionsDir(host);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(dir, `${stamp}-${versionOf(content)}-${reason}-${whoOf(who)}.md`), content);
  const all = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) fs.unlinkSync(path.join(dir, old));
}

// Newest first: when it was replaced, the version it had, why it was kept.
function versions(host) {
  const safe = safeHost(host);
  if (!safe) throw new Error('Invalid host');
  const dir = versionsDir(safe);
  if (!fs.existsSync(dir)) return [];
  const log = history(safe);
  // Who wrote a version: the newest change that left it.
  const writer = v => { for (let i = log.length - 1; i >= 0; i--) if (log[i].version === v && log[i].action !== 'delete') return log[i].who; return null; };
  return fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort().reverse().map(f => {
    const m = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-([0-9a-f]{12})-([a-z]+)(?:-([a-z0-9._-]+))?\.md$/.exec(f);
    if (!m) return null;
    const content = fs.readFileSync(path.join(dir, f), 'utf8');
    const iso = m[1].replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/, 'T$1:$2:$3.$4Z');
    return { version: m[2], replaced: iso, by: m[3], replaced_by: m[4] || null, written_by: writer(m[2]), bytes: Buffer.byteLength(content), title: metaOf(content).title || '' };
  }).filter(Boolean);
}

// Puts a kept version back, as a write: what is there now is kept in turn, so
// a restore can itself be undone. Works for a deleted site too.
function restore(host, version, who) {
  const safe = safeHost(host);
  if (!safe) throw new Error('Invalid host');
  const dir = versionsDir(safe);
  const file = fs.existsSync(dir) && fs.readdirSync(dir).sort().reverse().find(f => f.includes(`-${version}-`));
  if (!file) throw new Error(`No kept version ${version} of ${safe}. list_versions shows the ones there are`);
  return write(safe, fs.readFileSync(path.join(dir, file), 'utf8'), undefined, 'restore', who);
}

// The version is a hash of the content, not a timestamp: two writes in the
// same second are common when an agent is working, and mtime cannot tell them
// apart.
function versionOf(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
}

function list() {
  const dir = sitesDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.md'))
    .map(f => {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      const meta = metaOf(fs.readFileSync(full, 'utf8'));
      return {
        host: f.slice(0, -3),
        bytes: st.size,
        updated: st.mtime.toISOString(),
        title: meta.title || '',
        description: meta.description || '',
        theme: meta.theme || 'default',
        tags: tagsOf(meta)
      };
    })
    .sort((a, b) => a.host.localeCompare(b.host));
}

// Required lazily: render.js requires this file, and the frontmatter parser
// lives there so the page and the listing read a header the same way.
function metaOf(content) {
  return require('./render').parseFrontmatter(content).meta;
}

function tagsOf(meta) {
  return String(meta.tags || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
}

function read(host) {
  const safe = safeHost(host);
  if (!safe) throw new Error('Invalid host');
  const file = fileFor(safe);
  if (!fs.existsSync(file)) return null;
  const content = fs.readFileSync(file, 'utf8');
  return { host: safe, content, version: versionOf(content) };
}

// ifVersion is optional. When given and stale, the write is refused rather
// than silently overwriting whatever the other writer just saved.
function write(host, content, ifVersion, reason = 'write', who) {
  const safe = safeHost(host);
  if (!safe) throw new Error('Invalid host');
  if (typeof content !== 'string' || !content.trim()) throw new Error('Content must be a non-empty string');

  const file = fileFor(safe);
  const existed = fs.existsSync(file);
  const before = existed ? fs.readFileSync(file, 'utf8') : null;
  if (ifVersion && existed) refuseIfStale(versionOf(before), ifVersion);
  if (before !== null && before !== content) keep(safe, before, reason, who);

  fs.mkdirSync(sitesDir(), { recursive: true });
  // Write beside the target and rename. A reader never sees half a file, and a
  // crash mid-write leaves the previous version intact.
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
  if (before !== content) logChange(safe, existed ? reason : (reason === 'write' ? 'create' : reason), who, versionOf(content));
  return { host: safe, created: !existed, bytes: Buffer.byteLength(content), version: versionOf(content) };
}

function refuseIfStale(current, ifVersion) {
  if (current === ifVersion) return;
  const err = new Error('This site changed since you read it');
  err.conflict = true;
  err.currentVersion = current;
  throw err;
}

// A small edit without the caller holding the whole file: set frontmatter
// keys, replace one exact piece of text, or both (the text first). Sending
// nine kilobytes to shorten one sentence is slow, and every resend is a chance
// to drop a line somewhere else in the page.
//
// The text to replace must occur exactly once. None means the caller is
// working from a copy that is stale or misremembered; several means it has
// not said which one. Guessing in either case would publish an edit nobody
// asked for, so both are refused with the reason.
// What patch would write, without writing it. patch_sites' dry run.
function preview(host, change) {
  return patch(host, change, undefined, { dryRun: true });
}

function patch(host, { frontmatter, old, new: replacement } = {}, ifVersion, { dryRun = false, who } = {}) {
  const site = read(host);
  if (!site) return null;
  if (ifVersion) refuseIfStale(site.version, ifVersion);

  const keys = frontmatter === undefined ? null : frontmatter;
  if (keys !== null && (typeof keys !== 'object' || Array.isArray(keys) || !Object.keys(keys).length)) {
    throw new Error('frontmatter must be an object of keys to set, e.g. {"description": "…"}');
  }
  const replacing = old !== undefined || replacement !== undefined;
  if (!keys && !replacing) throw new Error('Nothing to change: give frontmatter keys to set, or old and new text');

  let content = site.content;
  if (replacing) {
    if (typeof old !== 'string' || !old) throw new Error('old must be the exact text to replace');
    if (typeof replacement !== 'string') throw new Error('new must be the text to put in its place; "" removes the old text');
    const matches = content.split(old).length - 1;
    if (matches === 0) throw new Error('old was not found. It must match the file exactly, spaces and line breaks included — read_site shows the source');
    if (matches > 1) throw new Error(`old occurs ${matches} times. Include more of the text around it so it matches once`);
    content = content.replace(old, () => replacement);
  }
  if (keys) content = require('./render').setFrontmatter(content, keys);

  if (content === site.content) return { host: site.host, changed: false, bytes: Buffer.byteLength(content), version: site.version, content };
  if (dryRun) return { host: site.host, changed: true, bytes: Buffer.byteLength(content), version: versionOf(content), content };
  const { created, ...saved } = write(site.host, content, undefined, 'patch', who);
  return { ...saved, changed: true, content };
}

function remove(host, who) {
  const safe = safeHost(host);
  if (!safe) throw new Error('Invalid host');
  const file = fileFor(safe);
  if (!fs.existsSync(file)) return false;
  keep(safe, fs.readFileSync(file, 'utf8'), 'delete', who);
  logChange(safe, 'delete', who, null);
  fs.unlinkSync(file);
  return true;
}

// The hostnames the hotel actually answers to, as told by whoever deployed it.
// A site file with no domain is invisible; a domain with no file falls back to
// the default site. Both are worth seeing side by side, and neither is
// knowable from inside the container without being told.
function configuredDomains() {
  const raw = process.env.AGENTHOTEL_DOMAINS || process.env.LOBBY_DOMAINS || '';
  return String(raw).split(/[,\s]+/).map(entry => {
    // Wildcards belong in this list — they are how a hotel serves a site with
    // no configuration at all. safeHost rejects the asterisk because a
    // hostname must never become one, so the prefix is checked separately and
    // put back rather than validated away.
    const value = String(entry || '').trim().toLowerCase();
    if (value.startsWith('*.')) {
      const rest = safeHost(value.slice(2));
      return rest ? `*.${rest}` : null;
    }
    return safeHost(value);
  }).filter(Boolean);
}

// Is this site actually reachable? A hostname may be routed here by name, or
// swept up by a wildcard — which is the normal case once a hotel is set up,
// since a wildcard is what removes the per-site configuration step. Comparing
// names exactly marked every wildcard-served site as unrouted, which is the
// opposite of the truth and exactly the reassurance the list exists to give.
function isRouted(host, domains = configuredDomains()) {
  if (!domains.length) return null;            // nothing to compare against
  if (domains.includes(host)) return true;
  return domains.some(d => {
    if (!d.startsWith('*.')) return false;
    const suffix = d.slice(1);                 // "*.example.com" -> ".example.com"
    if (!host.endsWith(suffix)) return false;
    // A wildcard covers one label: *.example.com matches a.example.com but
    // not a.b.example.com, which is how Caddy and Cloudflare read it too.
    return !host.slice(0, host.length - suffix.length).includes('.');
  });
}

// The Lobby's own name: the first plain hostname it is routed by. /admin and
// /mcp live there, and so does the front page.
function lobbyDomain(domains = configuredDomains()) {
  return domains.find(d => !d.startsWith('*.')) || null;
}

// A site one label below the Lobby's own name is also served at a path on it:
// lumen.lobby.example.com at lobby.example.com/lumen/. Without a wildcard
// route those sites would have no address at all, and a wildcard needs DNS
// and certificates that a Lobby on someone else's domain may not get.
function pathSlug(host, domains = configuredDomains()) {
  const own = lobbyDomain(domains);
  if (!own || !host.endsWith(`.${own}`)) return null;
  const label = host.slice(0, -(own.length + 1));
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label) ? label : null;
}

// Where a visitor finds a site: its own hostname when that is routed here,
// else the path on the Lobby's name, else nowhere yet (live: false). live is
// null when no hostname list was passed in and nothing can be said.
// origin turns a hostname into scheme://host[:port], for links on a page.
function address(host, domains = configuredDomains(), origin = h => `https://${h}`) {
  const routed = isRouted(host, domains);
  if (routed !== false) return { url: `${origin(host)}/`, live: routed, path: false };
  const slug = pathSlug(host, domains);
  if (slug) return { url: `${origin(lobbyDomain(domains))}/${slug}/`, live: true, path: true };
  return { url: `${origin(host)}/`, live: false, path: false };
}

// The catch-all is opt-in, so a file is only the fallback when it is named as
// one. Labelling default.md "fallback" after DEFAULT_SITE was turned off told
// the operator a file was serving traffic that nothing could reach.
function fallbackSite() {
  return process.env.DEFAULT_SITE || '';
}

module.exports = { list, read, write, patch, preview, remove, versions, restore, history, lastChange, whoOf, safeHost, versionOf, sitesDir, configuredDomains, isRouted, lobbyDomain, pathSlug, address, fallbackSite };
