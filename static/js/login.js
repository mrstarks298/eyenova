(() => {
  const form = document.getElementById('loginForm');
  const password = document.getElementById('loginPassword');
  const toggle = document.getElementById('passwordToggle');
  toggle.onclick = () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    toggle.textContent = visible ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', String(visible));
  };
  form.addEventListener('submit', () => {
    const button = document.getElementById('loginSubmit');
    button.disabled = true;
    button.textContent = 'Signing in…';
  });
  // Restore the button when returning from the browser's back/forward cache.
  window.addEventListener('pageshow', () => {
    const button = document.getElementById('loginSubmit');
    button.disabled = false;
    button.textContent = 'Sign in';
  });
})();
