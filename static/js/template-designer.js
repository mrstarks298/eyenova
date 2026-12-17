(() => {
  const $ = id => document.getElementById(id);
  const names = {logo: 'Logo', header: 'Hospital and doctor details', patient: 'Patient details', notes: 'Examination and Rx', footer: 'Footer'};
  const fields = ['hospital_name', 'address', 'phone', 'doctor_name', 'qualifications', 'registration_number', 'footer_text'];
  const canvas = $('templateCanvas'), blocks = {}, contents = {};
  let template = null, originalDefaults = null, selected = 'notes', dirty = false, drag = null;
  let logoLoading = false;
  let saving = false;
  new ResizeObserver(() => canvas.style.setProperty('--preview-scale', canvas.clientWidth / 794)).observe(canvas);

  for (const [key, title] of Object.entries(names)) {
    const content = h('div', {class: 'template-content'});
    const block = h('div', {class: 'design-block', 'data-block': key},
      h('span', {class: 'block-tag'}, title), content,
      h('span', {class: 'resize-handle', 'aria-hidden': 'true'}));
    canvas.append(block); blocks[key] = block; contents[key] = content;
  }
  contents.number = h('div', {class: 'page-number'}); canvas.append(contents.number);

  function showPosition() {
    if (!template) return;
    $('layoutBlock').value = selected;
    const box = template.layout[selected];
    for (const key of ['top', 'left', 'width', 'height']) $('layout_' + key).value = box[key];
  }
  function render() {
    if (!template) return;
    RxTemplate.render(contents, template, null, 1, 1, new Date().toLocaleDateString('en-IN'));
    for (const key of Object.keys(names)) {
      RxTemplate.position(blocks[key], template.layout[key]);
      blocks[key].classList.toggle('selected', key === selected);
    }
    contents.notes.replaceChildren(...RxTemplate.sampleNotes(template));
    validateLayout();
  }
  function validateLayout() {
    const invalid = new Set(), problems = [];
    const keys = Object.keys(names);
    for (const key of keys) {
      const box = template.layout[key];
      if (!Object.values(box).every(Number.isFinite) || box.top < 0 || box.left < 0 || box.width < 5 || box.height < 3 || box.left + box.width > 100.001 || box.top + box.height > 100.001) {
        invalid.add(key); problems.push(names[key] + ' must fit inside the page.');
      }
    }
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const a = template.layout[keys[i]], b = template.layout[keys[j]];
      if (a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height) {
        invalid.add(keys[i]); invalid.add(keys[j]);
        problems.push(names[keys[i]] + ' overlaps ' + names[keys[j]] + '.');
      }
    }
    for (const key of keys) blocks[key].classList.toggle('invalid', invalid.has(key));
    $('layoutWarning').hidden = !problems.length;
    $('layoutWarning').textContent = problems.join(' ') + (problems.length ? ' Move the highlighted blocks or use Auto align blocks.' : '');
    return problems;
  }
  function checkPrintable() {
    const problems = validateLayout();
    if (problems.length) throw new Error(problems[0] + ' Use Auto align blocks or adjust their positions.');
    for (const key of ['header', 'patient', 'footer', 'notes']) {
      if (contents[key].scrollHeight > blocks[key].clientHeight + 2 || contents[key].scrollWidth > blocks[key].clientWidth + 2)
        throw new Error(names[key] + ' does not fit. Increase its size or shorten the text.');
    }
  }
  function renderOrder() {
    $('sectionOrder').replaceChildren(...template.section_order.map((key, index) =>
      h('div', {class: 'section-order-row'}, h('span', {}, RxTemplate.sectionLabels[key]),
        h('button', {type: 'button', class: 'btn tiny', disabled: index === 0,
          'aria-label': 'Move ' + RxTemplate.sectionLabels[key] + ' up', onclick: () => moveSection(index, -1)}, '↑'),
        h('button', {type: 'button', class: 'btn tiny', disabled: index === template.section_order.length - 1,
          'aria-label': 'Move ' + RxTemplate.sectionLabels[key] + ' down', onclick: () => moveSection(index, 1)}, '↓'))));
  }
  function moveSection(index, step) {
    const next = index + step;
    [template.section_order[index], template.section_order[next]] = [template.section_order[next], template.section_order[index]];
    dirty = true; renderOrder(); render();
  }
  for (const key of fields) $(key).addEventListener('input', () => {
    if (!template) return;
    template[key] = $(key).value; dirty = true; render();
  });
  $('layoutBlock').onchange = () => { selected = $('layoutBlock').value; showPosition(); render(); };
  for (const key of ['top', 'left', 'width', 'height']) $('layout_' + key).addEventListener('input', () => {
    if (!template) return;
    template.layout[selected][key] = Number($('layout_' + key).value);
    dirty = true; render();
  });
  canvas.addEventListener('pointerdown', event => {
    const block = event.target.closest('[data-block]');
    if (!block || !template || saving) return;
    event.preventDefault(); selected = block.dataset.block;
    drag = {x: event.clientX, y: event.clientY, box: {...template.layout[selected]},
      rect: canvas.getBoundingClientRect(), resize: event.target.classList.contains('resize-handle')};
    canvas.setPointerCapture(event.pointerId); showPosition(); render();
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || saving) return;
    const dx = (event.clientX - drag.x) * 100 / drag.rect.width;
    const dy = (event.clientY - drag.y) * 100 / drag.rect.height;
    const original = drag.box, box = {...original};
    if (drag.resize) {
      box.width = Math.max(5, Math.min(100 - original.left, original.width + dx));
      box.height = Math.max(3, Math.min(100 - original.top, original.height + dy));
    } else {
      box.left = Math.max(0, Math.min(100 - original.width, original.left + dx));
      box.top = Math.max(0, Math.min(100 - original.height, original.top + dy));
    }
    for (const key of Object.keys(box)) box[key] = Math.round(box[key] * 10) / 10;
    template.layout[selected] = box; dirty = true; showPosition(); render();
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);

  $('hospitalLogo').onchange = async event => {
    const file = event.target.files[0];
    if (!file || !template) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2_000_000) {
      event.target.value = ''; return toast('Choose a JPG or PNG logo up to 2 MB.', 'err');
    }
    logoLoading = true; $('templateSave').disabled = true; $('templateTest').disabled = true;
    try {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the logo.'));
        reader.readAsDataURL(file);
      });
      await new Promise((resolve, reject) => {
        const image = new Image(); image.onload = resolve; image.onerror = () => reject(new Error('The logo is not a readable image.')); image.src = data;
      });
      template.logo_data_url = data; dirty = true; render();
    } catch (error) { toast(error.message, 'err'); }
    finally { logoLoading = false; $('templateSave').disabled = false; $('templateTest').disabled = false; }
  };
  $('logoRemove').onclick = () => {
    if (!template || logoLoading) return;
    template.logo_data_url = ''; $('hospitalLogo').value = ''; dirty = true; render();
  };
  $('layoutReset').onclick = () => {
    if (!template || !confirm('Reset positions and examination order? Your hospital details and logo will stay.')) return;
    template.layout = structuredClone(originalDefaults.layout);
    template.section_order = [...originalDefaults.section_order];
    dirty = true; showPosition(); renderOrder(); render();
  };
  $('layoutAlign').onclick = () => {
    if (!template) return;
    template.layout = structuredClone(originalDefaults.layout);
    dirty = true; showPosition(); render();
    toast('Blocks aligned. Hospital details, logo and section order are kept.');
  };
  $('templateTest').onclick = () => {
    if (!template || logoLoading || saving) return;
    try { checkPrintable(); RxTemplate.preview(structuredClone(template)); }
    catch (error) { toast(error.message, 'err'); }
  };
  $('templateForm').onsubmit = event => {
    event.preventDefault(); if (!template || logoLoading) return;
    return withBusy($('templateSave'), 'Saving template…', async () => {
      saving = true; $('templateFields').disabled = true;
      try {
        checkPrintable();
        const response = await api('/api/prescription-template', {method: 'PUT', json: template});
        template = response.template; dirty = false; $('templateStatus').textContent = 'Saved. This template will be used in Patient Intake.';
        toast('Hospital details and layout saved');
      } catch (error) { toast(error.message, 'err'); }
      finally { saving = false; $('templateFields').disabled = false; }
    });
  };
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  (async () => {
    try {
      const response = await api('/api/prescription-template');
      originalDefaults = response.defaults;
      template = structuredClone(response.template || response.defaults);
      for (const key of fields) $(key).value = template[key] || '';
      showPosition(); renderOrder(); render();
      $('templateFields').disabled = false; $('templateSave').disabled = false;
      $('templateStatus').textContent = response.template ? 'Your saved template is loaded.' : 'Enter your details, arrange the blocks, then save once.';
    } catch (error) { $('templateStatus').textContent = error.message; toast(error.message, 'err'); }
  })();
})();
