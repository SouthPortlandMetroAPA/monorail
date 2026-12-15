// Talks to the gatekeeper. Nothing else in the pages makes a request.
// Every call gives { status, data }. When the gatekeeper cannot be reached, or
// does not answer in time, status is 0.
import { GATE } from './config.js';

const WAIT_MS = 10 * 1000, WAIT_POST_MS = 40 * 1000;       // a save or a mail may take longer than a read

async function call(method, path, { body, pass } = {}) {
  const headers = {};
  if (pass) headers.Authorization = 'Bearer ' + pass;
  const init = { method, headers, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
  if (method === 'POST') { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body || {}); }
  // Not AbortSignal.timeout: older phones do not have it, and the page would never load on them.
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), method === 'POST' ? WAIT_POST_MS : WAIT_MS);
  init.signal = stop.signal;
  try {
    const answer = await fetch(GATE + path, init);
    let data = null;
    try { data = await answer.json(); } catch { if (answer.ok) return { status: 0, data: null }; }
    return { status: answer.status, data };
  } catch { return { status: 0, data: null }; } finally { clearTimeout(timer); }
}

export const get = (path, options) => call('GET', path, options);
export const post = (path, options) => call('POST', path, options);
