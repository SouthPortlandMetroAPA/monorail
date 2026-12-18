// Schedule-reading helpers copied from old Slate and old RackTime.
// COPIED ONCE, 2026-12-14, word for word. Do not edit here: a change is made in Monorail's own code, or
// recorded in docs/copied-code.md with the reason. Fingerprints of every piece are in that file.

function _parsePageItems(items) {
  /* Group page text items into rows by Y; extract division header,
     day, start time, and venue names from team rows. */
  const rowsByY = new Map();
  for (const it of items) {
    if (!rowsByY.has(it.y)) rowsByY.set(it.y, []);
    rowsByY.get(it.y).push(it);
  }
  const yKeys = [...rowsByY.keys()].sort((a, b) => b - a);

  let divNumber = null, divName = null;
  for (const y of yKeys) {
    const row = rowsByY.get(y).sort((a, b) => a.x - b.x);
    const text = row.map(r => r.str).join(' ').replace(/\s+/g, ' ').trim();
    const m = text.match(/^(\d{3,4})\s*[-–—]\s*(.+)$/);
    if (m) { divNumber = m[1]; divName = m[2].trim(); break; }
  }

  let dayOfPlay = null, startTime = null;
  for (const y of yKeys) {
    const text = rowsByY.get(y).sort((a, b) => a.x - b.x).map(r => r.str).join(' ').replace(/\s+/g, ' ').trim();
    const md = text.match(/Day of Play:\s*(\w+)/i);
    if (md && !dayOfPlay) dayOfPlay = md[1];
    const mt = text.match(/Start Time:\s*([\d:]+\s*[apAP][mM])/i);
    if (mt && !startTime) startTime = mt[1].trim();
  }

  const teamRows = [];
  for (const y of yKeys) {
    const row = rowsByY.get(y).sort((a, b) => a.x - b.x);
    if (!row.length) continue;
    /* Identify the row from its first NON-EMPTY cell. pdf.js emits a zero-width item at the same x as
       the team number on some rows; sorted by x it lands first, and testing it discarded the whole
       row -- team number, name and VENUE -- with no error. That is how Jo's Grill (Canby) vanished
       from divisions 048/049 while the identical row in 027 worked. */
    const cells = row.filter(it => it.str.trim().length > 0);
    if (!cells.length) continue;
    if (/^\d{4,5}$/.test(cells[0].str.trim())) teamRows.push(row);
  }

  /* Column starts are VOTED ON by every team row, not taken from the first one. A single long team
     name that overruns its column makes pdf.js merge name+venue into one item, and that row then
     reports one fewer column -- which, when it was row zero, shifted the venue window onto the
     address column for the entire division (div 042: "DrinkingTeamW/PoolProblem Canton Phoenix").
     A row like that now simply fails to vote for the venue column while the majority still carries
     it. Threshold is a third rather than a majority so a division with several merged rows still
     resolves. */
  let columnXs = [];
  if (teamRows.length) {
    const votes = new Map();
    for (const row of teamRows) {
      const seen = new Set();
      for (const it of row.filter(i => i.str.trim().length > 0)) {
        const bucket = Math.round(it.x / 5) * 5;   // tolerate sub-pixel drift between rows
        if (seen.has(bucket)) continue;
        seen.add(bucket);
        const v = votes.get(bucket) || { n: 0, x: it.x };
        v.n++; if (it.x < v.x) v.x = it.x;
        votes.set(bucket, v);
      }
    }
    const need = Math.max(1, Math.ceil(teamRows.length / 3));
    const starts = [...votes.values()].filter(v => v.n >= need).map(v => v.x).sort((a, b) => a - b);
    let prevX = -Infinity;
    for (const x of starts) {
      if (x - prevX > 15) columnXs.push(x);
      prevX = x;
    }
  }

  const venues = new Set();
  let unreadableVenueRows = 0;
  if (columnXs.length >= 3) {
    const venueStart = columnXs[2] - 2;
    const venueEnd   = (columnXs[3] || Infinity) - 2;
    for (const row of teamRows) {
      const chunk = row
        .filter(it => it.str.trim().length > 0)
        .filter(it => it.x >= venueStart && it.x < venueEnd)
        .sort((a, b) => a.x - b.x)
        .map(it => it.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (chunk && !isPlaceholderVenue(chunk)) { venues.add(chunk); continue; }
      /* A team row with nothing in the venue window is a row we FAILED TO READ, not a row without a
         venue -- usually the merged name+venue case. Counted and returned so the operator sees it,
         because a parser guard must distinguish "not data" from "data I could not read". */
      if (!chunk) unreadableVenueRows++;
    }
  }

  return {
    division: divNumber ? { number: divNumber, name: divName, day_of_play: dayOfPlay, start_time: startTime } : null,
    venues: [...venues].sort(),
    teamRowCount: teamRows.length,
    unreadableVenueRows: unreadableVenueRows
  };
}

const _PLACEHOLDER_VENUES = new Set([
  'no match this week',
  'no match',
  'bye',
  'bye week',
  'to be announced',
  'tba',
  'tbd',
  'forfeit',
  'forfeited',
  'open',
  'pending'
]);

function isPlaceholderVenue(s) {
  const norm = String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return _PLACEHOLDER_VENUES.has(norm);
}

export { _parsePageItems, isPlaceholderVenue };
