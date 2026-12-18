const $=id=>document.getElementById(id),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const report={};
await __shell.go('reg');
for(const [id,value] of Object.entries({rn:'Sample',rs:'Patient',ra:'35',rx:'Female',rv:'Pune',rm:'9876543210'}))$(id).value=value;
await $('rf').onsubmit({preventDefault(){}});report.registered=$('rr').textContent.includes('1812202601');
await __shell.go('queue');report.queue=$('tq').textContent.includes('1812202601');
await __shell.go('fup');document.querySelector('#fp-pick .pi').value=mockPatient.pid;await document.querySelector('#fp-pick .pf').onclick();await $('fpAdd').onclick();report.duplicateQueue=$('fpm').textContent.includes('already');
await __shell.go('disp');document.querySelector('#dp-pick .pi').value=mockPatient.pid;await document.querySelector('#dp-pick .pf').onclick();await sleep(30);
const choice=document.querySelector('input[data-i]');choice.checked=true;document.querySelector('input[data-q]').value='2';await $('dg').onclick();report.dispensed=mockDisp.length===1&&$('dp-body').textContent.includes('Dispensed');
await __shell.go('bill');document.querySelector('#bl-pick .pi').value=mockPatient.pid;await document.querySelector('#bl-pick .pf').onclick();await sleep(30);
$('bc').value='100';$('bp').value='25.50';$('bm').value='10';$('bc').oninput();await $('bg').onclick();report.bill=mockBills[0].total;report.receipt=!!$('receipt')&&$('receipt').textContent.includes('₹135.50');
window.print=()=>{window.receiptHtml='<!doctype html>'+document.documentElement.outerHTML;};$('rcPrint').click();window.dispatchEvent(new Event('afterprint'));
await __shell.go('report');$('rpA').click();$('rpX').click();$('rpB').click();$('rpX').click();
report.exports=[];for(const blob of exports.filter(b=>b.type.includes('spreadsheet'))){const data=new Uint8Array(await blob.arrayBuffer());let binary='';data.forEach(byte=>binary+=String.fromCharCode(byte));report.exports.push(btoa(binary));}
report.reportTotals=$('rpOut').textContent.includes('₹135.50');
await __shell.go('reg');
report.receiptHtml=window.receiptHtml;report.exportCount=report.exports.length;report.errors=browserErrors;report.alerts=alerts;report.width=document.documentElement.scrollWidth;report.viewport=innerWidth;
return report;
