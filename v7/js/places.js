// Monorail's Locations screen: each location's addresses (up to 10), when each last opened RackTime, a look at what that bar sees, and the
// switch that makes RackTime private.
//
// The addresses come from one answer of the gatekeeper (/v1/admin/places) and are shown here and nowhere else. Saving one
// mails nobody: the operator tells the bar. Removing one signs out whoever signed in with it.
//
// A ROW IS MADE ONCE AND CHANGED IN PLACE. Thirty addresses get typed in one after the other, so nothing here may move the
// cursor, rebuild a box or overwrite what is being typed: not a slow answer, not the look for news every half minute.
import { el, fill } from './dom.js';
import { get, post } from './gate.js';
import { fmtUpdated } from './copied.js';

const SHAPE = /^\S+@\S+\.\S+$/;
const NEWS_EVERY_MS = 30 * 1000, SURE_MS = 1000, MAX = 10;              // MAX: addresses a location may have, as the gatekeeper
const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const same = (typed, email) => typed.trim().toLowerCase() === (email || '');
// A gatekeeper from before several addresses (version 6, put back) gives one address a location. Shown, so nothing breaks;
// changing addresses then needs the pages of that version too. Applied to every answer, the refreshes included.
function older(answer) {
  for (const p of answer.places) if (!p.emails) { answer.older = true; p.emails = p.email ? [{ email: p.email, last_opened: p.last_opened, signed_in: p.signed_in }] : []; }
  return answer;
}

// `box` is where the screen goes; `pass` gives the operator's pass; `signedOut` is called when the pass is refused.
export async function drawPlaces(box, pass, signedOut) {
  let data = null, asking = false, sends = 0;                            // sends: so news asked for before a change is not believed after it
  const rows = [];                                                      // one per location: { p, show }
  const status = el('p', { class: 'status info', id: 'placesStatus', role: 'status', hidden: true });
  const say = (kind, words) => { status.className = 'status ' + kind; status.hidden = !words; fill(status, words); };
  const mode = el('p', { class: 'pv-line', id: 'mode' }), have = el('p', { class: 'pv-line', id: 'have' }), warn = el('p', { class: 'pv-warn', id: 'mailFailed', hidden: true });
  const choice = el('div', { id: 'private' }), list = el('div', { class: 'previews', id: 'places' });
  fill(box, el('section', { class: 'card' }, el('h2', null, 'Locations'), mode, have, warn, choice, status, list));
  say('info', 'Loading…');

  // Sends something. Gives the answer, or null when it did not work, having told `tell` why. `what` says what did not
  // happen, in the words of that action.
  async function send(path, body, tell = words => say('err', words), what = { not: 'Nothing was saved.', maybe: 'saved' }) {
    sends++;
    const a = await post(path, { pass: pass(), body });
    sends++;
    if (a.status === 200) return a.data;
    if (a.status === 401) { signedOut('You’re signed out on this browser.'); return null; }
    if (data.older && a.status === 404) return tell('This Monorail is newer than the service behind it: change addresses from the Monorail of the same version.', a.status), null;
    tell(a.status === 400 ? 'That doesn’t look like an email address. ' + what.not : a.status === 409 ? 'This location already has ' + MAX + ' addresses. Remove one first.'
      : a.status === 0 ? 'Monorail didn’t answer, so this may or may not have been ' + what.maybe + '. Try it again.' : 'That didn’t work. ' + what.not + ' Try it again.', a.status);
    return null;
  }

  function showTop() {
    const n = data.places.filter(p => p.emails.length).length, all = data.places.length;
    fill(mode, data.private ? 'RackTime is private. A location signs in and sees its own schedule, nobody else’s.'
      : 'RackTime is open to everyone, and stays so until you make it private. A location with an address can already sign in, at southportlandmetroapa.github.io/racktime/?signin=1');
    fill(have, n + ' of ' + many(all, 'location') + ' have an email.');
    warn.hidden = !data.mail_failed;
    fill(warn, data.mail_failed ? 'A location asked for its sign-in email on ' + fmtUpdated(data.mail_failed) + ' and it could not be sent. None has gone out since.' : '');
  }
  // The switch. "Yes" does nothing for its first second, so a double press on the first button cannot be the yes.
  function showChoice(focus) {
    const yes = () => {
      const b = button('yesPrivate', '', 'Yes, make it private', () => { if (b.getAttribute('aria-disabled') === 'false') turn(true); });
      b.setAttribute('aria-disabled', 'true'); setTimeout(() => b.setAttribute('aria-disabled', 'false'), SURE_MS);
      return b;
    };
    const n = data.places.filter(p => !p.emails.length).length;
    const button = (id, look, label, onclick) => el('button', { class: 'btn small' + look, type: 'button', id, onclick }, label);
    const turn = async on => {
      const a = await send('/v1/admin/private', { on });
      if (!a) return;
      data.private = a.private; asking = false;
      say('ok', a.private ? 'RackTime is private now. A page that is already open may keep showing what it has until it is opened again.' : 'RackTime is open to everyone again.');
      showTop(); showChoice(true);
    };
    fill(choice,
      asking && !data.private ? el('p', { class: 'pv-warn' }, 'Players’ links and QR codes will stop showing schedules.' + (n ? ' ' + many(n, 'location') + ' without an email will see nothing.' : '')) : null,
      el('div', { class: 'bar' }, data.private ? button('goPublic', ' outline', 'Open RackTime to everyone', () => turn(false))
        : !asking ? button('goPrivate', '', 'Make RackTime private', () => { asking = true; showChoice(true); })
          : [button('notNow', ' outline', 'Not now', () => { asking = false; showChoice(true); }), yes()]));
    if (focus) choice.querySelector('button').focus();
  }

  // One location: its addresses, each with when it last opened RackTime, a preview and Remove; and a box to add one more.
  // Only the list of addresses is ever redrawn. The box is made once and nothing but its owner types into it.
  function row(p) {
    let adding = 0, removing = null;
    // adding: how many are on their way; removing: the address whose Remove asks "sure?".
    // notes: what went wrong, by key, each kept until its cause is gone (see settle).
    const notes = new Map();
    const going = new Set();                                            // addresses whose removal is on its way
    const teller = (key, shown = key) => (words, status) => { notes.set(key, { text: (shown ? shown + ': ' : '') + words, status }); say('err', p.name + ': ' + words); show(); };
    const tell = teller('');
    // A note goes when its cause does: an add that did not happen once that address is on the location; one refused (400)
    // once another add works; "10 already" once there are fewer; a failed removal once the address is gone anyway.
    function settle(worked) {
      for (const [key, n] of notes) {
        const on = p.emails.some(e => e.email === key.replace(/^remove /, ''));
        if (key.startsWith('remove ') ? !on : key.includes('@') && (on || (worked && n.status === 400) || (n.status === 409 && !full()))) notes.delete(key);
      }
    }
    const input = el('input', { type: 'email', id: 'email-' + p.slug, autocomplete: 'off', placeholder: 'Add an address', 'aria-label': 'Add an email for ' + p.name, oninput: () => show(), onkeydown: e => { if (e.key === 'Enter') add(); } });
    const addButton = el('button', { class: 'btn small', type: 'button', id: 'add-' + p.slug, onclick: () => add() }, 'Add');
    const addresses = el('ul', { class: 'addrs', id: 'addrs-' + p.slug }), line = el('div', { class: 'pv-line' });
    const lookAs = async email => {
      notes.delete(''); show();
      const a = await send('/v1/admin/look', { slug: p.slug, email }, tell, { not: '', maybe: 'opened' });
      if (a) window.open('/racktime/#look=' + a.look, '_blank', 'noopener');
    };
    const look = el('button', { class: 'btn outline small', type: 'button', id: 'look-' + p.slug, onclick: () => lookAs(null) }, 'See what they see');
    const out = el('button', { class: 'btn outline small', type: 'button', id: 'out-' + p.slug, hidden: true, onclick: async () => {
      if (!await send('/v1/admin/place-out', { slug: p.slug }, tell)) return;
      const gone = new Set(p.emails.map(e => e.email));
      for (const x of data.places) for (const e of x.emails) if (gone.has(e.email)) e.signed_in = 0;
      const hit = data.places.filter(x => x.emails.some(e => gone.has(e.email)));
      say('ok', 'Signed out: ' + hit.map(x => x.name).join(', ') + '.'); showRows();
    } }, 'Sign them out');
    const node = el('article', { class: 'pv place' }, el('div', { class: 'pv-head' }, el('div', { class: 'pv-title' }, p.name), look, out), addresses,
      el('div', { class: 'place-email' }, input, addButton), line);
    const full = () => p.emails.length >= MAX;
    // Not `disabled` on Add: that would drop the keyboard's place. The box is emptied the moment its address is sent, so the
    // next one can be typed at once and never mixes with the one on its way.
    function show() {
      const typed = input.value.trim();
      const failed = [...notes.values()].map(n => n.text).join(' ');
      node.classList.toggle('saved', p.emails.length > 0 && !failed); line.classList.toggle('pv-warn', !!failed);
      input.readOnly = full();
      addButton.setAttribute('aria-disabled', String(!typed || full()));
      look.hidden = p.emails.length > 0;                                 // with addresses, each has its own preview
      out.hidden = !p.emails.some(e => e.signed_in);
      fill(line, failed || (adding ? 'Adding…' : full() ? 'This location has ' + MAX + ' addresses, the most it can have.' : !p.emails.length ? 'No email yet.' : ''));
      line.hidden = !line.textContent;
      const kept = document.activeElement && addresses.contains(document.activeElement) ? document.activeElement.id : null;
      fill(addresses, p.emails.map((e, i) => el('li', { class: 'addr' },
        el('span', { class: 'addr-email' }, e.email),
        el('span', { class: 'addr-when' }, e.last_opened ? 'Last opened ' + fmtUpdated(e.last_opened) + (e.signed_in ? '' : ' · signed out') : 'Never signed in'),
        // Ids end in --<n>: a slug never has two dashes in a row, so no id can be another location's.
        el('span', { class: 'addr-do' }, going.has(e.email) ? el('span', { class: 'addr-when' }, 'Removing…') : removing === e.email
          ? [el('button', { class: 'btn small danger', type: 'button', id: 'sure-' + p.slug + '--' + i, 'aria-label': 'Yes, remove ' + e.email, onclick: () => remove(e.email) }, 'Remove it'),
             el('button', { class: 'btn outline small', type: 'button', id: 'keep-' + p.slug + '--' + i, 'aria-label': 'Keep ' + e.email, onclick: () => { removing = null; show(); document.getElementById('remove-' + p.slug + '--' + i)?.focus(); } }, 'Keep')]
          : [el('button', { class: 'btn outline small', type: 'button', id: 'look-' + p.slug + '--' + i, 'aria-label': 'See what ' + e.email + ' sees', onclick: () => lookAs(e.email) }, 'See what they see'),
             el('button', { class: 'btn outline small', type: 'button', id: 'remove-' + p.slug + '--' + i, 'aria-label': 'Remove ' + e.email + ' from ' + p.name, onclick: () => { removing = e.email; show(); document.getElementById('keep-' + p.slug + '--' + i)?.focus(); } }, 'Remove')]))));
      if (kept && document.getElementById(kept)) document.getElementById(kept).focus();
    }
    async function add() {
      const typed = input.value.trim();
      if (!typed || full()) return;
      if (!SHAPE.test(typed)) return tell('That doesn’t look like an email address. Nothing was saved.');
      input.value = ''; notes.delete('');
      if (p.emails.some(e => same(typed, e.email))) return show();
      adding++; show();
      const a = await send('/v1/admin/place-email-add', { slug: p.slug, email: typed }, teller(typed.toLowerCase()));
      if (a) settle(true);
      adding--;
      if (!a && !input.value.trim()) input.value = typed;                // not added: back in the box, to try again
      if (a) {
        notes.delete(a.email);
        const other = data.places.flatMap(x => x.emails).filter(e => e.email === a.email);
        if (!p.emails.some(e => e.email === a.email)) p.emails.push({ email: a.email, last_opened: Math.max(0, ...other.map(e => e.last_opened || 0)) || null, signed_in: other[0] ? other[0].signed_in : 0 });
        say('ok', a.email + ' can now sign in for ' + p.name + '.');
        showTop(); if (asking) showChoice();
      }
      show();
    }
    async function remove(email) {
      if (document.activeElement && addresses.contains(document.activeElement) && document.activeElement.matches(':focus-visible')) input.focus();   // the button is going
      removing = null; notes.delete('remove ' + email); going.add(email); show();   // no Keep from here on: it would not keep
      const a = await send('/v1/admin/place-email-remove', { slug: p.slug, email }, teller('remove ' + email, email), { not: 'The address was not removed.', maybe: 'removed' });
      going.delete(email);
      if (a) {
        p.emails = p.emails.filter(e => e.email !== email);
        if (!data.places.some(x => x.emails.some(e => e.email === email))) for (const x of data.places) for (const e of x.emails) if (e.email === email) e.signed_in = 0;
        say('ok', email + ' can no longer sign in for ' + p.name + '. Anyone signed in with it ' + (data.places.some(x => x.emails.some(e => e.email === email)) ? 'still sees its other locations.' : 'is signed out.'));
        showTop(); if (asking) showChoice();
      }
      show();
      if (document.activeElement === document.body) input.focus();
    }
    show();
    return { p, node, show, typing: () => adding > 0 || removing !== null || going.size > 0, take: fresh => {
      p.emails = fresh.emails;
      if (input.value.trim() && p.emails.some(e => same(input.value, e.email))) input.value = '';   // saved after all, or elsewhere
      settle(false);
      show();
    } };
  }
  const showRows = () => rows.forEach(r => r.show());

  const a = await get('/v1/admin/places', { pass: pass() });
  if (a.status === 401) return signedOut('You’re signed out on this browser.');
  if (a.status !== 200) return say('err', 'Couldn’t reach Monorail. Open this again in a moment.');
  data = a.data;
  older(data);
  say('info', '');
  showTop(); showChoice();
  rows.push(...data.places.map(row));
  fill(list, rows.map(r => r.node));

  // News: who has signed in since, and what was changed on another computer. A row being typed in or saved is left alone.
  const timer = setInterval(async () => {
    if (!list.isConnected) return clearInterval(timer);
    if (document.hidden) return;
    const before = sends, b = await get('/v1/admin/places', { pass: pass() });
    if (!list.isConnected) return;
    if (b.status === 401) { clearInterval(timer); return signedOut('You’re signed out on this browser.'); }       // and the addresses off the screen
    if (b.status !== 200 || before !== sends) return;
    older(b.data); data.older = b.data.older;
    for (const fresh of b.data.places) { const r = rows.find(x => x.p.slug === fresh.slug); if (r && !r.typing()) r.take(fresh); }
    const turned = data.private !== b.data.private;
    data.private = b.data.private; data.mail_failed = b.data.mail_failed;
    showTop(); if (turned) showChoice();
  }, NEWS_EVERY_MS);
}
