// Run with: node tests/frontend_regressions.js. Uses a small DOM stand-in, no npm dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness(page, responses) {
  const elements = new Map();
  class Element {
    constructor(tag) {
      this.tagName = tag; this.children = []; this.listeners = {}; this.value = '';
      this.style = { setProperty() {} }; this.dataset = {}; this.classList = { toggle() {} };
      this.offsetWidth = 794; this.offsetHeight = 1000; this.scrollHeight = 30;
    }
    setAttribute(key, value) { this[key] = value; if (key === 'id') elements.set(value, this); }
    append(...children) {
      for (const child of children) this.children.push(child instanceof Element ? child : String(child));
    }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    focus() {}
    scrollIntoView() {}
    remove() {}
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0 }; }
    getContext() { return { clearRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {} }; }
  }
  const get = (id) => elements.get(id);
  const html = fs.readFileSync(`templates/${page}.html`, 'utf8') + fs.readFileSync('templates/base.html', 'utf8');
  for (const match of html.matchAll(/id="([^"]+)"/g)) {
    const e = new Element('div'); e.setAttribute('id', match[1]);
  }
  if (get('printMode')) get('printMode').value = 'notes';
  if (get('dsTitle')) get('dsTitle').dataset.kind = 'diagnosis';
  const document = {
    getElementById: get, createElement: tag => new Element(tag), body: new Element('body'),
    documentElement: new Element('html'),
    querySelectorAll: selector => selector === '#body textarea'
      ? [...elements.values()].filter(e => e.tagName === 'textarea') : [],
  };
  const context = vm.createContext({ document, console, Blob, URL,
    setTimeout: () => 0, clearTimeout() {}, confirm: () => true,
    window: { addEventListener() {} }, ResizeObserver: class { observe() {} },
  });
  vm.runInContext(fs.readFileSync('static/js/common.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('static/js/prescription-template.js', 'utf8'), context);
  context.api = responses;
  return { context, get, run: source => vm.runInContext(source, context) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

(async () => {
  let pendingSave;
  const h = harness('intake', async url => {
    if (url === '/api/settings') return {};
    if (url === '/api/prescriptions' || url.startsWith('/api/prescriptions/')) return pendingSave.promise;
    return [];
  });
  // Expose closure state only inside this test VM; production code stays private.
  const source = fs.readFileSync('static/js/intake.js', 'utf8').replace(/\}\)\(\);\s*$/, `
    globalThis.editor = { switchPatient, setPatient, loadRx, getExam,
      state: () => ({patient, rxId, strokes, dirty, pages: getContinuationPages()}), setId: id => { rxId = id; } };
  })();`);
  h.run(source); await tick();
  assert.equal(h.get('templateNotice').textContent, 'No saved template. Set up and save your paper layout.');
  h.run("editor.setPatient({id:'a', first_name:'A', surname:'One'}); editor.loadRx({complaints:'Original'}, [{pts:[[1,2]],size:2,color:'black'}]); editor.setId('saved-a');");
  h.run("editor.switchPatient({id:'a', first_name:'A', surname:'One'});");
  assert.equal(h.context.editor.state().rxId, 'saved-a', 'same patient preserves record ID');
  h.get('f_complaints').value = 'Unsaved'; h.get('f_complaints').listeners.input();
  h.context.confirm = () => false;
  h.run("editor.switchPatient({id:'b', first_name:'B', surname:'Two'});");
  assert.equal(h.context.editor.state().patient.id, 'a', 'cancel preserves identity');
  assert.equal(h.get('f_complaints').value, 'Unsaved');
  h.context.confirm = () => true;
  h.run("editor.switchPatient({id:'b', first_name:'B', surname:'Two'});");
  assert.equal(h.get('f_complaints').value, '', 'switch clears notes');
  assert.equal(h.context.editor.state().rxId, null);
  assert.equal(h.context.editor.state().strokes.length, 0);

  h.get('f_complaints').value = 'B notes'; h.get('f_complaints').listeners.input();
  pendingSave = deferred(); const save = h.get('btnSave').onclick();
  h.run("editor.switchPatient({id:'c', first_name:'C', surname:'Three'});");
  pendingSave.resolve({ id: 'saved-b' }); await save;
  assert.equal(h.context.editor.state().patient.id, 'c');
  assert.equal(h.context.editor.state().rxId, null, 'late save cannot attach ID to new patient');

  h.get('f_complaints').value = 'First'; h.get('f_complaints').listeners.input();
  pendingSave = deferred(); const secondSave = h.get('btnSave').onclick();
  h.get('f_complaints').value = 'Edited during save'; h.get('f_complaints').listeners.input();
  pendingSave.resolve({ id: 'saved-c' }); await secondSave;
  assert.equal(h.context.editor.state().dirty, true, 'late save cannot clear newer unsaved edits');
  assert.equal(h.context.editor.state().rxId, 'saved-c');

  await h.get('fileOpen').listeners.change({ target: { files: [{ text: async () =>
    JSON.stringify({ app: 'eyenova', exam: { complaints: 'Anonymous draft' }, strokes: [] }) }], value: 'file' } });
  assert.equal(h.context.editor.state().patient, null, 'anonymous import clears previous patient');
  assert.equal(h.context.editor.state().dirty, true, 'import remains unsaved');
  assert.equal(h.get('f_complaints').value, 'Anonymous draft');
  h.run('editor.switchPatient({id:"a", first_name:"A", surname:"One"}); editor.loadRx({complaints:"Saved"}, []);');
  h.get('btnClearPatient').onclick();
  assert.equal(h.get('f_complaints').value, '', 'clear identity also clears saved notes');

  h.run(`editor.loadRx({complaints:'Multi-page visit'}, [{pts:[[5,6]],size:2,color:'#000000'}],
    [{text:'Page two notes',strokes:[{pts:[[10,20]],size:2,color:'#000000'}]}]);`);
  assert.equal(h.context.editor.state().pages[0].text, 'Page two notes', 'continuation notes reopen');
  h.get('pageSelect').value = '1'; h.get('pageSelect').onchange();
  h.get('btnUndo').onclick();
  assert.equal(h.context.editor.state().pages[0].strokes.length, 0, 'undo acts on the selected continuation page');
  assert.equal(h.context.editor.state().strokes.length, 1, 'continuation undo preserves first-page drawing');
  h.get('btnAddPage').onclick();
  assert.equal(h.context.editor.state().pages.length, 2, 'a third prescription page can be added');
  h.get('btnRemovePage').onclick();
  assert.equal(h.context.editor.state().pages.length, 1, 'selected continuation can be removed');
  h.run('editor.switchPatient({id:"another",first_name:"Another",surname:"Patient"});');
  assert.equal(h.context.editor.state().pages.length, 0, 'patient switching clears continuation pages');

  // Intake must use the saved doctor template, including on continuation pages.
  const savedTemplate = {
    hospital_name: 'Saved Clinic', doctor_name: 'Saved Doctor', address: 'Clinic address',
    phone: '', qualifications: '', registration_number: 'REG-001', footer_text: 'Clinic timings', logo_data_url: '',
    section_order: ['rx', 'complaints', 'systemic', 'ocular_surgery', 'va', 'sle', 'acceptance', 'fundus', 'impression'],
    layout: {
      logo: {top:4,left:4,width:16,height:12}, header: {top:4,left:22,width:73,height:12},
      patient: {top:18,left:5,width:90,height:7}, notes: {top:27,left:5,width:90,height:62},
      footer: {top:92,left:5,width:90,height:5},
    },
  };
  const stationery = harness('intake', async url => url === '/api/prescription-template'
    ? {template: savedTemplate} : {});
  stationery.run(source); await tick();
  const text = element => typeof element === 'string' ? element
    : (element.textContent || '') + element.children.map(text).join('');
  assert.equal(stationery.get('printMode').value, 'full', 'saved template selects full hospital printing');
  assert.equal(stationery.get('templateNotice').textContent, 'Saved hospital template loaded.');
  assert(text(stationery.get('rxHeader')).includes('Saved Clinic'), 'hospital details load into Intake');
  assert.equal(stationery.get('body').style.top, '27%', 'saved notes area applies');
  stationery.run('editor.setPatient({id:"sample",first_name:"Sample",surname:"Patient",age:0,sex:"F",patient_code:"SAMPLE"});');
  assert(text(stationery.get('rxPatient')).includes('Sample Patient'), 'selected patient fills template');
  assert(text(stationery.get('rxPatient')).includes('0 / F'), 'infant age is preserved');
  stationery.get('btnAddPage').onclick();
  const continuation = stationery.get('continuationPages').children[0];
  assert(text(continuation.children[2]).includes('Saved Clinic'), 'continuation repeats saved branding');
  assert(text(continuation.children[3]).includes('Sample Patient'), 'continuation repeats patient details');
  assert.equal(continuation.children[4].style.top, '27%', 'continuation uses saved notes area');
  assert.equal(continuation.children[6].textContent, 'Page 2 of 2');

  const users = harness('users', async () => [{ id: 'u1', full_name: 'Doctor', user_id: 'doc', role: 'doctor', is_active: true }]);
  users.run(fs.readFileSync('static/js/users.js', 'utf8')); await tick();
  assert.equal(users.get('userTable').children.length, 2);
  assert.equal(users.get('userTable').children[1].tagName, 'tr', 'account controls render actual table rows');

  const dataset = harness('dataset', async url => url.endsWith('/active')
    ? { version: { id: 'v1', version_no: 1 }, rows: [{ symptom: 'pain', diagnosis: 'Example' }] }
    : [{ id: 'v1', version_no: 1, row_count: 1, is_active: true }]);
  dataset.run(fs.readFileSync('static/js/dataset.js', 'utf8')); await tick();
  assert.equal(dataset.get('activeTable').children[1].tagName, 'tr');
  assert.equal(dataset.get('versionTable').children[1].tagName, 'tr');

  const requests = [];
  const medicines = harness('dataset', async (url, options) => {
    requests.push({url, options});
    if (url === '/api/rx-mappings' || url === '/api/rx-mappings/mine') return {id: 'mine'};
    if (url.endsWith('/active')) return {version: null, rows: [
      {id: 'mine', diagnosis: 'Example', medicines: 'My text', advice: 'Advice', review_after: '1 week'}]};
    return [];
  });
  medicines.get('dsTitle').dataset.kind = 'rx';
  medicines.context.location = {};
  medicines.run(fs.readFileSync('static/js/dataset.js', 'utf8')); await tick();
  const row = medicines.get('activeTable').children[1];
  row.children.at(-1).children[0].listeners.click();
  assert.equal(medicines.get('mapDiagnosis').value, 'Example', 'edit fills disease');
  assert.equal(medicines.get('mapMedicines').value, 'My text', 'edit fills medicine');
  medicines.get('mapMedicines').value = 'Changed text';
  await medicines.get('mappingForm').onsubmit({preventDefault() {}});
  let request = requests.find(r => r.url === '/api/rx-mappings/mine');
  assert.equal(request.options.method, 'PUT');
  assert.equal(request.options.json.medicines, 'Changed text');
  assert.equal(medicines.get('mapDiagnosis').value, '', 'successful save resets edit form');
  medicines.get('mapDiagnosis').value = 'New disease';
  await medicines.get('mappingForm').onsubmit({preventDefault() {}});
  request = requests.find(r => r.url === '/api/rx-mappings');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.json.diagnosis, 'New disease');
  medicines.get('xlDownloadActive').onclick();
  assert.equal(medicines.context.location.href, '/api/datasets/rx/download', 'download includes current manual edits');

  const diagnosisRequests = [];
  let delayedRecognition = null;
  let delayedSuggestion = null;
  const recognition = { dataset_version: 'v1', symptoms: [
    {id: 'pain', name: 'Pain', matched_phrases: ['pain']},
    {id: 'red eye', name: 'Red Eye', matched_phrases: ['redness']},
  ], risk_factors: [{id: 'risk', name: 'Risk', matched_phrases: ['riskword']}] };
  const dx = harness('intake', async (url, options) => {
    diagnosisRequests.push({url, options});
    if (url === '/api/settings') return {};
    if (url.endsWith('/recognize')) return delayedRecognition ? delayedRecognition.promise : recognition;
    if (url.endsWith('/suggest')) return delayedSuggestion ? delayedSuggestion.promise : [
      {diagnosis: 'Example', matched_symptoms: ['red eye'], matched_risks: [], score: 2, has_rx: false}];
    return [];
  });
  dx.run(fs.readFileSync('static/js/intake.js', 'utf8')); await tick();
  dx.get('f_complaints').value = 'redness, no pain, riskword'; dx.get('f_complaints').listeners.input();
  await dx.get('dxRun').onclick();
  assert.equal(diagnosisRequests.filter(r => r.url.endsWith('/suggest')).length, 0, 'recognition cannot show diseases');
  let inputs = dx.get('dxRecognized').children.filter(child => child.tagName === 'label').map(label => label.children[0]);
  assert.equal(inputs.length, 3);
  assert(inputs.every(input => input.checked === false), 'all symptom and risk mentions start unchecked');
  assert.equal(dx.get('dxConfirm').disabled, true);
  inputs[1].checked = true; inputs[1].listeners.change();
  await dx.get('dxConfirm').onclick();
  let submitted = diagnosisRequests.find(r => r.url.endsWith('/suggest')).options.json;
  assert.equal(JSON.stringify(submitted.confirmed_symptoms), '["red eye"]');
  assert.equal(submitted.confirmed_risks.length, 0, 'unselected risk is excluded');
  assert.equal(dx.get('dxList').children.length, 1, 'diseases appear after confirmation');
  dx.get('f_complaints').value = 'Other notes'; dx.get('f_complaints').listeners.input();
  assert.equal(dx.get('dxList').children.length, 0, 'changing complaints removes disease suggestions');
  assert.equal(dx.get('dxConfirm').disabled, true, 'changing complaints invalidates confirmation');

  delayedRecognition = deferred();
  const lateRecognition = dx.get('dxRun').onclick();
  dx.get('f_complaints').value = 'Changed during recognition'; dx.get('f_complaints').listeners.input();
  delayedRecognition.resolve(recognition); await lateRecognition;
  assert.equal(dx.get('dxRecognized').children.filter(child => child.tagName === 'label').length, 0, 'stale recognition is discarded');
  delayedRecognition = null;
  await dx.get('dxRun').onclick();
  inputs = dx.get('dxRecognized').children.filter(child => child.tagName === 'label').map(label => label.children[0]);
  inputs[1].checked = true; inputs[1].listeners.change();
  delayedSuggestion = deferred(); const lateSuggestion = dx.get('dxConfirm').onclick();
  inputs[1].checked = false; inputs[1].listeners.change();
  delayedSuggestion.resolve([{diagnosis:'Stale',matched_symptoms:[],matched_risks:[],score:2}]); await lateSuggestion;
  assert.equal(dx.get('dxList').children.length, 0, 'stale disease suggestions are discarded after deselection');
  console.log('PASS: editor regressions, saved templates in Intake, continuation branding, medicine editing, symptom confirmation and stale diagnosis responses.');
})().catch(error => { console.error(error); process.exitCode = 1; });
