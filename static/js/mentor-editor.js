// Prescription editor adapted from the mentor-supplied HTML.
(() => {
  const $ = id => document.getElementById(id);
  const today = () => new Date().toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'}).replace(/\//g,'-');
  $('f_date').value = today();

  let mode = 'type', cur = null, curS = null;
  const history = [];   // [{s: surface, strokes: [...]}]

  /* ---- one writing surface per page ---- */
  const surfaces = [...document.querySelectorAll('.wbody')].map(el => {
    const s = { el, typed: el.querySelector('.typed'), canvas: el.querySelector('.canvas'), strokes: [] };
    s.ctx = s.canvas.getContext('2d');
    new ResizeObserver(() => resize(s)).observe(el);
    wire(s);
    return s;
  });

  function resize(s) {
    const r = s.el.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    s.canvas.width = Math.round(r.width * d); s.canvas.height = Math.round(r.height * d);
    redraw(s);
  }
  function strokeTo(ctx, st, W, d) {
    ctx.strokeStyle = st.c; ctx.fillStyle = st.c; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const pts = st.p;
    if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0][0]*W, pts[0][1]*W, st.w*d/2, 0, 6.3); ctx.fill(); return; }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i-1], b = pts[i];
      ctx.lineWidth = st.w * d * (0.5 + (a[2] + b[2]) / 2);
      ctx.beginPath();
      if (i < pts.length - 1) {
        const c = pts[i+1];
        ctx.moveTo((a[0]+b[0])/2*W, (a[1]+b[1])/2*W);
        ctx.quadraticCurveTo(b[0]*W, b[1]*W, (b[0]+c[0])/2*W, (b[1]+c[1])/2*W);
      } else { ctx.moveTo((a[0]+b[0])/2*W, (a[1]+b[1])/2*W); ctx.lineTo(b[0]*W, b[1]*W); }
      ctx.stroke();
    }
  }
  function drawStroke(s, st) { strokeTo(s.ctx, st, s.canvas.width, window.devicePixelRatio || 1); }
  function redraw(s) {
    s.ctx.clearRect(0, 0, s.canvas.width, s.canvas.height);
    s.strokes.forEach(st => drawStroke(s, st));
    if (cur && cur !== 'erasing' && curS === s) drawStroke(s, cur);
  }
  const pushHistory = s => { history.push({ s, strokes: s.strokes.slice() }); if (history.length > 200) history.shift(); };

  /* paint-style eraser: cuts strokes where the eraser circle touches them */
  function densify(p, step) {
    const o = [p[0]];
    for (let i = 1; i < p.length; i++) {
      const a = p[i-1], b = p[i], n = Math.max(1, Math.ceil(Math.hypot(b[0]-a[0], b[1]-a[1]) / step));
      for (let k = 1; k <= n; k++) o.push([a[0]+(b[0]-a[0])*k/n, a[1]+(b[1]-a[1])*k/n, a[2]+(b[2]-a[2])*k/n]);
    }
    return o;
  }
  function touches(p, x, y, rad) {
    for (let i = 0; i < p.length; i++) {
      const b = p[i], a = i ? p[i-1] : b, dx = b[0]-a[0], dy = b[1]-a[1], L = dx*dx + dy*dy;
      let t = L ? ((x-a[0])*dx + (y-a[1])*dy) / L : 0; t = Math.max(0, Math.min(1, t));
      if (Math.hypot(a[0]+dx*t-x, a[1]+dy*t-y) < rad) return true;
    }
    return false;
  }
  function eraseCircle(s, x, y, rad) {
    let changed = false; const out = [];
    for (const st of s.strokes) {
      if (!touches(st.p, x, y, rad)) { out.push(st); continue; }
      changed = true; let part = [];
      const flush = () => { if (part.length > 1) out.push({ c:st.c, w:st.w, p:part }); part = []; };
      for (const q of densify(st.p, 0.002)) { if (Math.hypot(q[0]-x, q[1]-y) < rad) flush(); else part.push(q); }
      flush();
    }
    if (changed) s.strokes = out;
    return changed;
  }

  function wire(s) {
    const c = s.canvas;
    const pos = e => { const r = c.getBoundingClientRect(); return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)), Math.max(0,Math.min(5,(e.clientY-r.top)/r.width)), e.pointerType==='pen' ? Math.max(0,Math.min(1,e.pressure)) : 0.5]; };
    let lastE = null;
    const eraseTo = e => {
      const r = c.getBoundingClientRect(), x = (e.clientX-r.left)/r.width, y = (e.clientY-r.top)/r.width;
      const rad = (parseFloat($('esize').value)/2) / r.width;
      const a = lastE || [x, y], n = Math.max(1, Math.ceil(Math.hypot(x-a[0], y-a[1]) / (rad/2)));
      let changed = false;
      for (let i = 1; i <= n; i++) changed = eraseCircle(s, a[0]+(x-a[0])*i/n, a[1]+(y-a[1])*i/n, rad) || changed;
      lastE = [x, y]; if (changed) redraw(s);
    };
    const showCur = e => {
      const k = $('ecur'), d = parseFloat($('esize').value);
      k.style.width = k.style.height = d + 'px'; k.style.left = e.clientX + 'px'; k.style.top = e.clientY + 'px'; k.style.display = 'block';
    };
    c.addEventListener('pointerleave', () => { $('ecur').style.display = 'none'; });
    c.addEventListener('pointermove', e => { if (mode === 'erase') showCur(e); });
    c.addEventListener('pointerdown', e => {
      if (mode === 'type') return;
      c.setPointerCapture(e.pointerId); curS = s; pushHistory(s);
      if (mode === 'erase') { cur = 'erasing'; lastE = null; eraseTo(e); return; }
      cur = { c:$('color').value, w:parseFloat($('size').value), p:[pos(e)] };
      redraw(s);
    });
    c.addEventListener('pointermove', e => {
      if (!cur || curS !== s) return;
      if (cur === 'erasing') { eraseTo(e); return; }
      const ce = e.getCoalescedEvents ? e.getCoalescedEvents() : []; (ce.length ? ce : [e]).forEach(ev => cur.p.push(pos(ev)));
      redraw(s);
    });
    const end = () => { if (curS !== s) return; if (cur && cur !== 'erasing') s.strokes.push(cur); cur = null; lastE = null; redraw(s); };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('pointerdown', () => { lastS = s; });
    s.typed.addEventListener('focusin', () => { lastS = s; });
  }
  let lastS = surfaces[0];
  // Extra features share the original editor's surfaces and stroke model.
  const EXAM_KEYS=['complaints','systemic','ocular_surgery','va_od','va_os','sle_od','sle_os','acceptance_od','acceptance_os','fundus_od','fundus_os','impression','rx'];
  const GROUPS=[['complaints',2],['systemic',2],['ocular_surgery',2],['va',5],['sle',5],['acceptance',5],['fundus',5],['impression',2],['rx',2]];
  let paperTemplate=null,activeFormat=null,selectedPatient=null;
  function normalizeForm() {
    const form=surfaces[0].typed.querySelector('.tform');
    if(!form) return;
    if(!form.querySelector('.section-group')) {
      const children=[...form.children]; let at=0;
      GROUPS.forEach(([key,count])=>{
        const group=document.createElement('div'); group.className='section-group';group.dataset.section=key;
        children.slice(at,at+count).forEach(node=>group.append(node));at+=count;form.append(group);
      });
    }
    for(const group of form.querySelectorAll('.section-group')) {
      const pair=['va','sle','acceptance','fundus'].includes(group.dataset.section);
      group.querySelectorAll('.f').forEach((field,index)=>field.dataset.field=group.dataset.section+(pair?'_'+(index?'os':'od'):''));
    }
  }
  function readExam() {
    const result={}; EXAM_KEYS.forEach(key=>{const field=surfaces[0].typed.querySelector('[data-field="'+key+'"]');result[key]=field?field.innerText:'';});return result;
  }
  function safeNotes(value) {
    const template=document.createElement('template'); template.innerHTML=String(value);
    const tags=new Set(['DIV','SPAN','P','BR','B','STRONG','I','EM','U']);
    const clean=node=>{
      if(node.nodeType===Node.TEXT_NODE)return document.createTextNode(node.textContent);
      if(node.nodeType!==Node.ELEMENT_NODE)return document.createTextNode('');
      if(['SCRIPT','STYLE','IFRAME','OBJECT','IMG','SVG','MATH'].includes(node.tagName))return document.createTextNode('');
      const out=document.createElement(tags.has(node.tagName)?node.tagName.toLowerCase():'span');
      const classes=[...node.classList].filter(c=>['tform','lab','wide','f','gap','tag','section-group'].includes(c));
      out.className=classes.join(' ');
      if(classes.includes('f'))out.contentEditable='true';
      if(GROUPS.some(([key])=>key===node.dataset.section))out.dataset.section=node.dataset.section;
      if(EXAM_KEYS.includes(node.dataset.field))out.dataset.field=node.dataset.field;
      if(/^\d{1,3}px$/.test(node.style.minHeight))out.style.minHeight=node.style.minHeight;
      if(node.style.gridRow==='span 2')out.style.gridRow='span 2';
      [...node.childNodes].forEach(child=>out.append(clean(child)));return out;
    };
    const container=document.createElement('div');[...template.content.childNodes].forEach(node=>container.append(clean(node)));return container.innerHTML;
  }
  function safeStrokes(strokes) {
    if(!Array.isArray(strokes)||strokes.length>5000)throw new Error('Invalid pen strokes.');
    let count=0;
    return strokes.map(st=>{
      if(!st||!/^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(st.c)||!Number.isFinite(st.w)||st.w<.1||st.w>80||!Array.isArray(st.p)||!st.p.length)throw new Error('Invalid pen stroke.');
      count+=st.p.length;if(count>100000)throw new Error('Too many pen points.');
      if(st.p.some(p=>!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)||p[0]<0||p[0]>1||p[1]<0||p[1]>5||p[2]<0||p[2]>1))throw new Error('Invalid pen coordinates.');
      return {c:st.c,w:st.w,p:st.p};
    });
  }
  function checkFit() {
    const over=surfaces.map((sf,index)=>sf.typed.clientHeight&&sf.typed.scrollHeight>sf.typed.clientHeight+2?index+1:null).filter(Boolean);
    const notice=$('mentorNotice');
    if(over.length){notice.textContent='Notes exceed page '+over.join(', ')+'. Add a page and move the extra notes there.';notice.classList.add('warning');}
    else {notice.classList.remove('warning');if(!window.MENTOR_BOOT.offline)notice.textContent=paperTemplate&&!activeFormat?'Saved hospital template in use (A4).':'Mentor prescription paper in use (Letter). Print notes only, or tick header and footer.';}
    return !over.length;
  }
  function addPage(focus=true) {
    if(surfaces.length>=20){if(focus)alert('Maximum 20 pages.');return;}
    const page=document.createElement('div');page.className='page back';
    page.innerHTML='<img class="fmtimg" alt=""><div class="wbody"><div class="typed" contenteditable="true" spellcheck="false"></div><canvas class="canvas"></canvas></div>';
    page.prepend(document.querySelector('.page.front .guide').cloneNode(true));
    document.querySelectorAll('.page.front .pv').forEach(input=>{const copy=input.cloneNode(true);copy.removeAttribute('id');copy.dataset.source=input.id;page.append(copy);});
    $('intake').append(page);
    const el=page.querySelector('.wbody'),sf={el,typed:el.querySelector('.typed'),canvas:el.querySelector('.canvas'),strokes:[]};
    sf.ctx=sf.canvas.getContext('2d');surfaces.push(sf);wire(sf);wirePaste(sf);new ResizeObserver(()=>resize(sf)).observe(el);lastS=sf;
    renderPaper();if(focus){page.scrollIntoView({behavior:'smooth',block:'start'});sf.typed.focus();}
  }
  function removePage(ask=true) {
    if(surfaces.length<=1)return;
    if(ask&&!confirm('Remove the last page and its notes/drawings?'))return;
    const sf=surfaces.pop();sf.el.closest('.page').remove();lastS=surfaces[surfaces.length-1];history.length=0;renderPaper();
  }
  function wirePaste(sf) {
    sf.typed.addEventListener('paste',event=>{
      event.preventDefault();const selection=getSelection();if(!selection.rangeCount)return;
      const range=selection.getRangeAt(0);if(!sf.typed.contains(range.commonAncestorContainer))return;
      range.deleteContents();const node=document.createTextNode(event.clipboardData.getData('text/plain'));range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);sf.typed.dispatchEvent(new Event('input',{bubbles:true}));
    });
    sf.typed.addEventListener('input',checkFit);
  }
  surfaces.forEach(wirePaste);
  $('bAddPage').onclick=()=>addPage();$('bRemovePage').onclick=()=>removePage();
  function restoreExam(exam) {
    window.__intake.reset();normalizeForm();
    EXAM_KEYS.forEach(key=>{const field=surfaces[0].typed.querySelector('[data-field="'+key+'"]');if(field)field.textContent=exam[key]||'';});renderPaper();
  }
  function renderPaper() {
    const custom=!!paperTemplate&&!activeFormat;
    document.body.classList.toggle('custom-paper',custom);document.body.classList.toggle('hasfmt',!!activeFormat);
    let printStyle=$('mentorPaperSize');if(!printStyle){printStyle=document.createElement('style');printStyle.id='mentorPaperSize';document.head.append(printStyle);}
    printStyle.textContent='@page { size:'+(custom?'A4':'letter')+'; margin:0; }';
    normalizeForm();
    const form=surfaces[0].typed.querySelector('.tform');
    const order=custom?paperTemplate.section_order:GROUPS.map(([key])=>key);
    if(form)order.forEach(key=>{const group=form.querySelector('[data-section="'+key+'"]');if(group)form.append(group);});
    surfaces.forEach((sf,index)=>{
      const page=sf.el.closest('.page');
      let branding=page.querySelector('.mentor-branding');
      if(!branding){branding=document.createElement('div');branding.className='mentor-branding';['logo','header','patient','footer','number'].forEach(key=>{const block=document.createElement('div');block.className='rx-'+key;branding.append(block);});page.prepend(branding);}
      branding.hidden=!custom;
      const guide=page.querySelector('.guide');if(guide)guide.hidden=custom;
      page.querySelectorAll('.pv').forEach(input=>{input.hidden=custom;if(input.dataset.source)input.value=$(input.dataset.source).value;});
      const image=page.querySelector('.fmtimg');image.removeAttribute('src');
      sf.el.style.cssText='';
      if(custom){
        const blocks={};['logo','header','patient','footer','number'].forEach(key=>blocks[key]=branding.querySelector('.rx-'+key));
        const p=selectedPatient?{first_name:selectedPatient.name,surname:selectedPatient.surname,age:selectedPatient.age===''?null:selectedPatient.age,sex:selectedPatient.sex,patient_code:selectedPatient.pid,village:selectedPatient.village}:null;
        RxTemplate.render(blocks,paperTemplate,p,index+1,surfaces.length,$('f_date').value);
        // Mark the address for the original editor's canvas PDF renderer.
        const address=blocks.patient.lastElementChild;if(address)address.classList.add('patient-address');
        ['logo','header','patient','footer'].forEach(key=>RxTemplate.position(blocks[key],paperTemplate.layout[key]));
        blocks.number.className='rx-number';RxTemplate.position(sf.el,paperTemplate.layout.notes);sf.el.style.right=sf.el.style.bottom='auto';
      } else if(activeFormat){
        image.src=activeFormat.data_url;const r=activeFormat.rect;
        sf.el.style.cssText='left:'+(r.x*100)+'%;top:'+(r.y*100)+'%;width:'+(r.w*100)+'%;height:'+(r.h*100)+'%;right:auto;bottom:auto';
      }
      let number=page.querySelector('.mentor-page-number');if(!number){number=document.createElement('div');number.className='mentor-page-number';page.append(number);}number.textContent='Page '+(index+1)+' of '+surfaces.length;
      page.style.zoom=Math.min(1,Math.max(.25,(innerWidth-(document.body.classList.contains('ddxopen')&&innerWidth>1100?380:32))/(custom?794:816)));
      resize(sf);
    });
    $('bRemovePage').disabled=surfaces.length===1;$('bAddPage').disabled=surfaces.length===20;checkFit();
  }
  function setFormat(format) {activeFormat=format;renderPaper();}
  async function loadPaper() {
    if(window.MENTOR_BOOT.offline){paperTemplate=window.MENTOR_BOOT.template||null;activeFormat=window.MENTOR_BOOT.format||null;selectedPatient=window.MENTOR_BOOT.patient||null;}
    else {const data=await api('/api/prescription-template');paperTemplate=data.template||null;}
    renderPaper();
  }
  function configureEditor(settings) {
    if(settings.mentor_phrases){phrases=settings.mentor_phrases;renderPanels();}
    const fonts=settings.mentor_fonts;
    if(fonts){$('labFont').value=fonts['--lab-font'];$('fFont').value=fonts['--f-font'];$('labSize').value=parseInt(fonts['--lab-size'])+' pt';$('fSize').value=parseInt(fonts['--f-size'])+' pt';applyFonts(false);}
  }
  $('bTemplate').onclick=async()=>{
    if(window.MENTOR_BOOT.offline)return alert('Open the hosted app to change your hospital template.');
    try {await api('/api/mentor/settings',{method:'PUT',json:{mentor_active_format_id:null}});activeFormat=null;await loadPaper();if(!paperTemplate)alert('No saved template. Use Paper designer, save it, then return here.');}catch(error){alert(error.message);}
  };
  window.addEventListener('mentor:patient',event=>{selectedPatient=event.detail;renderPaper();});
  window.addEventListener('resize',renderPaper);
  for(const id of ['f_name','f_date','f_age','f_address','f_ref'])$(id).addEventListener('input',renderPaper);
  async function makeStandalone(clone) {
    const css=[...clone.querySelectorAll('link[rel="stylesheet"]')];
    const scripts=[...clone.querySelectorAll('script[src]')];
    for(const link of css){const response=await fetch(link.href);if(!response.ok)throw new Error('Could not include the stylesheet.');const style=document.createElement('style');style.textContent=await response.text();link.replaceWith(style);}
    for(const script of scripts){const response=await fetch(script.src);if(!response.ok)throw new Error('Could not include editor code.');script.textContent=(await response.text()).replace(/<\/script/gi,'<\\/script');script.removeAttribute('src');}
    for(const img of clone.querySelectorAll('img')){if(!img.getAttribute('src')||img.src.startsWith('data:'))continue;const response=await fetch(img.src);const blob=await response.blob();img.src=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});}
    const patient=selectedPatient?Object.fromEntries(['pid','name','surname','age','sex','village'].map(key=>[key,selectedPatient[key]])):null;
    const boot={user:{id:'offline',name:window.MENTOR_BOOT.user.name,role:'doctor'},screen:'intake',offline:true,template:paperTemplate,format:activeFormat,patient,
      settings:{mentor_phrases:phrases,mentor_fonts:JSON.parse(document.documentElement.dataset.fonts||'{}')}};
    clone.querySelector('#mentor-bootstrap').textContent=JSON.stringify(boot).replace(/</g,'\\u003c');
    clone.querySelectorAll('.mentor-branding,.mentor-page-number').forEach(node=>node.remove());
  }


  /* ---- toolbar ---- */
  function setMode(m) {
    mode = m;
    document.body.classList.remove('mode-type','mode-draw','mode-erase');
    document.body.classList.add('mode-' + m);
    ['Type','Draw','Erase'].forEach(n => $('b'+n).classList.toggle('active', n.toLowerCase() === m));
    $('ecur').style.display = 'none';
    if (m === 'type') lastS.typed.focus();
  }
  $('bType').onclick = () => setMode('type');
  $('bDraw').onclick = () => setMode('draw');
  $('bErase').onclick = () => setMode('erase');
  $('bUndo').onclick = () => { const h = history.pop(); if (h) { h.s.strokes = h.strokes; redraw(h.s); } };
  $('bClear').onclick = () => {
    if (lastS.strokes.length && confirm('Clear all handwriting and drawings on this page?')) { pushHistory(lastS); lastS.strokes = []; redraw(lastS); }
  };
  $('prHdr').checked = false;   // always starts unticked: staff write the header by hand
  $('prHdr').onchange = e => { document.body.classList.toggle('printhdr', e.target.checked); };
  $('guide').onchange = e => document.body.classList.toggle('noguide', !e.target.checked);
  const baseName = () => ($('f_name').value.trim() || (selectedPatient ? selectedPatient.name+' '+selectedPatient.surname : '') || 'patient').replace(/[^\w\-]+/g,'_') + '_' + $('f_date').value.replace(/[^\d\-]/g,'');
  const printPages = both => {
    if (!checkFit()) return alert('Some notes exceed the writing area. Add a page and move the extra notes before printing.');
    // the browser uses the page title as the default file name when "Save as PDF" is chosen in the print window
    const old = document.title; document.title = baseName();
    document.body.classList.remove('noback');
    const done = () => { document.title = old; document.body.classList.remove('noback'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    if (both) { try { if (!localStorage.getItem('eyenovaDuplexTip')) { localStorage.setItem('eyenovaDuplexTip','1');
      alert('Printing both pages: in the print window, switch on "Two-sided" (Safari: Layout > Two-Sided; Chrome: More settings > Two-sided). Your Mac remembers the choice for next time.'); } } catch (e) {} }
    window.print();
  };
  $('bPrint').onclick = () => printPages(false);
  /* ---- Save PDF: draw each page to a canvas, wrap the images in a PDF file (no printer dialog) ---- */
  const K = 200 / 96;     // 200 dpi
  async function pageToJpeg(surface, pre) {
    const pageEl = surface.el.closest('.page'), pr = pageEl.getBoundingClientRect();
    const cv = document.createElement('canvas'); cv.width = Math.round(pr.width*K); cv.height = Math.round(pr.height*K);
    const ctx = cv.getContext('2d'); ctx.scale(K, K); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, pr.width, pr.height);
    const rel = el => { const r = el.getBoundingClientRect(); return { x:r.left-pr.left, y:r.top-pr.top, w:r.width, h:r.height }; };
    const q = sel => [...pageEl.querySelectorAll(sel)];
    const setFont = cs => { ctx.font = cs.fontStyle+' '+cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily; ctx.fillStyle = cs.color; ctx.textBaseline = 'middle';
      if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing; };
    const lineH = cs => parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
    const text = el => { const cs = getComputedStyle(el), r = rel(el), lh = lineH(cs); setFont(cs);
      el.innerText.split('\n').forEach((ln, i) => ctx.fillText(ln, r.x, r.y + i*lh + lh/2)); };

    if (!pre && document.body.classList.contains('hasfmt')) { const fi = pageEl.querySelector('.fmtimg'); if (fi && fi.complete) ctx.drawImage(fi, 0, 0, pr.width, pr.height); }
    else if (!pre && !paperTemplate) {
      q('.gbox').forEach(el => { const r = rel(el); ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5; ctx.strokeRect(r.x+.75, r.y+.75, r.w-1.5, r.h-1.5); });
      q('.gl').forEach(text);
      q('.bar, .footbar').forEach(el => { const r = rel(el); ctx.fillStyle = getComputedStyle(el).backgroundColor; ctx.fillRect(r.x, r.y, r.w, r.h); });
      q('.logo').forEach(el => { const r = rel(el); ctx.drawImage(el, r.x, r.y, r.w, r.h); });
      q('.brand .t1, .brand .t2, .hosp h1, .hosp p, .doc h2, .doc p').forEach(text);
      q('.pbox').forEach(el => { const r = rel(el); ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5; ctx.strokeRect(r.x+.75, r.y+.75, r.w-1.5, r.h-1.5); });
      q('.pbox span').forEach(text);
    }
    if (!pre && !paperTemplate) q('.pv:not(#f_date)').forEach(el => { const cs = getComputedStyle(el), r = rel(el); setFont(cs); ctx.fillText(el.value, r.x, r.y + r.h/2); });

    if (!pre && paperTemplate && !activeFormat) {
      q('.mentor-branding img').forEach(el=>{ const r=rel(el); const ratio=Math.min(r.w/el.naturalWidth,r.h/el.naturalHeight); const w=el.naturalWidth*ratio,h=el.naturalHeight*ratio; ctx.drawImage(el,r.x+(r.w-w)/2,r.y+(r.h-h)/2,w,h); });
      q('.mentor-branding .hospital-name,.mentor-branding .doctor-name,.mentor-branding .patient-line span,.mentor-branding .patient-address,.mentor-branding .rx-footer').forEach(text);
      q('.mentor-branding .rx-header > div:not(.doctor-name)').forEach(text);
    }
    // typed text and template form: draw every word where the browser laid it out
    const walker = document.createTreeWalker(surface.typed, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode()); ) {
      if (!n.parentElement) continue;
      setFont(getComputedStyle(n.parentElement));
      const re = /\S+/g; let m;
      while ((m = re.exec(n.nodeValue))) {
        const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
        const rr = rg.getBoundingClientRect(); if (!rr.width) continue;
        ctx.fillText(m[0], rr.left - pr.left, rr.top - pr.top + rr.height/2);
      }
    }
    // handwriting
    const b = rel(surface.el); ctx.save(); ctx.translate(b.x, b.y); surface.strokes.forEach(st => strokeTo(ctx, st, b.w, 1)); ctx.restore();
    q('.mentor-page-number').forEach(text);

    const bin = atob(cv.toDataURL('image/jpeg', 0.92).split(',')[1]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, w:cv.width, h:cv.height, pw:paperTemplate && !activeFormat ? 595.28 : 612, ph:paperTemplate && !activeFormat ? 841.89 : 792 };
  }
  function buildPdf(pages) {
    const enc = new TextEncoder(), chunks = [], offs = []; let len = 0;
    const add = b => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); len += u.length; };
    const N = 2 + pages.length * 3;
    add('%PDF-1.4\n'); offs[1] = len; add('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offs[2] = len; add('2 0 obj\n<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (3+i*3) + ' 0 R').join(' ') + '] >>\nendobj\n');
    pages.forEach((pg, i) => {
      const po = 3+i*3, io = po+1, co = po+2, content = 'q ' + pg.pw + ' 0 0 ' + pg.ph + ' 0 0 cm /Im0 Do Q';
      offs[po] = len; add(po + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pg.pw + ' ' + pg.ph + '] /Resources << /XObject << /Im0 ' + io + ' 0 R >> >> /Contents ' + co + ' 0 R >>\nendobj\n');
      offs[io] = len; add(io + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.bytes.length + ' >>\nstream\n');
      add(pg.bytes); add('\nendstream\nendobj\n');
      offs[co] = len; add(co + ' 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
    });
    const xref = len; let x = 'xref\n0 ' + (N+1) + '\n0000000000 65535 f \n';
    for (let n = 1; n <= N; n++) x += String(offs[n]).padStart(10, '0') + ' 00000 n \n';
    add(x + 'trailer\n<< /Size ' + (N+1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(chunks, { type:'application/pdf' });
  }
  async function makePdf() {
    if (!checkFit()) throw new Error('Move overflowing notes to another page before saving PDF.');
    await Promise.all([...document.querySelectorAll('.page img')].filter(img=>img.getAttribute('src')).map(img=>img.decode()));
    const list = surfaces, pages = [];
    const zoom=list.map(sf=>sf.el.closest('.page').style.zoom);
    try {
      list.forEach(sf=>sf.el.closest('.page').style.zoom=1);
      await document.fonts.ready;
      for (const sf of list) pages.push(await pageToJpeg(sf, !document.body.classList.contains('printhdr')));
      return buildPdf(pages);
    } finally { list.forEach((sf,index)=>sf.el.closest('.page').style.zoom=zoom[index]); }
  }
  window.__makePdf = makePdf;
  $('bSavePdf').onclick = async () => {
    let blob; try { blob=await makePdf(); } catch(error) { return alert(error.message); }
    const suggested = baseName();
    if (window.showSaveFilePicker) {              // Chrome / Edge: Save window with Browse
      try {
        const h = await window.showSaveFilePicker({ suggestedName: suggested + '.pdf', types:[{ description:'PDF', accept:{'application/pdf':['.pdf']} }] });
        const w = await h.createWritable(); await w.write(blob); await w.close();
      } catch (err) { if (err.name !== 'AbortError') alert('Could not save: ' + err.message); }
      return;
    }
    let name = prompt('Save PDF as (file name):', suggested);   // Safari: ask for the name; Safari places it in Downloads
    if (name === null) return;
    name = name.trim().replace(/[\\/:*?"<>|]+/g, '_') || suggested;
    if (!/\.pdf$/i.test(name)) name += '.pdf';
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  };

  const FIELDS = ['f_name','f_date','f_age','f_address','f_ref'];
  $('bNew').onclick = () => {
    if (!confirm('Start a new prescription? Unsaved work will be lost.')) return;
    FIELDS.forEach(id => $(id).value = ''); $('f_date').value = today();
    while(surfaces.length>1) removePage(false); surfaces.forEach(s => { s.typed.innerHTML = ''; s.strokes = []; redraw(s); }); blankForm(); normalizeForm(); renderPaper(); history.length = 0; window.dispatchEvent(new Event('mentor:new'));
  };

  /* ---- save / open (local file, only when the doctor chooses) ---- */
  /* Save for editing = a copy of this very page with the prescription embedded.
     Double-click the saved .html file and it opens as the same page with everything filled in. */
  const collect = () => ({
    app:'eyenova_prescription_main', version:2,
    fields:Object.fromEntries(FIELDS.map(id => [id, $(id).value])),
    pages:surfaces.map(s => ({ typed:s.typed.innerHTML, strokes:s.strokes }))
  });
  const applyData = d => {
    if(!d||typeof d.fields!=='object'||d.fields===null)throw new Error('Invalid header fields.');
    const fields=Object.fromEntries(FIELDS.map(id=>{const value=d.fields[id]||'';if(typeof value!=='string'||value.length>1000)throw new Error('Invalid header text.');return[id,value];}));
    const rawPages = d.pages || [{ typed:d.typed, strokes:d.strokes }];
    if (!Array.isArray(rawPages)||rawPages.length<1||rawPages.length>20) throw new Error('Invalid page count.');
    let points=0;
    const pages=rawPages.map(page=>{
      if(!page||typeof page.typed!=='string'||page.typed.length>200000)throw new Error('Invalid prescription notes.');
      const strokes=safeStrokes(page.strokes||[]);points+=strokes.reduce((sum,stroke)=>sum+stroke.p.length,0);
      if(points>100000)throw new Error('Too many pen points.');
      return {typed:safeNotes(page.typed),strokes};
    });
    FIELDS.forEach(id=>$(id).value=fields[id]);
    while(surfaces.length<pages.length) addPage(false);
    while(surfaces.length>pages.length) removePage(false);   // version 1 files had one page
    surfaces.forEach((s, i) => { const p = pages[i]; s.typed.innerHTML = p.typed; s.strokes = p.strokes; redraw(s); });
    history.length = 0; normalizeForm(); renderPaper();
  };
  async function pageWithData() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('#saved-data').forEach(n => n.remove());
    clone.querySelectorAll('#shell,#modal').forEach(n => { n.innerHTML = ''; n.className = ''; });
    clone.querySelectorAll('#intake').forEach(n => n.setAttribute('inert', ''));
    clone.classList.add('sh-on'); clone.querySelectorAll('.panel,.sh-toast').forEach(n => n.remove());
    clone.querySelector('body').className = 'mode-type';
    const tag = document.createElement('script');
    tag.id = 'saved-data'; tag.type = 'application/json';
    tag.textContent = JSON.stringify(collect()).replace(/</g, '\\u003c');
    clone.querySelector('script:not([id])').before(tag);
    await makeStandalone(clone);
    return '<!DOCTYPE html>\n' + clone.outerHTML;
  }
  window.__pageWithData = pageWithData;
  window.__intake = { export:collect, open:applyData, exam:readExam, setFormat, loadPaper, refresh:renderPaper, restoreExam, configure:configureEditor, get:() => { const t = k => { const f = fieldFor(k); return f ? f.innerText : ''; }; return { chief:t('chief'), impr:t('impr'), rx:t('rx') }; },
    reset:() => { FIELDS.forEach(id => $(id).value = ''); $('f_date').value = today(); while(surfaces.length>1) removePage(false); surfaces.forEach(s => { s.typed.innerHTML = ''; s.strokes = []; redraw(s); }); blankForm(); normalizeForm(); renderPaper(); history.length = 0; window.dispatchEvent(new Event('mentor:new')); },
    snap:() => JSON.stringify([FIELDS.map(id => $(id).value), surfaces.map(s => [s.strokes, s.typed.innerText])]),
    dirty:() => FIELDS.some(id => id !== 'f_date' && $(id).value.trim()) || surfaces.some((s,i) => s.strokes.length || (i ? s.typed.innerText.trim() : [...s.typed.querySelectorAll('.f')].some(f => f.innerText.trim()))) };
  $('bSave').onclick = async () => {
    const blob = new Blob([await pageWithData()], { type:'text/html' }), suggested = baseName();
    if (window.showSaveFilePicker) {            // Chrome / Edge: Save window with Browse
      try {
        const h = await window.showSaveFilePicker({ suggestedName: suggested + '.html', types:[{ description:'Eye Nova prescription', accept:{'text/html':['.html']} }] });
        const w = await h.createWritable(); await w.write(blob); await w.close();
      } catch (err) { if (err.name !== 'AbortError') alert('Could not save: ' + err.message); }
      return;
    }
    let name = prompt('Save as (file name):', suggested);   // Safari: ask for the name; the file goes to Downloads
    if (name === null) return;
    name = name.trim().replace(/[\\/:*?"<>|]+/g, '_') || suggested;
    if (!/\.html$/i.test(name)) name += '.html';
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  };
  $('fOpen').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        let d;
        if (/\.html?$/i.test(f.name)) d = JSON.parse(new DOMParser().parseFromString(rd.result, 'text/html').getElementById('saved-data').textContent);
        else d = JSON.parse(rd.result);                      // older .json saves
        if (d.app !== 'eyenova_prescription_main') throw 0;
        if(window.__intake.dirty() && !confirm('Discard unsaved notes and open this copy?'))return;
        applyData(d);
        window.dispatchEvent(new Event('mentor:import'));
      } catch { alert('This file is not an Eye Nova prescription.'); }
    };
    rd.readAsText(f); e.target.value = '';
  };

  /* ---- quick phrases: click a phrase to add it to its field (starter list; the doctor can edit it) ---- */
  const FIELD = { chief:0, systemic:1, ocular:2 };
  const LABEL = { chief:/^Chief/, systemic:/^Systemic/, ocular:/^Ocular/, impr:/^Impressions/, rx:/^Rx/ };
  function fieldFor(key) {
    const labs = Array.from(surfaces[0].typed.querySelectorAll('.lab.wide'));
    if (key === 'impr' && !labs.some(l => LABEL.impr.test(l.textContent.trim()))) {            // forms saved before this field existed
      const rx = labs.find(l => LABEL.rx.test(l.textContent.trim()));
      if (rx) { const a = document.createElement('div'); a.className = 'lab wide'; a.textContent = 'Impressions:'; const b = document.createElement('div'); b.className = 'f gap'; b.contentEditable = 'true'; b.style.minHeight = '34px'; rx.parentNode.insertBefore(a, rx); rx.parentNode.insertBefore(b, rx); return b; }
    }
    const l = labs.find(x => LABEL[key].test(x.textContent.trim()));
    return l && l.nextElementSibling && l.nextElementSibling.classList.contains('f') ? l.nextElementSibling : null;
  }       // index of the writing line each group fills
  const STARTER = {
    left: [
      { title:'Chief complaints', field:'chief', sep:', ', items:['Redness of eye','Watering','Pain in eye','Itching','Blurring of vision','Foreign body sensation','Discharge','Headache','Floaters','Swelling of eyelid'] }
    ],
    right: [
      { title:'Systemic illness', field:'systemic', sep:', ', items:['No known systemic illness','Diabetes mellitus','Hypertension','Thyroid disorder','Asthma','On regular medication'] },
      { title:'Ocular surgical history', field:'ocular', sep:', ', items:['No prior eye surgery','Cataract surgery RE','Cataract surgery LE','Cataract surgery both eyes','Laser treatment'] }
    ]
  };
  let phrases=JSON.parse(JSON.stringify(STARTER));
  const savePhrases = () => { if (!window.MENTOR_BOOT.offline) api('/api/mentor/settings',{method:'PUT',json:{mentor_phrases:phrases}}).catch(e=>alert(e.message)); };
  const esc = t => t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  function renderPanels() {
    [['left','Chief complaints'], ['right','Illness & surgical history']].forEach(([side, title]) => {
      let el = document.getElementById('panel-' + side);
      if (!el) { el = document.createElement('aside'); el.id = 'panel-' + side; el.className = 'panel ' + side; $('mentorPhrases').appendChild(el);
        el.addEventListener('mousedown', e => e.preventDefault());          // keep the cursor where it is
        el.addEventListener('click', e => panelClick(side, e)); }
      el.innerHTML = '<h3>' + title + '</h3>' + phrases[side].map((g, gi) => (phrases[side].length > 1 ? '<h4>' + esc(g.title) + '</h4>' : '') +
        g.items.map((t, ii) => '<span class="chip" data-g="' + gi + '" data-i="' + ii + '">' + esc(t) + '</span>').join('') +
        '<span class="chip add" data-g="' + gi + '" data-add="1">+ Add</span>').join('') +
        '<div><button class="reset" data-reset="1">Reset to starter list</button></div>';
    });
  }
  function panelClick(side, e) {
    if (e.target.dataset.reset) { if (confirm('Replace this side with the starter phrases?')) { phrases[side] = JSON.parse(JSON.stringify(STARTER[side])); savePhrases(); renderPanels(); } return; }
    const c = e.target.closest('.chip'); if (!c) return;
    const g = phrases[side][+c.dataset.g], editing = document.body.classList.contains('editphr');
    if (c.dataset.add) { const t = prompt('New phrase for "' + g.title + '":'); if (t && t.trim()) { g.items.push(t.trim()); savePhrases(); renderPanels(); } return; }
    if (editing) { g.items.splice(+c.dataset.i, 1); savePhrases(); renderPanels(); return; }
    const f = fieldFor(g.field); if (!f) return;
    const text = g.items[+c.dataset.i], cur = f.innerText.replace(/\s+$/, '');
    f.innerText = cur ? cur + g.sep + text : text; f.dispatchEvent(new Event('input',{bubbles:true}));
    f.classList.add('flash'); setTimeout(() => f.classList.remove('flash'), 500);
  }
  renderPanels();
  $('showphr').onchange = e => document.body.classList.toggle('nophrases', !e.target.checked);
  $('bPhr').onclick = () => { const on = document.body.classList.toggle('editphr'); $('bPhr').classList.toggle('active', on); $('bPhr').textContent = on ? 'Done editing' : 'Edit phrases'; };

  /* ---- font selectors, saved per doctor and embedded in editable files ---- */
  const FONTS = [
    ['Arial', 'Arial,Helvetica,sans-serif'], ['Helvetica Neue', '"Helvetica Neue",Helvetica,Arial,sans-serif'], ['Verdana', 'Verdana,Geneva,sans-serif'],
    ['Trebuchet MS', '"Trebuchet MS",Helvetica,sans-serif'], ['Georgia', 'Georgia,serif'], ['Times New Roman', '"Times New Roman",Times,serif'],
    ['Palatino', 'Palatino,"Palatino Linotype",serif'], ['Courier New', '"Courier New",monospace'],
    ['Handwriting: Bradley Hand', '"Bradley Hand","Segoe Print",cursive'], ['Handwriting: Noteworthy', 'Noteworthy,"Segoe Print",cursive'],
    ['Handwriting: Marker Felt', '"Marker Felt",cursive'], ['Handwriting: Chalkboard SE', '"Chalkboard SE","Comic Sans MS",cursive'], ['Comic Sans MS', '"Comic Sans MS",cursive']
  ];
  const SIZES = [9,10,11,12,13,14,15,16,17,18,20,22,24,26,28];
  const root = document.documentElement;
  const DEF = { '--lab-font':'Arial', '--lab-size':'14px', '--f-font':'Arial', '--f-size':'12px' };   // every fresh page load starts with these
  const fillSel = (id, opts) => { $(id).innerHTML = opts.map(o => '<option>' + o + '</option>').join(''); };
  fillSel('labFont', FONTS.map(f => f[0])); fillSel('fFont', FONTS.map(f => f[0]));
  fillSel('labSize', SIZES.map(n => n + ' pt')); fillSel('fSize', SIZES.map(n => n + ' pt'));
  const stack = name => (FONTS.find(f => f[0] === name) || FONTS[0])[1];
  function applyFonts(save) {
    const v = { '--lab-font':$('labFont').value, '--lab-size':parseInt($('labSize').value) + 'px', '--f-font':$('fFont').value, '--f-size':parseInt($('fSize').value) + 'px' };
    root.style.setProperty('--lab-font', stack(v['--lab-font'])); root.style.setProperty('--lab-size', v['--lab-size']);
    root.style.setProperty('--f-font', stack(v['--f-font']));     root.style.setProperty('--f-size', v['--f-size']);
    root.dataset.fonts = JSON.stringify(v);                                  // saved with the page when "Save for editing" is used
    if (save && !window.MENTOR_BOOT.offline) api('/api/mentor/settings',{method:'PUT',json:{mentor_fonts:v}}).catch(e=>alert(e.message));
  }
  let start = {}; try { start = JSON.parse(root.dataset.fonts) || {}; } catch (e) { start = {}; }   // only a saved prescription brings its own fonts back; a refresh gives the defaults
  start = Object.assign({}, DEF, start);
  $('labFont').value = start['--lab-font']; $('labSize').value = parseInt(start['--lab-size']) + ' pt';
  $('fFont').value = start['--f-font'];     $('fSize').value = parseInt(start['--f-size']) + ' pt';
  ['labFont','labSize','fFont','fSize'].forEach(id => { $(id).onchange = () => applyFonts(true); });
  applyFonts(false);
  const fitPanels = () => root.style.setProperty('--tb', ($('toolbar').offsetHeight + 16) + 'px');
  window.addEventListener('resize', fitPanels); fitPanels();

  window.initMentorDiagnosis({fieldFor, typed:surfaces[0].typed});

  const blankForm = () => { surfaces[0].typed.innerHTML = $('tform-tpl').innerHTML; };
  if (!surfaces[0].typed.firstElementChild) blankForm();
  normalizeForm(); renderPaper(); surfaces.forEach(resize);
  const saved = document.getElementById('saved-data');   // present when this file was saved with a prescription
  if (saved) { try { applyData(JSON.parse(saved.textContent)); } catch (e) {} }
  const saveEditable=$('bSave').onclick;
  $('bSave').onclick=async()=>{try{await saveEditable();}catch(error){alert('Could not save the editable copy: '+error.message);}};
})();
