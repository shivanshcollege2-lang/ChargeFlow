const API = {
  token: () => localStorage.getItem('cfAuthenticated') === '1',
  csrfToken: () => {
    const cookie = document.cookie.split('; ').find(item => item.startsWith('chargeflow_csrf='));
    return cookie ? cookie.slice('chargeflow_csrf='.length) : '';
  },
  async request(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (!API.csrfToken()) await fetch('/api/csrf', { credentials: 'same-origin' });
      headers['X-CSRF-Token'] = API.csrfToken();
    }
    const response = await fetch(url, {
      ...options,
      method,
      credentials: 'same-origin',
      headers
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `Request failed (${response.status}).`);
    return data;
  },
  clearSession() {
    localStorage.removeItem('cfAuthenticated');
    localStorage.removeItem('cfUser');
  }
};
