// Monorail, the operator's online admin: sign in, drop schedule PDFs, look at what was read, save.
//
// SIGNING IN. One button mails a link to the office Gmail; there is nowhere to type an address. The link
// is this page with #in=<secret>: the part after # is never sent to the web server. Opening it shows a
// "Sign in" button and nothing is used up until it is pressed, so a mail scanner opening the link does no
// harm. The pass is kept in this browser until Log out; it has no expiry.
// KNOWN RISK, accepted by the operator (docs/baseline.md, section 5): every page on this web address
// shares one browser storage, so a flaw in another app's page could read the pass.
//
// DROPPING. The PDF is read here, in the browser. It is never sent anywhere. What is sent is exactly what
// site/reader/read.js toSave() builds: teams, venues, weeks and dates.
import { el, fill } from './dom.js';
import { get, post } from './gate.js';
import { drawPlaces } from './places.js';
import { countsLine, stopsOf, looksOf, notesOf, saveTrouble } from './words.js';

const PASS_KEY = 'monorail.pass';
const view = () => document.getElementById('view');
const passNow = () => localStorage.getItem(PASS_KEY);

export async function start() {
  window.addEventListener('hashchange', open);
  open();
}

async function open() {
  const m = location.hash.match(/^#in=([A-Za-z0-9_-]{43})$/);
  if (!m) return passNow() ? drawDesk() : drawAsk();
  // Opening an old link again while signed in must not say "ask for a new one", and must not leave two live
  // passes behind one browser. If the pass here still works, go to the desk and leave the link alone.
  if (passNow()) {
    const a = await get('/v1/admin/state?session=Spring%202020', { pass: passNow() });
    if (a.status === 200) { dropHash(); return drawDesk(); }
    if (a.status === 401) localStorage.removeItem(PASS_KEY);
  }
  drawLink(m[1]);
}
const dropHash = () => history.replaceState(null, '', location.pathname + location.search);

// ---- signing in ---------------------------------------------------------------------------------

function drawAsk(note, kind = 'info') {
  const status = el('p', { class: 'status ' + kind, role: 'status', hidden: !note }, note || '');
  const button = el('button', { class: 'btn', type: 'button', id: 'ask', onclick: async () => {
    button.disabled = true;
    const a = await post('/v1/auth/ask');
    const [k, words] = a.status === 200 && a.data.already ? ['ok', 'A link is already on its way. Look in the office Gmail; it can take a minute.']
      : a.status === 200 ? ['ok', 'Sent. Open the link in the office Gmail. It works once, for 15 minutes.']
      : a.status === 0 ? ['err', 'Couldn’t reach Monorail. Check the connection and try again.']
      : a.data && a.data.error === 'sender_unsure' ? ['err', 'The mail service didn’t answer. The link may still arrive: look in the office Gmail before asking again.']
      : ['err', 'The email couldn’t be sent. Try again in a few minutes.'];
    status.className = 'status ' + k; status.hidden = false; fill(status, words);
    button.disabled = false;
  } }, 'Email me a sign-in link');
  fill(view(), el('section', { class: 'card signin' }, el('h2', null, 'Sign in'), button, status));
}

function drawLink(secret) {
  const status = el('p', { class: 'status err', role: 'status', hidden: true });
  const button = el('button', { class: 'btn', type: 'button', id: 'redeem', onclick: async () => {
    button.disabled = true;
    const a = await post('/v1/auth/redeem', { body: { secret } });
    if (a.status === 200) {
      const old = passNow();
      localStorage.setItem(PASS_KEY, a.data.pass);
      if (old) post('/v1/auth/out', { pass: old });                  // one browser, one pass: the earlier one ends now
      dropHash();
      return drawDesk();
    }
    if (a.status !== 401 && a.status !== 400) { button.disabled = false; status.hidden = false; return fill(status, 'Couldn’t reach Monorail, so you’re not signed in yet. Try again in a moment.'); }
    dropHash();
    drawAsk('That link is used up or too old. Ask for a new one.', 'err');
  } }, 'Sign in');
  fill(view(), el('section', { class: 'card signin' }, el('h2', null, 'Sign in on this browser'), button,
    el('p', { class: 'hint' }, 'You stay signed in here until you log out.'), status));
}

function signedOut(note) {
  localStorage.removeItem(PASS_KEY);
  previews = []; refused = []; waiting = []; venues = []; busy = false; states.clear(); choices.clear();
  drawAsk(note, 'info');
}

async function leave(everywhere) {
  const a = await post(everywhere ? '/v1/auth/out-everywhere' : '/v1/auth/out', { pass: passNow() });
  if (a.status === 200 || a.status === 401) return signedOut(everywhere ? 'Signed out on every device.' : 'Logged out.');
  const s = document.getElementById('leaveStatus');
  if (s) { s.hidden = false; fill(s, 'Couldn’t reach Monorail, so you are still signed in. Try again.'); }
}

// ---- the desk: drop, look, save -----------------------------------------------------------------

let previews = [];              // { key, d, state: 'new'|'updated'|'same'|'bad'|'saved'|'failed'|'checking', looked, note }
let refused = [];               // file names that were not schedules, as the operator sees them in their own folder
const states = new Map();       // session name -> what the gatekeeper holds for it
let venues = [];                // every venue the gatekeeper knows, as of the last answer
const choices = new Map();      // printed venue key -> the slug of the known venue it was joined to
let waiting = [];               // files dropped while others were being read
let busy = false;

const keyOf = name => name.trim().toLowerCase().replace(/\s+/g, ' ');            // the gatekeeper's own rule
const loose = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');

function say(kind, words, again) {
  const s = document.getElementById('status');
  if (s) { s.className = 'status ' + kind; s.hidden = !words; fill(s, words, again ? [' ', el('button', { class: 'btn outline small', type: 'button', id: 'again', onclick: again[1] }, again[0])] : null); }
}

// The frame around both screens. What was dropped on Schedules is kept while looking at Locations.
function frame(on) {
  const tab = (id, label, draw) => el('button', { class: 'tab' + (on === id ? ' active' : ''), type: 'button', id: 'tab-' + id, 'aria-current': on === id ? 'true' : null, onclick: draw }, label);
  const inside = el('div', { id: 'inside' });
  document.getElementById('subline').textContent = on === 'locations' ? 'Locations' : 'Schedules';
  fill(view(),
    el('div', { class: 'bar tabs' }, tab('schedules', 'Schedules', drawDesk), tab('locations', 'Locations', drawLocations), el('span', { class: 'grow' }),
      el('a', { class: 'btn outline small', href: '/racktime/' }, 'See RackTime'),
      el('button', { class: 'btn outline small', type: 'button', id: 'out', onclick: () => leave(false) }, 'Log out'),
      el('button', { class: 'btn outline small', type: 'button', id: 'outAll', onclick: () => leave(true) }, 'Sign out everywhere')),
    el('p', { class: 'status err', id: 'leaveStatus', role: 'status', hidden: true }), inside);
  return inside;
}
function drawLocations() { drawPlaces(frame('locations'), passNow, signedOut); }

function drawDesk() {
  const picker = el('input', { type: 'file', id: 'files', accept: 'application/pdf', multiple: true, hidden: true,
    onchange: () => { take([...picker.files]); picker.value = ''; } });
  const zone = el('button', { class: 'drop-zone', type: 'button', id: 'drop', onclick: () => picker.click(),
    ondragover: e => { e.preventDefault(); zone.classList.add('over'); },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: e => { e.preventDefault(); zone.classList.remove('over'); take([...e.dataTransfer.files]); } },
    el('span', { class: 'dz-title' }, 'Drop schedule PDFs here, or click to choose'),
    el('span', { class: 'dz-sub' }, 'Several at once is fine. They are read on this computer and never uploaded.'));
  fill(frame('schedules'),
    el('section', { class: 'card' },
      el('h2', null, 'Schedules'),
      zone, picker,
      el('div', { class: 'bar' },
        el('button', { class: 'btn', type: 'button', id: 'saveChanges', onclick: () => save(false) }, 'Save changes'),
        el('button', { class: 'btn outline', type: 'button', id: 'saveAll', title: 'Saves every schedule below again and re-stamps its updated date, changed or not', onclick: () => save(true) }, 'Save all'),
        el('button', { class: 'btn outline', type: 'button', id: 'clear', onclick: () => { previews = []; refused = []; waiting = []; say('info', ''); drawPreviews(); } }, 'Clear')),
      el('p', { class: 'status info', id: 'status', role: 'status', hidden: true }),
      el('div', { class: 'previews', id: 'previews' })));
  drawPreviews();
}

// A file dropped beside the drop zone must not make the browser open it.
for (const type of ['dragover', 'drop']) window.addEventListener(type, e => e.preventDefault());

// pdf.js reads in a worker. The worker is started from a blob, not from its file, because the page's security
// rule covers a blob worker and does not cover one started from a file: a PDF that broke pdf.js could
// otherwise send what it read to any address. One worker serves every file.
const READ_WAIT_MS = 60 * 1000;
let reader, worker, broken;
async function readFile(file) {
  if (!reader) {
    const [pdfjs, read] = await Promise.all([import('../vendor/pdfjs/pdf.min.mjs'), import('../reader/read.js')]);
    reader = { pdfjs, ...read };
  }
  if (!worker) {
    const from = URL.createObjectURL(new Blob(['import ' + JSON.stringify(new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href) + ';'], { type: 'text/javascript' }));
    worker = new Worker(from, { type: 'module' });
    broken = new Promise((_, no) => worker.addEventListener('error', () => no(new Error('broken'))));
    broken.catch(() => {});
    try { reader.pdfjs.GlobalWorkerOptions.workerPort = worker; } catch (e) { worker.terminate(); worker = null; throw e; }
  }
  const late = new Promise((_, no) => setTimeout(() => no(new Error('late')), READ_WAIT_MS));
  try { return await Promise.race([reader.readSchedule(reader.pdfjs, new Uint8Array(await file.arrayBuffer())), late, broken]); }
  catch (e) {
    if (e.message === 'late' || e.message === 'broken') { worker.terminate(); worker = null; }            // a file that hangs must not hold up the next
    throw e;
  }
}

async function take(files) {
  waiting.push(...files);
  if (busy || !waiting.length) return;
  busy = true;
  refused = [];
  let done = 0;
  while (waiting.length) {
    const file = waiting.shift();
    say('info', 'Reading ' + (++done) + ' of ' + (done + waiting.length) + '…');
    let read;
    try { read = await readFile(file); }
    catch (e) { refused.push({ name: file.name, words: e && e.name === 'NotASchedule' ? e.message : e && e.message === 'broken' ? 'The part that reads PDFs didn’t load. Reload this page and drop it again.' : 'This file couldn’t be read' }); continue; }
    if (!passNow()) return signedOut('You’re signed out on this browser.');      // in another tab, meanwhile
    for (const d of read.divisions) {
      const key = d.session + '|' + d.number;                    // the same division dropped again replaces the earlier one
      previews = previews.filter(p => p.key !== key);
      previews.push({ key, d, state: 'checking', looked: false, note: '' });
    }
  }
  say('info', '');
  await compare();
}

// Finds out what each preview would change. Until the gatekeeper has answered, nothing is known: no "New", no
// venue choices, no saving.
async function compare() {
  busy = true;
  for (const session of new Set(previews.filter(p => p.state === 'checking').map(p => p.d.session).filter(Boolean)))
    if (!await fetchState(session)) { busy = false; return drawPreviews(); }
  for (const p of previews) if (p.state === 'checking') judge(p);
  busy = false;
  say('info', '');                                                               // whatever it complained about is over
  drawPreviews();
  return take([]);                                                               // files dropped meanwhile
}

async function fetchState(session) {
  const a = await get('/v1/admin/state?session=' + encodeURIComponent(session), { pass: passNow() });
  if (a.status === 401) { signedOut('You’re signed out on this browser.'); return false; }
  if (a.status !== 200) { say('err', 'Couldn’t reach Monorail, so nothing can be compared or saved yet.', ['Try again', compare]); return false; }
  states.set(session, a.data);
  venues = a.data.venues;
  return true;
}

function judge(p) {
  if (stopsOf(p.d.problems).length) { p.state = 'bad'; return; }
  const held = states.get(p.d.session).divisions.find(x => x.number === p.d.number);
  p.state = !held ? 'new' : held.fingerprint === p.d.fingerprint ? 'same' : 'updated';
}

const knownVenue = name => venues.some(v => v.names.includes(keyOf(name)));
// Each new venue once, whatever capitals it is printed in: the gatekeeper counts those as one name.
const newVenues = d => { const seen = new Map(); for (const t of d.teams) if (t.venue && !knownVenue(t.venue) && !seen.has(keyOf(t.venue))) seen.set(keyOf(t.venue), t.venue); return [...seen.values()]; };

// Every new location is added by itself (operator, 2026-12-15: "auto-add all locations found"). One that looks
// like a location we already have is pointed out, with a way to join the two; nothing waits for an answer.
const lookalike = name => venues.find(v => { const a = loose(v.name), b = loose(name); return a === b || (a.length > 4 && b.length > 4 && (a.includes(b) || b.includes(a))); });
const choiceFor = name => choices.get(keyOf(name)) || 'new';

const held = p => !!states.get(p.d.session)?.divisions.some(x => x.number === p.d.number);
const canSave = p => !['bad', 'checking'].includes(p.state)
  && (!looksOf(p.d.problems).length || p.looked);

const BADGE = { new: 'New', updated: 'Updated', same: 'No change', saved: 'Saved', failed: 'Not saved', bad: 'Can’t be saved', checking: 'Checking…' };

function drawPreviews() {
  const box = document.getElementById('previews');
  if (!box) return;
  const at = box.contains(document.activeElement) ? document.activeElement.id : '';          // put the cursor back after drawing
  const order = { bad: 0, failed: 0, new: 1, updated: 1, checking: 1, same: 2, saved: 3 };
  fill(box,
    refused.map(r => el('div', { class: 'pv bad' }, el('div', { class: 'pv-head' }, el('div', { class: 'pv-title' }, r.name), el('span', { class: 'pv-badge' }, 'Refused')),
      el('div', { class: 'pv-err' }, r.words))),
    previews.slice().sort((a, b) => order[a.state] - order[b.state] || a.key.localeCompare(b.key)).map(drawPreview));
  if (at) document.getElementById(at)?.focus();
  const unsaved = previews.filter(p => ['new', 'updated', 'failed'].includes(p.state));
  document.getElementById('saveChanges').disabled = busy || !unsaved.some(canSave);
  document.getElementById('saveAll').disabled = busy || !previews.some(canSave);
  document.getElementById('clear').disabled = busy || !(previews.length + refused.length);
  if (previews.length && !unsaved.length && previews.every(p => p.state === 'same')) say('ok', 'Everything is up to date.');
}

function drawPreview(p) {
  const d = p.d, looks = looksOf(d.problems), done = p.state === 'saved';
  return el('article', { class: 'pv ' + p.state },
    el('div', { class: 'pv-head' },
      el('div', { class: 'pv-title' }, d.number + ' — ' + d.name),
      el('span', { class: 'pv-badge' }, BADGE[p.state])),
    el('div', { class: 'pv-line' }, [d.session, d.day, d.time].filter(Boolean).join(' · ')),
    el('div', { class: 'pv-line' }, countsLine(d.counts)),
    stopsOf(d.problems).map(w => el('div', { class: 'pv-err' }, w)),
    d.unread.map(t => el('div', { class: 'pv-warn' }, 'Couldn’t read the venue for team ' + t)),
    looks.map(w => el('div', { class: 'pv-warn' }, w)),
    notesOf(d.problems).map(w => el('div', { class: 'pv-line' }, w)),
    looks.length && !done ? el('label', { class: 'pv-venue' }, el('input', { type: 'checkbox', id: 'look-' + p.key, checked: p.looked, onchange: e => { p.looked = e.target.checked; drawPreviews(); } }), 'I checked this one against the PDF. Save it as read.') : null,
    done || ['bad', 'checking'].includes(p.state) ? null : [drawNew(newVenues(d).filter(v => choiceFor(v) === 'new')), newVenues(d).filter(lookalike).map(v => drawChoice(v, p.key))],
    p.note ? el('div', { class: 'pv-err' }, p.note) : null);
}

const drawNew = names => names.length ? el('div', { class: 'pv-line' }, 'Adds ' + names.length + ' new location' + (names.length === 1 ? '' : 's') + ': ' + names.slice().sort((a, b) => a.localeCompare(b)).join(', ') + '.') : null;

function drawChoice(name, key) {
  const now = choiceFor(name), like = lookalike(name), same = venues.find(v => v.slug === now);
  return el('label', { class: 'pv-venue' }, el('span', { class: 'grow pv-warn' }, name + ' looks like ' + like.name + '.',
      same ? el('span', { class: 'pv-line pv-same' }, 'From now on this name always means ' + same.name + '.') : null),
    el('select', { id: 'venue-' + key + '-' + keyOf(name), 'aria-label': 'What ' + name + ' is', onchange: e => { if (e.target.value === 'new') choices.delete(keyOf(name)); else choices.set(keyOf(name), e.target.value); drawPreviews(); } },
      el('option', { value: 'new', selected: now === 'new' }, 'Add it as new'),
      [like, ...venues.filter(v => v !== like)].map(v => el('option', { value: v.slug, selected: now === v.slug }, 'Same as ' + v.name))));
}

async function save(all) {
  if (busy) return;
  const list = previews.filter(p => canSave(p) && (all || ['new', 'updated', 'failed'].includes(p.state)));
  if (!list.length) return say('ok', 'Everything is up to date.');
  busy = true; drawPreviews();
  let saved = 0, failed = 0, gone = false;
  for (const p of list) {
    say('info', 'Saving ' + (saved + failed + 1) + ' of ' + list.length + '…');
    const decided = {};
    for (const v of newVenues(p.d)) { const c = choiceFor(v); decided[v] = c === 'new' ? { as: 'new' } : { as: 'same', slug: c }; }
    const a = await post('/v1/admin/division', { pass: passNow(), body: reader.toSave(p.d, { force: all, venues: decided }) });
    if (a.status === 401) { gone = true; break; }
    if (a.status === 200) { p.state = a.data.saved ? 'saved' : 'same'; p.note = ''; saved++; }
    else { p.state = 'failed'; p.note = saveTrouble(a.status, a.data, held(p)); failed++; }
    // A venue made by this save is known to the next one.
    if (a.status === 200 && Object.keys(decided).length && !await fetchState(p.d.session)) { busy = false; return drawPreviews(); }
  }
  busy = false;
  if (gone) return signedOut('You’re signed out on this browser. Not everything was saved.');
  drawPreviews();
  if (waiting.length) return take([]);                                          // files dropped while this was saving
  say(failed ? 'err' : 'ok', failed ? saved + ' saved, ' + failed + ' not saved.' : saved + (saved === 1 ? ' schedule saved.' : ' schedules saved.') + ' RackTime shows ' + (saved === 1 ? 'it' : 'them') + ' within a minute.');
}
