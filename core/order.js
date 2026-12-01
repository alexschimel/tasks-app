// The order of projects in the sidebar, kept in a readable file at the top
// of the space:
//
//   # Project order
//
//   The order of projects in the sidebar. Indented items are sub-projects.
//
//   - Work
//     - Hiring
//     - Budget
//   - Personal
//
// Projects that are not listed come after the listed ones, by name. Inbox
// and Bin are never listed. The file is optional.

export const ORDER_FILE = 'project-order.md';
const HEADER = '# Project order\n\nThe order of projects in the sidebar. Indented items are sub-projects.\n';

/** Map of parent path ('' for the top level) -> child names in order. */
export function parseOrder(text) {
  const map = new Map();
  const stack = [];
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = line.replace(/\t/g, '  ').match(/^( *)[-*+] +(.+?)\s*$/);
    if (!m) continue;
    const depth = Math.min(Math.floor(m[1].length / 2), stack.length);
    stack.length = depth;
    const parent = stack.join('/');
    if (!map.has(parent)) map.set(parent, []);
    if (!map.get(parent).includes(m[2])) map.get(parent).push(m[2]);
    stack.push(m[2]);
  }
  return map;
}

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** Child names of `parent` in display order. */
export function orderChildren(map, parent, names) {
  const listed = (map.get(parent) || []).filter((n) => names.includes(n));
  return [...listed, ...names.filter((n) => !listed.includes(n)).sort(byName)];
}

/** The whole file for these project paths, in the order given by map. */
export function serializeOrder(map, paths) {
  const kids = new Map();
  for (const p of paths) {
    const i = p.lastIndexOf('/');
    const parent = i < 0 ? '' : p.slice(0, i);
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(p.slice(i + 1));
  }
  const out = [];
  const walk = (parent, depth) => {
    for (const n of orderChildren(map, parent, kids.get(parent) || [])) {
      out.push(`${'  '.repeat(depth)}- ${n}`);
      walk(parent ? `${parent}/${n}` : n, depth + 1);
    }
  };
  walk('', 0);
  return `${HEADER}\n${out.join('\n')}${out.length ? '\n' : ''}`;
}

/** Order map after moving project `path` to `newParent` (renamed to newName) before sibling `beforeName` (null = last). */
export function moveInOrder(map, paths, path, newParent, beforeName, newName = null) {
  const name = path.split('/').pop();
  const target = newName || name;
  const oldParent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const newPath = newParent ? `${newParent}/${target}` : target;
  const next = new Map();
  // Make every list explicit first, so the result doesn't depend on name sorting.
  const kidsOf = (parent) => paths.filter((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') === parent).map((p) => p.split('/').pop());
  const parents = new Set(['', ...paths]);
  for (const parent of parents) {
    const list = orderChildren(map, parent, kidsOf(parent));
    if (list.length) next.set(parent, list);
  }
  // Take it out, rename anything under it, then put it in its new place.
  next.set(oldParent, (next.get(oldParent) || []).filter((n) => n !== name));
  if (newPath !== path) {
    for (const [k, v] of [...next]) {
      if (k === path || k.startsWith(path + '/')) { next.delete(k); next.set(newPath + k.slice(path.length), v); }
    }
  }
  const list = (next.get(newParent) || []).filter((n) => n !== target);
  const at = beforeName ? list.indexOf(beforeName) : -1;
  list.splice(at < 0 ? list.length : at, 0, target);
  next.set(newParent, list);
  return next;
}

const SORTS = {
  // Most open P1 first, then P2, P3, then Do ASAP.
  importance: ['p1', 'p2', 'p3', 'u1'],
  // Most open Do ASAP first, then Do soon, Do sometimes, then P1.
  urgency: ['u1', 'u2', 'u3', 'p1'],
};

/** Names sorted by mode ('alpha', 'importance', 'urgency'); counts: name -> {p1, p2, p3, u1, u2, u3}. Ties go by name. */
export function sortNames(names, mode, counts = {}) {
  const keys = SORTS[mode] || [];
  return [...names].sort((a, b) => {
    for (const k of keys) {
      const d = (counts[b]?.[k] || 0) - (counts[a]?.[k] || 0);
      if (d) return d;
    }
    return byName(a, b);
  });
}

/** Order map with the children of `parent` set to `names`. */
export function setChildren(map, paths, parent, names) {
  const next = new Map();
  const kidsOf = (p) => paths.filter((x) => (x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '') === p).map((x) => x.split('/').pop());
  for (const p of new Set(['', ...paths])) {
    const list = orderChildren(map, p, kidsOf(p));
    if (list.length) next.set(p, list);
  }
  next.set(parent, [...names]);
  return next;
}
