(() => {
  const modal=document.getElementById('modal');
  document.getElementById('forgotButton').onclick=()=>{
    modal.replaceChildren(h('form',{class:'mbox',id:'recoverForm'},h('h2',{},'Forgot password'),
      h('p',{},'Enter the recovery code you generated in Users & backup. If you do not have a code, ask the administrator to reset your password.'),
      h('label',{class:'f'},'User ID',h('input',{id:'recoverId',required:true,autocomplete:'username'})),
      h('label',{class:'f'},'Recovery code',h('input',{id:'recoverCode',required:true,autocomplete:'off'})),
      h('label',{class:'f'},'New password',h('input',{id:'recoverPassword',type:'password',required:true,minlength:8,autocomplete:'new-password'})),
      h('div',{id:'recoverMessage',role:'status'}),h('div',{class:'sh-row'},h('button',{class:'sh-btn',type:'submit',id:'recoverSubmit'},'Reset password'),h('button',{class:'sh-btn ghost',type:'button',onclick:()=>modal.classList.remove('on')},'Close'))));
    modal.classList.add('on');document.getElementById('recoverId').focus();
    document.getElementById('recoverForm').onsubmit=async event=>{
      event.preventDefault();const button=document.getElementById('recoverSubmit');button.disabled=true;
      try{const data=await api('/api/mentor/recover',{json:{user_id:document.getElementById('recoverId').value,recovery_code:document.getElementById('recoverCode').value,new_password:document.getElementById('recoverPassword').value}});document.getElementById('recoverMessage').replaceChildren(h('p',{},'Password changed. Save this replacement recovery code, then close and sign in.'),h('div',{class:'sh-rc'},data.recovery_code));document.getElementById('recoverPassword').value='';}
      catch(error){document.getElementById('recoverMessage').textContent=error.message;}finally{button.disabled=false;}
    };
  };
  document.addEventListener('keydown',event=>{if(event.key==='Escape')modal.classList.remove('on');});
})();
