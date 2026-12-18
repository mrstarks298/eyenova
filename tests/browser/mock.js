window.browserErrors=[];window.browserCalls=[];window.alerts=[];window.exports=[];
window.addEventListener('error',event=>browserErrors.push(event.message+' '+event.filename+':'+event.lineno));
window.addEventListener('unhandledrejection',event=>browserErrors.push(String(event.reason)));
window.alert=message=>alerts.push(String(message));window.confirm=()=>true;
window.mockPatient={id:'50000000-0000-0000-0000-000000000002',pid:'1812202601',name:'Sample',surname:'Patient',age:35,sex:'Female',village:'Pune',mobile:'9876543210',a4:'',created:Date.now()};
window.mockQueue=[];window.mockVisits=[{id:'50000000-0000-0000-0000-000000000003',pid:mockPatient.pid,patient_id:mockPatient.id,doctor_id:'50000000-0000-0000-0000-000000000001',ts:Date.now(),by:'Sample Doctor',chief:'Redness',impr:'Example diagnosis',rx:'Sample drops - prescribed dose\nAdvice: sample advice\nReview: 1 week'}];
window.mockDisp=[];window.mockBills=[];window.savedVisit=null;window.mockTemplate=null;window.mockSettings={};window.mockFormats=[];
const originalFetch=window.fetch.bind(window),createURL=URL.createObjectURL.bind(URL);
URL.createObjectURL=blob=>{exports.push(blob);return createURL(blob);};
window.fetch=async (url,options={})=>{
  url=String(url);if(!url.startsWith('/api/'))return originalFetch(url,options);
  browserCalls.push({url,method:options.method||'GET',body:options.body});const input=options.body&&typeof options.body==='string'?JSON.parse(options.body):{};
  let data={},status=200;
  if(url==='/api/mentor/settings'){if(options.method==='PUT')Object.assign(mockSettings,input);data=mockSettings;}
  else if(url==='/api/prescription-template')data={template:mockTemplate};
  else if(url.startsWith('/api/mentor/patients')){if(options.method==='POST'){mockQueue=[{id:'queue',pid:mockPatient.pid,patient_id:mockPatient.id,no:1,type:'New',day:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),by:'Sample Staff',ts:Date.now()}];data={duplicate:false,patient:mockPatient,queue:mockQueue[0]};}else data=[mockPatient];}
  else if(url==='/api/mentor/queue'){if(options.method==='POST')data={dup:true,entry:mockQueue[0]};else data=mockQueue;}
  else if(url.startsWith('/api/mentor/visits/'))data={id:mockVisits[0].id,patient_id:mockPatient.id,mentor_document:savedVisit?savedVisit.document:null,exam:savedVisit?savedVisit.exam:{complaints:'Saved complaint',rx:mockVisits[0].rx}};
  else if(url.startsWith('/api/mentor/visits')){if(options.method==='POST'){savedVisit=input;mockVisits[0].rx=input.exam.rx;if(window.delayNextSave){window.delayNextSave=false;await new Promise(resolve=>window.releaseSave=resolve);}data={id:mockVisits[0].id};}else data=mockVisits;}
  else if(url==='/api/mentor/dispensing'){if(options.method==='POST'){mockDisp=input.items.map(item=>({id:'disp-'+item.index,pid:mockPatient.pid,visitId:input.prescription_id,idx:item.index,medicine:'Sample drops',dose:'prescribed dose',qty:item.quantity,ts:Date.now(),by:'Sample Staff'}));data={count:mockDisp.length};}else data=mockDisp;}
  else if(url==='/api/mentor/bills'){if(options.method==='POST'){const bill={id:'bill',no:'BILL-20261218-0001',pid:mockPatient.pid,cons:input.cons,proc:input.proc,med:input.med,total:input.cons+input.proc+input.med,ts:Date.now(),by:'Sample Staff'};mockBills.push(bill);data=bill;}else data=mockBills;}
  else if(url==='/api/mentor/formats'){if(options.method==='POST'){const format={id:'50000000-0000-0000-0000-000000000004',cat:'Format',name:input.name,type:'image/png',ver:1,data_url:input.data_url,rect:input.rect,ts:Date.now(),by:'Sample Doctor'};mockFormats=[format];mockSettings.mentor_active_format_id=format.id;data=format;}else data=mockFormats;}
  else if(url.startsWith('/api/mentor/formats/'))data=mockFormats[0];
  else if(url==='/api/diagnosis/recognize')data={dataset_version:'shared',symptoms:[{id:'red eye',name:'Red Eye',matched_phrases:['redness']}],risk_factors:[]};
  else if(url==='/api/diagnosis/suggest'||url==='/api/mentor/diagnosis/suggest')data=[{diagnosis:'Example diagnosis',has_rx:true}];
  else if(url.startsWith('/api/diagnosis/rx'))data={medicines:'Sample drops - prescribed dose',advice:'Sample advice',review_after:'1 week'};
  else if(url.endsWith('/active'))data={version:{id:'version',version_no:1,filename:'sample.xlsx'},rows:[{symptom:'Red Eye',diagnosis:'Example diagnosis',medicines:'Sample drops'}]};
  else if(url.endsWith('/versions'))data=[{id:'version',version_no:1,filename:'sample.xlsx',is_active:true,created_at:new Date().toISOString()}];
  else if(url==='/api/admin/users')data=[{id:'admin',user_id:'admin',full_name:'Administrator',role:'admin',is_active:true}];
  else if(url==='/api/backup')data={patients:[mockPatient]};
  return{ok:status<400,status,json:async()=>data};
};

const anchorClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)return;return anchorClick.call(this);};
