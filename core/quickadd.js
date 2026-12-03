// Quick-add parser: "Call mum tomorrow p1 @phone #Family"
// Returns { title, priority, urgency, labels, due, project } (project is a name or null).
// Urgency is u1..u5 in lowercase (u5 = none), so a title like "U2 tickets" stays as typed.
// Pure module, shared by the web app and future tools.

export function isoDate(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function parseQuickAdd(input, now = new Date()) {
  let text = ' ' + input + ' ';
  let priority = 4;
  let urgency = null;
  let due = null;
  let project = null;
  const labels = [];

  // Each shortcut counts once; if typed again, the last one wins.
  text = text.replace(/(?<=\s)!?p([1-4])(?=\s)/gi, (_, n) => { priority = Number(n); return ''; });
  text = text.replace(/(?<=\s)!?u([1-5])(?=\s)/g, (_, n) => { urgency = n === '5' ? null : Number(n); return ''; });
  text = text.replace(/(\s)@([^\s@]+)/g, (_, s, n) => { if (!labels.some((l) => l.toLowerCase() === n.toLowerCase())) labels.push(n); return s; });
  text = text.replace(/(\s)#([^\s#]+)/, (_, s, n) => { project = n.replace(/_/g, ' '); return s; });

  const day = (offset) => { const d = new Date(now); d.setDate(d.getDate() + offset); return isoDate(d); };
  const dateRules = [
    [/(\s)(?:due:)?(\d{4}-\d{2}-\d{2})(?=\s)/i, (m) => m[2]],
    [/(\s)(today)(?=\s)/i, () => day(0)],
    [/(\s)(tomorrow|tmrw)(?=\s)/i, () => day(1)],
    [/(\s)next week(?=\s)/i, () => day(((8 - now.getDay()) % 7) || 7)],
    [new RegExp(`(\\s)(?:on |next )?(${DAYS.join("|")})(?=\\s)`, 'i'), (m) => {
      const target = DAYS.findIndex((d) => d.startsWith(m[2].toLowerCase().slice(0, 3)));
      return day(((target - now.getDay() + 7) % 7) || 7);
    }],
  ];
  for (const [re, fn] of dateRules) {
    const m = text.match(re);
    if (m) { due = fn(m); text = text.replace(re, '$1'); break; }
  }
  return { title: text.replace(/\s+/g, ' ').trim(), priority, urgency, labels, due, project };
}
