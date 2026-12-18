// The original diagnosis panel now uses the shared dataset and doctor-confirmed findings.
window.initMentorDiagnosis = ({fieldFor, typed}) => {
  const $=id=>document.getElementById(id), list=$('ddxR');
  let review=null,version=0,reviewText='';
  const text=()=>['chief','systemic','ocular'].map(key=>{const field=fieldFor(key);return field?field.innerText:'';}).join('\n');
  function reset(){version++;review=null;list.replaceChildren(h('li',{class:'none'},'Recognize the symptoms, select the findings that apply, then confirm.'));}
  async function recognize(){
    const current=++version,value=text();review=null;list.replaceChildren(h('li',{class:'none'},'Recognizing mentions…'));
    try{
      const data=await api('/api/diagnosis/recognize',{json:{text:value}});
      if(current!==version||value!==text())return;
      if(!data.dataset_version){list.replaceChildren(h('li',{class:'none'},'The administrator needs to upload the shared symptom workbook first.'));return;}
      review=data;reviewText=value;
      const choices=[];
      const message=h('li',{class:'none'},'Confirm findings before viewing diseases. Negated mentions can appear; select only findings that apply.');
      const button=h('button',{type:'button'},'Confirm findings & show diseases');
      const choose=(entries,type)=>entries.map(entry=>{
        const input=h('input',{type:'checkbox','aria-label':entry.name});input.checked=false;choices.push({input,entry,type});
        return h('li',{class:'symptom-choice'},h('label',{},input,' '+entry.name),h('small',{},'Matched: '+entry.matched_phrases.join(', ')));
      });
      list.replaceChildren(message,...choose(data.symptoms||[],'symptoms'),...choose(data.risk_factors||[],'risks'),h('li',{},button));
      const results=h('li',{});list.append(results);
      choices.forEach(({input})=>input.addEventListener('change',()=>{version++;results.replaceChildren();}));
      button.onclick=async()=>{
        const request=++version,confirmed=choices.filter(choice=>choice.input.checked);
        results.replaceChildren();
        if(!confirmed.length){results.textContent='Select at least one finding that applies.';return;}
        button.disabled=true;
        try{
          const rows=await api('/api/mentor/diagnosis/suggest',{json:{text:reviewText,chief:fieldFor('chief')?.innerText||'',dataset_version:review.dataset_version,
            confirmed_symptoms:confirmed.filter(c=>c.type==='symptoms').map(c=>c.entry.id),confirmed_risks:confirmed.filter(c=>c.type==='risks').map(c=>c.entry.id)}});
          if(request!==version||reviewText!==text())return;
          if(!rows.length){results.textContent='No matching diseases for the confirmed findings.';return;}
          results.replaceChildren(...rows.map((row,index)=>h('div',{class:'mentor-disease'},h('strong',{},(index+1)+'. '+row.diagnosis),
            h('div',{},h('button',{type:'button',onclick:()=>addImpression(row.diagnosis)},'Impression'),
            h('button',{type:'button',onclick:()=>finalDiagnosis(row)},'Final diagnosis')))));
        }catch(error){results.textContent=error.message;}finally{button.disabled=false;}
      };
    }catch(error){if(current===version)list.replaceChildren(h('li',{class:'none'},error.message));}
  }
  function addImpression(name){
    const field=fieldFor('impr');if(!field)return;
    if(!field.innerText.toLowerCase().includes(name.toLowerCase()))field.innerText=[field.innerText.trim(),name].filter(Boolean).join(', ');
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function finalDiagnosis(row){
    addImpression(row.diagnosis);if(!row.has_rx)return alert('Diagnosis selected. Add or edit your own medicines in Rx; no medicine mapping is saved for this disease.');
    const selected=text();
    try{
      const rx=await api('/api/diagnosis/rx?name='+encodeURIComponent(row.diagnosis));if(selected!==text())return;
      const field=fieldFor('rx');if(!field)return;
      if(field.innerText.trim()&&!confirm('Replace the current Rx with your saved mapping?'))return;
      field.innerText=[rx.medicines,rx.advice?'Advice: '+rx.advice:'',rx.review_after?'Review: '+rx.review_after:''].filter(Boolean).join('\n');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    }catch(error){alert(error.message);}
  }
  const open=on=>{
    document.body.classList.toggle('ddxopen',on);$('bDdx').classList.toggle('active',on);
    if(on){reset();const item=h('li',{},h('button',{type:'button',onclick:recognize},'Recognize symptoms'));list.prepend(item);}
    window.dispatchEvent(new Event('resize'));
  };
  $('bDdx').onclick=()=>open(!document.body.classList.contains('ddxopen'));
  $('ddxClose').onclick=()=>open(false);
  typed.addEventListener('input',()=>{if(review&&reviewText!==text())open(document.body.classList.contains('ddxopen'));});
  window.addEventListener('mentor:new',()=>open(false));
  window.addEventListener('mentor:patient',()=>open(false));
  if(window.MENTOR_BOOT.user.role!=='doctor')return;
  $('xlFile').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';if(!file)return;
    const data=new FormData();data.append('file',file);
    try{const result=await api('/api/datasets/rx/upload',{body:data});alert('Your medicine file is active: '+result.row_count+' rows.');open(false);}catch(error){alert(error.message);}
  };
  const label=$('xlFile').closest('label');label.title='Import your private Rx Excel. Shared symptoms are updated by the administrator.';
  label.firstChild.textContent='Load Rx Excel';
  $('xlStat').textContent='Shared symptoms · private doctor Rx';
};
