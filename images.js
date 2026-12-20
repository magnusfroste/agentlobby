// Are the pictures a page points at actually there?
//
// An agent finds image URLs in its training data, in search results or by
// guessing at a pattern, and many of them are gone. The page still renders,
// with a hole where the picture was, and an agent with no eyes on it never
// learns. So check_site, write_site and patch_site ask each picture's server,
// with a short timeout, and say which ones did not answer with an image.
//
// This is the only check that leaves the server, so it is kept small: at most
// MAX pictures per page, all at once, a few seconds each. LOBBY_CHECK_IMAGES=off
// turns it off, for a Lobby with no way out to the internet.

const { parseFrontmatter, parseBlocks, parseItems } = require('./render');

const MAX = 15;
const TIMEOUT_MS = Number(process.env.LOBBY_IMAGE_TIMEOUT_MS) || 4000;

function enabled() {
  return !['off', 'false', '0', 'no'].includes(String(process.env.LOBBY_CHECK_IMAGES || '').trim().toLowerCase());
}

// Every picture the page shows, as absolute web URLs, in page order.
function imageUrls(content) {
  const { meta, body } = parseFrontmatter(String(content || ''));
  const urls = [meta.image, meta.logo];
  for (const b of parseBlocks(body)) {
    urls.push(b.attrs.image, b.attrs.poster);
    if (!b.implicit) for (const i of parseItems(b.body)) urls.push(i.image, i.avatar);
    for (const m of b.body.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) urls.push(m[1]);
  }
  return [...new Set(urls.filter(u => /^https?:\/\//i.test(String(u || '').trim())).map(u => u.trim()))];
}

async function probe(url, fetchImpl) {
  const ask = method => fetchImpl(url, {
    method,
    redirect: 'follow',
    headers: method === 'GET' ? { Range: 'bytes=0-0' } : {},
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  try {
    let r = await ask('HEAD');
    // Some image hosts refuse HEAD; a one-byte GET says the same thing.
    if (r.status === 405 || r.status === 403 || r.status === 501) r = await ask('GET');
    if (r.body && r.body.cancel) r.body.cancel().catch(() => {});
    const type = String(r.headers.get('content-type') || '');
    if (r.status >= 400) return { url, problem: `answered ${r.status}` };
    if (type && !/^image\//i.test(type)) return { url, problem: `is ${type.split(';')[0]}, not a picture` };
    return { url };
  } catch (err) {
    return { url, problem: err.name === 'TimeoutError' ? `did not answer within ${TIMEOUT_MS / 1000} s` : 'could not be reached', unreachable: true };
  }
}

// Warnings in the same words as lint.js, so an agent reads one list.
async function imageWarnings(content, { fetchImpl = fetch } = {}) {
  if (!enabled()) return [];
  const urls = imageUrls(content).slice(0, MAX);
  const results = await Promise.all(urls.map(u => probe(u, fetchImpl)));
  const bad = results.filter(r => r.problem);
  // When nothing at all could be reached the trouble is this server's way
  // out, not the page. One line says so instead of blaming every picture.
  if (urls.length > 1 && bad.length === urls.length && bad.every(r => r.unreachable)) {
    return [`images: none of the ${urls.length} pictures could be reached from this server, so they were not checked.`];
  }
  return bad.map(r => `image ${r.url} ${r.problem} — visitors will see a gap where the picture should be. Use a picture URL that works.`);
}

module.exports = { imageWarnings, imageUrls, enabled };
