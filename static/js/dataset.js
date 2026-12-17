// Diagnosis / Rx Excel module: upload with validation, preview, version history.
(() => {
  const $ = (id) => document.getElementById(id);
  const kind = $('dsTitle').dataset.kind;
  const canWrite = $('dsTitle').dataset.canWrite !== 'false';
  const COLS = kind === 'diagnosis'
    ? [['symptom', 'Symptom'], ['context', 'Situation'], ['diagnosis', 'Diagnosis'], ['aliases', 'Symptom aliases'],
       ['risk_factor', 'Risk Factor'], ['risk_keywords', 'Risk keywords'], ['rank', 'Order'], ['has_rx', 'Has my Rx']]
    : [['diagnosis', 'Final Diagnosis'], ['medicines', 'Medicines (Rx)'], ['advice', 'Advice'], ['review_after', 'Review After']];
  let activeRows = [], activeVid = null;
  let editingId = null;

  function renderRows(table, rows, cols) {
    const editable = kind === 'rx' && table === $('activeTable');
    table.replaceChildren(
      h('tr', {}, cols.map((c) => h('th', {}, c[1])), editable ? h('th', {}, '') : null),
      ...rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, c[0] === 'has_rx' ? (r.has_rx ? 'Yes' : 'No') : (r[c[0]] || ''))),
        editable ? h('td', {}, h('button', { class: 'btn tiny', onclick: () => editMapping(r) }, 'Edit')) : null)));
    if (!rows.length) table.append(h('tr', {}, h('td', { colspan: cols.length + (editable ? 1 : 0), class: 'muted' },
      table === $('activeTable') && kind === 'rx' ? 'No mappings found. Add a disease above or import your Excel file.' : 'No matching records.')));
  }

  function showActive() {
    const q = $('filter').value.trim().toLowerCase();
    const rows = q ? activeRows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(q)) : activeRows;
    renderRows($('activeTable'), rows.slice(0, 500), COLS);   // 500 rows keeps the page fast
    if (rows.length > 500) $('activeTable').append(h('tr', {}, h('td', { colspan: COLS.length, class: 'muted' }, 'Showing 500 of ' + rows.length + '. Use the filter.')));
  }
  $('filter').addEventListener('input', debounce(showActive, 200));

  async function load() {
    $('activeInfo').textContent = '(loading…)';
    $('activeTable').setAttribute('aria-busy', 'true');
    $('versionTable').setAttribute('aria-busy', 'true');
    try {
      const a = await api('/api/datasets/' + kind + '/active');
      activeRows = a.rows; activeVid = a.version ? a.version.id : null;
      $('activeInfo').textContent = kind === 'rx'
        ? '(' + a.rows.length + ' of your mappings' + (a.version ? '; last imported v' + a.version.version_no : '') + ')'
        : (a.version ? '(version ' + a.version.version_no + ', ' + a.rows.length + ' rows)' : '(none uploaded yet)');
      $('xlDownloadActive').disabled = kind !== 'rx' && !activeVid;
      showActive();
      const vs = await api('/api/datasets/' + kind + '/versions');
      $('versionTable').replaceChildren(
        h('tr', {}, ['Version', 'File', 'Rows', 'Uploaded', 'Status', ''].map((t) => h('th', {}, t))),
        ...vs.map((v) => h('tr', {},
          h('td', {}, 'v' + v.version_no), h('td', {}, v.filename || ''), h('td', {}, v.row_count), h('td', {}, fmtDate(v.created_at)),
          h('td', {}, h('span', { class: 'badge' + (v.is_active ? '' : ' off') }, v.is_active ? 'Active' : 'Old')),
          h('td', {},
            h('button', { class: 'btn tiny', onclick: () => preview(v) }, 'Preview'), ' ',
            h('a', { class: 'btn tiny', href: '/api/datasets/' + kind + '/versions/' + v.id + '/download' }, 'Download'), ' ',
            (v.is_active && kind !== 'rx') || !canWrite ? null : h('button', { class: 'btn tiny', onclick: () => restore(v) }, 'Restore')))));
      if (!vs.length) $('versionTable').append(h('tr', {}, h('td', { colspan: 6, class: 'muted' }, 'No files uploaded yet.')));
    } catch (e) { $('activeInfo').textContent = '(could not load data)'; toast(e.message, 'err'); }
    finally {
      $('activeTable').setAttribute('aria-busy', 'false');
      $('versionTable').setAttribute('aria-busy', 'false');
    }
  }

  async function preview(v) {
    const m = openModal('Version ' + v.version_no + ' - ' + (v.filename || ''), '900px');
    try {
      const d = await api('/api/datasets/' + kind + '/versions/' + v.id);
      const table = h('table'); renderRows(table, d.rows.slice(0, 500), COLS.filter((c) => c[0] !== 'has_rx'));
      m.body.append(h('div', { class: 'table-wrap' }, table));
    } catch (e) { toast(e.message, 'err'); }
  }

  async function restore(v) {
    if (!confirm(kind === 'rx' ? 'Replace all your current mappings, including manual edits, with version ' + v.version_no + '?'
      : 'Make version ' + v.version_no + ' the shared symptom file for all doctors?')) return;
    try { await api('/api/datasets/' + kind + '/versions/' + v.id + '/activate', { method: 'POST', json: {} }); toast('Version restored'); resetMapping(); load(); }
    catch (e) { toast(e.message, 'err'); }
  }

  $('xlDownloadActive').onclick = () => {
    if (kind === 'rx') location.href = '/api/datasets/rx/download';
    else if (activeVid) location.href = '/api/datasets/' + kind + '/versions/' + activeVid + '/download';
  };

  $('xlUpload').onclick = async () => {
    const f = $('xlFile').files[0], box = $('problems');
    box.hidden = true;
    if (!f) return toast('Choose an .xlsx file first', 'err');
    if (!confirm(kind === 'rx' ? 'Replace your current mappings, including manual edits, with this file?'
      : 'Update the shared symptoms for all doctors?')) return;
    const fd = new FormData(); fd.append('file', f);
    return withBusy($('xlUpload'), 'Validating and uploading…', async () => {
    try {
      const r = await api('/api/datasets/' + kind + '/upload', { body: fd });
      toast('Uploaded as version ' + r.version_no + ' (' + r.row_count + ' rows). Now active.');
      $('xlFile').value = ''; resetMapping(); await load();
    } catch (e) {
      box.hidden = false;
      box.replaceChildren(h('strong', {}, e.message), h('ul', {}, ((e.data && e.data.problems) || []).map((p) => h('li', {}, p))));
    }
    });
  };

  function resetMapping() {
    if (kind !== 'rx') return;
    editingId = null;
    ['mapDiagnosis', 'mapMedicines', 'mapAdvice', 'mapReview'].forEach(id => { $(id).value = ''; });
    $('mappingTitle').textContent = 'Add disease and medicines';
    $('mappingCancel').hidden = true;
  }
  function editMapping(row) {
    editingId = row.id;
    $('mapDiagnosis').value = row.diagnosis;
    $('mapMedicines').value = row.medicines || '';
    $('mapAdvice').value = row.advice || '';
    $('mapReview').value = row.review_after || '';
    $('mappingTitle').textContent = 'Edit disease and medicines';
    $('mappingCancel').hidden = false;
    $('mappingForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('mapDiagnosis').focus();
  }
  if (kind === 'rx') {
    $('mappingCancel').onclick = resetMapping;
    $('mappingForm').onsubmit = async event => {
      event.preventDefault();
      const payload = { diagnosis: $('mapDiagnosis').value, medicines: $('mapMedicines').value,
        advice: $('mapAdvice').value, review_after: $('mapReview').value };
      return withBusy($('mappingSave'), 'Saving…', async () => {
      try {
        await api('/api/rx-mappings' + (editingId ? '/' + editingId : ''), {
          method: editingId ? 'PUT' : 'POST', json: payload,
        });
        toast('Your medicine mapping was saved'); resetMapping(); await load();
      } catch (e) { toast(e.message, 'err'); }
      });
    };
  }
  load();
})();
