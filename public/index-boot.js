
function getAuthHeaders(){
  const h = {};
  const t = localStorage.getItem('auth_token');
  const k = localStorage.getItem('api_key');
  if (t) h['Authorization'] = 'Bearer ' + t;
  else if (k && k.startsWith('sk_')) h['x-api-key'] = k;
  return h;
}

async function apiFetch(url, options={}){
  options.headers = Object.assign({}, getAuthHeaders(), options.headers||{});
  return fetch(url, options);
}

(function(){
  function ls(key){ try{ return localStorage.getItem(key); }catch{ return null; } }

  function getAuthHeaders(){
    const h = {};
    const t = ls('auth_token');
    const k = ls('api_key');
    if (t) h['Authorization'] = 'Bearer ' + t;
    else if (k && k.startsWith('sk_')) h['x-api-key'] = k;
    return h;
  }

  function apiFetch(url, options = {}) {
    const baseHeaders = getAuthHeaders();
    const passed = (options && options.headers) ? options.headers : {};
    const headers = Object.assign({}, baseHeaders, passed);

    
    return window.fetch(url, Object.assign({}, options, { headers }));
  }

  window.apiFetch = apiFetch;
  window.getAuthHeaders = getAuthHeaders;
  const hasJwt = !!localStorage.getItem('auth_token');
const hasApi = !!(localStorage.getItem('api_key')||'').startsWith('sk_');
if (!hasJwt && !hasApi) {
  window.location.href = '/dev-dashboard.html';  // yorumdan çıkarın
}

})();
