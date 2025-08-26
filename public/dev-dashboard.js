
(function () {
  const $  = (q) => document.querySelector(q);
  const token    = () => localStorage.getItem('auth_token');
  const setToken = (t) => t ? localStorage.setItem('auth_token', t) : localStorage.removeItem('auth_token');

  function setView(state) {
    
    const show = (id, on) => { const el = $(id); if (el) el.style.display = on ? 'block' : 'none'; };
    show('#loginCard',  state==='login');
    show('#signupCard', state==='signup');
    show('#usageCard',  state==='usage');
  }
  const fmtDate = (iso) => !iso ? '—' : (()=>{ try { return new Date(iso).toLocaleString(); } catch { return iso; } })();

  async function fetchDevDashboardJWT() {
    const t = token();
    if (!t) { setView('login'); return; }
    const res = await fetch('/v1/dev/dashboard', { headers: { 'Authorization': 'Bearer '+t } });
    if (!res.ok) { setView('login'); return; }
    const data = await res.json();
    const d = data.tenant || {};
    $('#tenantName')      .textContent = d.name || '—';
    $('#kpiDailyCount')   .textContent = d.daily_request_count ?? '—';
    $('#kpiDailyLimit')   .textContent = d.daily_limit ?? '—';
    $('#kpiLastReq')      .textContent = fmtDate(d.last_request_at);
    $('#kpiCreated')      .textContent = fmtDate(d.created_at);

    
    const key = localStorage.getItem('api_key') || 'sk_…';
   
    setView('usage');
  }

  async function doSignup() {
    const tenant_name = $('#suTenant').value.trim();
    const email       = $('#suEmail').value.trim();
    const password    = $('#suPass').value;
    if (!tenant_name || !email || !password) return alert('Tüm alanları doldurun');
    const res  = await fetch('/auth/signup', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ tenant_name, email, password })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || 'Kayıt başarısız');
    setToken(data.token);
    $('#newKeyText').textContent = data.first_api_key;
    $('#keyModal').style.display = 'flex';
    await fetchDevDashboardJWT();
  }

  async function doLogin() {
    const email    = $('#liEmail').value.trim();
    const password = $('#liPass').value;
    const res  = await fetch('/auth/login', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || 'Giriş başarısız');
    setToken(data.token);
    await fetchDevDashboardJWT();
  }

  async function refreshKey() {
    const t = token();
    if (!t) return setView('login');
    const res  = await fetch('/v1/dev/refresh-key', { method:'POST', headers:{ 'Authorization':'Bearer '+t } });
    const data = await res.json();
    if (!res.ok) return alert(data.error || 'Yenileme başarısız');
    $('#newKeyText').textContent = data.new_api_key;
    $('#keyModal').style.display = 'flex';
  }


  function wire() {
    document.body.addEventListener('click', (e) => {
      const el = e.target;
      if (el.closest('#toSignup'))    return setView('signup');
      if (el.closest('#toLogin'))     return setView('login');
      if (el.closest('#btnDoSignup')) return void doSignup();
      if (el.closest('#btnDoLogin'))  return void doLogin();
      if (el.closest('#btnRefreshKey')) return void refreshKey();

      if (el.closest('#btnCopy')) {
        const text = $('#newKeyText').textContent;
        navigator.clipboard.writeText(text).then(()=>alert('Kopyalandı')).catch(()=>alert('Kopyalanamadı'));
        return;
      }
      if (el.closest('#btnUseInApp')) {
        const k = ($('#newKeyText').textContent || '').trim();
        if (!k || !k.startsWith('sk_')) return alert('Geçerli bir API anahtarı yok.');
        localStorage.setItem('api_key', k);
        window.location.href = '/app';
        return;
      }
      if (el.closest('#btnClose')) { $('#keyModal').style.display = 'none'; return; }

      if (el.closest('#btnGoApp'))   { window.location.href = '/app'; return; }
      if (el.closest('#btnSignOut')) {
        setToken(null);
        localStorage.removeItem('api_key');
        window.location.href = '/dev-dashboard.html';
        return;
      }
    });

    if (token()) fetchDevDashboardJWT();
    else setView('login');
  }

  if (document.readyState !== 'loading') wire();
  else document.addEventListener('DOMContentLoaded', wire);
})();
