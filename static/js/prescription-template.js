// Shared rendering for the stationery designer and the prescription pages.
const RxTemplate = {
  sectionLabels: {
    complaints: 'Chief Complaints', systemic: 'Systemic Illness History', ocular_surgery: 'Ocular Surgical History',
    va: 'Visual Acuity', sle: 'Anterior Segment (SLE)', acceptance: 'Acceptance', fundus: 'Fundus',
    impression: 'Impressions', rx: 'Rx',
  },
  position(element, box) {
    Object.assign(element.style, {top: box.top + '%', left: box.left + '%', width: box.width + '%', height: box.height + '%'});
  },
  render(blocks, template, patient, page, total, date) {
    blocks.logo.replaceChildren();
    if (template.logo_data_url) blocks.logo.append(h('img', {src: template.logo_data_url, alt: 'Hospital logo'}));
    blocks.header.replaceChildren(
      h('strong', {class: 'hospital-name'}, template.hospital_name),
      h('div', {}, template.address), h('div', {}, template.phone),
      h('div', {class: 'doctor-name'}, [template.doctor_name, template.qualifications].filter(Boolean).join(' · ')),
      h('div', {}, template.registration_number ? 'Registration: ' + template.registration_number : ''));
    const name = patient ? [patient.first_name, patient.surname].filter(Boolean).join(' ') : '________________________';
    const ageSex = patient ? [patient.age == null ? '' : String(patient.age), patient.sex].filter(Boolean).join(' / ') : '________';
    blocks.patient.replaceChildren(
      h('div', {class: 'patient-line'}, h('span', {}, 'Patient: ' + name), h('span', {}, 'Age / Sex: ' + ageSex)),
      h('div', {class: 'patient-line'}, h('span', {}, 'Patient ID: ' + (patient ? patient.patient_code || '' : '________')), h('span', {}, 'Date: ' + date)),
      h('div', {}, 'Address: ' + (patient ? patient.village || '' : '________________________')));
    blocks.footer.textContent = template.footer_text;
    blocks.number.textContent = 'Page ' + page + ' of ' + total;
  },
  sampleNotes(template) {
    return template.section_order.map(key => h('div', {class: 'sample-section'},
      h('strong', {}, this.sectionLabels[key]),
      h('span', {}, ['va', 'sle', 'acceptance', 'fundus'].includes(key) ? 'OD: __________    OS: __________' : '________________________________')));
  },
};
