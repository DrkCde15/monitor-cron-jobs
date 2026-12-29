const mode = document.body.dataset.authMode;
const form = document.getElementById('authForm');
const emailInput = document.getElementById('email');
const passwordInput = document.getElementById('password');
const errorMessage = document.getElementById('authError');
const submitButton = document.getElementById('submitButton');
const submitLabel = mode === 'register' ? 'Criar conta' : 'Entrar';

async function verifySession() {
  try {
    const response = await fetch('/api/auth/me');
    if (!response.ok) throw new Error(`Erro ${response.status} ao verificar a sessão.`);
    const session = await response.json();
    if (session.authenticated) window.location.replace('/dashboard.html');
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  errorMessage.textContent = '';
  if (!form.reportValidity()) return;

  submitButton.disabled = true;
  submitButton.textContent = mode === 'register' ? 'Criando conta…' : 'Entrando…';
  try {
    const response = await fetch(`/api/auth/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: emailInput.value.trim(),
        password: passwordInput.value,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || `Erro ${response.status} ao acessar a conta.`);
    }
    window.location.assign('/dashboard.html');
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = submitLabel;
  }
});

verifySession();
