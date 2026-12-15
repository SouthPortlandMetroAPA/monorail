// Display helpers copied from old RackTime's public page.
// COPIED ONCE, 2026-12-14, word for word. Do not edit here: a change is made in Monorail's own code, or
// recorded in docs/copied-code.md with the reason. Fingerprints of every piece are in that file.

function fmtUpdated(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function rktFmtDay(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const _DAY_IDX = { monday:0, tuesday:1, wednesday:2, thursday:3, friday:4, saturday:5, sunday:6 };

function dayKey(d) {
  const k = String(d || '').trim().toLowerCase();
  return k in _DAY_IDX ? _DAY_IDX[k] : 99;
}

function timeToMin(t) {
  if (!t) return 1e9;
  const m = String(t).trim().match(/(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?/i);
  if (!m) return 1e9;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const isPm = m[3].toLowerCase() === 'p';
  if (isPm && h !== 12) h += 12;
  if (!isPm && h === 12) h = 0;
  return h * 60 + min;
}

function divDayTimeCmp(a, b) {
  return (dayKey(a.day_of_play) - dayKey(b.day_of_play))
      || (timeToMin(a.start_time) - timeToMin(b.start_time))
      || a.name.localeCompare(b.name);
}

function pairRoot(name) {
  return String(name || '')
    .toLowerCase()
    /* strip a trailing 8/9 format token — "8 Ball", "9-Ball", "8 Doubles", etc. */
    .replace(/\s*\b[89]\s*[-\s]?(ball|doubles)\b\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pairFormatLabel(name) {
  const m = String(name || '').match(/\b([89])\s*[-\s]?(ball|doubles)\b/i);
  if (!m) return String(name || '');
  const ball = m[1] === '8' ? '8' : '9';
  const kind = m[2].toLowerCase() === 'doubles' ? 'Doubles' : 'Ball';
  return ball + '-' + kind;
}

function groupDivisionsByPair(divs) {
  const buckets = new Map();
  for (const d of divs) {
    const root = pairRoot(d.name);
    /* Names with no 8/9 token (Masters, Ladies-North, etc.) collide on
     * the root alone, so use the raw name to keep them apart. */
    const hasFormatToken = /\b[89]\s*[-\s]?(ball|doubles)\b/i.test(d.name || '');
    const key = hasFormatToken ? ('pair::' + root) : ('solo::' + d.id + '::' + root);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(d);
  }
  for (const arr of buckets.values()) {
    arr.sort((a, b) => {
      const af = pairFormatLabel(a.name);
      const bf = pairFormatLabel(b.name);
      return af.localeCompare(bf);   /* "8-Ball" < "9-Ball", etc. */
    });
  }
  return buckets;
}

function toTitle(s) {
  return String(s || '').split(/\s+/).map(w =>
    w ? w.charAt(0).toUpperCase() + w.slice(1) : w
  ).join(' ');
}

export { fmtUpdated, rktFmtDay, dayKey, timeToMin, divDayTimeCmp, pairRoot, pairFormatLabel, groupDivisionsByPair, toTitle };
