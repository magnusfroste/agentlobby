// A new Lobby opens with a front page and ten example sites on its own domain.
//
// An empty hotel says nothing about what it is for, and the first thing an
// operator or their agent wants is a page that works and a few to copy from.
// Examples used to be seeded under example.com names the operator did not own,
// and came back after every delete; both mistakes are avoided here:
//
// - The pages are written under the Lobby's own domain, so every link works.
//   That domain is only known once the hotel has routed one here
//   (AGENTHOTEL_DOMAINS), so a Lobby without a domain waits and seeds on the
//   first start that has one.
// - Seeding happens once per domain. The domain is recorded in .starter in the
//   sites folder, so a deleted example stays deleted. A Lobby that moves to a
//   new domain gets the pages again under the new name, because the old ones
//   cannot be reached there.
// - An existing file is never overwritten.
//
// LOBBY_STARTER=off turns it off.

const fs = require('fs');
const path = require('path');
const store = require('./store');

const STARTER_DIR = path.join(__dirname, 'starter');
const MARKER = '.starter';
const LANDING = 'landing.md';

// The Lobby's own name is the first plain hostname it is routed by; the
// examples need a wildcard below it to be reachable.
function lobbyDomain(domains) {
  return domains.find(d => !d.startsWith('*.')) || null;
}

function readMarker(dir) {
  try {
    const seeded = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')).domains;
    return Array.isArray(seeded) ? seeded : [];
  } catch (_) {
    return [];
  }
}

// The pages in starter/: landing.md becomes the domain itself, every other
// <name>.md becomes <name>.<domain>. {{domain}} in a page is the Lobby's domain.
function pages(domain, withExamples) {
  if (!fs.existsSync(STARTER_DIR)) return [];
  return fs.readdirSync(STARTER_DIR)
    .filter(f => f.endsWith('.md'))
    .filter(f => withExamples || f === LANDING)
    .sort()
    .map(f => ({
      host: f === LANDING ? domain : `${f.slice(0, -3)}.${domain}`,
      content: fs.readFileSync(path.join(STARTER_DIR, f), 'utf8').split('{{domain}}').join(domain)
    }));
}

function seed({ dir = store.sitesDir(), domains = store.configuredDomains(), env = process.env, log = console.log } = {}) {
  const off = String(env.LOBBY_STARTER || '').trim().toLowerCase();
  if (['off', 'false', '0', 'no'].includes(off)) return { skipped: 'off' };

  const domain = lobbyDomain(domains);
  if (!domain) {
    log('[starter] no domain routed here yet; the front page and examples wait for one');
    return { skipped: 'no-domain' };
  }
  const seeded = readMarker(dir);
  if (seeded.includes(domain)) return { skipped: 'already', domain };

  const withExamples = domains.includes(`*.${domain}`);
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  for (const p of pages(domain, withExamples)) {
    if (!store.safeHost(p.host)) continue;
    const file = path.join(dir, `${p.host}.md`);
    if (fs.existsSync(file)) continue;
    // Beside the target and renamed, like every write in store.js.
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, p.content);
    fs.renameSync(tmp, file);
    written.push(p.host);
  }
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ domains: [...seeded, domain] }, null, 2) + '\n');
  log(`[starter] ${domain}: wrote ${written.length} page(s)${withExamples ? '' : `; no *.${domain} route, so the front page only`}`);
  return { domain, written, withExamples };
}

module.exports = { seed, lobbyDomain, pages, STARTER_DIR };
