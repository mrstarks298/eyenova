// Prescription paper setup: upload the stationery image, mark the writing area,
// and set header/footer text. Everything is saved into doctor_settings.
(() => {
  const $ = (id) => document.getElementById(id);
  const MAX_BYTES = 3 * 1024 * 1024;
  let paper = null;    // {image, width, height, region}

  function drawPreview() {
    const box = $('paperPreview'), reg = $('regionBox');
    if (!paper || !paper.image) {
      box.style.backgroundImage = ''; box.style.height = '300px';
      reg.style.display = 'none'; $('noPaper').style.display = ''; return;
    }
    $('noPaper').style.display = 'none';
    box.style.backgroundImage = 'url(' + paper.image + ')';
    box.style.height = (box.clientWidth * paper.height / paper.width) + 'px';
    const r = paper.region;
    Object.assign(reg.style, { display: 'block', top: r.top + '%', left: r.left + '%', width: r.width + '%', height: r.height + '%' });
  }

  // Keep the number boxes and the red rectangle in sync
  function readRegion() {
    if (!paper) return;
    const n = (id) => Math.min(100, Math.max(0, Number($(id).value) || 0));
    const top = Math.min(95, n('rTop')), left = Math.min(95, n('rLeft'));
    paper.region = { top, left, width: Math.min(100 - left, Math.max(5, n('rWidth'))),
      height: Math.min(100 - top, Math.max(5, n('rHeight'))) };
    fillInputs();
    drawPreview();
  }
  ['rTop', 'rLeft', 'rWidth', 'rHeight'].forEach((id) => $(id).addEventListener('input', readRegion));

  function fillInputs() {
    const r = (paper && paper.region) || { top: 20, left: 5, width: 90, height: 60 };
    $('rTop').value = r.top; $('rLeft').value = r.left; $('rWidth').value = r.width; $('rHeight').value = r.height;
  }

  $('paperFile').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!['image/png', 'image/jpeg'].includes(f.type)) { toast('Only JPG or PNG images are allowed', 'err'); e.target.value = ''; return; }
    if (f.size > MAX_BYTES) { toast('Image is larger than 3 MB', 'err'); e.target.value = ''; return; }
    const rd = new FileReader(), prog = $('paperProg');
    prog.hidden = false;
    rd.onprogress = (ev) => { if (ev.lengthComputable) prog.value = (ev.loaded / ev.total) * 100; };
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        paper = { image: rd.result, width: img.naturalWidth, height: img.naturalHeight,
                  region: (paper && paper.region) || { top: 20, left: 5, width: 90, height: 60 } };
        prog.hidden = true; $('paperRemove').disabled = false; fillInputs(); drawPreview();
      };
      img.onerror = () => { toast('That file is not a readable image', 'err'); prog.hidden = true; };
      img.src = rd.result;
    };
    rd.onerror = () => { prog.hidden = true; toast('Could not read the image. Please try again.', 'err'); };
    rd.readAsDataURL(f);
  });

  $('paperForm').onsubmit = event => {
    event.preventDefault();
    return withBusy($('paperSave'), 'Saving…', async () => {
    try {
      await api('/api/settings', { method: 'PUT', json: {
        paper: paper, header_footer: { header: $('hdrText').value, footer: $('ftrText').value } } });
      toast('Saved');
    } catch (e) { toast(e.message, 'err'); }
    });
  };
  $('paperRemove').onclick = async () => {
    if (!confirm('Remove the uploaded paper?')) return;
    return withBusy($('paperRemove'), 'Removing…', async () => {
    try {
      await api('/api/settings', { method: 'PUT', json: { paper: null } });
      paper = null; $('paperFile').value = ''; drawPreview(); toast('Paper removed');
    }
    catch (e) { toast(e.message, 'err'); }
    }).finally(() => { $('paperRemove').disabled = !paper; });
  };

  new ResizeObserver(drawPreview).observe($('paperPreview'));

  (async () => {
    try {
      const s = await api('/api/settings');
      paper = s.paper || null;
      const hf = s.header_footer || {};
      $('hdrText').value = hf.header || ''; $('ftrText').value = hf.footer || '';
      $('paperSave').disabled = false;
      $('paperRemove').disabled = !paper;
    } catch (e) { toast(e.message, 'err'); }
    fillInputs(); drawPreview();
  })();
})();
