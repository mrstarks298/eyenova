// Doctor/staff screens adapted from the mentor-supplied HTML.

(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = t => String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const DOC = 'Doctor', STF = 'Staff', ADM='Admin';
const ACCESS = { intake:DOC, upload:DOC, dxfile:[DOC,ADM], rxfile:DOC, users:[DOC,STF,ADM], reg:[STF,ADM], disp:[STF,ADM], bill:[STF,ADM], report:[STF,ADM], fup:[STF,ADM], queue:[STF,ADM] };
const S = { sess:null, pid:null, pat:null, generation:0 };
const logoSrc = () => { const i = document.querySelector('.guide .logo'); return i ? i.src : ''; };
const fmtD = ts => new Date(ts).toLocaleDateString('en-GB', { timeZone:'Asia/Kolkata', day:'2-digit', month:'short', year:'numeric' });
const fmtT = ts => new Date(ts).toLocaleTimeString('en-IN', { timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit', second:'2-digit' });
const fmtDT = ts => fmtD(ts) + ', ' + fmtT(ts);
const money = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 });
const kb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
function toast(m) { const t = document.createElement('div'); t.className = 'sh-toast'; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }

/* The browser owns the view; Flask owns authentication, IDs and all records. */
const enc=new TextEncoder();
const b64=bytes=>{let out='';for(let at=0;at<bytes.length;at+=8192)out+=String.fromCharCode(...bytes.subarray(at,at+8192));return btoa(out);};
const unb64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const urls={patients:'patients',visits:'visits',queue:'queue',disp:'dispensing',bills:'bills',docs:'formats'};
const Backend={
  all:async store=>{if(!urls[store])throw new Error('Unsupported record type.');return api('/api/mentor/'+urls[store]);},
  get:async(store,key)=>{
    if(store==='patients')return (await api('/api/mentor/patients?code='+encodeURIComponent(key)))[0]||null;
    if(store==='docs'){const data=await api('/api/mentor/formats/'+encodeURIComponent(key));data.buf=unb64(data.data_url.split(',')[1]).buffer;data.size=data.buf.byteLength;return data;}
    throw new Error('Unsupported record type.');
  },
  put:async(store,value)=>{
    if(store!=='docs')throw new Error('Use the clinic save action for this record.');
    const data_url='data:'+value.type+';base64,'+b64(new Uint8Array(value.buf));
    return api('/api/mentor/formats',{json:{name:value.name,data_url,rect:value.rect}});
  }
};
const {put,get,all}=Backend;
const getMeta=async key=>{if(key!=='fmt-active')throw new Error('Unknown setting.');return (await api('/api/mentor/settings')).mentor_active_format_id||null;};
const setMeta=async(key,value)=>{if(key!=='fmt-active')throw new Error('Unknown setting.');return api('/api/mentor/settings',{method:'PUT',json:{mentor_active_format_id:value||null}});};

/* ---------- view plumbing ---------- */
const shell = () => $('shell');
function showShell(on) {
  document.documentElement.classList.toggle('sh-on', on);
  const it = $('intake'); if (it) { if (on) it.setAttribute('inert', ''); else it.removeAttribute('inert'); }
  if (on) shell().classList.remove('pr-receipt');
}
function setPatient(p) {
  if (S.pid && (!p || S.pid !== p.pid)) {
    if(S.cur==='intake' && window.__intake.dirty() && window.__intake.snap()!==S.savedSnap && !confirm('Discard unsaved notes and change patient?'))return false;
    window.__intake.reset(); S.visitId=null; S.savedSnap=null;
  }
  S.pat = p || null; S.pid = p ? p.pid : null;
  chip(); window.dispatchEvent(new CustomEvent('mentor:patient',{detail:S.pat}));
  return true;
}
function chip() {
  const c = $('pChip'); if (c) c.textContent = S.pat ? 'Patient: ' + S.pat.name + ' ' + S.pat.surname + ' (' + S.pat.pid + ')' : 'No patient selected';
}
const patName = p => p.name + ' ' + p.surname;
function frame(title, body, back = true) {
  const pc = S.pat ? '<span class="sh-chip">Patient: ' + esc(patName(S.pat)) + ' · ' + esc(S.pat.pid) + ' <button id="shClr" title="Clear patient">✕</button></span>' : '';
  shell().innerHTML = '<header class="sh-top"><div class="sh-brand"><img alt="" src="' + logoSrc() + '"><span>EyeNova</span></div><div class="sh-user">' + pc +
    '<span>' + esc(S.sess.name) + ' · ' + S.sess.role + '</span><button class="sh-btn ghost sm" id="shOut">Log out</button></div></header>' +
    '<main class="sh-main"><div class="sh-head">' + (back ? '<button class="sh-btn ghost" id="shBack">◀ Dashboard</button>' : '') + '<h1>' + title + '</h1></div>' + body + '</main>';
  $('shOut').onclick = logout;
  if ($('shBack')) $('shBack').onclick = () => go('dash');
  if ($('shClr')) $('shClr').onclick = () => { setPatient(null); go(S.cur, true); };
  shell().scrollTop = 0;
}
const msg = (host, type, text) => { host.innerHTML = text ? '<div class="sh-msg ' + type + '">' + text + '</div>' : ''; };
function modal(html, onClose) {
  const m = $('modal'); m.innerHTML = '<div class="mbox">' + html + '</div>'; m.classList.add('on');
  m.onclick = e => { if (e.target === m) closeModal(); };
  m._close = onClose; return m;
}
function closeModal() { const m = $('modal'); m.classList.remove('on'); m.innerHTML = ''; if (m._close) { const f = m._close; m._close = null; f(); } }
function download(buf, name, type) {
  const a = document.createElement('a'), u = URL.createObjectURL(new Blob([buf], { type:type || 'application/octet-stream' }));
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}

/* ---------- routing and roles ---------- */
async function go(name, same, keep) {
  if (!S.sess) return login(); if(window.MENTOR_BOOT.offline && name!=='intake'){alert('Open the hosted app for clinic records.');return;}
  const need = ACCESS[name];
  if (need && !(Array.isArray(need)?need.includes(S.sess.role):need===S.sess.role)) { toast('This screen is for ' + String(need).toLowerCase() + 's only.'); return; }
  S.cur = name;
  if (name === 'intake') {
    if (!keep && S.cur0 !== 'intake') { window.__intake.reset(); S.savedSnap = null; S.visitId=null; setPatient(null); $('prHdr').checked = false; document.body.classList.remove('printhdr'); }
    S.cur0 = 'intake'; showShell(false); $('intake').scrollTop = 0; window.dispatchEvent(new Event('resize')); window.scrollTo(0, 0); chip(); window.__intake.refresh(); return; }
  S.cur0 = name; showShell(true);
  try { await ({ dash, upload, dxfile:() => ruleScreen('dx'), rxfile:() => ruleScreen('rx'), reg, fup, queue, disp, bill, report, users })[name](); }
  catch (e) { frame('Something went wrong', '<div class="sh-msg err">' + esc(e.message || e) + '</div>'); }
}
function logout() { location.href='/logout'; }

function login(){ location.href='/login'; }
function fatal(e){ frame('Cannot load clinic data','<div class="sh-msg err">'+esc(e.message)+'</div>'); }
/* ---------- screen 2: dashboard ---------- */
function dash() {
  setPatient(null);
  const r = S.sess.role;
  const tile = (k,t,d,cls) => {
    const roles=Array.isArray(ACCESS[k])?ACCESS[k]:[ACCESS[k]],allowed=roles.includes(r);
    return '<button class="sh-tile '+(cls||'')+(allowed?'':' locked')+'" data-go="'+k+'"'+(allowed?'':' disabled')+'><b>'+t+'</b><span>'+d+(allowed?'':' · '+roles.join(' / ')+' only')+'</span></button>';
  };
  frame('Dashboard',
    '<div class="sh-sec"><h2>For doctors</h2><div class="sh-cards">' +
    tile('intake', 'Patient Intake', 'Write the prescription: complaints, examination, diagnosis suggestions, Rx and print', 'primary') +
    tile('upload', 'Prescription / Paper Upload', 'Upload your blank prescription paper; the notes are placed in its empty section') +
    tile('dxfile', 'Diagnosis File Update', 'Download or replace the symptoms and diagnosis Excel') +
    tile('rxfile', 'Rx File Update', 'Download or replace the diagnosis to Rx Excel') +
    (r===DOC?'<a class="sh-tile" href="/paper"><b>Hospital paper designer</b><span>Details, logo, layout and Test PDF</span></a><a class="sh-tile" href="/rx-file"><b>My medicine mappings</b><span>Add or edit private disease-to-medicine mappings</span></a>':'') +
    '</div></div><div class="sh-sec"><h2>For staff</h2><div class="sh-cards">' +
    tile('reg', 'Patient Registration', 'New patient: create a Patient ID. Follow-up patient: search and add to today\'s queue') +
    tile('queue', 'Today\'s Queue', 'Patients registered or added as follow-up today') +
    tile('disp', 'Dispense Medicine', 'Give the medicines on the saved prescription') +
    tile('bill', 'Bill Patient', 'Consulting, procedure and medicine charges with receipt') +
    tile('report', 'Daily Reporting', 'Medicines dispensed and bill totals for a day, with Excel') +
    '</div></div><p><button class="sh-btn ghost sm" data-go="users">Users &amp; backup</button></p>' +
    '<p class="sh-mut">Records are saved in the clinic Supabase database. Doctor and staff accounts use the same patient registry.</p>', false);
  shell().querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
}

/* ---------- patients: details, search, picker ---------- */
const patCard = p => '<div class="sh-card" style="margin:10px 0;background:#f4fafb"><b style="font-size:17px">' + esc(patName(p)) + '</b> <span class="sh-chip" style="background:#0b3a5b;color:#fff">' + esc(p.pid) + '</span><div class="sh-mut" style="margin-top:4px">' +
  [p.age !== '' && p.age != null ? 'Age ' + esc(p.age) : '', esc(p.sex || ''), esc(p.village), 'Mobile ' + esc(p.mobile), p.a4 ? 'Aadhaar XXXX XXXX ' + esc(p.a4) : ''].filter(Boolean).join(' · ') + '</div></div>';
function searchUI(host, onSelect) {
  host.innerHTML = '<div class="sh-row"><label class="f">Name<input type="text" class="qn"></label><label class="f">Surname<input type="text" class="qs"></label><label class="f">Village<input type="text" class="qv"></label><label class="f">Mobile number<input type="text" class="qm" inputmode="numeric"></label><button class="sh-btn qb" type="button">Search</button></div><div class="qr"></div>';
  const run = async () => {
    const v = c => host.querySelector(c).value.trim().toLowerCase(), n = v('.qn'), s = v('.qs'), vi = v('.qv'), m = v('.qm').replace(/\D/g, '');
    const out = host.querySelector('.qr');
    if (!n && !s && !vi && !m) { msg(out, 'info', 'Type at least one of name, surname, village or mobile number.'); return; }
    let list; try { list = await all('patients'); } catch (e) { msg(out, 'err', esc(e.message)); return; }
    list = list.filter(p => (!n || p.name.toLowerCase().includes(n)) && (!s || p.surname.toLowerCase().includes(s)) && (!vi || p.village.toLowerCase().includes(vi)) && (!m || p.mobile.includes(m))).sort((a, b) => b.created - a.created);
    if (!list.length) { msg(out, 'info', 'No matching patient found.'); return; }
    out.innerHTML = '<div class="sh-scroll" style="margin-top:12px"><table class="sh-t"><tr><th>Patient ID</th><th>Name</th><th>Village</th><th>Mobile</th><th></th></tr>' +
      list.slice(0, 50).map(p => '<tr><td>' + esc(p.pid) + '</td><td>' + esc(patName(p)) + '</td><td>' + esc(p.village) + '</td><td>' + esc(p.mobile) + '</td><td><button class="sh-btn sm" data-p="' + esc(p.pid) + '">Select Patient</button></td></tr>').join('') + '</table></div>' +
      (list.length > 50 ? '<div class="sh-mut">Showing the first 50 of ' + list.length + '. Narrow the search.</div>' : '');
    out.querySelectorAll('[data-p]').forEach(b => b.onclick = () => onSelect(list.find(p => p.pid === b.dataset.p)));
  };
  host.querySelector('.qb').onclick = run;
  host.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') run(); });
}
/* a Patient ID box with Find and an optional name / mobile search; calls onChange(patient|null) */
function mountPicker(host, onChange) {
  host.innerHTML = '<div class="sh-card"><div class="sh-row"><label class="f" style="max-width:300px">Patient ID<input type="text" class="pi" placeholder="1612202601" autocapitalize="characters"></label><button class="sh-btn pf">Find</button><button class="sh-btn ghost ps">Search by name / mobile</button></div>' +
    '<div class="pm"></div><div class="pr" hidden></div><div class="pd"></div></div>';
  const q = c => host.querySelector(c), show = p => { if(!setPatient(p))return; q('.pd').innerHTML = p ? patCard(p) : ''; q('.pr').hidden = true; if (p) q('.pi').value = p.pid; onChange(p); };
  const find = async () => {
    const id = q('.pi').value.trim().toUpperCase(); if (!id) { msg(q('.pm'), 'err', 'Enter a Patient ID.'); return; }
    try { const p = await get('patients', id); if (!p) { show(null); msg(q('.pm'), 'err', 'No patient with ID ' + esc(id) + '. Register the patient first, or search by name or mobile.'); return; } msg(q('.pm'), '', ''); show(p); }
    catch (e) { msg(q('.pm'), 'err', esc(e.message)); }
  };
  q('.pf').onclick = find; q('.pi').onkeydown = e => { if (e.key === 'Enter') find(); };
  q('.ps').onclick = () => { const r = q('.pr'); r.hidden = !r.hidden; if (!r.hidden && !r.firstChild) searchUI(r, p => { msg(q('.pm'), '', ''); show(p); }); };
  if (S.pat) { setPatient(null); const c = document.querySelector('.sh-chip'); if (c) c.remove(); }   // every screen starts with no patient chosen
  onChange(null);
}
function openPicker() {
  modal('<h2>Select patient</h2><div id="mp"></div><div class="sh-row" style="margin-top:12px"><button class="sh-btn ghost" id="mx">Close</button></div>');
  searchUI($('mp'), p => { if(!setPatient(p))return; fillIntake(p); closeModal(); });
  $('mx').onclick = closeModal;
}
/* the header details (name, age, address) are filled only when "Print header and footer" is ticked; otherwise staff write them by hand */
const autoFilled = {};
function fillIntake(p) {
  if (!$('prHdr').checked || !document.body.classList.contains('printhdr') || !p) return;
  const set = (id, v) => { const e = $(id); if (e && !e.value.trim() && v) { e.value = v; autoFilled[id] = v; e.dispatchEvent(new Event('input', { bubbles:true })); } };
  set('f_name', patName(p)); set('f_age', [p.age === '' ? '' : String(p.age), p.sex].filter(Boolean).join(' / ')); set('f_address', p.village);
}
function clearAutoFilled() { for (const id in autoFilled) { const e = $(id); if (e && e.value === autoFilled[id]) e.value = ''; delete autoFilled[id]; } }

/* ---------- screen 6: patient registration ---------- */
/* Patient Registration has two options: a new patient, or a follow-up patient who is searched and added to today's queue */
function regFrame(body, mode) {
  frame('Patient Registration', '<div class="sh-row" style="margin-bottom:14px"><button class="sh-btn' + (mode === 'N' ? '' : ' ghost') + '" id="tgN">New patient</button><button class="sh-btn' + (mode === 'F' ? '' : ' ghost') + '" id="tgF">Follow-up patient</button></div>' + body);
  $('tgN').onclick = () => go('reg'); $('tgF').onclick = () => go('fup');
}
function reg() {
  regFrame(
    '<div class="sh-card"><h2>Create Patient ID</h2><form id="rf" novalidate><div class="sh-row"><label class="f">First name *<input type="text" id="rn"></label><label class="f">Surname *<input type="text" id="rs"></label>' +
    '<label class="f" style="max-width:110px;min-width:90px">Age<input type="number" id="ra" min="0" max="120"></label><label class="f" style="max-width:150px">Sex<select id="rx"><option value="">-</option><option>Male</option><option>Female</option><option>Other</option></select></label></div>' +
    '<div class="sh-row" style="margin-top:10px"><label class="f">Village / town *<input type="text" id="rv"></label><label class="f">Mobile number *<input type="text" id="rm" inputmode="numeric" maxlength="14"></label><label class="f">Aadhaar number (optional)<input type="text" id="rd" inputmode="numeric" maxlength="14" autocomplete="off"></label></div>' +
    '<div class="sh-err" id="re"></div><div class="sh-row"><button class="sh-btn" type="submit">Create Patient ID</button></div></form><div id="rr"></div></div>' +
    '', 'N');
  $('rf').onsubmit = async e => {
    e.preventDefault();
    const n = $('rn').value.trim(), s = $('rs').value.trim(), v = $('rv').value.trim(), m = $('rm').value.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''), a = $('rd').value.replace(/[\s-]/g, ''), age = $('ra').value.trim();
    const bad = !n ? 'Enter the first name.' : !s ? 'Enter the surname.' : !v ? 'Enter the village or town.' : !/^[6-9]\d{9}$/.test(m) ? 'Enter a 10-digit mobile number.' :
      a && !/^\d{12}$/.test(a) ? 'Aadhaar must be 12 digits, or leave it empty.' : age && (+age < 0 || +age > 120) ? 'Age must be between 0 and 120.' : '';
    $('re').textContent = bad; if (bad) return;
    try {
      const saved = await api('/api/mentor/patients',{json:{name:n,surname:s,village:v,mobile:m,age,sex:$('rx').value,aadhaar:a}});
      const p=saved.patient;
      if(saved.duplicate) {
        msg($('rr'),'info','Already registered:'+patCard(p)+'<button class="sh-btn" id="rsel">Select Patient</button>');
        $('rsel').onclick=()=>{setPatient(p);toast('Existing patient selected. Use Follow-up patient to add them to today’s queue.');};
        return;
      }
      setPatient(p);
      msg($('rr'),'ok','Patient registered. Patient ID: <span class="sh-big">'+esc(p.pid)+'</span>'+patCard(p)+'Added to today’s queue as number '+saved.queue.no+'.');
      $('rf').reset();
    } catch (err) { msg($('rr'), 'err', 'Could not save: ' + esc(err.message || err)); }
  };
}

/* ---------- daily queue and follow-up patients (staff) ---------- */
async function addToQueue(p,type) { return api('/api/mentor/queue',{json:{patient_id:p.id}}); }
async function queue() {
  frame('Today\'s Queue', '<div class="sh-card"><div id="tq"></div></div>');
  const day = dayKey(Date.now()), pts = {}; (await all('patients')).forEach(p => pts[p.pid] = p);
  const rows = (await all('queue')).filter(x => x.day === day).sort((a, b) => a.no - b.no);
  $('tq').innerHTML = '<h2>' + fmtD(Date.now()) + '</h2>' + (rows.length ? '<div class="sh-scroll"><table class="sh-t"><tr><th>No.</th><th>Patient ID</th><th>Patient</th><th>Type</th><th>Added</th><th>By</th></tr>' + rows.map(r => '<tr><td><b>' + r.no + '</b></td><td>' + esc(r.pid) + '</td><td>' + esc(pts[r.pid] ? patName(pts[r.pid]) : '') + '</td><td>' + r.type + '</td><td>' + fmtT(r.ts) + '</td><td>' + esc(r.by) + '</td></tr>').join('') + '</table></div><div class="sh-mut" style="margin-top:8px">' + rows.length + ' patients today · ' + rows.filter(r => r.type === 'New').length + ' new, ' + rows.filter(r => r.type !== 'New').length + ' follow-up</div>' : '<span class="sh-mut">No patients in the queue yet today.</span>');
}
async function fup() {
  regFrame('<div class="sh-card" style="background:#f4fafb"><b>Follow-up patient</b><div class="sh-mut">Search the patient who is returning, then add them to today\'s queue.</div></div><div id="fp-pick"></div><div id="fp-act"></div>', 'F');
  let pat = null;
  mountPicker($('fp-pick'), p => {
    pat = p; $('fp-act').innerHTML = p ? '<div class="sh-card"><button class="sh-btn navy" id="fpAdd">Add to today\'s queue</button><div id="fpm"></div></div>' : '';
    if (!p) return;
    $('fpAdd').onclick = async () => {
      $('fpAdd').disabled = true;
      try { const r = await addToQueue(p, 'Follow-up'); msg($('fpm'), r.dup ? 'info' : 'ok', r.dup ? esc(patName(p)) + ' is already in today\'s queue as number ' + r.entry.no + '.' : esc(patName(p)) + ' added to today\'s queue as number ' + r.entry.no + '.'); }
      catch (e) { msg($('fpm'), 'err', esc(e.message || e)); }
      $('fpAdd').disabled = false;
    };
  });
}

/* ---------- screen 3: prescription paper upload = learn the doctor's paper, find its blank section ---------- */
const MAGIC = { jpg:[0xFF, 0xD8, 0xFF], png:[0x89, 0x50, 0x4E, 0x47] }, MIME = { jpg:'image/jpeg', png:'image/png' };
function sniff(buf) { const u = new Uint8Array(buf.slice(0, 8)); for (const k in MAGIC) if (MAGIC[k].every((b, i) => u[i] === b)) return k; return ''; }
const PW = 215.9, PH = 279.4;
function applyFormat(rec) { window.__intake.setFormat(rec); }
async function loadActiveFormat() {
  const id = await getMeta('fmt-active'); const d = id ? await get('docs', id) : null; applyFormat(d || null);
}
/* largest empty rectangle on a coarse grid of the scanned paper (ink = anything darker or more coloured than the paper) */
function detectBlank(img) {
  const GW = 160, ar = img.naturalHeight / img.naturalWidth, GH = Math.max(40, Math.round(GW * ar)), K = 3;
  const c = document.createElement('canvas'); c.width = GW * K; c.height = GH * K;
  const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); cx.drawImage(img, 0, 0, c.width, c.height);
  const d = cx.getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, lum = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) { lum[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000; hist[lum[i]]++; }
  let acc = 0, bg = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n / 2) { bg = v; break; } }
  const thr = Math.max(bg, 170) - 45, ink = new Uint8Array(GW * GH), m = 2;
  for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
    if (gx < m || gy < m || gx >= GW - m || gy >= GH - m) { ink[gy * GW + gx] = 1; continue; }
    let k = 0;
    for (let yy = 0; yy < K; yy++) for (let xx = 0; xx < K; xx++) { const p = (gy * K + yy) * c.width + gx * K + xx, q = p * 4; if (lum[p] < thr || Math.max(d[q], d[q + 1], d[q + 2]) - Math.min(d[q], d[q + 1], d[q + 2]) > 50) k++; }
    ink[gy * GW + gx] = k >= 2 ? 1 : 0;
  }
  const hg = new Int32Array(GW); let best = { a:0 };
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) hg[x] = ink[y * GW + x] ? 0 : hg[x] + 1;
    const st = [];
    for (let x = 0; x <= GW; x++) {
      const h = x < GW ? hg[x] : 0; let start = x;
      while (st.length && st[st.length - 1][1] >= h) { const [sx, sh] = st.pop(), a = sh * (x - sx); if (a > best.a) best = { a, x:sx, w:x - sx, h:sh, y:y - sh + 1 }; start = sx; }
      st.push([start, h]);
    }
  }
  if (best.a < GW * GH * 0.06) return null;
  const p = 1, r = n => Math.round(n * 1000) / 1000;
  return { x:r((best.x + p) / GW), y:r((best.y + p) / GH), w:r((best.w - 2 * p) / GW), h:r((best.h - 2 * p) / GH) };
}
/* a photo of the paper on a table: find the sheet itself (white area plus its coloured bars) and cut the table away */
function findPaper(img) {
  const GW = 100, GH = Math.max(30, Math.round(GW * img.naturalHeight / img.naturalWidth)), N = GW * GH;
  const c = document.createElement('canvas'); c.width = GW; c.height = GH; const cx = c.getContext('2d'); cx.drawImage(img, 0, 0, GW, GH);
  const d = cx.getImageData(0, 0, GW, GH).data, cls = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], l = (r * 299 + g * 587 + b * 114) / 1000, ch = Math.max(r, g, b) - Math.min(r, g, b); cls[i] = (l >= 150 && ch <= 50) ? 1 : (r > g + 6 && g > b + 6 && r - b > 30 && l < 230) ? 2 : 0; }
  const seen = new Uint8Array(N); let best = null;
  for (let s0 = 0; s0 < N; s0++) {
    if (cls[s0] !== 1 || seen[s0]) continue;
    const stack = [s0]; seen[s0] = 1; let a = 0, x0 = GW, y0 = GH, x1 = 0, y1 = 0;
    while (stack.length) { const p = stack.pop(), x = p % GW, y = (p / GW) | 0; a++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && cls[p - 1] === 1 && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); } if (x < GW - 1 && cls[p + 1] === 1 && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && cls[p - GW] === 1 && !seen[p - GW]) { seen[p - GW] = 1; stack.push(p - GW); } if (y < GH - 1 && cls[p + GW] === 1 && !seen[p + GW]) { seen[p + GW] = 1; stack.push(p + GW); } }
    if (!best || a > best.a) best = { a, x0, y0, x1, y1 };
  }
  if (!best || best.a < N * 0.2) return null;
  let { x0, y0, x1, y1 } = best;
  const side = (fixed, from, to, horiz) => { let o = 0, w = 0, n = to - from + 1; for (let k = from; k <= to; k++) { const v = cls[horiz ? fixed * GW + k : k * GW + fixed]; if (v === 0) o++; else if (v === 2) w++; } return o / n >= .5 && w / n < .3; };
  for (let it = 0; it < 8; it++) {
    let moved = false;
    if (y0 > 0 && side(y0 - 1, x0, x1, true)) { y0--; moved = true; } if (y1 < GH - 1 && side(y1 + 1, x0, x1, true)) { y1++; moved = true; }
    if (x0 > 0 && side(x0 - 1, y0, y1, false)) { x0--; moved = true; } if (x1 < GW - 1 && side(x1 + 1, y0, y1, false)) { x1++; moved = true; }
    if (!moved) break;
  }
  const f = { x:x0 / GW, y:y0 / GH, w:(x1 - x0 + 1) / GW, h:(y1 - y0 + 1) / GH };
  return (f.w > .94 && f.h > .94) ? null : f;
}
function upload() {
  let st = null;   // { buf, type, name, size, rect, url, saved }
  frame('Prescription / Paper Upload',
    '<div class="sh-card"><div class="sh-row"><label class="sh-btn ghost" style="margin:0">Browse prescription<input type="file" id="uf" accept=".jpg,.jpeg,.png,image/jpeg,image/png" hidden></label><span id="un" class="sh-mut">No file chosen</span><button class="sh-btn" id="ub" disabled>Upload</button></div>' +
    '<div class="sh-bar" id="upb" hidden><i></i></div><div id="um"></div><div class="sh-mut" style="margin-top:8px">Upload a photo or scan of your blank prescription paper (JPG or PNG). The tool finds the empty section and puts the Patient Intake notes there.</div></div>' +
    '<div class="sh-grid2"><div class="sh-card"><div class="sh-prev" id="up" style="height:auto;min-height:420px;padding:10px"><div class="empty">The uploaded paper appears here with the blank section marked</div></div></div>' +
    '<div><div class="sh-card"><h2>Blank section</h2><div class="sh-row"><label class="f" style="min-width:90px">Left %<input type="number" id="fl" step="0.5" min="0" max="95"></label><label class="f" style="min-width:90px">Top %<input type="number" id="ft" step="0.5" min="0" max="95"></label><label class="f" style="min-width:90px">Width %<input type="number" id="fw" step="0.5" min="10" max="100"></label><label class="f" style="min-width:90px">Height %<input type="number" id="fh" step="0.5" min="10" max="100"></label></div>' +
    '<div id="usm" style="margin-top:8px"></div><div style="margin-top:10px"><button class="sh-btn navy" id="us" disabled>Use as my prescription format</button></div></div>' +
    '<div class="sh-card"><h2>Saved formats</h2><div id="uh"></div></div></div></div>');
  const ovl = () => { const o = $('up').querySelector('.ovl'); if (!o || !st) return; const r = st.rect; o.style.cssText = 'left:' + r.x * 100 + '%;top:' + r.y * 100 + '%;width:' + r.w * 100 + '%;height:' + r.h * 100 + '%'; };
  const fields = () => { const r = st.rect; $('fl').value = (r.x * 100).toFixed(1); $('ft').value = (r.y * 100).toFixed(1); $('fw').value = (r.w * 100).toFixed(1); $('fh').value = (r.h * 100).toFixed(1); };
  function show() {
    if (st.url) URL.revokeObjectURL(st.url); st.url = URL.createObjectURL(new Blob([st.buf], { type:st.type }));
    $('up').innerHTML = '<div style="position:relative;display:inline-block;line-height:0"><img alt="" src="' + st.url + '" style="max-width:100%;max-height:72vh;display:block"><div class="ovl" style="position:absolute;border:2px solid #0f8b8d;background:rgba(15,139,141,.2)"></div></div>';
    ovl(); fields(); $('us').disabled = false;
  }
  ['fl', 'ft', 'fw', 'fh'].forEach(i => $(i).oninput = () => {
    if (!st) return; const v = k => parseFloat($(k).value);
    let x = v('fl'), y = v('ft'), w = v('fw'), h = v('fh'); if ([x, y, w, h].some(isNaN)) return;
    w = Math.min(w, 100 - x); h = Math.min(h, 100 - y); if (w < 10 || h < 10) { $('usm').innerHTML = '<div class="sh-msg err">The section is too small.</div>'; return; }
    $('usm').innerHTML = ''; st.rect = { x:x / 100, y:y / 100, w:w / 100, h:h / 100 }; ovl();
  });
  function analyse(buf, type, name, size) {
    const url = URL.createObjectURL(new Blob([buf], { type })), im = new Image();
    im.onerror = () => { URL.revokeObjectURL(url); msg($('um'), 'err', 'This image could not be opened.'); };
    const finish = (pic, pbuf, ptype, cropped) => {
      let rect; try { rect = detectBlank(pic); } catch (e) { rect = null; }
      const ratio = pic.naturalWidth / pic.naturalHeight, off = Math.abs(ratio - PW / PH) / (PW / PH) > .08;
      st = { buf:pbuf, type:ptype, name, size, rect:rect || { x:.05, y:.3, w:.9, h:.6 }, url:null };
      show();
      msg($('um'), rect ? 'ok' : 'info', (cropped ? 'The sheet was cut out of the photo. ' : '') + (rect ? 'The blank section is marked in blue. Adjust the numbers if needed, then press Use as my prescription format.' : 'No clear blank section was found. A default area is marked: set it with the numbers.'));
      if (off) $('um').innerHTML += '<div class="sh-msg info">The sheet is not Letter-shaped, so it will be stretched to the page. Photograph the whole sheet upright and straight for exact placement.</div>';
    };
    im.onload = () => {
      let crop = null; try { crop = findPaper(im); } catch (e) { crop = null; }
      if (!crop) { URL.revokeObjectURL(url); finish(im, buf, type, false); return; }
      const cv = document.createElement('canvas'), sx = Math.round(crop.x * im.naturalWidth), sy = Math.round(crop.y * im.naturalHeight), sw = Math.round(crop.w * im.naturalWidth), sh = Math.round(crop.h * im.naturalHeight);
      cv.width = sw; cv.height = sh; cv.getContext('2d').drawImage(im, sx, sy, sw, sh, 0, 0, sw, sh); URL.revokeObjectURL(url);
      cv.toBlob(async bl => {
        if (!bl) { msg($('um'), 'err', 'This image could not be processed.'); return; }
        const b2 = await bl.arrayBuffer(), u2 = URL.createObjectURL(bl), i2 = new Image();
        i2.onload = () => { URL.revokeObjectURL(u2); finish(i2, b2, 'image/jpeg', true); }; i2.src = u2;
      }, 'image/jpeg', .92);
    };
    im.src = url;
  }
  let pending = null;
  async function list() {
    const act = await getMeta('fmt-active') || '', ds = (await all('docs')).filter(d => d.cat === 'Format').sort((a, b) => b.ts - a.ts);
    $('uh').innerHTML = '<table class="sh-t"><tr><th>Format</th><th></th></tr>' + ds.map(d => '<tr><td><b>v' + d.ver + '</b> ' + esc(d.name) + (act === d.id ? ' <b style="color:#0b6e70">(in use)</b>' : '') + '<div class="sh-mut">' + fmtDT(d.ts) + ' · ' + esc(d.by) + '</div></td><td><button class="sh-btn sm" data-v="' + d.id + '">View</button>' + (act === d.id ? '' : ' <button class="sh-btn ghost sm" data-u="' + d.id + '">Use</button>') + '</td></tr>').join('') +
      '<tr><td><b>Default</b> Saved hospital template, or built-in Eye Nova letterhead' + (!act ? ' <b style="color:#0b6e70">(in use)</b>' : '') + '</td><td>' + (act ? '<button class="sh-btn ghost sm" data-u="">Use</button>' : '') + '</td></tr></table>';
    $('uh').querySelectorAll('[data-v]').forEach(b => b.onclick = async () => { const d = await get('docs', b.dataset.v); st = { buf:d.buf, type:d.type, name:d.name, size:d.size, rect:Object.assign({}, d.rect), url:null }; show(); msg($('um'), 'info', 'Viewing ' + esc(d.name) + '. Saving again stores it as a new version.'); });
    $('uh').querySelectorAll('[data-u]').forEach(b => b.onclick = async () => { await setMeta('fmt-active', b.dataset.u); await loadActiveFormat(); toast(b.dataset.u ? 'Format in use' : 'Built-in letterhead in use'); list(); });
  }
  $('uf').onchange = e => {
    const f = e.target.files[0]; e.target.value = ''; pending = null; $('ub').disabled = true; msg($('um'), '', ''); if (!f) return;
    $('un').textContent = f.name + ' (' + kb(f.size) + ')';
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') { msg($('um'), 'err', 'A PDF cannot be read here. Save or photograph the paper as a JPG or PNG and upload that.'); return; }
    if (!['jpg', 'jpeg', 'png'].includes(ext)) { msg($('um'), 'err', 'Only JPG, JPEG and PNG pictures can be uploaded.'); return; }
    if (f.size > 2_000_000) { msg($('um'), 'err', 'The file is larger than 2 MB.'); return; }
    if (!f.size) { msg($('um'), 'err', 'The file is empty.'); return; }
    pending = f; $('ub').disabled = false;
  };
  $('ub').onclick = () => {
    if (!pending) return; const f = pending, rd = new FileReader(), bar = $('upb'); bar.hidden = false; bar.firstChild.style.width = '0'; $('ub').disabled = true;
    rd.onprogress = e => { if (e.lengthComputable) bar.firstChild.style.width = Math.round(e.loaded / e.total * 100) + '%'; };
    rd.onerror = () => { msg($('um'), 'err', 'The file could not be read.'); bar.hidden = true; $('ub').disabled = false; };
    rd.onload = () => {
      const kind = sniff(rd.result);
      if (kind !== 'jpg' && kind !== 'png') { msg($('um'), 'err', 'This is not a real JPG or PNG picture. Choose the file again.'); bar.hidden = true; return; }
      bar.firstChild.style.width = '100%'; analyse(rd.result, MIME[kind], f.name, f.size); $('ub').disabled = false;
    };
    rd.readAsArrayBuffer(f);
  };
  $('us').onclick = async () => {
    if (!st) return; $('us').disabled = true;
    try {
      const have = (await all('docs')).filter(d => d.cat === 'Format'), ts = Date.now();
      const d = { id:'FMT' + ts, pid:'', cat:'Format', ver:have.length + 1, name:st.name, type:st.type, size:st.size, ts, by:S.sess.name, buf:st.buf, rect:st.rect };
      const stored=await put('docs', d); Object.assign(d,stored); await loadActiveFormat();
      msg($('usm'), 'ok', 'Saved as format v' + d.ver + '. Patient Intake now writes the notes in this blank section, and prints the header and footer of this paper when you tick Print header and footer. The processed paper image is stored; your original file remains on your computer.'); await list();
    } catch (err) { msg($('usm'), 'err', 'Could not save: ' + esc(err.message || err)); }
    $('us').disabled = false;
  };
  list().catch(e => msg($('uh'), 'err', esc(e.message)));
}

/* Shared symptoms and private Rx versions use the existing transactional API. */
const XLSX_T='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
async function ruleScreen(kind) {
  const apiKind=kind==='dx'?'diagnosis':'rx',isRx=kind==='rx';
  const mayWrite=isRx?S.sess.role===DOC:S.sess.role===ADM;
  const title=isRx?'Rx File Update':'Diagnosis File Update';
  frame(title,'<div class="sh-card"><div class="sh-row"><button class="sh-btn" id="rd">Download Existing'+(isRx?' Rx':'')+'</button>'+
    (mayWrite?'<label class="sh-btn navy">Upload New File<input type="file" id="ru" accept=".xlsx" hidden></label>':'<span class="sh-mut">Shared symptoms are maintained by the administrator.</span>')+
    '<a class="sh-btn ghost" href="/static/workbooks/'+(isRx?'eyenova_diagnosis_rx_template.xlsx':'eyenova_symptom_ailment_map.xlsx')+'" download>Original workbook</a></div><div id="rm"></div></div><div id="rfin"></div><div class="sh-card"><h2>Version history</h2><div id="rh"></div><div id="rv"></div></div>');
  function grid(rows) {
    const cols=isRx?[['diagnosis','Diagnosis'],['medicines','Medicines'],['advice','Advice'],['review_after','Review after']]:[['symptom','Symptom'],['diagnosis','Disease'],['aliases','Aliases'],['risk_factor','Risk factor']];
    return '<div class="sh-scroll"><table class="sh-t"><tr>'+cols.map(([,label])=>'<th>'+label+'</th>').join('')+'</tr>'+rows.map(row=>'<tr>'+cols.map(([key])=>'<td>'+esc(row[key]||'')+'</td>').join('')+'</tr>').join('')+'</table></div><p class="sh-mut">'+rows.length+' rows</p>';
  }
  async function refresh(){
    const [active,versions]=await Promise.all([api('/api/datasets/'+apiKind+'/active'),api('/api/datasets/'+apiKind+'/versions')]);
    $('rfin').innerHTML='<div class="sh-card"><h2>'+ (isRx?'Current doctor medicines':'Current shared symptoms')+'</h2><button class="sh-btn" id="rall">Show all '+(isRx?'Rx':'diagnosis')+'</button><div id="rgrid"></div></div>';
    $('rall').onclick=()=>$('rgrid').innerHTML=grid(active.rows||[]);
    $('rd').onclick=()=>{if(isRx)location.href='/api/datasets/rx/download';else if(active.version)location.href='/api/datasets/diagnosis/versions/'+active.version.id+'/download';else msg($('rm'),'info','No active shared upload yet. Download the original workbook and ask the administrator to upload it.');};
    $('rh').innerHTML=versions.length?'<div class="sh-scroll"><table class="sh-t"><tr><th>Version</th><th>File</th><th>Uploaded</th><th></th></tr>'+versions.map(v=>'<tr><td>v'+v.version_no+(v.is_active?' (in use)':'')+'</td><td>'+esc(v.filename||'')+'</td><td>'+fmtDT(v.created_at)+'</td><td><button class="sh-btn sm" data-view="'+v.id+'">Preview</button> <a class="sh-btn ghost sm" href="/api/datasets/'+apiKind+'/versions/'+v.id+'/download">Download</a> '+(mayWrite&&!v.is_active?'<button class="sh-btn ghost sm" data-use="'+v.id+'">Use this version</button>':'')+'</td></tr>').join('')+'</table></div>':'<p class="sh-mut">No upload history yet.</p>';
    $('rh').querySelectorAll('[data-view]').forEach(button=>button.onclick=async()=>{try{const data=await api('/api/datasets/'+apiKind+'/versions/'+button.dataset.view);$('rv').innerHTML=grid(data.rows||[]);}catch(error){msg($('rm'),'err',esc(error.message));}});
    $('rh').querySelectorAll('[data-use]').forEach(button=>button.onclick=async()=>{
      if(!confirm('Replace the current '+(isRx?'medicine mappings':'shared symptoms')+' with this version?'))return;
      try{await api('/api/datasets/'+apiKind+'/versions/'+button.dataset.use+'/activate',{method:'POST'});await refresh();toast('Version activated');}catch(error){msg($('rm'),'err',esc(error.message));}
    });
  }
  if(mayWrite)$('ru').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';if(!file)return;
    const data=new FormData();data.append('file',file);
    try{const result=await api('/api/datasets/'+apiKind+'/upload',{body:data});msg($('rm'),'ok','Uploaded v'+result.version_no+' with '+result.row_count+' rows.');await refresh();}catch(error){msg($('rm'),'err',esc(error.message)+(error.data&&error.data.problems?'<pre>'+esc(error.data.problems.join('\n'))+'</pre>':''));}
  };
  await refresh();
}

/* ---------- screen 7: dispense medicine ---------- */
const rxLines = t => String(t || '').split(/\r?\n/).reduce((a, x) => a.concat(x.split(/\s*[,;]\s*(?=[A-Za-z][\w. ]*\s+[-–]\s+)/)), []).map(s => s.trim()).filter(s => s && !/^[-•*]/.test(s) && !/^review\b|^advice\s*:/i.test(s)).map(s => { const m = s.split(/\s+[-–:]\s+/); return { name:m[0].trim(), dose:m.slice(1).join(' - ').trim() }; });
function disp() {
  frame('Dispense Medicine', '<div id="dp-pick"></div><div id="dp-body"></div>');
  let pat = null;
  async function render(visitId) {
    const body = $('dp-body'); if (!pat) { body.innerHTML = ''; return; }
    const visits = (await all('visits')).filter(v => v.pid === pat.pid && rxLines(v.rx).length).sort((a, b) => b.ts - a.ts);
    const dispAll = (await all('disp')).filter(d => d.pid === pat.pid).sort((a, b) => b.ts - a.ts);
    let html = '';
    if (!visits.length) html = '<div class="sh-card"><div class="sh-msg info">No prescription has been saved for this patient. The doctor saves it from Patient Intake with “Save to patient record”.</div></div>';
    if (!visits.length) body.innerHTML = html;
    else {
      const v = visits.find(x => x.id === visitId) || visits[0], lines = rxLines(v.rx), done = {}; dispAll.filter(d => d.visitId === v.id).forEach(d => done[d.idx] = d);
      html = '<div class="sh-card"><div class="sh-row"><h2 style="margin:0">Prescribed medicines</h2>' + (visits.length > 1 ? '<label class="f" style="max-width:260px">Prescription<select id="dv">' + visits.map(x => '<option value="' + x.id + '"' + (x.id === v.id ? ' selected' : '') + '>' + fmtDT(x.ts) + '</option>').join('') + '</select></label>' : '<span class="sh-mut">Saved ' + fmtDT(v.ts) + ' by ' + esc(v.by) + '</span>') + '</div>' +
        (v.impr ? '<div class="sh-mut" style="margin-top:6px">Impression: ' + esc(v.impr.replace(/\s+/g, ' ').trim()) + '</div>' : '') +
        '<div class="sh-scroll" style="margin-top:10px"><table class="sh-t"><tr><th style="width:44px">Give</th><th>Medicine</th><th>Dosage</th><th style="width:110px">Quantity</th><th>Status</th></tr>' +
        lines.map((l, i) => { const d = done[i]; return '<tr><td><input type="checkbox" data-i="' + i + '"' + (d ? ' checked disabled' : '') + '></td><td>' + esc(l.name) + '</td><td>' + esc(l.dose) + '</td><td>' + (d ? esc(d.qty) : '<input type="number" min="1" max="9999" data-q="' + i + '" style="width:90px">') + '</td><td>' + (d ? '<span class="sh-ok">Dispensed ' + fmtDT(d.ts) + '<br>by ' + esc(d.by) + '</span>' : 'Pending') + '</td></tr>'; }).join('') +
        '</table></div><div class="sh-err" id="de"></div><div style="margin-top:8px"><button class="sh-btn navy" id="dg">Dispense</button></div><div id="dm"></div></div>';
      body.innerHTML = html;
      if ($('dv')) $('dv').onchange = () => render($('dv').value);
      $('dg').onclick = async () => {
        const picks = [...body.querySelectorAll('input[data-i]:not([disabled])')].filter(c => c.checked);
        if (!picks.length) { $('de').textContent = 'Tick the medicines being given.'; return; }
        const rows = []; for (const c of picks) { const i = +c.dataset.i, q = body.querySelector('[data-q="' + i + '"]').value; if (!/^\d+$/.test(q) || +q < 1) { $('de').textContent = 'Enter the quantity for ' + lines[i].name + '.'; return; } rows.push([i, +q]); }
        $('de').textContent = ''; $('dg').disabled = true;
        try { await api('/api/mentor/dispensing',{json:{prescription_id:v.id,items:rows.map(([index,quantity])=>({index,quantity}))}}); toast('Dispensed ' + rows.length + ' item(s)'); await render(v.id); }
        catch (err) { $('de').textContent = 'Could not save: ' + (err.message || err); $('dg').disabled = false; }
      };
    }
    const hh = '<div class="sh-card"><h2>Dispensing history</h2>' + (dispAll.length ? '<div class="sh-scroll"><table class="sh-t"><tr><th>Date</th><th>Time</th><th>Medicine</th><th>Dosage</th><th>Qty</th><th>Staff</th></tr>' + dispAll.map(d => '<tr><td>' + fmtD(d.ts) + '</td><td>' + fmtT(d.ts) + '</td><td>' + esc(d.medicine) + '</td><td>' + esc(d.dose) + '</td><td>' + d.qty + '</td><td>' + esc(d.by) + '</td></tr>').join('') + '</table></div>' : '<span class="sh-mut">Nothing dispensed yet.</span>') + '</div>';
    body.insertAdjacentHTML('beforeend', hh);
  }
  mountPicker($('dp-pick'), p => { pat = p; render().catch(e => msg($('dp-body'), 'err', esc(e.message))); });
}

/* ---------- screen 8: bill patient ---------- */
const toPaise = s => { s = String(s).trim().replace(/,/g, ''); if (s === '') return 0; if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return NaN; return Math.round(parseFloat(s) * 100); };
function receipt(b, p) {
  return '<div id="rcWrap"><div id="receipt"><h2>EYE NOVA HOSPITAL</h2><div class="c">C/o. Acheso Rural Healthcare Pvt. Ltd.<br>Gondia Road, Amgaon, MH 441902 · Mob. 9309382146, 9588609359</div><hr>' +
    '<table style="margin:4px 0"><tr><td>Bill No.</td><td><b>' + esc(b.no) + '</b></td></tr><tr><td>Date</td><td>' + fmtDT(b.ts) + '</td></tr><tr><td>Patient</td><td>' + esc(patName(p)) + '</td></tr><tr><td>Patient ID</td><td>' + esc(p.pid) + '</td></tr></table>' +
    '<table><tr><td>Consulting charge</td><td>' + money(b.cons) + '</td></tr><tr><td>Procedure charge</td><td>' + money(b.proc) + '</td></tr><tr><td>Medicine charge</td><td>' + money(b.med) + '</td></tr><tr class="tot"><td>Total paid</td><td>' + money(b.total) + '</td></tr></table>' +
    '<div class="c">Received by ' + esc(b.by) + '</div></div><div class="noprint" style="margin-top:10px"><button class="sh-btn navy" id="rcPrint">Print receipt</button></div></div>';
}
function bill() {
  frame('Bill Patient', '<div id="bl-pick"></div><div id="bl-form"></div><div id="bl-rc"></div><div id="bl-hist"></div>');
  let pat = null;
  const showRc = (b, p) => { $('bl-rc').innerHTML = receipt(b, p); $('rcPrint').onclick = () => { shell().classList.add('pr-receipt'); const done = () => { shell().classList.remove('pr-receipt'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); }; };
  async function hist() {
    if (!pat) { $('bl-hist').innerHTML = ''; return; }
    const bs = (await all('bills')).filter(b => b.pid === pat.pid).sort((a, b) => b.ts - a.ts);
    $('bl-hist').innerHTML = '<div class="sh-card"><h2>Earlier bills</h2>' + (bs.length ? '<table class="sh-t"><tr><th>Bill No.</th><th>Date</th><th>Total</th><th></th></tr>' + bs.map(b => '<tr><td>' + esc(b.no) + '</td><td>' + fmtDT(b.ts) + '</td><td>' + money(b.total) + '</td><td><button class="sh-btn ghost sm" data-b="' + esc(b.no) + '">View receipt</button></td></tr>').join('') + '</table>' : '<span class="sh-mut">No bills yet.</span>') + '</div>';
    $('bl-hist').querySelectorAll('[data-b]').forEach(x => x.onclick = () => { showRc(bs.find(b => b.no === x.dataset.b), pat); $('bl-rc').scrollIntoView({ behavior:'smooth' }); });
  }
  function form() {
    if (!pat) { $('bl-form').innerHTML = ''; $('bl-rc').innerHTML = ''; return; }
    $('bl-form').innerHTML = '<div class="sh-card"><h2>Charges (₹)</h2><div class="sh-row"><label class="f">Consulting Charge<input type="text" id="bc" inputmode="decimal" placeholder="0.00"></label><label class="f">Procedure Charge<input type="text" id="bp" inputmode="decimal" placeholder="0.00"></label><label class="f">Medicine Charge<input type="text" id="bm" inputmode="decimal" placeholder="0.00"></label></div>' +
      '<div style="margin:14px 0">Total payable: <span class="sh-big" id="bt">₹0.00</span></div><div class="sh-err" id="be"></div><button class="sh-btn navy" id="bg">Generate Bill</button></div>';
    const vals = () => ['bc', 'bp', 'bm'].map(i => toPaise($(i).value));
    const upd = () => { const v = vals(); $('bt').textContent = v.some(isNaN) ? '—' : money(v.reduce((a, b) => a + b, 0)); };
    ['bc', 'bp', 'bm'].forEach(i => $(i).oninput = upd);
    $('bg').onclick = async () => {
      const v = vals(); if (v.some(isNaN)) { $('be').textContent = 'Enter amounts in rupees, for example 500 or 250.50.'; return; }
      const total = v[0] + v[1] + v[2]; if (total <= 0) { $('be').textContent = 'Enter at least one charge.'; return; }
      $('be').textContent = ''; $('bg').disabled = true;
      try {
        const b=await api('/api/mentor/bills',{json:{patient_id:pat.id,cons:v[0],proc:v[1],med:v[2]}});
        toast('Bill '+b.no+' saved'); form(); showRc(b,pat); await hist();
      } catch (err) { $('be').textContent = 'Could not save the bill: ' + (err.message || err); $('bg').disabled = false; }
    };
  }
  mountPicker($('bl-pick'), p => { pat = p; $('bl-rc').innerHTML = ''; form(); hist().catch(() => {}); });
}

/* ---------- daily reporting (staff): dispensed medicines and bills of one day, with Excel download ---------- */
const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = crcT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipStore(files) {
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const parts = [], cen = []; let off = 0;
  files.forEach(f => {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new Uint8Array([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)]);
    parts.push(lh, nm, f.data);
    cen.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
    off += lh.length + nm.length + sz;
  });
  const cdSize = cen.reduce((a, p) => a + p.length, 0), n = files.length;
  return new Blob(parts.concat(cen, [new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(n), ...u16(n), ...u32(cdSize), ...u32(off), ...u16(0)])]), { type:XLSX_T });
}
/* sheets: [{ name, widths:[..], rows:[[cell,...]] }]; a cell is text, a number, { m:number } for rupees, or { b:text } / { bm:number } in bold */
function makeXlsx(sheets) {
  const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const cell = (v, r, c) => {
    const ref = col(c) + (r + 1); if (v === '' || v == null) return '';
    if (typeof v === 'number') return '<c r="' + ref + '"><v>' + v + '</v></c>';
    if (typeof v === 'object') return v.m != null ? '<c r="' + ref + '" s="2"><v>' + v.m + '</v></c>' : v.bm != null ? '<c r="' + ref + '" s="3"><v>' + v.bm + '</v></c>' : '<c r="' + ref + '" t="inlineStr" s="1"><is><t xml:space="preserve">' + x(v.b) + '</t></is></c>';
    return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
  };
  const T = s => enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + s);
  const files = [
    { name:'[Content_Types].xml', data:T('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>') },
    { name:'_rels/.rels', data:T('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name:'xl/workbook.xml', data:T('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => '<sheet name="' + x(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>') },
    { name:'xl/_rels/workbook.xml.rels', data:T('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>') },
    { name:'xl/styles.xml', data:T('<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>') }
  ];
  sheets.forEach((s, i) => files.push({ name:'xl/worksheets/sheet' + (i + 1) + '.xml', data:T('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + (s.widths ? '<cols>' + s.widths.map((w, k) => '<col min="' + (k + 1) + '" max="' + (k + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '') + '<sheetData>' + s.rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => cell(v, ri, ci)).join('') + '</row>').join('') + '</sheetData></worksheet>') }));
  return zipStore(files);
}
const dayKey=ts=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ts));
async function report() {
  const [pts, dis, bls] = [await all('patients'), await all('disp'), await all('bills')], pn = {}; pts.forEach(p => pn[p.pid] = patName(p));
  frame('Daily Reporting', '<div class="sh-card"><div class="sh-row"><label class="f" style="max-width:220px">Date<input type="date" id="rpd"></label></div></div>' +
    '<div class="sh-cards" style="margin-bottom:16px"><button class="sh-tile" id="rpA"><b>Daily dispensed medicines</b><span>What was given to patients on the day</span></button><button class="sh-tile" id="rpB"><b>Daily bill totals</b><span>Consulting, procedure and medicine charges collected</span></button></div><div id="rpOut"></div>');
  $('rpd').value = dayKey(Date.now()); $('rpd').max = dayKey(Date.now());
  const out = $('rpOut');
  let cur = '';
  const day = () => $('rpd').value;
  function showA() {
    cur = 'A'; const d = day(), rows = dis.filter(x => dayKey(x.ts) === d).sort((a, b) => a.ts - b.ts);
    out.innerHTML = '<div class="sh-card"><div class="sh-row"><h2 style="margin:0">Dispensed medicines · ' + fmtD(new Date(d + 'T12:00:00').getTime()) + '</h2><button class="sh-btn navy" id="rpX"' + (rows.length ? '' : ' disabled') + '>Generate Excel</button></div>' +
      (rows.length ? '<div class="sh-scroll" style="margin-top:10px"><table class="sh-t"><tr><th>Time</th><th>Patient ID</th><th>Patient</th><th>Medicine</th><th>Dosage</th><th>Qty</th><th>Dispensed by</th></tr>' + rows.map(r => '<tr><td>' + fmtT(r.ts) + '</td><td>' + esc(r.pid) + '</td><td>' + esc(pn[r.pid] || '') + '</td><td>' + esc(r.medicine) + '</td><td>' + esc(r.dose) + '</td><td>' + r.qty + '</td><td>' + esc(r.by) + '</td></tr>').join('') + '</table></div>' : '<div class="sh-msg info">Nothing was dispensed on this date.</div>') + '</div>';
    if (!rows.length) return;
    $('rpX').onclick = () => {
      const tot = {}; rows.forEach(r => { const k = r.medicine.toLowerCase(); (tot[k] = tot[k] || { name:r.medicine, qty:0, n:0 }); tot[k].qty += r.qty; tot[k].n++; });
      const list = [[{ b:'Time' }, { b:'Patient ID' }, { b:'Patient' }, { b:'Medicine' }, { b:'Dosage' }, { b:'Quantity' }, { b:'Dispensed by' }]].concat(rows.map(r => [fmtT(r.ts), r.pid, pn[r.pid] || '', r.medicine, r.dose, r.qty, r.by]));
      const sum = [[{ b:'Medicine' }, { b:'Total quantity' }, { b:'Times dispensed' }]].concat(Object.values(tot).sort((a, b) => a.name.localeCompare(b.name)).map(t => [t.name, t.qty, t.n]));
      download(makeXlsx([{ name:'Dispensed ' + d, widths:[12, 20, 24, 26, 26, 10, 20], rows:list }, { name:'Medicine totals', widths:[30, 16, 18], rows:sum }]), 'dispensed_medicines_' + d + '.xlsx', XLSX_T);
    };
  }
  function showB() {
    cur = 'B'; const d = day(), rows = bls.filter(x => dayKey(x.ts) === d).sort((a, b) => a.ts - b.ts), s = k => rows.reduce((a, r) => a + r[k], 0);
    out.innerHTML = '<div class="sh-card"><div class="sh-row"><h2 style="margin:0">Bill totals · ' + fmtD(new Date(d + 'T12:00:00').getTime()) + '</h2><button class="sh-btn navy" id="rpX"' + (rows.length ? '' : ' disabled') + '>Generate Excel</button></div>' +
      (rows.length ? '<div class="sh-row" style="margin:10px 0"><div class="sh-chip" style="background:#e3f0f3;color:#0b3a5b">Consulting ' + money(s('cons')) + '</div><div class="sh-chip" style="background:#e3f0f3;color:#0b3a5b">Procedure ' + money(s('proc')) + '</div><div class="sh-chip" style="background:#e3f0f3;color:#0b3a5b">Medicine ' + money(s('med')) + '</div><div class="sh-chip" style="background:#0b3a5b;color:#fff">Total ' + money(s('total')) + ' · ' + rows.length + ' bills</div></div>' +
        '<div class="sh-scroll"><table class="sh-t"><tr><th>Bill No.</th><th>Time</th><th>Patient</th><th>Consulting</th><th>Procedure</th><th>Medicine</th><th>Total</th><th>By</th></tr>' + rows.map(r => '<tr><td>' + esc(r.no) + '</td><td>' + fmtT(r.ts) + '</td><td>' + esc(pn[r.pid] || r.pid) + '</td><td>' + money(r.cons) + '</td><td>' + money(r.proc) + '</td><td>' + money(r.med) + '</td><td>' + money(r.total) + '</td><td>' + esc(r.by) + '</td></tr>').join('') + '</table></div>' : '<div class="sh-msg info">No bills were generated on this date.</div>') + '</div>';
    if (!rows.length) return;
    $('rpX').onclick = () => {
      const R = v => ({ m:v / 100 }), RB = v => ({ bm:v / 100 });
      const list = [[{ b:'Bill No.' }, { b:'Time' }, { b:'Patient ID' }, { b:'Patient' }, { b:'Consulting charge (₹)' }, { b:'Procedure charge (₹)' }, { b:'Medicine charge (₹)' }, { b:'Total (₹)' }, { b:'Billed by' }]]
        .concat(rows.map(r => [r.no, fmtT(r.ts), r.pid, pn[r.pid] || '', R(r.cons), R(r.proc), R(r.med), R(r.total), r.by])).concat([['', '', '', { b:'Day total' }, RB(s('cons')), RB(s('proc')), RB(s('med')), RB(s('total')), '']]);
      const sum = [[{ b:'Section' }, { b:'Amount (₹)' }], ['Consulting', R(s('cons'))], ['Procedure', R(s('proc'))], ['Medicine', R(s('med'))], [{ b:'Total' }, RB(s('total'))], ['Number of bills', rows.length]];
      download(makeXlsx([{ name:'Bills ' + d, widths:[22, 12, 20, 24, 20, 20, 20, 14, 20], rows:list }, { name:'Totals', widths:[22, 16], rows:sum }]), 'bill_totals_' + d + '.xlsx', XLSX_T);
    };
  }
  $('rpA').onclick = showA; $('rpB').onclick = showB; $('rpd').onchange = () => { if (cur === 'A') showA(); else if (cur === 'B') showB(); };
  window.__report = { makeXlsx };
}

/* Existing Supabase accounts remain the account authority. */
async function users() {
  frame('Users & backup','<div class="sh-card"><h2>Your password and recovery code</h2><p class="sh-mut">Existing accounts use the same login as before. Recovery codes are issued here after confirming your password.</p><label class="f">Current password<input id="selfPw" type="password" autocomplete="current-password"></label><label class="f">New password (for password change)<input id="selfNew" type="password" autocomplete="new-password"></label><div class="sh-row"><button class="sh-btn" id="changePw">Change password</button><button class="sh-btn ghost" id="makeCode">Generate recovery code</button></div><div id="selfMsg"></div></div>'+
    (S.sess.role===ADM?'<div class="sh-card"><h2>Accounts</h2><div id="uu"></div></div><div class="sh-card"><h2>Add account</h2><form id="uaf"><div class="sh-row"><label class="f">Full name<input id="an" required maxlength="100"></label><label class="f">User ID<input id="au" required maxlength="100" autocapitalize="off"></label><label class="f">Role<select id="ar"><option value="staff">Staff</option><option value="doctor">Doctor</option></select></label><label class="f">Password<input id="ap" type="password" autocomplete="new-password" required minlength="8"></label><button class="sh-btn">Add</button></div><div id="ae"></div></form></div>':'')+
    (S.sess.role!==STF?'<div class="sh-card"><h2>Backup</h2><p class="sh-mut">Download database records. Password hashes and recovery secrets are excluded.</p><a class="sh-btn navy" href="/api/backup">Download backup</a></div>':''));
  $('changePw').onclick=async()=>{try{await api('/api/me/password',{json:{current:$('selfPw').value,new:$('selfNew').value}});$('selfPw').value=$('selfNew').value='';msg($('selfMsg'),'ok','Password changed. Generate a new recovery code when needed.');}catch(error){msg($('selfMsg'),'err',esc(error.message));}};
  $('makeCode').onclick=async()=>{try{const data=await api('/api/mentor/recovery-code',{json:{password:$('selfPw').value}});$('selfPw').value='';msg($('selfMsg'),'ok','Write down this new code. The previous code stops working: <div class="sh-rc">'+esc(data.recovery_code)+'</div>');}catch(error){msg($('selfMsg'),'err',esc(error.message));}};
  if(S.sess.role!==ADM)return;
  async function list(){
    const accounts=await api('/api/admin/users');
    $('uu').innerHTML='<div class="sh-scroll"><table class="sh-t"><tr><th>User ID</th><th>Name</th><th>Role</th><th>Status</th><th></th></tr>'+accounts.map(user=>'<tr><td>'+esc(user.user_id)+'</td><td>'+esc(user.full_name)+'</td><td>'+esc(user.role)+'</td><td>'+(user.is_active?'Active':'Disabled')+'</td><td><button class="sh-btn ghost sm" data-reset="'+user.id+'">Reset password</button> '+(user.id!==S.sess.uid?'<button class="sh-btn ghost sm" data-toggle="'+user.id+'">'+(user.is_active?'Disable':'Enable')+'</button>':'')+'</td></tr>').join('')+'</table></div>';
    $('uu').querySelectorAll('[data-toggle]').forEach(button=>button.onclick=async()=>{const user=accounts.find(u=>u.id===button.dataset.toggle);try{await api('/api/admin/users/'+user.id+'/active',{method:'PATCH',json:{is_active:!user.is_active}});await list();}catch(error){toast(error.message);}});
    $('uu').querySelectorAll('[data-reset]').forEach(button=>button.onclick=async()=>{const pw=prompt('New password (at least 8 characters, letters and numbers):');if(pw===null)return;try{await api('/api/admin/users/'+button.dataset.reset+'/password',{json:{password:pw}});toast('Password reset. Old recovery code revoked.');}catch(error){toast(error.message);}});
  }
  $('uaf').onsubmit=async event=>{event.preventDefault();try{await api('/api/admin/users',{json:{full_name:$('an').value,user_id:$('au').value,role:$('ar').value,password:$('ap').value}});$('uaf').reset();msg($('ae'),'ok','Account created. The user can generate a recovery code after signing in.');await list();}catch(error){msg($('ae'),'err',esc(error.message));}};
  await list();
}

/* ---------- patient intake hooks (the existing notes page) ---------- */
function wireIntake() {
  window.addEventListener('pageshow', () => { $('prHdr').checked = false; document.body.classList.remove('printhdr'); });
  $('prHdr').addEventListener('change', () => { if ($('prHdr').checked) fillIntake(S.pat); else clearAutoFilled(); });
  window.addEventListener('afterprint', () => { S.savedSnap = window.__intake.snap(); });
  $('bDash').onclick = () => { if (window.__intake.dirty() && window.__intake.snap() !== S.savedSnap && !confirm('Go to the dashboard? Notes that are not saved or printed will be cleared when you open Patient Intake again.')) return; go('dash'); };
  $('bPat').onclick = openPicker;
  window.addEventListener('mentor:new',()=>{S.generation++;S.visitId=null;S.savedSnap=null;});
  window.addEventListener('mentor:import',()=>{
    S.generation++;S.visitId=null;S.savedSnap=null;S.pat=null;S.pid=null;
    ['f_name','f_age','f_address'].forEach(id=>$(id).value='');
    chip();window.dispatchEvent(new CustomEvent('mentor:patient',{detail:null}));
    toast('Copy opened. Select the correct patient before saving to the clinic record.');
  });
  window.addEventListener('beforeunload',event=>{if(S.cur==='intake'&&window.__intake.dirty()&&window.__intake.snap()!==S.savedSnap){event.preventDefault();event.returnValue='';}});
  $('bSaveRec').onclick=async()=>{
    if(window.MENTOR_BOOT.offline)return alert('Open the hosted app and sign in to save into the clinic database.');
    if(!S.pat){toast('Select a patient first.');openPicker();return;}
    const snapshot=window.__intake.snap(),patient=S.pat,generation=S.generation;
    const payload={id:S.visitId||null,patient_id:patient.id,exam:window.__intake.exam(),document:window.__intake.export()};
    if(!Object.values(payload.exam).some(value=>value.trim())&&!payload.document.pages.some(p=>p.strokes.length))return toast('Nothing to save yet.');
    $('bSaveRec').disabled=true;
    try{const result=await api('/api/mentor/visits',{json:payload});if(S.generation===generation&&S.pat&&S.pat.id===patient.id){S.visitId=result.id;if(window.__intake.snap()===snapshot)S.savedSnap=snapshot;}toast('Saved to the patient record.');}
    catch(error){alert(error.message);}finally{$('bSaveRec').disabled=false;}
  };
  $('bHistory').onclick=async()=>{
    if(!S.pat)return openPicker();
    const patient=S.pat;
    try{
      const allVisits=await api('/api/mentor/visits?patient_id='+encodeURIComponent(patient.id));
      const visits=allVisits.filter(v=>v.doctor_id===S.sess.uid).sort((a,b)=>b.ts-a.ts);
      modal('<h2>Your saved prescriptions for '+esc(patName(patient))+'</h2><div class="sh-scroll">'+(visits.length?visits.map(v=>'<p>'+fmtDT(v.ts)+' · '+esc(v.impr)+' <button class="sh-btn sm" data-open="'+v.id+'">Open</button></p>').join(''):'No saved visits yet.')+'</div><button class="sh-btn ghost" id="historyClose">Close</button>');
      $('historyClose').onclick=closeModal;
      $('modal').querySelectorAll('[data-open]').forEach(button=>button.onclick=async()=>{
        if(window.__intake.dirty()&&window.__intake.snap()!==S.savedSnap&&!confirm('Discard unsaved notes and open this visit?'))return;
        const snapshot=window.__intake.snap(),generation=S.generation;
        try{const record=await api('/api/mentor/visits/'+button.dataset.open);if(!S.pat||S.pat.id!==patient.id||generation!==S.generation)return;if(snapshot!==window.__intake.snap()){toast('Notes changed while loading. Open the visit again when ready.');return;}if(record.mentor_document)window.__intake.open(record.mentor_document);else window.__intake.restoreExam(record.exam||{});S.visitId=record.id;S.savedSnap=window.__intake.snap();closeModal();toast('Prescription opened.');}catch(error){toast(error.message);}
      });
    }catch(error){toast(error.message);}
  };

}

/* ---------- start ---------- */
async function init() {
  wireIntake(); showShell(true);
  const user=window.MENTOR_BOOT.user;
  S.sess={uid:user.id,name:user.name,role:({doctor:DOC,staff:STF,admin:ADM})[user.role]};
  if(window.MENTOR_BOOT.offline) { if(window.MENTOR_BOOT.settings)window.__intake.configure(window.MENTOR_BOOT.settings); await window.__intake.loadPaper(); $('bSaveRec').disabled=true; $('bHistory').disabled=true; await go('intake',false,true); $('mentorNotice').textContent='Offline editable copy. Open the hosted app to save to Supabase or use clinic screens.'; return; }
  if(user.role==='doctor') {
    try { const settings=await api('/api/mentor/settings'); window.__intake.configure(settings); await window.__intake.loadPaper(); await loadActiveFormat(); }
    catch(e) { $('mentorNotice').textContent=e.message; toast(e.message); }
  }
  await go(window.MENTOR_BOOT.screen||'dash',false,!!$('saved-data'));
}
window.__shell = { go, detect:detectBlank, paper:findPaper };
init().catch(fatal);
})();
