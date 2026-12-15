// Starts the right side of Monorail: the public schedule, or with ?admin=1 the operator's side.
// The public page never mentions the operator's side and does not load its code.
if (new URLSearchParams(location.search).get('admin') === '1') {
  import('./admin.js').then(m => m.start());
} else {
  import('./public.js').then(m => m.start());
}
