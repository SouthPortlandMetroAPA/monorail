// Monorail's schedule reader. Runs in the browser (and in Node for the tests).
//
// Given the bytes of a PDF, it returns the divisions printed in it: session, division, day, time, teams,
// venues, and the week-by-week rows. It is given bytes only, never a file name.
//
// WHAT IT TAKES FROM A PAGE, BY NAME, AND NOTHING ELSE:
//   the session line, the "NNN - Name" division line, "Day of Play:", "Start Time:", the week lines,
//   and from each team line the team number, the team name and the venue name.
// Real prints also carry people ("Division Rep 1: <name> <phone>" in the footer), streets, towns and
// phones. None of that is kept. The street and venue phone on a team line are looked at for one purpose, in
// venuesByAddress, to tell that two teams play at the same bar; they never leave this file.
//
// RIGHT, OR IT SAYS SO. Everything not understood becomes a problem: { rule, week?, team?, date?, page? }.
// js/words.js turns each rule into plain words and decides whether it stops the save, needs the operator's
// look, or is only worth saying. Nothing is dropped in silence, and no problem carries text from the PDF.
//
// THE LAYOUT is the one all 48 real division schedules on hand share (checks/tools/print-facts.mjs,
// 2026-12-15): on a team line the pieces start at x = 21, 53, 161, 274, 412, 496, 523. Two real prints of
// another kind, with captains on them, start elsewhere. So a piece in the name-to-venue area that starts
// anywhere else means "not the print we know", and then no venue is taken from the page at all: the word
// in the venue column might be a person.
import { _parsePageItems, isPlaceholderVenue } from './copied.js';

export class NotASchedule extends Error {
  constructor() { super('This isn’t a division schedule'); this.name = 'NotASchedule'; }
}

const RE_SESSION = /^(Spring|Summer|Fall|Winter)\s+(\d{4})$/;
const RE_NUMBERED = /^(\d{1,2})\s+(\d{1,2}\/\d{1,2}\/\d{4})\b\s*(.*)$/;          // "7 10/06/2026 1-14 3-16 ..."
const RE_DATED = /^(\d{1,2}\/\d{1,2}\/\d{4})\b\s*(.*)$/;                        // "11/05/2026 No Play"
const RE_BREAK = /^(No Play|Holiday|Off Week|Bye Week)\b/i;
const RE_SPECIAL = /play.?off|final|make.?up|tourn|champ/i;                        // a night of play, not a night off
const RE_PAIR = /^(TD|\d{1,2})-(TD|\d{1,2})$/i;                                  // TD = "Team dropped from schedule"
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LABELS = { 'no play': 'No Play', 'holiday': 'Holiday', 'off week': 'Off Week', 'bye week': 'Bye Week' };

const NAME_X = 53, VENUE_X = 161, AFTER_VENUE_X = 268, KNOWN_AFTER = [274, 412, 496, 523], OFF = 4;
const near = (x, at) => Math.abs(x - at) <= OFF;

function isoDate(us) {
  const [m, d, y] = us.split('/').map(n => parseInt(n, 10));
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}
const weekdayOf = iso => WEEKDAYS[new Date(iso + 'T12:00:00Z').getUTCDay()];

async function itemsOf(page) {
  const tc = await page.getTextContent();
  return tc.items.filter(it => it && it.str != null)
    .map(it => ({ x: it.transform[4], y: Math.round(it.transform[5]), str: it.str, w: it.width || 0 }));
}

// Pieces on one printed line, left to right; lines top to bottom.
function rowsOf(items, within) {
  const rows = [];
  for (const it of items.filter(i => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find(r => Math.abs(r.y - it.y) <= within);
    if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  for (const r of rows) r.items.sort((a, b) => a.x - b.x);
  return rows;
}
const textOf = row => row.items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();

// ---- week lines ---------------------------------------------------------------------------------

// The dated lines, in printed order. A line of matchups alone belongs to the week above it (the print wraps
// long weeks, sometimes across a page). Each entry: { week|null, date|null, pairs, unread, words }.
function datedLines(lines) {
  const out = [];
  for (const ln of lines) {
    const n = ln.match(RE_NUMBERED), d = n ? null : ln.match(RE_DATED);
    if (n || d) {
      const e = { week: n ? parseInt(n[1], 10) : null, date: isoDate(n ? n[2] : d[1]), pairs: [], unread: 0, words: '' };
      const rest = (n ? n[3] : d[2]).trim();
      if (hasPair(rest)) takePairs(e, rest); else e.words = rest;      // "4th of July" has a digit and no matchup
      out.push(e);
    } else if (out.length && ln.split(' ').every(t => RE_PAIR.test(t))) takePairs(out.at(-1), ln);
    else if (!/^\d{4,6}\b/.test(ln) && (hasPair(ln) || /\bplayoff week\b/i.test(ln))) out.unused = (out.unused || 0) + 1;      // a week line that lost its number or date
  }
  return out;
}
const hasPair = text => text.split(/\s+/).some(t => RE_PAIR.test(t));
function takePairs(e, text) {
  for (const token of text.split(/\s+/)) {
    const m = token.match(RE_PAIR);
    if (m) e.pairs.push([m[1], m[2]].map(s => /^TD$/i.test(s) ? 'TD' : parseInt(s, 10))); else e.unread++;
  }
}

// ---- team lines ---------------------------------------------------------------------------------

// One per schedule slot, starting with the team number. `known` is false when a piece sits where no
// division schedule has one, between the name and the street.
function teamLinesOf(items) {
  const out = [];
  for (const row of rowsOf(items, 3)) {
    const first = row.items[0];
    if (!/^\d{4,6}$/.test(first.str.trim())) continue;
    const line = { number: first.str.trim(), name: null, venue: null, street: '', phone: '', known: true, touches: false, pieces: false, extra: false };
    let last = null;
    for (const it of row.items.slice(1)) {
      const s = it.str.trim(), gap = last ? it.x - last.end : Infinity;
      if (it.x < AFTER_VENUE_X) {
        if (near(it.x, NAME_X) && !line.name) last = line.name = { s, end: it.x + it.w };
        else if (near(it.x, VENUE_X) && !line.venue) { line.touches = !!last && gap < 1.5; last = line.venue = { s, end: it.x + it.w }; }
        else if (last && gap > -3 && gap < 8) { last.s += (gap < 1.5 ? '' : ' ') + s; last.end = it.x + it.w; if (gap >= 4) line.pieces = true; }        // the same cell, in two pieces
        else line.known = false;
      } else {
        if (near(it.x, KNOWN_AFTER[0])) line.street = s;
        else if (near(it.x, KNOWN_AFTER[3])) line.phone = s.replace(/\D/g, '');
        else if (!KNOWN_AFTER.some(x => near(it.x, x)) && !(last && gap > -3 && gap < 4)) line.extra = true;
        last = { s, end: it.x + it.w };
      }
    }
    for (const c of [line.name, line.venue]) if (c) c.s = c.s.replace(/\s+/g, ' ').trim();
    // A venue name that runs on over an empty street cell has the street stuck to it: not a venue name.
    if (line.venue && line.venue.end > AFTER_VENUE_X && !line.street) { line.venue = null; line.venueRanOn = true; }
    out.push(line);
  }
  return out;
}

// Street and phone -> the venue names printed with them. No street, no address: unfilled lines all look alike.
const loose = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const addressOf = line => loose(line.street) ? loose(line.street) + '|' + line.phone : null;
function venuesByAddress(lines) {
  const map = new Map();
  for (const l of lines) {
    const at = addressOf(l);
    if (!at || !l.venue || isPlaceholderVenue(l.venue.s)) continue;
    if (!map.has(at)) map.set(at, new Map());
    map.get(at).set(loose(l.venue.s), l.venue.s);
  }
  return map;
}

// ---- one division -------------------------------------------------------------------------------

async function sha256Hex(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function buildDivision({ head, session, pages, problems: given = [] }) {
  const problems = [...given];
  const problem = (rule, where = {}) => { if (!problems.some(p => JSON.stringify(p) === JSON.stringify({ rule, ...where }))) problems.push({ rule, ...where }); };
  const day = WEEKDAYS.find(d => d.toLowerCase() === String(head.day_of_play || '').toLowerCase()) || null;
  const tm = String(head.start_time || '').trim().match(/^(\d{1,2}):(\d{2})\s*([ap])m$/i);
  const time = tm ? parseInt(tm[1], 10) + ':' + tm[2] + ' ' + tm[3].toLowerCase() + 'm' : null;
  if (!session) problem('session_unread');
  if (!day) problem('night_unread'); else if (!time) problem('time_unread');

  // People. A captain print says so on lines of its own.
  const texts = pages.map(p => rowsOf(p, 5).map(textOf));
  if (texts.flat().some(t => /\bcapt(ain)?s?\b/i.test(t) && !/^\d/.test(t))) problem('captain_print');

  // Teams.
  const lines = pages.flatMap(teamLinesOf), known = lines.every(l => l.known);
  if (!known) problem('unknown_column');
  else if (lines.some(l => l.extra)) problem('extra_on_team_lines');
  const byAddress = venuesByAddress(lines), divNum = parseInt(head.number, 10);
  if (known && [...byAddress.values()].some(names => names.size > 1)) problem('two_venues_one_address');
  const placesOf = new Map();                                                          // the mirror: one name, two places
  for (const [at, names] of byAddress) for (const n of names.keys()) placesOf.set(n, (placesOf.get(n) || new Set()).add(at));
  if (known && [...placesOf.values()].some(s => s.size > 1)) problem('one_venue_two_addresses');
  const teams = [], open = [], unread = [], seen = new Map();
  for (const l of lines) {
    const n = parseInt(l.number, 10), slot = n % 100;
    if (Math.floor(n / 100) !== divNum || slot < 1) { problem('team_number_not_this_division', { team: l.number }); continue; }
    const same = JSON.stringify([l.name?.s, l.venue?.s]);
    if (seen.has(slot)) { if (seen.get(slot) !== same) problem('slot_repeated', { team: l.number }); continue; }      // a list printed again on the next page is fine
    seen.set(slot, same);
    if (!l.name) { problem('team_name_unread', { team: l.number }); continue; }
    let name = l.name.s, venue = null;
    if (isPlaceholderVenue(name)) { open.push(slot); continue; }                       // an unfilled slot: TBA, BYE
    if (l.touches) problem('name_touches_venue', { team: l.number });
    if (l.pieces) problem('name_in_pieces', { team: l.number });
    const ranOver = l.name.end > VENUE_X - OFF + 1;                                     // the name ran into the venue column
    if (known && l.venue) venue = isPlaceholderVenue(l.venue.s) ? null : l.venue.s;
    else if (known) {
      const there = byAddress.get(addressOf(l));
      if (there && there.size === 1) venue = [...there.values()][0];
      if (!venue) unread.push(l.number);
      if (ranOver) {                                                                    // then the venue is stuck to the name
        if (venue && name.length > venue.length && name.endsWith(venue)) name = name.slice(0, -venue.length).trim();
        else problem('name_may_hold_venue', { team: l.number });
      }
    }
    teams.push({ slot, number: l.number, name, venue });
  }
  teams.sort((a, b) => a.slot - b.slot); open.sort((a, b) => a - b);
  if (!teams.length) problem('no_teams');
  else if (known && !teams.some(t => t.venue)) problem('no_venue_at_all');

  // Weeks, across page breaks.
  const bySlot = new Map(teams.map(t => [t.slot, t])), isOpen = new Set(open), rows = [];
  const out = { removed: 0 };                                                          // matchups left out, for checks/tools/real-count.mjs
  let lastWeek = 0, lastDate = '';
  const dated = datedLines(texts.flat());
  if (dated.unused) problem('line_unused');
  for (const e of dated) {
    const where = e.week === null ? (e.date ? { date: e.date } : {}) : { week: e.week };
    if (e.week !== null) { if (e.week !== lastWeek + 1) problem('week_number_gap', where); lastWeek = e.week; }
    if (!e.date) { problem('date_unread', where); continue; }
    if (e.date < lastDate) problem('dates_out_of_order', where);                          // two weeks on one night are real
    if (e.date > lastDate) lastDate = e.date;

    if (!e.pairs.length && !e.unread) {
      const label = e.words.match(RE_BREAK);
      if (/^Playoff/i.test(e.words) && e.week !== null) rows.push({ kind: 'playoff', week: e.week, date: e.date });
      else if (label) rows.push({ kind: 'noplay', week: null, date: e.date, label: LABELS[label[1].toLowerCase()] });
      else if (RE_SPECIAL.test(e.words)) problem('special_night', where);
      else if (e.week === null) { rows.push({ kind: 'noplay', week: null, date: e.date, label: 'No Play' }); problem('break_words_unknown', where); }
      else if (e.words) problem('week_words_unknown', where);
      else problem(e === dated.at(-1) ? 'week_without_matchups' : 'week_empty_midway', where);
      continue;
    }
    if (e.week === null) { problem('week_line_without_number', where); continue; }
    if (e.unread) problem('matchup_unread', where);
    if (day && weekdayOf(e.date) !== day) problem('date_not_on_division_night', where);
    const used = new Map(), alone = [];
    let dropped = 0, leftOut = 0;
    const use = slot => used.set(slot, (used.get(slot) || 0) + 1);
    for (const [h, a] of e.pairs) {
      const [hk, ak] = [h, a].map(s => s === 'TD' ? 'none' : bySlot.has(s) ? 'team' : isOpen.has(s) ? 'none' : 'missing');
      // A team that isn't on the list was removed (operator, 2026-12-15). Its matchup goes; a team it leaves
      // without an opponent is settled after the week's other matchups are known.
      if (hk === 'missing' || ak === 'missing') { out.removed++; leftOut++; const s = hk === 'team' ? h : ak === 'team' ? a : null; if (s === null) problem('removed_team_matchup', where); else alone.push(s); continue; }
      if (h === 'TD' || a === 'TD') dropped++;
      if (hk === 'team' && ak === 'team') { rows.push({ kind: 'match', week: e.week, date: e.date, home: h, away: a }); use(h); use(a); }
      else if (hk === 'team' || ak === 'team') { const s = hk === 'team' ? h : a; rows.push({ kind: 'bye', week: e.week, date: e.date, home: s }); use(s); }
    }
    for (const s of alone) {
      if (used.has(s)) { problem('removed_team_matchup', where); continue; }             // it has its real match that week
      rows.push({ kind: 'bye', week: e.week, date: e.date, home: s }); use(s); problem('opponent_removed', { ...where, team: bySlot.get(s).number });
    }
    // Every team appears exactly once in every week, as a match or a bye, unless the print says it was dropped.
    for (const [slot, n] of used) if (n > 1) problem('team_twice_in_week', { ...where, team: bySlot.get(slot).number });
    const missing = teams.filter(t => !used.has(t.slot));
    if (e.unread || missing.length <= dropped) continue;
    // In a week that also names a removed team, a team with no matchup is part of the same change: a no-play day.
    // In any other week it may be something misread, so it needs a look.
    for (const t of missing) {
      if (!leftOut) { problem('team_missing_in_week', { ...where, team: t.number }); continue; }
      rows.push({ kind: 'bye', week: e.week, date: e.date, home: t.slot }); problem('no_matchup_in_week', { ...where, team: t.number });
    }
  }
  if (!rows.some(r => r.kind === 'match')) problem('no_weeks');

  problems.sort((a, b) => a.rule.localeCompare(b.rule) || (a.week || 0) - (b.week || 0) || String(a.team || a.date || '').localeCompare(String(b.team || b.date || '')));
  const body = { session, number: head.number, name: String(head.name || '').trim(), day, time, teams, open, rows };
  const playing = rows.filter(r => r.kind === 'match' || r.kind === 'bye');
  const count = kind => rows.filter(r => r.kind === kind).length;
  return {
    ...body, unread, problems, removed: out.removed,
    counts: { teams: teams.length, venues: new Set(teams.filter(t => t.venue).map(t => t.venue.toLowerCase())).size, matches: count('match'), weeks: new Set(playing.map(r => r.week)).size,
      byes: count('bye'), noplay: count('noplay'), playoff: count('playoff'), unread: unread.length },
    fingerprint: await sha256Hex(JSON.stringify(body)),
  };
}

// ---- the file -----------------------------------------------------------------------------------

// Reads every division in a PDF. `pdfjsLib` is pdf.js (the page's own copy); `bytes` is the file's content.
export async function readSchedule(pdfjsLib, bytes) {
  let pdf;
  try { pdf = await pdfjsLib.getDocument({ data: bytes, useSystemFonts: true, disableFontFace: true, isEvalSupported: false, verbosity: 0 }).promise; }
  catch (e) { throw e && e.name === 'InvalidPDFException' ? new NotASchedule() : e; }          // only a file that is no PDF is "not a schedule"
  const found = [], lost = [];                       // found: { head, session, pages: [items, ...], weeks: Set, problems }
  let skipped = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const items = await itemsOf(await pdf.getPage(p));
    const texts = rowsOf(items, 5).map(textOf), dated = datedLines(texts);
    const isSchedule = dated.some(e => e.pairs.length) || teamLinesOf(items).length > 0;
    const head = isSchedule || texts.some(t => RE_SESSION.test(t)) ? _parsePageItems(items.map(i => ({ ...i }))).division : null;
    const weeks = new Set(dated.map(e => e.week).filter(w => w !== null));
    if (head) {
      const sm = texts.map(t => t.match(RE_SESSION)).find(Boolean), session = sm ? sm[1] + ' ' + sm[2] : null;
      const same = found.find(f => f.head.number === head.number && f.session === session);
      if (!same) { found.push({ head, session, pages: [items], weeks, problems: [] }); continue; }
      if (![...weeks].some(w => same.weeks.has(w))) { same.pages.push(items); weeks.forEach(w => same.weeks.add(w)); continue; }      // it runs on, under its own heading
      if (same.pages.some(q => JSON.stringify(q.map(i => i.str)) === JSON.stringify(items.map(i => i.str)))) continue;                 // the same page again
      found.push({ head, session, pages: [items], weeks, problems: [{ rule: 'division_twice_in_file' }] });
    } else if (found.length && (isSchedule || weeks.size)) {
      found.at(-1).pages.push(items); weeks.forEach(w => found.at(-1).weeks.add(w));                                                  // it runs on, with no heading
    } else if (isSchedule) lost.push(p);
    else skipped++;                                                                                                                    // a cover sheet or a blank page
  }
  if (!found.length) throw new NotASchedule();
  for (const page of lost) found[0].problems.push({ rule: 'page_without_heading', page });
  const divisions = [];
  for (const f of found) divisions.push(await buildDivision(f));
  return { divisions, pages: pdf.numPages, skipped };
}

// What the admin side sends to the gatekeeper for one division (docs/plan.md, section 3).
// `venues` is filled in by the admin side with the operator's choice for each venue not seen before.
export function toSave(d, { force = false, venues = {} } = {}) {
  return {
    session: d.session, number: d.number, name: d.name, day: d.day, time: d.time,
    fingerprint: d.fingerprint, force,
    teams: d.teams.map(t => ({ slot: t.slot, number: t.number, name: t.name, venue: t.venue })),
    open: d.open.slice(),
    rows: d.rows.map(r =>
      r.kind === 'match' ? { kind: r.kind, week: r.week, date: r.date, home: r.home, away: r.away } :
      r.kind === 'bye' ? { kind: r.kind, week: r.week, date: r.date, home: r.home } :
      r.kind === 'playoff' ? { kind: r.kind, week: r.week, date: r.date } :
      { kind: r.kind, date: r.date, label: r.label }),
    venues,
  };
}
