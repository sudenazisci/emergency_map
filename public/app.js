const API_BASE = "http://localhost:5000";
const statusEl = document.getElementById("status");

function setStatus(t) { if (statusEl) statusEl.textContent = t; }
const modalEl = document.getElementById("apikey-backdrop");
const formEl = document.getElementById("apikey-form");
const inputEl = document.getElementById("apikey-input");
const cancelEl = document.getElementById("apikey-cancel");
const errorEl  = document.getElementById("apikey-error");

let API_KEY = null;
let DEMO = false;
let socket = null;

const map = L.map("map").setView([39.92, 32.85], 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);


const markers = new Map();


const CAT_TITLE = {
    traffic_accident: "Trafik Kazası",
    fire: "Yangın",
    flood: "Sel",
    earthquake: "Deprem",
    other: "Diğer"
};

function badgeClassFor(cat) {
    if (cat === "traffic_accident") return "accident";
    if (cat === "fire") return "fire";
    if (cat === "flood") return "flood";
    if (cat === "earthquake") return "earth";
    return "other";
}

function pinColor(status) {
    if (status === "confirmed") return "#e11d48";
    if (status === "resolved") return "#6b7280";
    return "#f59e0b";
}

function categoryGlyphSVG(category) {
    switch (category) {
        case "traffic_accident":
            return `
        <path d="M9 19h10l1 4H8l1-4z M8 17l2-4h8l2 4H8z" fill="#fff"/>
        <circle cx="11" cy="24" r="1.7" fill="#fff"/><circle cx="17" cy="24" r="1.7" fill="#fff"/>
        <path d="M18.5 10.5l1.8-.6-.6 1.8 1.6 1.1-1.9.2-.7 1.7-.8-1.7-1.9-.2 1.6-1.1-.6-1.8 1.8.6z" fill="#fff"/>
      `;
        case "fire":
            return `
        <path d="M14 12c2.8 2.1 3.8 4.2 3.8 6.2 0 3-2.1 5.3-3.8 5.3s-3.8-2.3-3.8-5.3c0-1.7.8-3.6 2.6-5.2-.2 1.6.4 2.8 1.8 3.6-.5-1.6-.2-3 .4-4.6z" fill="#fff"/>
      `;
        case "flood":
            return `
        <path d="M8 19c1.5 1 3 .9 4.5 0 1.5-.9 3-.9 4.5 0 1.5.9 3 .9 4.5 0v2c-1.5 1-3 .9-4.5 0-1.5-.9-3-.9-4.5 0-1.5.9-3 .9-4.5 0V19z" fill="#fff"/>
        <path d="M8 23c1.5 1 3 .9 4.5 0 1.5-.9 3-.9 4.5 0 1.5.9 3 .9 4.5 0v2c-1.5 1-3 .9-4.5 0-1.5-.9-3-.9-4.5 0-1.5.9-3 .9-4.5 0V23z" fill="#fff"/>
      `;
        case "earthquake":
            return `
        <path d="M9 22l3-4-2-2 3-3 1 3 2-2 1 3 3-1-3 4 2 2-3 3-1-3-2 2-1-3-2 1z" fill="#fff"/>
      `;
        default:
            return `
        <rect x="13" y="15" width="2" height="7" rx="1" fill="#fff"/>
        <circle cx="14" cy="24" r="1.4" fill="#fff"/>
      `;
    }
}

function makeCategoryPin(category, status) {
    const color = pinColor(status);
    const glyph = categoryGlyphSVG(category);
    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="46" viewBox="0 0 28 42">
      <defs>
        <filter id="s" x="-20%" y="-10%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1" stdDeviation="1" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#s)">
        <path d="M14 41s-8.5-12.6-8.5-20.3C5.5 12 9.9 7 14 7s8.5 5 8.5 13.7C22.5 28.4 14 41 14 41z" fill="${color}"/>
        <g transform="translate(0,0)">${glyph}</g>
      </g>
    </svg>`;
    const url = "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
    const cls = `marker-cat-${category} marker-status-${status}`;
    return L.icon({
        iconUrl: url,
        iconSize: [32, 46],
        iconAnchor: [16, 45],
        popupAnchor: [0, -40],
        className: cls
    });
}

function upsertMarker(inc) {
    const key = inc.id;

    if (inc.status === "resolved") {
        const exist = markers.get(key);
        if (exist) {
            map.removeLayer(exist);
            markers.delete(key);
        }
        return;
    }

    const icon = makeCategoryPin(inc.category, inc.status);
    const html = popupHTML(inc);
    const popupOpts = { className: `popup-status-${inc.status}` };

    const exist = markers.get(key);
    if (exist) {
        exist.setLatLng([inc.lat, inc.lng]).setIcon(icon).bindPopup(html);
    } else {
        const m = L.marker([inc.lat, inc.lng], { icon }).addTo(map).bindPopup(html);
        markers.set(key, m);
        requestAnimationFrame(() => {
            if (m._icon) {
                m._icon.classList.add("bounce-in");
                m._icon.addEventListener("animationend", () => {
                    m._icon && m._icon.classList.remove("bounce-in");
                }, { once: true });
            }
        });
    }
}

function popupHTML(inc) {
    const title = CAT_TITLE[inc.category] || inc.category;
    const badge = badgeClassFor(inc.category);
    const statusClass = `status-${inc.status}`;
    const created = inc.created_at ? new Date(inc.created_at).toLocaleString("tr-TR") : "";

    return `
    <div class="popup-card">
      <div class="popup-header">
        <div class="popup-badge ${badge}">!</div>
        <div>
          <div class="popup-title">${title}</div>
          <div class="popup-sub">${created}</div>
        </div>
      </div>
      <div class="popup-body">
        <div class="popup-row">
          <div class="lbl">Durum</div>
          <div class="val"><span class="status-pill ${statusClass}">${inc.status}</span></div>
        </div>
        <div class="popup-row">
          <div class="lbl">Onay</div>
          <div class="val">${inc.confirmation_count ?? "-"}</div>
        </div>
        ${inc.message ? `<div class="popup-msg">${inc.message}</div>` : ""}
      </div>
    </div>
  `;
}

function loadNear() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(async(pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        map.setView([lat, lng], 15);
        const url = new URL(API_BASE + "/v1/incidents/near");
        url.searchParams.set("lat", lat);
        url.searchParams.set("lng", lng);
        url.searchParams.set("radius", 1500);
        url.searchParams.set("status", "confirmed");
        const r = await apiFetch(url, { headers: { "x-api-key": API_KEY } });
        const j = await r.json();
        if (j.ok) j.incidents.forEach(upsertMarker);
    });
}
loadNear();

document.getElementById("voiceBtn").addEventListener("click", () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return alert("Tarayıcı ses tanımayı desteklemiyor.");
    const rec = new SR();
    rec.lang = "tr-TR";
    rec.onresult = (e) => {
        const text = e.results[0][0].transcript;
        const msg = document.getElementById("message");
        msg.value = text;
        detectCategoryFromText(text);
    };
    rec.start();
});

function detectCategoryFromText(t) {
    t = (t || "").toLowerCase();
    const sel = document.getElementById("category");
    if (t.includes("kaza")) sel.value = "traffic_accident";
    else if (t.includes("yangın")) sel.value = "fire";
    else if (t.includes("sel")) sel.value = "flood";
    else if (t.includes("deprem")) sel.value = "earthquake";
    else sel.value = "other";
}

document.getElementById("sendBtn")?.addEventListener("click", async () => {

  if (!API_KEY || !API_KEY.startsWith('sk_')) {
    setStatus("❌ API anahtarı yok veya geçersiz. Lütfen geçerli bir anahtar girin.");
    showModal("Geçerli bir API anahtarı girmeniz gerekiyor.");
    return;
  }


  const categorySel = document.getElementById("category");
  const messageEl   = document.getElementById("message");
  let category = categorySel?.value || "";
  let message  = messageEl?.value?.trim() || "";

 
  if (!category || category === "other") {
    const t = (message || "").toLowerCase();
    if (t.includes("kaza")) category = "traffic_accident";
    else if (t.includes("yangın")) category = "fire";
    else if (t.includes("sel")) category = "flood";
    else if (t.includes("deprem")) category = "earthquake";
    else category = "other";
    if (categorySel) categorySel.value = category; // UI'da da güncelle
  }


  if (!message) {
    setStatus("⚠️ Lütfen bir mesaj yazın.");
    messageEl?.focus();
    return;
  }
  if (!["traffic_accident","fire","flood","earthquake","other"].includes(category)) {
    setStatus("⚠️ Geçersiz kategori. Lütfen yeniden seçin.");
    categorySel?.focus();
    return;
  }

  
  if (!navigator.geolocation) {
    setStatus("⚠️ Konum erişilemiyor. Tarayıcı izinlerini kontrol edin.");
    return;
  }

  setStatus("📍 Konum alınıyor…");
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude: lat, longitude: lng } = pos.coords;


    const body = { category, message, lat, lng };
    setStatus("📤 Gönderiliyor…");

    try {
      const r = await apiFetch(API_BASE + "/v1/report", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": API_KEY
        },
        body: JSON.stringify(body)
      });


      const contentType = r.headers.get("content-type") || "";
      let payload = null;
      try {
        payload = contentType.includes("application/json") ? await r.json() : await r.text();
      } catch (_) {  }

      if (!r.ok) {
       
        const msg = typeof payload === "string"
          ? payload
          : (payload?.error || `Sunucu hatası (HTTP ${r.status})`);
        setStatus(`❌ Hata: ${msg}`);
        return;
      }

      const j = typeof payload === "string" ? {} : payload;
      if (j.ok && j.incident) {
        setStatus("✅ Bildirim alındı.");
        upsertMarker(j.incident);
        map.setView([j.incident.lat, j.incident.lng], 16);
      } else {
        setStatus("ℹ️ Yanıt alındı ama beklenen formatta değil.");
        console.log("Beklenmeyen yanıt:", payload);
      }
    } catch (err) {
      setStatus("❌ Ağ/istemci hatası: " + (err?.message || err));
      console.error(err);
    }
  }, (geoErr) => {
    setStatus("⚠️ Konum alınamadı: " + (geoErr?.message || "bilinmiyor"));
  }, { timeout: 10000 });
});



function showModal() { modalEl.classList.remove("hidden"); inputEl.focus(); }
function hideModal() { modalEl.classList.add("hidden"); }

function startRealtime() {
    
    socket = io(API_BASE, { transports: ["websocket"] });

    socket.on("connect", () => {
        console.log("Sunucuya bağlandı.");
        
        socket.emit("auth", API_KEY);
    });

   socket.on("disconnect", (reason) => {
  if (reason === "io server disconnect" || reason === "invalid_api_key") {
    localStorage.removeItem('api_key');
    API_KEY = null;
    setStatus("❌ Geçersiz API anahtarı! Bağlantı reddedildi.");
    showModal("Geçersiz API anahtarı! Lütfen geçerli bir anahtar girin.");
  } else {
    setStatus("🔌 Sunucu bağlantısı kesildi: " + reason);
  }
});


    socket.on("incident:update", (inc) => {
        console.log("Yeni veya güncellenmiş olay alındı:", inc);
        
        upsertMarker(inc);
    });

    socket.on("connect_error", (err) => {
  if (/invalid.*api.*key/i.test(err?.message || '') || err?.data === 'invalid_api_key') {
    localStorage.removeItem('api_key');
    API_KEY = null;
    setStatus("❌ Geçersiz API anahtarı! Bağlantı reddedildi.");
    showModal("Geçersiz API anahtarı! Lütfen geçerli bir anahtar girin.");
  } else {
    setStatus("⚠️ Bağlantı hatası: " + (err?.message || "bilinmeyen"));
  }
});

}

async function startInitialLoad() {
  await loadNear();
}


formEl.addEventListener("submit", (e) => {
  e.preventDefault();
  API_KEY = inputEl.value.trim();
  if (!API_KEY) return;
  localStorage.setItem("api_key", API_KEY);
  hideModal();
  startRealtime();
  startInitialLoad();
});

formEl.addEventListener("submit", (e) => {
  e.preventDefault();
  API_KEY = inputEl.value.trim();
  if (!API_KEY) return;

  hideModal();
  startRealtime();
  startInitialLoad();
});

(function bootstrap() {
  showModal();
})();

const $ = (q)=>document.querySelector(q);

function getAuthHeaders(){
  const h = {};
  const t = localStorage.getItem('auth_token');
  const k = localStorage.getItem('api_key');
  if (t) h['Authorization'] = 'Bearer ' + t;
  else if (k && k.startsWith('sk_')) h['x-api-key'] = k;
  return h;
}

async function apiFetch(url, options = {}){
  const headers = Object.assign({}, getAuthHeaders(), options.headers || {});
  
  return window.fetch(url, { ...options, headers });
}



(function(){
  const hasJwt = !!localStorage.getItem('auth_token');
  const hasApi = !!(localStorage.getItem('api_key')||'').startsWith('sk_');

  if(!hasJwt && !hasApi){
    
  }

  
  const gate = document.querySelector('#apiKeyGate');
  if (gate && (hasJwt || hasApi)) gate.style.display = 'none';

  
  if (window.io) {
    const socket = io();
    const t = localStorage.getItem('auth_token');
    const k = localStorage.getItem('api_key');
    
    if (k) socket.emit('auth', k);
  }
})();
