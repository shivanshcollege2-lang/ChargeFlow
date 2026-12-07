document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('form');
  if (!form) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const message = document.getElementById('msg');
    const nameInput = document.getElementById('name');
    const body = {
      email: document.getElementById('email').value.trim(),
      password: document.getElementById('password').value
    };
    if (nameInput) body.name = nameInput.value.trim();
    try {
      const endpoint = nameInput ? '/api/auth/register' : '/api/auth/login';
      const response = await API.request(endpoint, { method: 'POST', body: JSON.stringify(body) });
      localStorage.setItem('cfAuthenticated', '1');
      localStorage.setItem('cfUser', JSON.stringify(response.user));
      location.assign('/dashboard.html');
    } catch (error) {
      message.textContent = error.message || 'Authentication failed. Please try again.';
    }
  });
});
