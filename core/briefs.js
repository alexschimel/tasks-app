// Assistant briefs: Markdown notes that assistants (or anything else) write
// into the space for the user to read in the app. One file per brief:
//
//   Briefs/2026-12-02-080000-pip.md
//
//   ---
//   assistant: Pip
//   time: 2026-12-02T08:00:00+01:00
//   ---
//
//   Good morning! ...free Markdown...
//
// The file name gives the order (date and time to the second, then the
// assistant). Archived briefs live in Briefs/Archived/. The body format is
// free; the app adds links (see renderBrief).

export const BRIEFS = 'Briefs';
export const ARCHIVE = 'Briefs/Archived';
export const isBriefs = (p) => p === BRIEFS || p.startsWith(BRIEFS + '/');

const NAME_RE = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(.+?))?\.md$/i;

/** A brief's facts from its path alone, or null if the path is not a brief. */
export function briefFromPath(path, sha = null) {
  const parts = path.split('/');
  if (parts[0] !== BRIEFS) return null;
  const archived = parts.length === 3 && parts[1] === 'Archived';
  if (!(parts.length === 2 || archived)) return null;
  const m = parts[parts.length - 1].match(NAME_RE);
  if (!m) return null;
  const stamp = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  const slug = (m[7] || '').replace(/[-_]+/g, ' ').trim();
  return { path, sha, archived, stamp, key: stamp + ' ' + (m[7] || ''), assistant: slug ? slug[0].toUpperCase() + slug.slice(1) : 'Assistant' };
}

/** Newest first. */
export const byNewest = (a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0);

/** File name for a brief written at `date` (local time) by `assistant`. */
export function briefFileName(date, assistant) {
  const z = (n) => String(n).padStart(2, '0');
  const slug = String(assistant).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant';
  return `${date.getFullYear()}-${z(date.getMonth() + 1)}-${z(date.getDate())}-${z(date.getHours())}${z(date.getMinutes())}${z(date.getSeconds())}-${slug}.md`;
}

/** { assistant, time, body } from a brief file. Front matter is optional. */
export function parseBrief(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const out = { assistant: null, time: null, body: src };
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    out.body = src.slice(m[0].length);
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^\s*([A-Za-z_]+)\s*:\s*(.*?)\s*$/);
      if (!kv) continue;
      const k = kv[1].toLowerCase(), v = kv[2].replace(/^["']|["']$/g, '');
      if (k === 'assistant' || k === 'agent' || k === 'author') out.assistant = v;
      if (k === 'time' || k === 'date' || k === 'created') out.time = v;
    }
  }
  out.body = out.body.replace(/^\n+/, '');
  return out;
}

// ---------- rendering ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Words that link to a filter view, with no markup needed.
const FILTER_WORDS = [
  [/\b(?:Priority\s?1|P1|Urgent)\b/gi, 'p1'],
  [/\b(?:Priority\s?2|P2)\b/gi, 'p2'],
  [/\b(?:Priority\s?3|P3)\b/gi, 'p3'],
  [/\bDo[\s_-]ASAP\b/gi, 'asap'],
  [/\bDo[\s_-]soon\b/gi, 'u2'],
  [/\bDo[\s_-]sometimes\b/gi, 'u3'],
  [/\bDo[\s_-]one[\s_-]day\b/gi, 'u4'],
  [/@?\bfollow[\s_-]?ups?\b/gi, 'followup'],
];

/**
 * Markdown to HTML (headings, paragraphs, lists, quotes, rules, bold,
 * italic, code, links). `link` resolves references:
 *   link.target(text)   -> { html attrs, class } for [[text]], or null
 *   link.project(name)  -> same, for "(Project name)", or null
 *   link.tasks          -> [{ title, attrs }] open tasks to spot by title
 * Links are <a class="blink ..." data-...>; unresolved [[x]] stays as text.
 */
export function renderBrief(md, link = {}) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const lists = []; // stack of { tag, indent }
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('\n'), link).replace(/\n/g, '<br>')}</p>`); para = []; } };
  const closeLists = (indent = -1) => {
    while (lists.length && lists[lists.length - 1].indent > indent) out.push(`</li></${lists.pop().tag}>`);
  };
  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    ');
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushPara();
      const indent = item[1].length;
      const tag = /\d/.test(item[2]) ? 'ol' : 'ul';
      closeLists(indent);
      const top = lists[lists.length - 1];
      if (top && top.indent === indent && top.tag !== tag) { out.push(`</li></${lists.pop().tag}>`); }
      const cur = lists[lists.length - 1];
      if (cur && cur.indent === indent) out.push('</li><li>');
      else {
        const start = tag === 'ol' && parseInt(item[2], 10) !== 1 ? ` start="${parseInt(item[2], 10)}"` : '';
        out.push(`<${tag}${start}><li>`);
        lists.push({ tag, indent });
      }
      out.push(inline(item[3], link));
      continue;
    }
    if (!line.trim()) { flushPara(); continue; }
    if (lists.length && /^\s+\S/.test(line)) { out.push('<br>' + inline(line.trim(), link)); continue; }
    closeLists();
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { flushPara(); const n = Math.min(h[1].length + 1, 6); out.push(`<h${n}>${inline(h[2], link)}</h${n}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); out.push('<hr>'); continue; }
    const q = line.match(/^\s*>\s?(.*)$/);
    if (q) { flushPara(); out.push(`<blockquote>${inline(q[1], link)}</blockquote>`); continue; }
    para.push(line.trim());
  }
  flushPara();
  closeLists();
  return out.join('').replace(/<\/blockquote><blockquote>/g, '<br>');
}

function inline(text, link) {
  const slots = [];
  const hold = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  // [[Project]], [[Project/Section]], [[task title]], optionally [[target|label]]
  s = s.replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (all, target, label) => {
    const t = unesc(target.trim());
    const r = link.target?.(t);
    const text = label || target.trim();
    return r ? hold(`<a class="blink ${r.class || ''}" ${r.attrs}>${text}</a>`) : hold(`<span class="blink-missing">${text}</span>`);
  });
  s = s.replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/g, (_, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener">${label}</a>`));
  // "(Project Name)" names a project.
  // Also "(project: Name)", "(Project – Name)", and quoted names.
  s = s.replace(/\((Project\s*[:\-–—]?\s*)(&quot;|“|‘|&#39;)?([^()]+?)(&quot;|”|’|&#39;)?\)/gi, (all, pre, q1, name, q2) => {
    const r = link.project?.(unesc(name));
    return r ? `(${pre}${q1 || ''}${hold(`<a class="blink ${r.class || ''}" ${r.attrs}>${name}</a>`)}${q2 || ''})` : all;
  });
  // A bare "(Name)" that is exactly a project's name or path.
  s = s.replace(/\(([^()\u0000]+?)\)/g, (all, name) => {
    const r = link.project?.(unesc(name));
    return r ? `(${hold(`<a class="blink ${r.class || ''}" ${r.attrs}>${name}</a>`)})` : all;
  });
  // Open task titles mentioned word for word.
  for (const t of link.tasks || []) {
    const title = esc(t.title);
    let at = s.toLowerCase().indexOf(title.toLowerCase());
    while (at >= 0) {
      const before = s[at - 1], after = s[at + title.length];
      const edge = (c) => c == null || !/[\p{L}\p{N}]/u.test(c);
      if (edge(before) && edge(after) && !insideSlot(s, at)) {
        const ph = hold(`<a class="blink bl-task" ${t.attrs}>${s.slice(at, at + title.length)}</a>`);
        s = s.slice(0, at) + ph + s.slice(at + title.length);
        at = s.toLowerCase().indexOf(title.toLowerCase(), at + ph.length);
      } else at = s.toLowerCase().indexOf(title.toLowerCase(), at + 1);
    }
  }
  for (const [re, view] of FILTER_WORDS) {
    s = s.replace(re, (w) => hold(`<a class="blink f-${view}" data-go-view="${view}">${w}</a>`));
  }
  s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)|(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, (all, p1, a, p2, b) => `${p1 ?? p2}<em>${a ?? b}</em>`);
  // Slots may hold other slots (a link inside a [[...]] label is not possible, but be safe).
  for (let i = 0; i < 3 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[n]);
  return s;
}

const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e]));
// A match that starts inside a placeholder's digits is not real text.
function insideSlot(s, at) {
  const left = s.lastIndexOf('\u0000', at - 1);
  if (left < 0) return false;
  const count = (s.slice(0, at).match(/\u0000/g) || []).length;
  return count % 2 === 1;
}
