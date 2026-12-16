// Monorail's Locations screen: each location's email, who has opened RackTime with it, a look at what that bar sees, and the
// switch that makes RackTime private.
//
// The addresses come from one answer of the gatekeeper (/v1/admin/places) and are shown here and nowhere else. Saving one
// mails nobody: the operator tells the bar.
//
// A ROW IS MADE ONCE AND CHANGED IN PLACE. Thirty addresses get typed in one after the other, so nothing here may move the
// cursor, rebuild a box or overwrite what is being typed: not a slow answer, not the look for news every half minute.
import { el, fill } from './dom.js';
import { get, post } from './gate.js';
import { fmtUpdated } from './copied.js';

const SHAPE = /^\S+@\S+\.\S+$/;
const NEWS_EVERY_MS = 30 * 1000, SURE_MS = 1000;
const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const same = (typed, email) => typed.trim().toLowerCase() === (email || '');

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

  // Sends something. Gives the answer, or null when it did not work, having told `tell` why.
  async function send(path, body, tell = words => say('err', words)) {
    sends++;
    const a = await post(path, { pass: pass(), body });
    sends++;
    if (a.status === 200) return a.data;
    if (a.status === 401) { signedOut('You’re signed out on this browser.'); return null; }
    tell(a.status === 400 ? 'That doesn’t look like an email address. Nothing was saved.' : a.status === 0 ? 'Monorail didn’t answer, so this may or may not have been saved. Try it again.' : 'That didn’t work. Nothing was saved. Try it again.');
    return null;
  }

  function showTop() {
    const n = data.places.filter(p => p.email).length, all = data.places.length;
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
    const n = data.places.filter(p => !p.email).length;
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

  function row(p) {
    let saving = false, failed = '';                                    // failed: what went wrong with this one, kept in its own row until it is put right
    const input = el('input', { type: 'email', id: 'email-' + p.slug, value: p.email || '', autocomplete: 'off', 'aria-label': 'Email for ' + p.name, oninput: () => show(), onkeydown: e => { if (e.key === 'Enter') save(); } });
    const button = el('button', { class: 'btn small', type: 'button', id: 'save-' + p.slug, onclick: () => save() }, 'Save');
    const line = el('div', { class: 'pv-line' });
    const out = el('button', { class: 'btn outline small', type: 'button', id: 'out-' + p.slug, hidden: true, onclick: async () => {
      if (!await send('/v1/admin/place-out', { slug: p.slug })) return;
      const gone = data.places.filter(x => x.email === p.email);
      for (const x of gone) x.signed_in = 0;
      say('ok', 'Signed out: ' + gone.map(x => x.name).join(', ') + '.'); showRows();
    } }, 'Sign them out');
    const node = el('article', { class: 'pv place' },
      el('div', { class: 'pv-head' }, el('div', { class: 'pv-title' }, p.name),
        el('button', { class: 'btn outline small', type: 'button', id: 'look-' + p.slug, onclick: async () => {
          const a = await send('/v1/admin/look', { slug: p.slug });
          if (a) window.open('/racktime/#look=' + a.look, '_blank', 'noopener');
        } }, 'See what they see'), out),
      el('div', { class: 'place-email' }, input, button), line);
    // Not `disabled` on Save: that would drop the keyboard's place. The box is locked while its address is on its way.
    function show() {
      const idle = !saving && same(input.value, p.email);
      if (idle) failed = '';
      node.classList.toggle('saved', !!p.email && !failed); line.classList.toggle('pv-warn', !!failed);
      input.readOnly = saving;
      button.setAttribute('aria-disabled', String(saving || idle));
      fill(button, saving ? 'Saving…' : 'Save');
      out.hidden = !p.signed_in;
      fill(line, failed ? failed : !p.email ? 'No email yet.' : p.last_opened ? 'Last opened ' + fmtUpdated(p.last_opened) + (p.signed_in ? '' : ' · signed out') : 'Never signed in.');
    }
    async function save() {
      const typed = input.value.trim();
      if (saving || same(typed, p.email)) return;
      const tell = words => { failed = words; say('err', p.name + ': ' + words); };
      if (typed && !SHAPE.test(typed)) { tell('That doesn’t look like an email address. Nothing was saved.'); return show(); }
      saving = true; failed = ''; show();
      const was = p.email, a = await send('/v1/admin/place-email', { slug: p.slug, email: typed || null }, tell);
      saving = false;
      if (a) {
        const other = a.email && data.places.find(x => x !== p && x.email === a.email);
        Object.assign(p, { email: a.email, last_opened: other ? other.last_opened : null, signed_in: other ? other.signed_in : 0 });
        input.value = a.email || '';
        say('ok', a.email ? p.name + ' is saved.' + (was && was !== a.email ? ' The old address can no longer see it.' : '') : p.name + ' has no email now, so nobody can sign in for it.');
        showTop(); if (asking) showChoice();
      }
      show();
    }
    show();
    return { p, node, show, typing: fresh => saving || !(same(input.value, p.email) || same(input.value, fresh.email)), take: fresh => {
      const moved = fresh.email !== p.email;                            // changed elsewhere: then also in a box the cursor is merely standing in
      Object.assign(p, fresh);
      if (moved) { input.value = p.email || ''; failed = ''; }
      show();
    } };
  }
  const showRows = () => rows.forEach(r => r.show());

  const a = await get('/v1/admin/places', { pass: pass() });
  if (a.status === 401) return signedOut('You’re signed out on this browser.');
  if (a.status !== 200) return say('err', 'Couldn’t reach Monorail. Open this again in a moment.');
  data = a.data;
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
    for (const fresh of b.data.places) { const r = rows.find(x => x.p.slug === fresh.slug); if (r && !r.typing(fresh)) r.take(fresh); }
    const turned = data.private !== b.data.private;
    data.private = b.data.private; data.mail_failed = b.data.mail_failed;
    showTop(); if (turned) showChoice();
  }, NEWS_EVERY_MS);
}
