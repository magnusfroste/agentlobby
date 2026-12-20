// What a careful reviewer would say about a page before it goes live.
//
// The renderer forgives on purpose: an unknown block still shows its words, a
// misspelt field is ignored. That is right for a visitor and wrong for the
// author, who never learns why the layout came out flat. An agent writing many
// pages on its own has no eyes on the result, so it is told here instead, with
// the line and the fix. Nothing in this file refuses a write.

const { parseFrontmatter, parseBlocks, parseItems, videoEmbed } = require('./render');
const { BLOCKS, ALIASES, UNIVERSAL_ATTRS, TONES, ALIGNS, FRONTMATTER, FONTS, BUTTON_KINDS, spec } = require('./blocks');
const { THEMES, normaliseHex, themeColors } = require('./themes');

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

function closest(word, options) {
  let best = null;
  for (const o of options) {
    const d = distance(word, o);
    if (d <= Math.max(2, Math.floor(o.length / 3)) && (!best || d < best.d)) best = { o, d };
  }
  return best ? best.o : null;
}

function didYouMean(word, options) {
  const c = closest(word, options);
  return c ? ` Did you mean "${c}"?` : '';
}

const isWebUrl = u => /^https?:\/\//i.test(String(u || '').trim());

// WCAG contrast between two #rrggbb colours, 1 to 21.
function contrast(a, b) {
  const lum = hex => {
    const n = parseInt(hex.slice(1), 16);
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// The accent is used for links, eyebrows and button fills on the page
// background, in every colour scheme the theme has. An agent picks it blind,
// so a colour that vanishes on the dark background is only found by a
// visitor. 3:1 is the WCAG floor for large text and interface parts.
function accentWarnings(meta) {
  const accent = normaliseHex(meta.accent);
  if (!accent) return [];
  const theme = THEMES[meta.theme] || THEMES.default;
  const out = [];
  for (const [scheme, c] of Object.entries(themeColors(theme))) {
    const ratio = contrast(accent, normaliseHex(c.background) || c.background);
    if (ratio < 3) {
      const label = scheme === 'both' ? 'the background' : `the ${scheme} background`;
      out.push(`accent ${accent} has contrast ${(Math.floor(ratio * 100) / 100).toFixed(2)}:1 on ${label} (${c.background}), so links and buttons are hard to see. Pick a colour that reaches 3:1 on every background the theme lists: ${Object.values(themeColors(theme)).map(x => x.background).join(', ')}.`);
    }
  }
  return out;
}

// What only a person can confirm: the contact details a page sends visitors
// to, and the people it quotes. An agent invents a plausible phone number or
// testimonial as easily as a headline, and nothing in the format can tell.
// They are listed back after every check rather than warned about, since on a
// real page they are right and a warning on every save teaches an agent to
// stop reading warnings.
function contactsOf(src) {
  const found = new Set();
  for (const m of src.matchAll(/\b(mailto:|tel:)([^)\s"'>]+)/gi)) found.add(`${m[1].toLowerCase()}${m[2]}`);
  return [...found];
}

function attributedOf(blocks) {
  const people = [];
  for (const b of blocks) {
    if (b.type === 'quote' && b.attrs.by) people.push(b.attrs.role ? `${b.attrs.by} (${b.attrs.role})` : b.attrs.by);
    if (b.type === 'testimonials') {
      for (const i of parseItems(b.body)) if (i.by) people.push(i.role ? `${i.by} (${i.role})` : i.by);
    }
  }
  return people;
}

// What a search engine reads first. Each of these renders fine, so without
// being told an agent would never know the page ranks worse for it.
const GENERIC_LINK = /^(click here|here|read more|more|learn more|this link|link|klicka här|här|läs mer|mer)$/i;

function seoWarnings(meta, blocks) {
  const out = [];
  // Headings in page order, from every block's markdown: # is the page's h1.
  const headings = [];
  let words = 0;
  for (const b of blocks) {
    const text = b.body.replace(/```[\s\S]*?```/g, '');
    for (const m of text.matchAll(/^(#{1,6})\s+(.+)$/gm)) headings.push({ level: m[1].length, text: m[2].trim() });
    if (b.attrs.title) headings.push({ level: 2, text: b.attrs.title });
    const prose = text.replace(/^\s*[a-z]+:\s*https?:\S+$/gim, '').replace(/\(([^)]*)\)/g, ' ').replace(/[#*_`>\[\]{}|:-]/g, ' ');
    words += (prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    for (const m of b.body.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
      if (GENERIC_LINK.test(m[1].trim())) out.push(`link text "${m[1].trim()}" says nothing about where it goes. Name the destination, e.g. [See prices](#prices).`);
    }
  }
  const h1 = headings.filter(h => h.level === 1);
  if (!h1.length) out.push('no # headline, so the page has no h1. Start the ::hero with # and the one line the page is about.');
  else if (h1.length > 1) out.push(`${h1.length} # headlines (${h1.map(h => `"${h.text.slice(0, 40)}"`).join(', ')}). Keep one h1 and make the others ##.`);
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level > headings[i - 1].level + 1) {
      out.push(`"${headings[i].text.slice(0, 40)}" jumps from h${headings[i - 1].level} to h${headings[i].level}. Use ${'#'.repeat(headings[i - 1].level + 1)} so the outline has no gap.`);
      break;
    }
  }
  if (words < 80) out.push(`only about ${words} words. Search engines rank a page on what it says; a landing page with under 80 words gives them little to go on.`);
  if (!meta.lang) {
    const sample = blocks.map(b => b.body).join(' ').toLowerCase();
    const sv = (sample.match(/\b(och|att|för|som|med|det|är|på|vi|inte)\b/g) || []).length;
    const en = (sample.match(/\b(and|the|for|with|that|is|we|not|you|to)\b/g) || []).length;
    if (sv >= 8 && sv > en * 2) out.push('the page looks Swedish but has no lang:, so it is announced as English. Add lang: sv to the frontmatter.');
  }
  return out;
}

function lintSite(content) {
  const warnings = [];
  const src = String(content || '');
  const { meta, body } = parseFrontmatter(src);
  const hasFrontmatter = /^---\r?\n/.test(src);
  // Block lines are counted from the body, so add the frontmatter's lines back
  // to point at the line the author sees in the file.
  const offset = hasFrontmatter ? src.slice(0, src.length - body.length).split('\n').length - 1 : 0;
  const at = b => `line ${b.line + offset}`;
  const warn = (where, message) => warnings.push(where ? `${where}: ${message}` : message);

  // Frontmatter
  if (!hasFrontmatter) warn('', 'No frontmatter. Start the file with ---, title: and description:, then ---.');
  if (!meta.title) warn('frontmatter', 'title is missing — it is the browser tab and the search result headline.');
  if (!meta.description) warn('frontmatter', 'description is missing — search results and link previews show it.');
  else if (meta.description.length > 170) warn('frontmatter', `description is ${meta.description.length} characters; search results cut it near 160.`);
  else if (meta.description.length < 50) warn('frontmatter', `description is ${meta.description.length} characters; search results show about 150, so say more about what the page offers.`);
  if (meta.title && meta.title.length > 65) warn('frontmatter', `title is ${meta.title.length} characters; search results cut it near 60. Put the words that matter first.`);
  if (meta.theme && !THEMES[meta.theme]) warn('frontmatter', `theme "${meta.theme}" does not exist, so the default theme is used.${didYouMean(meta.theme, Object.keys(THEMES))} Themes: ${Object.keys(THEMES).join(', ')}.`);
  if (meta.accent && !normaliseHex(meta.accent)) warn('frontmatter', `accent "${meta.accent}" is not a #rgb or #rrggbb colour, so it is ignored.`);
  for (const w of accentWarnings(meta)) warn('frontmatter', w);
  if (meta.font && !FONTS[meta.font.toLowerCase()]) warn('frontmatter', `font "${meta.font}" is not one of ${Object.keys(FONTS).join(', ')}.`);
  if (meta.image && !isWebUrl(meta.image)) warn('frontmatter', 'image should be a full https:// URL, or link previews cannot fetch it.');
  for (const key of Object.keys(meta)) {
    if (!FRONTMATTER[key]) warn('frontmatter', `"${key}" is not a key this format reads.${didYouMean(key, Object.keys(FRONTMATTER))}`);
  }

  // Blocks
  const blocks = parseBlocks(body);
  const known = [...Object.keys(BLOCKS), ...Object.keys(ALIASES)];
  const ids = new Map();
  const anchors = [];

  for (const b of blocks) {
    if (b.implicit) continue;
    const where = `${at(b)} ::${b.type}`;
    const s = spec(b.type);
    if (!s) {
      warn(where, `unknown block, rendered as plain text.${didYouMean(b.type, known)} Blocks: ${Object.keys(BLOCKS).join(', ')}.`);
      continue;
    }
    if (b.unclosed) warn(where, 'never closed — add a line with only :: after it. Everything below became part of this block.');
    // A block cannot contain another: the first :: closes the outer one, so a
    // nested opener shows up as text inside it.
    const nested = /^::([a-z][a-z0-9-]*)/im.exec(b.body);
    if (nested) warn(where, `contains "::${nested[1]}". Blocks do not nest — close this one with :: before opening the next.`);

    for (const name of Object.keys(b.attrs)) {
      if (UNIVERSAL_ATTRS[name] || s.attrs[name]) continue;
      warn(where, `attribute "${name}" is not read by this block.${didYouMean(name, [...Object.keys(s.attrs), ...Object.keys(UNIVERSAL_ATTRS)])} It takes: ${[...Object.keys(s.attrs), ...Object.keys(UNIVERSAL_ATTRS)].join(', ')}.`);
    }
    if (b.attrs.tone && !TONES.includes(b.attrs.tone)) warn(where, `tone "${b.attrs.tone}" is not one of ${TONES.join(', ')}.`);
    if (b.attrs.align && !ALIGNS.includes(b.attrs.align)) warn(where, `align "${b.attrs.align}" is not one of ${ALIGNS.join(', ')}.`);
    if (b.attrs.id) {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(b.attrs.id)) warn(where, `id "${b.attrs.id}" must start with a letter and use only letters, digits, - and _.`);
      else if (ids.has(b.attrs.id)) warn(where, `id "${b.attrs.id}" is already used on ${ids.get(b.attrs.id)}.`);
      else ids.set(b.attrs.id, at(b));
    }
    if (b.attrs.columns && !/^[2-4]$/.test(b.attrs.columns) && b.type !== 'compare') warn(where, `columns=${b.attrs.columns} — use 2, 3 or 4.`);
    if (b.attrs.image && !b.attrs.imageAlt) warn(where, 'image has no imageAlt — describe the picture for screen readers and search.');

    // Buttons
    for (const m of b.body.matchAll(/\[[^\]]+\]\(([^)]+)\)\{\.([a-z]+)\}/g)) {
      if (!BUTTON_KINDS.includes(m[2])) warn(where, `button class ".${m[2]}" — use .primary or .ghost.`);
      if (m[1].startsWith('#')) anchors.push({ where, href: m[1] });
    }

    if (s.items) {
      const items = parseItems(b.body);
      if (!items.length) {
        warn(where, `has no items. Write them as a markdown list, e.g.\n${s.example}`);
        continue;
      }
      const fields = Object.keys(s.items);
      items.forEach((item, n) => {
        for (const key of Object.keys(item)) {
          // label/href come from the "- Label → /href" shorthand.
          if (key === 'label' || key === 'href' || fields.includes(key)) continue;
          warn(where, `item ${n + 1} has field "${key}", which this block ignores.${didYouMean(key, fields)} Fields: ${fields.join(', ')}.`);
        }
        if (item.href && item.href.startsWith('#')) anchors.push({ where, href: item.href });
        if (item.image && !item.alt && b.type !== 'logos') warn(where, `item ${n + 1} has an image with no alt.`);
      });
      if (b.type === 'compare') {
        const cols = String(b.attrs.columns || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!cols.length) warn(where, 'needs columns="Us, Them" to name the columns.');
        items.forEach((item, n) => {
          const values = String(item.values || '').split(';').filter(v => v.trim());
          if (cols.length && values.length !== cols.length) warn(where, `row ${n + 1} has ${values.length} values for ${cols.length} columns.`);
        });
      }
      if (b.type === 'pricing' && items.filter(i => i.featured === 'true').length > 1) warn(where, 'more than one tier is featured; one stands out, several do not.');
    }

    if (b.type === 'video') {
      if (!b.attrs.src) warn(where, 'needs src= with a YouTube, Vimeo or .mp4 URL.');
      else if (!videoEmbed(b.attrs.src)) warn(where, `src "${b.attrs.src}" is not a YouTube, Vimeo or direct video URL, so it renders as a link.`);
    }
  }

  for (const a of anchors) {
    const id = a.href.slice(1);
    if (id && !ids.has(id)) warn(a.where, `links to ${a.href}, but no block has id=${id}.`);
  }

  const outline = blocks.map(b => (b.implicit ? 'text' : b.type));
  if (!blocks.some(b => b.type === 'hero')) warn('', 'No ::hero. A landing page usually opens with one.');
  for (const w of seoWarnings(meta, blocks)) warn('search', w);
  return {
    ok: warnings.length === 0, warnings, outline, title: meta.title || '', theme: meta.theme || 'default',
    verify: { contacts: contactsOf(src), quoted: attributedOf(blocks) }
  };
}

module.exports = { lintSite, closest, contrast };
