// Users & Backup page.
(() => {
  const $ = (id) => document.getElementById(id);

  async function loadUsers() {
    const table = $('userTable');
    if (!table) return;                     // doctors do not see this section
    table.replaceChildren(h('tr', {}, h('td', { colspan: 6 }, 'Loading accounts…')));
    try {
      const rows = await api('/api/admin/users');
      table.replaceChildren(
        h('tr', {}, ['Name', 'User ID', 'Role', 'Status', ''].map((t) => h('th', {}, t))),
        ...rows.map((u) => h('tr', {},
          h('td', {}, u.full_name), h('td', {}, u.user_id), h('td', {}, u.role),
          h('td', {}, h('span', { class: 'badge' + (u.is_active ? '' : ' off') }, u.is_active ? 'Active' : 'Disabled')),
          h('td', {},
            h('button', { class: 'btn tiny', onclick: event => withBusy(event.currentTarget, 'Saving…', () => toggle(u)) }, u.is_active ? 'Disable' : 'Enable'), ' ',
            h('button', { class: 'btn tiny', onclick: () => reset(u) }, 'Reset password')))));
      if (!rows.length) table.append(h('tr', {}, h('td', { colspan: 6 }, 'No accounts found.')));
    } catch (e) { table.replaceChildren(h('tr', {}, h('td', { colspan: 6 }, e.message))); toast(e.message, 'err'); }
  }

  async function toggle(u) {
    if (u.is_active && !confirm('Disable access for ' + u.full_name + '?')) return;
    try { await api('/api/admin/users/' + u.id + '/active', { method: 'PATCH', json: { is_active: !u.is_active } }); await loadUsers(); }
    catch (e) { toast(e.message, 'err'); }
  }
  function reset(u) {
    const modal = openModal('Reset password for ' + u.user_id);
    const password = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
    const save = h('button', { type: 'submit', class: 'btn primary' }, 'Reset password');
    const form = h('form', { onsubmit: event => {
      event.preventDefault();
      withBusy(save, 'Resetting…', async () => {
        try {
          await api('/api/admin/users/' + u.id + '/password', { json: { password: password.value } });
          modal.close(); toast('Password reset for ' + u.user_id);
        } catch (e) { toast(e.message, 'err'); }
      });
    } }, h('label', {}, 'New password ', password),
    h('p', { class: 'muted small-text' }, 'Use at least 8 characters, one letter and one number.'), save);
    modal.body.append(form);
    password.focus();
  }

  if ($('createUserForm')) $('createUserForm').onsubmit = event => {
    event.preventDefault();
    return withBusy($('uCreate'), 'Creating…', async () => {
    try {
      const loginId = $('uId').value.trim();
      await api('/api/admin/users', { json: { full_name: $('uName').value, user_id: $('uId').value, role: $('uRole').value, password: $('uPass').value } });
      ['uName', 'uId', 'uPass'].forEach((id) => { $(id).value = ''; });
      $('accountCreated').textContent = 'Account created. Sign in with User ID: ' + loginId;
      $('accountCreated').hidden = false;
      toast('Account created'); await loadUsers();
    } catch (e) { toast(e.message, 'err'); }
    });
  };

  $('passwordForm').onsubmit = event => {
    event.preventDefault();
    if ($('pNew').value !== $('pConfirm').value) { toast('The new passwords do not match.', 'err'); $('pConfirm').focus(); return; }
    return withBusy($('pSave'), 'Changing…', async () => {
    try {
      await api('/api/me/password', { json: { current: $('pCur').value, new: $('pNew').value } });
      $('pCur').value = $('pNew').value = $('pConfirm').value = ''; toast('Password changed');
    } catch (e) { toast(e.message, 'err'); }
    });
  };
  loadUsers();
})();
