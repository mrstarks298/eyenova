// Small helpers shared by every page.

// fetch wrapper: adds the CSRF header, sends/receives JSON, throws readable errors.
async function api(url, opts = {}) {
  const o = { method: opts.method || 'GET', headers: { 'X-Requested-With': 'fetch', ...(opts.headers || {}) } };
  if (opts.json !== undefined) {
    o.method = opts.method || 'POST';
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(opts.json);
  } else if (opts.body) {
    o.body = opts.body;                       // FormData for file uploads
    o.method = opts.method || 'POST';
  }
  let res;
  try { res = await fetch(url, o); }
  catch (e) { throw new Error('Could not reach the server. Check your connection and try again.'); }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON response */ }
  if (!res.ok) {
    const err = new Error(res.status === 401 ? 'Your session has expired. Sign in again.'
      : ((data && data.error) || 'Request failed (' + res.status + ')'));
    err.data = data;
    throw err;
  }
  return data;
}

// Build a DOM element. Text is added as text nodes, never as HTML, so patient
// data cannot inject markup.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) e.append(kid);
  return e;
}

function toast(msg, kind) {
  const box = document.getElementById('toast');
  const t = h('div', { class: kind === 'err' ? 'err' : '', role: kind === 'err' ? 'alert' : 'status' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), 3500);
}

// Simple modal. Returns {body, close}.
let modalCount = 0;
function openModal(title, width) {
  const previousFocus = document.activeElement;
  const titleId = 'dialog-title-' + (++modalCount);
  const body = h('div');
  const close = () => { back.remove(); if (previousFocus && previousFocus.isConnected) previousFocus.focus(); };
  const closeButton = h('button', { type: 'button', class: 'btn small', onclick: close, 'aria-label': 'Close dialog' }, 'Close');
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div', { class: 'modal-head' }, h('strong', { id: titleId }, title), closeButton),
    body);
  if (width) modal.style.width = width;
  const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } }, modal);
  back.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key !== 'Tab') return;
    const controls = [...modal.querySelectorAll('button, a[href], input, select, textarea, [tabindex="0"]')]
      .filter(element => !element.disabled && element.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  document.body.append(back);
  closeButton.focus();
  return { body, close };
}

async function withBusy(button, label, action) {
  if (button.disabled) return;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  button.setAttribute('aria-busy', 'true');
  try { return await action(); }
  finally {
    button.disabled = false;
    button.textContent = original;
    button.setAttribute('aria-busy', 'false');
  }
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
