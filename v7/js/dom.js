// The only way the pages put anything on the screen.
//
// Names come from a PDF or from the gatekeeper and are treated as plain text: they are only ever set as
// text nodes. This file has no way to turn text into markup, and no other file may (a test searches
// site/js for innerHTML and its relatives). Attributes are limited to the list below; `href` only takes
// addresses inside this page, and the one address of the public page.

const ATTRS = new Set(['class', 'id', 'type', 'title', 'for', 'value', 'role', 'accept', 'tabindex', 'name', 'autocomplete', 'inputmode', 'placeholder',
                       'aria-label', 'aria-selected', 'aria-pressed', 'aria-live', 'aria-current']);
const FLAGS = new Set(['disabled', 'hidden', 'multiple', 'checked', 'selected']);

// el('div', { class: 'x', onclick: fn }, 'text', otherNode, null, [more])
export function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined) continue;
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (FLAGS.has(key)) node[key] = !!value;
    else if (key === 'href') {
      if (value !== '/racktime/' && !/^(\.\/)?(\?|#|$)/.test(value)) throw new Error('only addresses inside this page');
      node.setAttribute('href', value);
    } else if (ATTRS.has(key)) node.setAttribute(key, String(value));
    else throw new Error('attribute not allowed: ' + key);
  }
  add(node, kids);
  return node;
}

function add(node, kids) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    if (Array.isArray(kid)) add(node, kid);
    else if (kid instanceof Node) node.appendChild(kid);
    else node.appendChild(document.createTextNode(String(kid)));
  }
}

// Replaces everything inside `node`.
export function fill(node, ...kids) {
  node.replaceChildren();
  add(node, kids);
}

export function empty(emoji, title, message, ...more) {
  return el('div', { class: 'empty' },
    emoji ? el('span', { class: 'empty-emoji' }, emoji) : null,
    el('div', { class: 'empty-title' }, title),
    message ? el('div', { class: 'empty-msg' }, message) : null,
    more);
}
