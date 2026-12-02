// Project staleness. A project can track staleness: its file then says when it
// was created and last reviewed, in its front matter:
//
//   ---
//   track_staleness: yes
//   created: 2026-11-30
//   reviewed: 2026-12-02
//   ---
//
// It is stale once more days than allowed have passed since its last review.
// How many days is set per space in settings.md (the strictest rule that
// applies wins):
//
//   # Settings
//
//   - stale_after_days: 21      (any project)
//   - stale_after_days_p1: 14   (with an open P1 task)
//   - stale_after_days_u1: 7    (with an open Do ASAP task)

export const SETTINGS_FILE = 'settings.md';
export const STALE_DEFAULTS = { stale_after_days: 21, stale_after_days_p1: 14, stale_after_days_u1: 7 };
const HEADER = '# Settings\n\nSettings for this space, shared by every device. Days are whole numbers.\n';

/** Settings from settings.md, with defaults for anything missing. */
export function parseSettings(text) {
  const out = { ...STALE_DEFAULTS };
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*[-*]?\s*([a-z0-9_]+)\s*:\s*(.+?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k in STALE_DEFAULTS) { const n = parseInt(m[2], 10); if (n > 0) out[k] = n; }
    else out[k] = m[2];
  }
  return out;
}

export function serializeSettings(values) {
  const lines = Object.entries({ ...STALE_DEFAULTS, ...values }).map(([k, v]) => `- ${k}: ${v}`);
  return `${HEADER}\n${lines.join('\n')}\n`;
}

const isOn = (v) => /^(yes|true|on|1)$/i.test(String(v || '').trim());
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
}

/**
 * Staleness of a project, or null if it doesn't track it.
 * fields: its front matter; tasks: its open tasks (subtasks included).
 * -> { created, reviewed, days, staleOn, stale, overdue (days past staleOn) }
 */
export function projectStaleness(fields, tasks, settings, today) {
  if (!isOn(fields.track_staleness)) return null;
  const s = { ...STALE_DEFAULTS, ...settings };
  let days = s.stale_after_days;
  if (tasks.some((t) => t.priority === 1)) days = Math.min(days, s.stale_after_days_p1);
  if (tasks.some((t) => t.urgency === 1)) days = Math.min(days, s.stale_after_days_u1);
  const created = DATE.test(fields.created || '') ? fields.created : null;
  const reviewed = DATE.test(fields.reviewed || '') ? fields.reviewed : created;
  const staleOn = reviewed ? addDays(reviewed, days) : today;
  const overdue = daysBetween(staleOn, today);
  return { created, reviewed, days, staleOn, stale: overdue >= 0, overdue };
}
