// A separate print document keeps the designer controls out of the sample PDF.
RxTemplate.preview = function (template) {
  const preview = window.open('', '_blank');
  if (!preview) throw new Error('Allow pop-ups for this site to open the test PDF.');
  const doc = preview.document;
  doc.title = 'Sample prescription - EyeNova';
  const style = h('link', {rel: 'stylesheet', href: document.querySelector('link[rel="stylesheet"]').href});
  const ready = new Promise((resolve, reject) => {
    style.onload = resolve;
    style.onerror = () => reject(new Error('Could not load the print styles. Close this tab and try again.'));
  });
  doc.head.append(h('meta', {name: 'viewport', content: 'width=device-width, initial-scale=1'}), style);
  doc.body.className = 'pdf-preview';
  const print = h('button', {type: 'button', class: 'btn primary', disabled: true}, 'Loading preview…');
  const count = h('select', {'aria-label': 'Sample page count'},
    h('option', {value: '1'}, '1 page'), h('option', {value: '2'}, '2 pages'));
  const status = h('span', {role: 'status'}, 'Sample patient only. Choose “Save as PDF” in the print dialog. Save your template in the designer to keep changes.');
  const pages = h('div', {class: 'pdf-preview-pages'});
  doc.body.replaceChildren(h('div', {class: 'pdf-preview-toolbar no-print'}, print, count,
    h('button', {type: 'button', class: 'btn', onclick: () => preview.close()}, 'Close'), status), pages);
  function renderPages() {
    const total = Number(count.value);
    pages.replaceChildren();
    for (let page = 1; page <= total; page++) {
      const blocks = {};
      const sheet = h('section', {class: 'rx-page customlayout sample-prescription'});
      for (const key of ['logo', 'header', 'patient', 'notes', 'footer']) {
        blocks[key] = h('div', {class: key === 'notes' ? 'sample-notes' : 'rx-' + key});
        RxTemplate.position(blocks[key], template.layout[key]);
        sheet.append(blocks[key]);
      }
      blocks.number = h('div', {class: 'page-number'}); sheet.append(blocks.number);
      RxTemplate.render(blocks, template,
        {first_name: 'Sample', surname: 'Patient', age: 35, sex: 'Female', patient_code: 'TEST-001', village: 'Sample address'},
        page, total, new Date().toLocaleDateString('en-IN'));
      blocks.notes.append(...(page === 1 ? RxTemplate.sampleNotes(template) : [h('strong', {}, 'Continuation notes'), h('p', {}, 'Additional notes entered by the doctor.')]));
      pages.append(sheet);
    }
  }
  count.onchange = renderPages;
  print.onclick = async () => {
    print.disabled = true;
    try {
      await Promise.all([...doc.images].map(img => img.decode()));
      preview.focus(); preview.print();
    } catch (error) { status.textContent = 'Could not load the logo. Close this tab and try again.'; }
    finally { print.disabled = false; }
  };
  renderPages();
  ready.then(() => { print.disabled = false; print.textContent = 'Print / Save PDF'; })
    .catch(error => { status.textContent = error.message; });
  return preview;
};
