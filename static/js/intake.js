// Patient Intake: examination form, pen/eraser, quick phrases, diagnosis panel,
// printing and saving. State lives in the variables just below.
(() => {
  const $ = (id) => document.getElementById(id);

  // ---- form definition: single = one box, eyes = right (OD) and left (OS) boxes ----
  const SECTIONS = [
    { key: 'complaints', label: 'Chief Complaints', type: 'single' },
    { key: 'systemic', label: 'Systemic Illness History', type: 'single' },
    { key: 'ocular_surgery', label: 'Ocular Surgical History', type: 'single' },
    { key: 'va', label: 'Visual Acuity', type: 'eyes' },
    { key: 'sle', label: 'Anterior Segment (SLE)', type: 'eyes' },
    { key: 'acceptance', label: 'Acceptance', type: 'eyes' },
    { key: 'fundus', label: 'Fundus', type: 'eyes' },
    { key: 'impression', label: 'Impressions', type: 'single' },
    { key: 'rx', label: 'Rx', type: 'single' },
  ];
  const DEFAULT_PHRASES = [
    'Diminution of vision', 'Redness', 'Watering', 'Itching', 'Pain', 'Photophobia',
    'Floaters', 'Headache', 'Diabetes', 'Hypertension', 'No known allergy',
    'Clear cornea', 'Quiet AC', 'Normal fundus', 'Review after 1 week',
  ];
  const FONTS = ['Arial', 'Verdana', 'Tahoma', 'Georgia', 'Times New Roman', 'Courier New', 'Trebuchet MS'];
  const DEFAULT_FONTS = { hf: 'Arial', hs: 15, wf: 'Arial', ws: 15 };

  // ---- state ----
  let settings = { fonts: null, phrases: null, paper: null, header_footer: null };
  let prescriptionTemplate = null;
  let extraPages = [];
  let activePage = 0;
  let patient = null;          // selected patient row
  let rxId = null;             // id of the saved prescription being edited
  let contextVersion = 0;     // invalidates requests when another record is opened
  let editVersion = 0;
  let dxReview = null;
  let dxText = null;
  let dxRequestVersion = 0;
  function markDirty() {
    dirty = true; editVersion++;
    if (dxText !== null && dxText !== clinicalText()) resetDx('Notes changed. Recognize and confirm the symptoms again.');
  }
  let strokes = [];            // pen and eraser strokes, in drawing order
  let mode = 'type';           // type | pen | erase
  let lastField = null;        // textarea that receives quick phrases
  let dirty = false;
  let phraseEditing = false;

  const sheet = $('sheet'), canvas = $('draw'), ctx = canvas.getContext('2d');
  const sheetViewport = $('sheetViewport');

  // Fit the A4 preview without changing the prescription's saved drawing coordinates.
  function fitSheet() {
    const available = (sheetViewport.clientWidth || sheet.offsetWidth) - 16;
    sheet.style.zoom = Math.min(1, Math.max(0.1, available / 794));
    extraPages.forEach(page => { page.element.style.zoom = sheet.style.zoom; });
  }
  new ResizeObserver(fitSheet).observe(sheetViewport);

  // ---------------------------------------------------------------- form
  function mkArea(id) {
    const t = h('textarea', { id: 'f_' + id, rows: '1', spellcheck: 'false' });
    t.addEventListener('input', () => { grow(t); markDirty(); });
    t.addEventListener('focus', () => { lastField = t; activePage = 0; updatePageControls(); });
    return t;
  }

  function buildForm() {
    const body = $('body');
    SECTIONS.forEach((s) => {
      const fields = h('div', { class: 'fields' });
      if (s.type === 'single') fields.append(mkArea(s.key));
      else ['od', 'os'].forEach((side) =>
        fields.append(h('div', { class: 'eye' }, h('span', { class: 'tag' }, side.toUpperCase()), mkArea(s.key + '_' + side))));
      body.append(h('div', { class: 'row', 'data-section': s.key }, h('div', { class: 'lbl' }, s.label), fields));
    });
    lastField = $('f_complaints');
  }

  function grow(t) {
    t.style.height = 'auto'; t.style.height = Math.max(30, t.scrollHeight + 2) + 'px';
    checkPageFit();
  }
  const areas = () => [...document.querySelectorAll('#body textarea')];

  function getExam() {
    const o = {};
    areas().forEach((t) => { o[t.id.slice(2)] = t.value; });
    return o;
  }
  function setExam(exam) {
    areas().forEach((t) => { t.value = (exam && exam[t.id.slice(2)]) || ''; grow(t); });
  }

  // ---------------------------------------------------------------- fonts / layout
  function fonts() { return Object.assign({}, DEFAULT_FONTS, settings.fonts || {}); }

  function applyFonts() {
    const f = fonts(), r = document.documentElement.style;
    r.setProperty('--hf', f.hf); r.setProperty('--hs', f.hs + 'px');
    r.setProperty('--wf', f.wf); r.setProperty('--ws', f.ws + 'px');
    fitLabelColumn();
    areas().forEach(grow);
  }

  // Make the heading column exactly as wide as the longest heading, so every
  // writing box lines up whatever font or size is chosen.
  function fitLabelColumn() {
    let max = 0;
    document.querySelectorAll('.lbl').forEach((l) => {
      // Measure the text itself rather than the current grid column width.
      l.style.width = 'max-content';
      max = Math.max(max, l.offsetWidth);
      l.style.width = '';
    });
    document.documentElement.style.setProperty('--label-w', (max + 6) + 'px');
  }

  function applyLayout() {
    const m = $('printMode').value;
    document.body.dataset.print = m;
    const p = settings.paper;
    const useTemplate = !!prescriptionTemplate && m !== 'paper';
    const usePaper = !!(p && p.image) && m !== 'full' && !useTemplate;
    sheet.classList.toggle('customlayout', useTemplate);
    sheet.classList.toggle('paperlayout', usePaper);
    sheet.classList.toggle('full', m === 'full');
    sheet.classList.toggle('guide', $('guideToggle').checked);
    const body = $('body');
    body.style.height = '';
    if (useTemplate) {
      sheet.style.height = '1123px';
      RxTemplate.position(body, prescriptionTemplate.layout.notes);
      const rows = [...body.children];
      for (const key of prescriptionTemplate.section_order) {
        const row = rows.find(element => element.dataset.section === key);
        if (row) body.append(row);
      }
    } else if (usePaper) {
      $('paperBg').style.backgroundImage = 'url(' + p.image + ')';
      sheet.style.height = (794 * p.height / p.width) + 'px';
      const r = p.region || { top: 20, left: 5, width: 90, height: 60 };
      RxTemplate.position(body, r);
    } else {
      sheet.style.height = ''; body.style.top = body.style.left = body.style.width = '';
    }
    $('guideToggle').disabled = !(prescriptionTemplate || (p && p.image));
    renderHeaderFooter();
    layoutContinuationPages();
    fitSheet();
    sizeCanvas();
    checkPageFit();
  }

  function renderHeaderFooter() {
    if (prescriptionTemplate) {
      const blocks = {logo: $('rxLogo'), header: $('rxHeader'), patient: $('rxPatient'), footer: $('rxFooter'), number: $('rxPageNumber')};
      RxTemplate.render(blocks, prescriptionTemplate, patient, 1, extraPages.length + 1, new Date().toLocaleDateString('en-IN'));
      for (const key of ['logo', 'header', 'patient', 'footer']) RxTemplate.position(blocks[key], prescriptionTemplate.layout[key]);
    } else $('rxPageNumber').textContent = 'Page 1 of ' + (extraPages.length + 1);
    const hf = settings.header_footer || {};
    const hdr = $('hdr'), ftr = $('ftr');
    hdr.replaceChildren(h('div', {}, hf.header || ''));
    if (patient) {
      const age = [patient.age, patient.sex].filter(Boolean).join(' / ');
      hdr.append(h('div', { class: 'pt' },
        'Name: ' + patient.first_name + ' ' + patient.surname +
        (age ? '    Age/Sex: ' + age : '') +
        (patient.village ? '    Address: ' + patient.village : '') +
        '    Date: ' + new Date().toLocaleDateString('en-IN')));
    }
    ftr.textContent = hf.footer || '';
    extraPages.forEach((page, index) => {
      if (prescriptionTemplate) RxTemplate.render(page.blocks, prescriptionTemplate, patient, index + 2, extraPages.length + 1, new Date().toLocaleDateString('en-IN'));
      else {
        page.blocks.number.textContent = 'Page ' + (index + 2) + ' of ' + (extraPages.length + 1);
        page.legacyHeader.textContent = [hf.header, patient ? patient.first_name + ' ' + patient.surname + ' · ' + patient.patient_code : ''].filter(Boolean).join('\n');
        page.legacyFooter.textContent = hf.footer || '';
      }
    });
  }

  function updatePageControls() {
    document.body.classList.toggle('has-continuations', extraPages.length > 0);
    $('pageSelect').replaceChildren(...Array.from({length: extraPages.length + 1}, (_, index) =>
      h('option', {value: index}, String(index + 1))));
    $('pageSelect').value = String(activePage);
    $('pageCount').textContent = (extraPages.length + 1) + (extraPages.length ? ' pages' : ' page');
    $('btnRemovePage').disabled = activePage === 0;
    $('btnAddPage').disabled = extraPages.length >= 19;
  }
  function getContinuationPages() {
    return extraPages.map(page => ({text: page.textarea.value, strokes: page.strokes}));
  }
  function layoutContinuationPages() {
    const printChoice = $('printMode').value;
    extraPages.forEach(page => {
      const custom = !!prescriptionTemplate && printChoice !== 'paper';
      const paper = !custom && printChoice !== 'full' && settings.paper && settings.paper.image;
      page.element.classList.toggle('customlayout', custom);
      page.element.classList.toggle('drawing', mode !== 'type');
      page.element.classList.toggle('full', printChoice === 'full');
      page.element.classList.toggle('paperlayout', !!paper);
      page.element.classList.toggle('guide', $('guideToggle').checked);
      if (custom) {
        for (const key of ['logo', 'header', 'patient', 'footer']) RxTemplate.position(page.blocks[key], prescriptionTemplate.layout[key]);
        RxTemplate.position(page.notes, prescriptionTemplate.layout.notes);
      } else {
        const region = paper ? settings.paper.region : {top: 12, left: 5, width: 90, height: 76};
        RxTemplate.position(page.notes, region || {top: 20, left: 5, width: 90, height: 60});
        page.background.style.backgroundImage = paper ? 'url(' + settings.paper.image + ')' : '';
      }
      page.canvas.width = 794; page.canvas.height = 1123;
      redrawContinuation(page); grow(page.textarea);
    });
  }
  function redrawContinuation(page) {
    const context = page.canvas.getContext('2d');
    context.clearRect(0, 0, page.canvas.width, page.canvas.height);
    page.strokes.forEach(stroke => drawStroke(stroke, context));
  }
  function addContinuation(data = {text: '', strokes: []}, changed = true) {
    if (extraPages.length >= 19) return toast('A prescription can contain up to 20 pages.', 'err');
    const blocks = {};
    for (const key of ['logo', 'header', 'patient', 'footer']) blocks[key] = h('div', {class: 'rx-' + key + (key === 'patient' ? '' : ' template-branding')});
    blocks.number = h('div', {class: 'page-number'});
    const textarea = h('textarea', {class: 'continuation-text', placeholder: 'Additional prescription notes, medicines or advice', 'aria-label': 'Continuation notes', maxlength: 20000});
    textarea.value = data.text || '';
    const notes = h('div', {class: 'continuation-notes'}, h('strong', {}, 'Continuation'), textarea);
    const canvas = h('canvas', {class: 'page-draw'});
    const background = h('div', {class: 'paperbg'});
    const legacyHeader = h('div', {class: 'legacy-header'}), legacyFooter = h('div', {class: 'legacy-footer'});
    const element = h('div', {class: 'rx-page continuation-page'}, background, blocks.logo, blocks.header, blocks.patient, notes,
      blocks.footer, blocks.number, legacyHeader, legacyFooter, canvas);
    const page = {element, blocks, notes, textarea, canvas, background, legacyHeader, legacyFooter, strokes: data.strokes || [], current: null};
    const selectPage = () => { activePage = extraPages.indexOf(page) + 1; updatePageControls(); };
    textarea.addEventListener('focus', () => { selectPage(); lastField = textarea; });
    textarea.addEventListener('input', () => { grow(textarea); markDirty(); });
    canvas.addEventListener('pointerdown', event => {
      if (mode === 'type') return;
      selectPage(); canvas.setPointerCapture(event.pointerId);
      const point = continuationPoint(page, event);
      page.current = {erase: mode === 'erase', color: $('penColor').value,
        size: Number(mode === 'erase' ? $('eraseSize').value : $('penSize').value), pts: [point]};
      drawStroke(page.current, canvas.getContext('2d'));
    });
    canvas.addEventListener('pointermove', event => {
      if (!page.current) return;
      page.current.pts.push(continuationPoint(page, event));
      redrawContinuation(page); drawStroke(page.current, canvas.getContext('2d'));
    });
    const end = () => { if (page.current) { page.strokes.push(page.current); page.current = null; markDirty(); } };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    extraPages.push(page); $('continuationPages').append(element);
    renderHeaderFooter(); layoutContinuationPages(); fitSheet();
    if (changed) { activePage = extraPages.length; markDirty(); element.scrollIntoView({behavior: 'smooth', block: 'start'}); textarea.focus(); }
    updatePageControls();
  }
  function continuationPoint(page, event) {
    const rect = page.canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(page.canvas.width, Math.round((event.clientX - rect.left) * page.canvas.width / rect.width))),
      Math.max(0, Math.min(page.canvas.height, Math.round((event.clientY - rect.top) * page.canvas.height / rect.height)))];
  }
  function checkPageFit() {
    const overflowing = [];
    const body = $('body');
    if (body.clientHeight && ((sheet.classList.contains('customlayout') || sheet.classList.contains('paperlayout'))
      ? body.scrollHeight > body.clientHeight + 2 : body.offsetTop + body.scrollHeight > sheet.offsetHeight - 24)) overflowing.push(1);
    extraPages.forEach((page, index) => { if (page.notes.clientHeight && page.notes.scrollHeight > page.notes.clientHeight + 2) overflowing.push(index + 2); });
    $('pageOverflow').hidden = !overflowing.length;
    $('pageOverflow').textContent = overflowing.length ? 'Notes exceed the writing area on page ' + overflowing.join(', ') + '. Add a continuation page and move some text there, or enlarge the notes area in the paper designer.' : '';
    return !overflowing.length;
  }
  $('btnAddPage').onclick = () => addContinuation();
  $('pageSelect').onchange = () => {
    activePage = Number($('pageSelect').value); updatePageControls();
    (activePage ? extraPages[activePage - 1].element : sheet).scrollIntoView({behavior: 'smooth', block: 'start'});
  };
  $('btnRemovePage').onclick = () => {
    if (!activePage || !confirm('Remove this continuation page and its notes and drawing?')) return;
    extraPages[activePage - 1].element.remove(); extraPages.splice(activePage - 1, 1);
    activePage = Math.min(activePage, extraPages.length); lastField = $('f_complaints');
    updatePageControls(); renderHeaderFooter(); checkPageFit(); markDirty();
  };

  // ---------------------------------------------------------------- drawing
  // The canvas covers the sheet. Resizing a canvas wipes it, so we always
  // redraw every stroke afterwards.
  function sizeCanvas() {
    const w = sheet.offsetWidth, hgt = sheet.offsetHeight;
    if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
    redraw();
  }
  new ResizeObserver(sizeCanvas).observe(sheet);

  function drawStroke(s, context = ctx) {
    context.save();
    context.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    context.strokeStyle = s.color; context.fillStyle = s.color;
    context.lineWidth = s.size; context.lineCap = 'round'; context.lineJoin = 'round';
    const p = s.pts;
    if (p.length === 1) { context.beginPath(); context.arc(p[0][0], p[0][1], s.size / 2, 0, Math.PI * 2); context.fill(); }
    else { context.beginPath(); context.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) context.lineTo(p[i][0], p[i][1]); context.stroke(); }
    context.restore();
  }
  function redraw() { ctx.clearRect(0, 0, canvas.width, canvas.height); strokes.forEach(stroke => drawStroke(stroke)); }

  let current = null;
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(canvas.width, Math.round((e.clientX - r.left) * canvas.width / r.width))),
      Math.max(0, Math.min(canvas.height, Math.round((e.clientY - r.top) * canvas.height / r.height)))];
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (mode === 'type') return;
    activePage = 0; updatePageControls();
    canvas.setPointerCapture(e.pointerId);
    current = { erase: mode === 'erase', color: $('penColor').value,
      size: Number(mode === 'erase' ? $('eraseSize').value : $('penSize').value), pts: [pos(e)] };
    drawStroke(current);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    current.pts.push(pos(e));
    redraw(); drawStroke(current);
  });
  const endStroke = () => { if (current) { strokes.push(current); current = null; markDirty(); } };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);

  function setMode(m) {
    mode = m;
    document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    sheet.classList.toggle('drawing', m !== 'type');
    extraPages.forEach(page => page.element.classList.toggle('drawing', m !== 'type'));
  }
  document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('btnUndo').onclick = () => {
    if (activePage) { const page = extraPages[activePage - 1]; page.strokes.pop(); redrawContinuation(page); }
    else { strokes.pop(); redraw(); }
    markDirty();
  };
  $('btnClearDraw').onclick = () => {
    const drawing = activePage ? extraPages[activePage - 1].strokes : strokes;
    if (drawing.length && confirm('Remove all pen writing from this page?')) {
      if (activePage) { const page = extraPages[activePage - 1]; page.strokes = []; redrawContinuation(page); }
      else { strokes = []; redraw(); }
      markDirty();
    }
  };

  // ---------------------------------------------------------------- fonts panel
  function initFontPanel() {
    ['hf', 'wf'].forEach((id) => FONTS.forEach((f) => $(id).append(h('option', { value: f }, f))));
    $('btnFonts').onclick = () => {
      const f = fonts();
      $('hf').value = f.hf; $('hs').value = f.hs; $('wf').value = f.wf; $('ws').value = f.ws;
      const panel = $('fontPanel'); panel.hidden = !panel.hidden;
      const r = $('btnFonts').getBoundingClientRect();
      panel.style.left = r.left + window.scrollX + 'px'; panel.style.top = r.bottom + window.scrollY + 6 + 'px';
    };
    $('fontSave').onclick = async () => {
      const clamp = (v) => Math.min(30, Math.max(10, Number(v) || 15));
      settings.fonts = { hf: $('hf').value, hs: clamp($('hs').value), wf: $('wf').value, ws: clamp($('ws').value) };
      applyFonts();
      $('fontPanel').hidden = true;
      try { await api('/api/settings', { method: 'PUT', json: { fonts: settings.fonts } }); toast('Fonts saved'); }
      catch (e) { toast(e.message, 'err'); }
    };
  }

  // ---------------------------------------------------------------- quick phrases
  const phrases = () => settings.phrases || DEFAULT_PHRASES;

  function renderPhrases() {
    const list = $('phraseList'); list.replaceChildren();
    phrases().forEach((p, i) => {
      const row = h('div', { class: 'phrase', role: 'button', tabindex: '0', onclick: () => { if (!phraseEditing) insertPhrase(p); },
        onkeydown: event => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault(); if (!phraseEditing) insertPhrase(p);
          }
        } }, h('span', {}, p));
      if (phraseEditing) row.append(h('button', { class: 'btn tiny', 'aria-label': 'Remove phrase: ' + p, onclick: (e) => { e.stopPropagation(); removePhrase(i); } }, '×'));
      list.append(row);
    });
    $('phraseTools').hidden = !phraseEditing;
    $('phraseEdit').textContent = phraseEditing ? 'Done' : 'Edit';
  }
  function insertPhrase(text) {
    const t = lastField || $('f_complaints');
    t.value = t.value.trim() ? t.value.replace(/[\s,]+$/, '') + ', ' + text : text;
    grow(t); t.focus(); markDirty();
  }
  async function savePhrases() {
    try { await api('/api/settings', { method: 'PUT', json: { phrases: settings.phrases } }); }
    catch (e) { toast(e.message, 'err'); }
  }
  function removePhrase(i) { settings.phrases = phrases().filter((_, k) => k !== i); renderPhrases(); savePhrases(); }
  $('phraseAdd').onclick = () => {
    const v = $('phraseNew').value.trim();
    if (!v) return;
    settings.phrases = [...phrases(), v]; $('phraseNew').value = ''; renderPhrases(); savePhrases();
  };
  $('phraseReset').onclick = () => { if (confirm('Reset quick phrases to defaults?')) { settings.phrases = null; renderPhrases(); savePhrases(); } };
  $('phraseEdit').onclick = () => { phraseEditing = !phraseEditing; renderPhrases(); };
  function revealPanel(panel) {
    fitSheet();
    if (window.matchMedia && window.matchMedia('(max-width: 1099px)').matches && !panel.hidden) {
      panel.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  }
  $('btnPhrases').onclick = () => { $('phrasePanel').hidden = !$('phrasePanel').hidden; revealPanel($('phrasePanel')); };

  // ---------------------------------------------------------------- patient
  function setPatient(p) {
    patient = p;
    $('patientChip').textContent = p ? p.patient_code + ' - ' + p.first_name + ' ' + p.surname : 'No patient selected';
    $('btnClearPatient').hidden = !p;
    $('btnHistory').disabled = !p;
    renderHeaderFooter();
  }
  function switchPatient(p) {
    if ((patient && patient.id) === (p && p.id)) return true;
    if (dirty && !confirm('Discard unsaved notes and switch patient?')) return false;
    // Never transfer clinical notes, pen strokes or a saved ID to another patient.
    loadRx({}, []); rxId = null; setPatient(p);
    return true;
  }
  $('btnClearPatient').onclick = () => switchPatient(null);

  $('btnPatient').onclick = () => {
    const m = openModal('Select patient');
    const input = h('input', { placeholder: 'Name, village, mobile or patient ID', style: 'width:100%' });
    const out = h('div', { class: 'table-wrap', style: 'margin-top:8px' });
    m.body.append(input, out);
    const run = async () => {
      try {
        const rows = await api('/api/patients?q=' + encodeURIComponent(input.value));
        out.replaceChildren(h('table', {},
          h('tr', {}, ['ID', 'Name', 'Age/Sex', 'Village', 'Mobile'].map((t) => h('th', {}, t))),
          rows.map((p) => h('tr', { style: 'cursor:pointer', onclick: () => { if (switchPatient(p)) m.close(); } },
            h('td', {}, p.patient_code), h('td', {}, p.first_name + ' ' + p.surname),
            h('td', {}, [p.age, p.sex].filter(Boolean).join(' / ')), h('td', {}, p.village || ''), h('td', {}, p.mobile || '')))));
        if (!rows.length) out.append(h('p', { class: 'muted', style: 'padding:8px' }, 'No patients found.'));
      } catch (e) { toast(e.message, 'err'); }
    };
    input.addEventListener('input', debounce(run, 300));
    input.focus(); run();
  };

  $('btnHistory').onclick = async () => {
    const openedContext = contextVersion, patientId = patient.id;
    const m = openModal('Past visits - ' + patient.first_name + ' ' + patient.surname);
    try {
      const rows = await api('/api/patients/' + patient.id + '/prescriptions');
      if (!rows.length) { m.body.append(h('p', { class: 'muted' }, 'No saved prescriptions.')); return; }
      m.body.append(h('table', {},
        h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Impression'), h('th', {}, '')),
        rows.map((r) => h('tr', {}, h('td', {}, fmtDate(r.created_at)), h('td', {}, r.final_diagnosis || ''),
          h('td', {}, h('button', { class: 'btn tiny', onclick: async () => {
            try {
              const full = await api('/api/prescriptions/' + r.id);
              if (contextVersion !== openedContext || !patient || patient.id !== patientId) return;
              if (full.patient_id !== patientId) throw new Error('This prescription belongs to another patient.');
              if (dirty && !confirm('Discard unsaved changes?')) return;
              loadRx(full.exam, full.strokes, full.continuation_pages || []); rxId = full.id; m.close(); toast('Prescription opened');
            } catch (e) { toast(e.message, 'err'); }
          } }, 'Open'))))));
    } catch (e) { toast(e.message, 'err'); }
  };

  function loadRx(exam, st, more = []) {
    contextVersion++; current = null;
    extraPages = []; activePage = 0; $('continuationPages').replaceChildren();
    setExam(exam); strokes = Array.isArray(st) ? st : []; redraw(); dirty = false;
    more.forEach(page => addContinuation(page, false));
    updatePageControls(); renderHeaderFooter(); checkPageFit();
    resetDx();
  }

  // ---------------------------------------------------------------- save / open / new / print
  $('btnSave').onclick = async () => {
    if (!patient) return toast('Select a patient first', 'err');
    const exam = getExam();
    const payload = { patient_id: patient.id, exam, strokes, continuation_pages: getContinuationPages(), final_diagnosis: exam.impression || '', rx_text: exam.rx || '' };
    const savedContext = contextVersion, savedEdit = editVersion;
    const buttonLabel = $('btnSave').textContent;
    $('btnSave').disabled = true;
    $('btnSave').textContent = 'Saving…';
    try {
      const r = rxId ? await api('/api/prescriptions/' + rxId, { method: 'PUT', json: payload })
                     : await api('/api/prescriptions', { json: payload });
      // A slow save must not replace the ID or dirty flag of a different draft.
      if (contextVersion === savedContext) {
        rxId = r.id;
        if (editVersion === savedEdit) dirty = false;
      }
      toast('Saved to patient record');
    } catch (e) { toast(e.message, 'err'); }
    finally { $('btnSave').disabled = false; $('btnSave').textContent = buttonLabel; }
  };

  $('btnNew').onclick = () => {
    if (dirty && !confirm('Discard unsaved changes?')) return;
    loadRx({}, []); rxId = null;
  };

  // Editable copy: a plain JSON file the doctor can reopen later
  $('btnDownload').onclick = () => {
    const data = { app: 'eyenova', version: 2, patient, exam: getExam(), strokes, continuation_pages: getContinuationPages() };
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })),
      download: 'prescription_' + (patient ? patient.patient_code : 'draft') + '.json' });
    a.click(); URL.revokeObjectURL(a.href);
  };
  $('fileOpen').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d || d.app !== 'eyenova' || !d.exam || typeof d.exam !== 'object' || Array.isArray(d.exam)) throw new Error('Not an EyeNova prescription file.');
      if (d.strokes && (!Array.isArray(d.strokes) || d.strokes.some((s) =>
        !s || !Array.isArray(s.pts) || !s.pts.length || !Number.isFinite(s.size) || s.size <= 0 ||
        s.pts.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))))) {
        throw new Error('The prescription contains invalid pen strokes.');
      }
      const more = d.continuation_pages === undefined ? [] : d.continuation_pages;
      if (!Array.isArray(more) || more.length > 19 || more.some(page => !page || typeof page.text !== 'string'
          || page.text.length > 20000 || !Array.isArray(page.strokes) || page.strokes.some(s => !s || !Array.isArray(s.pts)
            || !s.pts.length || !Number.isFinite(s.size) || s.size <= 0 || s.pts.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))))) {
        throw new Error('The continuation pages are invalid.');
      }
      if (dirty && !confirm('Discard unsaved changes and open this copy?')) return;
      loadRx(d.exam, d.strokes, more); rxId = null;
      setPatient(d.patient && d.patient.id ? d.patient : null);
      markDirty();
      toast('Opened. Save to record to keep it.');
    } catch (err) { toast(err.message || 'Could not read file', 'err'); }
  });

  $('btnPrint').onclick = () => {
    applyLayout();
    if (!checkPageFit()) return toast('Some notes exceed the writing area. Move them to a continuation page before printing.', 'err');
    window.print();
  };
  $('printMode').onchange = applyLayout;
  $('guideToggle').onchange = applyLayout;
  window.addEventListener('beforeprint', applyLayout);
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------------------------------------------------------------- diagnosis panel
  $('btnDx').onclick = () => { $('dxPanel').hidden = false; revealPanel($('dxPanel')); runDx(); };
  $('dxClose').onclick = () => { $('dxPanel').hidden = true; fitSheet(); };
  $('dxRun').onclick = runDx;
  $('dxConfirm').onclick = confirmDx;

  function clinicalText() {
    const ex = getExam();
    return [ex.complaints, ex.systemic, ex.ocular_surgery].filter(Boolean).join('. ').slice(0, 5000);
  }

  function resetDx(message) {
    dxReview = null; dxText = null; dxRequestVersion++;
    $('dxList').replaceChildren();
    $('dxRecognized').replaceChildren();
    $('dxConfirm').disabled = true;
    if (message) $('dxRecognized').append(h('p', { class: 'muted' }, message));
  }

  function selectedMentions(review) {
    return {
      confirmed_symptoms: review.symptoms.filter(item => item.input.checked).map(item => item.id),
      confirmed_risks: review.risks.filter(item => item.input.checked).map(item => item.id),
    };
  }

  function hasSelection(review) {
    const selected = selectedMentions(review);
    return selected.confirmed_symptoms.length + selected.confirmed_risks.length > 0;
  }

  async function runDx() {
    resetDx();
    const requestedContext = contextVersion, requestedVersion = dxRequestVersion;
    const text = clinicalText(), out = $('dxRecognized');
    dxText = text;
    if (!text.trim()) return out.append(h('p', { class: 'muted' }, 'Enter chief complaints first.'));
    out.append(h('p', { class: 'muted' }, 'Recognizing symptoms…'));
    try {
      const data = await api('/api/diagnosis/recognize', { json: { text } });
      if (contextVersion !== requestedContext || dxRequestVersion !== requestedVersion || clinicalText() !== text) return;
      out.replaceChildren();
      if (!data.dataset_version) return out.append(h('p', { class: 'muted' }, 'Ask the administrator to upload the shared symptom file first.'));
      dxReview = { text, context: requestedContext, datasetVersion: data.dataset_version, symptoms: [], risks: [] };
      for (const [key, title, target] of [['symptoms', 'Symptoms mentioned', 'symptoms'], ['risk_factors', 'Risk factors mentioned', 'risks']]) {
        if (!data[key].length) continue;
        out.append(h('h4', {}, title));
        for (const item of data[key]) {
          const input = h('input', { type: 'checkbox' });
          input.checked = false;
          dxReview[target].push({id: item.id, input});
          input.addEventListener('change', () => {
            if (!dxReview) return;
            dxRequestVersion++;
            $('dxList').replaceChildren();
            $('dxConfirm').disabled = !hasSelection(dxReview);
          });
          out.append(h('label', {}, input, ' ' + item.name,
            h('small', { class: 'muted' }, ' — matched: ' + item.matched_phrases.join(', '))));
        }
      }
      if (!data.symptoms.length && !data.risk_factors.length) {
        out.append(h('p', { class: 'muted' }, 'No recognized terms. Try another symptom phrase from the shared dataset.'));
      } else {
        out.append(h('p', { class: 'muted small-text' }, 'Nothing is selected automatically. Select only findings that apply.'));
      }
    } catch (e) {
      if (dxRequestVersion === requestedVersion) { out.replaceChildren(); toast(e.message, 'err'); }
    }
  }

  async function confirmDx() {
    const review = dxReview;
    if (!review || review.context !== contextVersion || review.text !== clinicalText()) {
      return resetDx('Recognize the current notes again.');
    }
    if (!hasSelection(review)) return toast('Select the symptoms or risk factors that apply first.', 'err');
    const requestedVersion = ++dxRequestVersion;
    const out = $('dxList'); out.replaceChildren();
    $('dxConfirm').disabled = true;
    try {
      const rows = await api('/api/diagnosis/suggest', { json: {
        text: review.text, dataset_version: review.datasetVersion, ...selectedMentions(review),
      } });
      if (dxReview !== review || dxRequestVersion !== requestedVersion || review.text !== clinicalText()) return;
      if (!rows.length) return out.append(h('p', { class: 'muted' }, 'No matching diagnosis in the current file.'));
      rows.forEach((r, i) => out.append(h('div', { class: 'dxitem' },
        h('strong', {}, (i + 1) + '. ' + r.diagnosis),
        h('div', { class: 'muted small-text' }, 'Symptoms: ' + r.matched_symptoms.join(', ') +
          (r.matched_risks.length ? ' | Risk: ' + r.matched_risks.join(', ') : '') + ' | Score ' + r.score),
        h('div', { class: 'acts' },
          h('button', { class: 'btn tiny', onclick: () => addImpression(r.diagnosis) }, 'Add to Impressions'),
          r.has_rx ? h('button', { class: 'btn tiny', onclick: () => loadRxFor(r.diagnosis) }, 'Load Rx') : null))));
    } catch (e) {
      if (dxReview === review && dxRequestVersion === requestedVersion) {
        if (e.data && e.data.error && /symptom file changed/.test(e.data.error)) resetDx(e.message);
        else toast(e.message, 'err');
      }
    } finally {
      if (dxReview === review && dxRequestVersion === requestedVersion) $('dxConfirm').disabled = !hasSelection(review);
    }
  }
  function addImpression(name) {
    const t = $('f_impression');
    t.value = t.value.trim() ? t.value.trim() + ', ' + name : name;
    grow(t); markDirty();
  }
  async function loadRxFor(name) {
    const requestedContext = contextVersion, requestedText = clinicalText();
    try {
      const r = await api('/api/diagnosis/rx?name=' + encodeURIComponent(name));
      if (contextVersion !== requestedContext || clinicalText() !== requestedText) return;
      const t = $('f_rx');
      if (t.value.trim() && !confirm('Replace the current Rx text?')) return;
      t.value = [r.medicines, r.advice ? 'Advice: ' + r.advice : '', r.review_after ? 'Review after: ' + r.review_after : '']
        .filter(Boolean).join('\n');
      grow(t); markDirty();
    } catch (e) { toast(e.message, 'err'); }
  }

  // ---------------------------------------------------------------- start
  (async function init() {
    buildForm(); initFontPanel();
    try { settings = Object.assign(settings, await api('/api/settings')); }
    catch (e) { toast(e.message, 'err'); }
    try {
      const response = await api('/api/prescription-template');
      prescriptionTemplate = response.template || null;
      if (prescriptionTemplate) $('printMode').value = 'full';
      $('templateNotice').textContent = prescriptionTemplate ? 'Saved hospital template loaded.' : 'No saved template. Set up and save your paper layout.';
    } catch (e) {
      $('templateNotice').textContent = 'Hospital template could not load. Reload to retry.';
      toast(e.message, 'err');
    }
    applyFonts(); applyLayout(); renderPhrases();
    $('phrasePanel').hidden = false;
    fitSheet();
  })();
})();
