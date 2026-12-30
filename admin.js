/**
 * RedeRisco — Dashboard Privado do Administrador
 * Acesso restrito: fora da pasta www/ (não é publicado no GitHub Pages nem no APK).
 */
const IS_LOCALHOST =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbycFhhdIwkApzStAD7uskt6VFSWLAG9xor95ZUufK9pnkt6HFoqhktCAPMxwwWPLcWpNw/exec";
const LAST_URL_KEY = "rederisco_admin_last_script_url";

const COMMUNITIES_META = [
  {
    id: "jardim-uchoa",
    name: "Jardim Uchôa - Recife",
    shortName: "Jardim Uchôa",
    datasetUrl: IS_LOCALHOST ? "/data/jardim-uchoa.json" : "",
    kmlUrl: "./data/jardim-uchoa.kml",
    center: [-8.0993, -34.9373]
  },
  {
    id: "nova-descoberta",
    name: "Nova Descoberta - Recife",
    shortName: "Nova Descoberta",
    datasetUrl: IS_LOCALHOST ? "/data/nova-descoberta.json" : "",
    kmlUrl: "./data/nova-descoberta.kml",
    center: [-8.0055, -34.9285]
  },
  {
    id: "dois-carneiros",
    name: "Dois Carneiros - Jaboatão",
    shortName: "Dois Carneiros",
    datasetUrl: IS_LOCALHOST ? "/data/dois-carneiros.json" : "",
    kmlUrl: "./data/dois-carneiros.kml",
    center: [-8.1178, -34.9675]
  }
];

const STATUS_META = {
  Registrado: { color: "#64748b", label: "Registrado" },
  Confirmado: { color: "#2563eb", label: "Confirmado" },
  Encaminhado: { color: "#d97706", label: "Encaminhado" },
  Resolvido: { color: "#16a34a", label: "Resolvido" }
};

const SESSION_KEY = "rederisco_admin_session";

let sessionMode = "local"; // "local" | "cloud"
let cloudConfig = { url: "", token: "" };
let allPoints = [];
let statusOverrides = {};
let unsavedChanges = 0;
let auditEntries = [];
let researchersList = [];
let backupInfo = { last_backup_at: "", last_backup_file: "", daily_trigger_active: false };

let adminMap = null;
let satelliteLayer = null;
let osmLayer = null;
let usingSatellite = true;
let markersGroup = null;
let boundaryGroup = null;
let manchaLayer = null;
let showMancha = false;
let pickingCoordForPoint = null;
let draftCoordMarker = null;
let draftCoordLatLng = null;
let toastTimer = null;

const LOCAL_COMMUNITIES_KEY = "rederisco_admin_custom_communities";
const LOCAL_ATLAS_LAYERS_KEY = "rederisco_admin_atlas_layers";
const LOCAL_APP_CONFIG_KEY = "rederisco_admin_app_config";
const SHARED_PUBLIC_CONFIG_KEY = "rederisco_remote_app_config";
const LOCAL_CONTACTS_KEY = "rederisco_local_contacts";
let dynamicCommunities = [];
let contactsList = [];
let pendingPopupImageBase64 = "";
let appConfigAdmin = {
  public_submissions_enabled: true,
  submissions_by_community: {},
  tabs_enabled: {
    rede: true,
    atlas: true,
    pmrr: true,
    planos: true,
    hexaclima: true,
    confirmacoes: true
  },
  welcome_popup: {
    mode: "default",
    badge: "",
    title: "Bem-vindo ao RedeRisco!",
    body: "Conectar para Prevenir. Ajude a mapear áreas de risco e fortalecer nossas comunidades.",
    image_url: "",
    cta_text: "Mapear!",
    cta_url: "",
    updated_at: ""
  }
};
let atlasLayersList = [];
let atlasPreviewMap = null;
let atlasPreviewGroup = null;
let pendingAtlasGeoJsonText = "";
let activeAtlasInputMode = "vector"; // "vector" | "raster"
let currentParsedRaster = null;
let currentRasterClasses = [];
let currentRasterDataUrl = "";
let draftRasterPreviewOverlay = null;
let parsedCsvHeaders = [];
let parsedCsvRows = [];
let processedCsvPoints = [];
let csvGeocodeCancelled = false;

function getAllCommunitiesMeta() {
  const map = new Map();
  COMMUNITIES_META.forEach((c) => {
    map.set(c.id, Object.assign({ builtin: true, secao: c.id === "dois-carneiros" ? "atlas" : "rede", ativo: "SIM" }, c));
  });
  dynamicCommunities.forEach((d) => {
    if (!d || !d.id) return;
    const lat = Number(d.center_lat);
    const lng = Number(d.center_lng);
    map.set(d.id, {
      id: d.id,
      name: d.nome || `${d.nome_curto} - ${d.municipio}`,
      shortName: d.nome_curto || d.nome,
      municipio: d.municipio || "",
      rpa: d.rpa_bairro || "",
      secao: d.secao || "rede",
      datasetUrl: "",
      kmlUrl: d.kml_url || "",
      center: [Number.isFinite(lat) ? lat : -8.06, Number.isFinite(lng) ? lng : -34.93],
      zoom: Number(d.zoom) || 15,
      bounds: {
        minLat: Number.isFinite(Number(d.min_lat)) ? Number(d.min_lat) : (Number.isFinite(lat) ? lat - 0.025 : -8.18),
        maxLat: Number.isFinite(Number(d.max_lat)) ? Number(d.max_lat) : (Number.isFinite(lat) ? lat + 0.025 : -7.95),
        minLng: Number.isFinite(Number(d.min_lng)) ? Number(d.min_lng) : (Number.isFinite(lng) ? lng - 0.025 : -35.03),
        maxLng: Number.isFinite(Number(d.max_lng)) ? Number(d.max_lng) : (Number.isFinite(lng) ? lng + 0.025 : -34.86)
      },
      pills: d.metricas_pills || "",
      resumo: d.resumo_texto || "",
      ativo: d.ativo || "SIM",
      builtin: false
    });
  });
  return Array.from(map.values());
}

document.addEventListener("DOMContentLoaded", () => {
  initAuthGate();
  initSidebarNavigation();
  initDashboardControls();
  initAutomationModals();
  initAtlasManager();
  initPopupConfigManager();
  initContactsManager();
  tryRestoreSession();
});

// ============================================================================
// AUTENTICAÇÃO E SESSÃO RESTRITA
// ============================================================================
function initAuthGate() {
  const tabLocal = document.getElementById("tab-auth-local");
  const tabCloud = document.getElementById("tab-auth-cloud");
  const panelLocal = document.getElementById("auth-panel-local");
  const panelCloud = document.getElementById("auth-panel-cloud");
  const errEl = document.getElementById("auth-error");

  const switchMode = (mode) => {
    tabLocal.classList.toggle("active", mode === "local");
    tabCloud.classList.toggle("active", mode === "cloud");
    panelLocal.classList.toggle("hidden", mode !== "local");
    panelCloud.classList.toggle("hidden", mode !== "cloud");
    errEl.classList.add("hidden");
  };

  tabLocal.addEventListener("click", () => switchMode("local"));
  tabCloud.addEventListener("click", () => switchMode("cloud"));

  // Preenche automaticamente a URL padrão fixada (ou última usada) e oculta o campo por padrão
  const urlInput = document.getElementById("input-script-url");
  const urlGroup = document.getElementById("script-url-group");
  const toggleUrlBtn = document.getElementById("btn-toggle-url-field");
  try {
    const savedUrl = localStorage.getItem(LAST_URL_KEY);
    if (urlInput) {
      urlInput.value = savedUrl || DEFAULT_APPS_SCRIPT_URL;
    }
  } catch (_) {
    if (urlInput) urlInput.value = DEFAULT_APPS_SCRIPT_URL;
  }

  toggleUrlBtn?.addEventListener("click", () => {
    const isHidden = urlGroup?.classList.toggle("hidden");
    toggleUrlBtn.textContent = isHidden ? "Alterar URL" : "Ocultar URL";
  });

  // Na versão hospedada na nuvem (GitHub Pages), oculta o Modo Local e exige sempre login com ADMIN_TOKEN
  if (!IS_LOCALHOST) {
    document.querySelector(".auth-tabs")?.classList.add("hidden");
    switchMode("cloud");
  } else {
    const pubLink = document.getElementById("public-app-link");
    if (pubLink) pubLink.href = "/mobile";
  }

  document.getElementById("btn-enter-local").addEventListener("click", async () => {
    sessionMode = "local";
    cloudConfig = { url: "", token: "" };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ mode: "local" }));
    await enterDashboard();
  });

  panelCloud.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.classList.add("hidden");

    const url = document.getElementById("input-script-url").value.trim() || DEFAULT_APPS_SCRIPT_URL;
    const token = document.getElementById("input-admin-token").value.trim();
    if (!token) {
      showAuthError("Digite o ADMIN_TOKEN para entrar.");
      return;
    }

    const btn = document.getElementById("btn-enter-cloud");
    btn.disabled = true;
    btn.textContent = "Autenticando...";

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "admin_auth", admin_token: token })
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (data.status !== "ok" || !data.authenticated) {
        throw new Error(data.message || "Credencial administrativa inválida.");
      }

      sessionMode = "cloud";
      cloudConfig = { url, token };
      try { localStorage.setItem(LAST_URL_KEY, url); } catch (_) {}
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ mode: "cloud", url, token }));
      await enterDashboard();
    } catch (err) {
      showAuthError(err.message || "Falha ao autenticar no Apps Script.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Autenticar e Conectar à Planilha";
    }
  });
}

function showAuthError(msg) {
  const el = document.getElementById("auth-error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

function tryRestoreSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.mode === "local") {
      sessionMode = "local";
      enterDashboard();
    } else if (saved.mode === "cloud" && saved.url && saved.token) {
      sessionMode = "cloud";
      cloudConfig = { url: saved.url, token: saved.token };
      enterDashboard();
    }
  } catch (_) {}
}

async function enterDashboard() {
  document.getElementById("auth-gate").classList.add("hidden");
  document.getElementById("admin-app").classList.remove("hidden");

  const badge = document.getElementById("connection-badge");
  const seedCard = document.getElementById("card-import-seed");
  if (sessionMode === "cloud") {
    badge.textContent = "Google Sheets Conectado";
    badge.className = "conn-badge conn-cloud";
    seedCard?.classList.toggle("hidden", !IS_LOCALHOST);
  } else {
    badge.textContent = "Modo Local (Projeto)";
    badge.className = "conn-badge conn-local";
    seedCard?.classList.add("hidden");
    document.getElementById("cloud-empty-banner")?.classList.add("hidden");
  }

  initAdminMap();
  await loadAllData();
  renderAll();
}

// ============================================================================
// CARREGAMENTO DE DADOS (LOCAL OU GOOGLE SHEETS)
// ============================================================================
async function loadAllData() {
  allPoints = [];
  auditEntries = [];

  if (sessionMode === "cloud") {
    try {
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "admin_list", admin_token: cloudConfig.token })
      });
      const payload = await res.json();
      if (payload.status !== "ok") throw new Error(payload.message || "Erro ao carregar planilha.");

      allPoints = (payload.data || []).map((pt, idx) => normalizePoint(pt, inferCommunityId(pt.comunidade), idx));
      auditEntries = payload.audit_log || [];
      researchersList = payload.pesquisadores || [];
      dynamicCommunities = Array.isArray(payload.comunidades) ? payload.comunidades : [];
      atlasLayersList = Array.isArray(payload.atlas_layers) ? payload.atlas_layers : [];
      contactsList = Array.isArray(payload.contatos) ? payload.contatos : [];
      if (payload.config && typeof payload.config === "object") {
        appConfigAdmin = {
          public_submissions_enabled: payload.config.public_submissions_enabled !== false,
          submissions_by_community: Object.assign({}, payload.config.submissions_by_community || {}),
          tabs_enabled: Object.assign(
            { rede: true, atlas: true, pmrr: true, planos: true, hexaclima: true, confirmacoes: true },
            payload.config.tabs_enabled || {}
          ),
          welcome_popup: Object.assign({}, appConfigAdmin.welcome_popup, payload.config.welcome_popup || {})
        };
      }
      renderAppControlsTab();
      syncPopupEditorFromConfig();
      renderContactsTab();
      backupInfo = payload.backup_info || backupInfo;
      const verBadge = document.getElementById("backend-version-badge");
      if (verBadge && payload.version) {
        verBadge.textContent = `Code.gs v${payload.version}`;
        verBadge.classList.remove("hidden");
      }
      syncCommunitySelects();
      renderCommunitiesAdminList();
      renderAtlasLayersAdminList();
      renderBackupStatus();
      renderResearchersAdminList();
      loadAllKmlBoundaries();
      document
        .getElementById("cloud-empty-banner")
        ?.classList.toggle("hidden", allPoints.length > 0);
      showToast(`${allPoints.length} registros carregados do Google Sheets.`);
      return;
    } catch (err) {
      showToast("Erro ao ler planilha: " + err.message);
      return;
    }
  }

  // Modo Local: lê ADMIN_STATUS_OVERRIDES atuais de www/app.js + os 3 JSONs
  try {
    const ovRes = await fetch("/admin-api/overrides");
    if (ovRes.ok) {
      const ovJson = await ovRes.json();
      statusOverrides = ovJson.overrides || {};
    }
  } catch (_) {}

  const responses = await Promise.all(
    COMMUNITIES_META.map(async (c) => {
      try {
        const res = await fetch(c.datasetUrl);
        if (!res.ok) return [];
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.data || [];
        return list.map((pt, idx) => normalizePoint(pt, c.id, idx));
      } catch (_) {
        return [];
      }
    })
  );

  try {
    const rawLocalComms = localStorage.getItem(LOCAL_COMMUNITIES_KEY);
    dynamicCommunities = rawLocalComms ? JSON.parse(rawLocalComms) : [];
  } catch (_) {
    dynamicCommunities = [];
  }
  try {
    const rawLocalAtlas = localStorage.getItem(LOCAL_ATLAS_LAYERS_KEY);
    atlasLayersList = rawLocalAtlas ? JSON.parse(rawLocalAtlas) : [];
  } catch (_) {
    atlasLayersList = [];
  }
  try {
    const rawCfg = localStorage.getItem(LOCAL_APP_CONFIG_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      appConfigAdmin = {
        public_submissions_enabled: parsed.public_submissions_enabled !== false,
        submissions_by_community: Object.assign({}, parsed.submissions_by_community || {}),
        tabs_enabled: Object.assign(
          { rede: true, atlas: true, pmrr: true, planos: true, hexaclima: true, confirmacoes: true },
          parsed.tabs_enabled || {}
        ),
        welcome_popup: Object.assign({}, appConfigAdmin.welcome_popup, parsed.welcome_popup || {})
      };
    }
  } catch (_) {}
  try {
    const rawLocalContacts = localStorage.getItem(LOCAL_CONTACTS_KEY);
    contactsList = rawLocalContacts ? JSON.parse(rawLocalContacts) : [];
  } catch (_) {
    contactsList = [];
  }
  renderAppControlsTab();
  syncPopupEditorFromConfig();
  renderContactsTab();
  syncCommunitySelects();
  renderCommunitiesAdminList();
  renderAtlasLayersAdminList();

  allPoints = responses.flat();
  updateUnsavedButton();
}

function inferCommunityId(name) {
  const s = String(name || "").toLowerCase().trim();
  if (s.includes("jardim") || s.includes("uchoa") || s.includes("uchôa")) return "jardim-uchoa";
  if (s.includes("dois") || s.includes("carneiros") || s.includes("jaboatao") || s.includes("jaboatão")) {
    return "dois-carneiros";
  }
  if (s.includes("nova") && s.includes("descoberta")) return "nova-descoberta";
  const allComms = getAllCommunitiesMeta();
  const match = allComms.find(
    (c) =>
      c.id.toLowerCase() === s ||
      c.name.toLowerCase() === s ||
      c.shortName.toLowerCase() === s ||
      (c.shortName && s.includes(c.shortName.toLowerCase()))
  );
  return match ? match.id : "nova-descoberta";
}

function normalizePoint(pt, communityId, idx) {
  const allComms = getAllCommunitiesMeta();
  const comm = allComms.find((c) => c.id === communityId) || allComms[0];
  const lat = parseFloat(pt.latitude);
  const lng = parseFloat(pt.longitude);
  const id = String(pt.id || `${communityId}-${idx + 1}`);
  const status = statusOverrides[id] || pt.status_ciclo || "Registrado";

  return Object.assign({}, pt, {
    _id: id,
    _communityId: comm.id,
    _communityName: comm.shortName,
    _lat: Number.isFinite(lat) ? lat : null,
    _lng: Number.isFinite(lng) ? lng : null,
    _status: STATUS_META[status] ? status : "Registrado",
    _confirmacoes: Number(pt.confirmacoes || 0) || 0,
    _category: pt.tipo_observacao || pt.tipo_apontamento || pt.categoria || pt.altura_agua || "Registro"
  });
}

// ============================================================================
// MAPA INTERATIVO ADMINISTRATIVO + CURADORIA GPS + MANCHA
// ============================================================================
function initAdminMap() {
  if (adminMap) {
    setTimeout(() => adminMap.invalidateSize(), 100);
    return;
  }

  adminMap = L.map("admin-map", {
    center: [-8.075, -34.948],
    zoom: 12,
    zoomControl: true
  });

  const esriSat = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, attribution: "Esri" }
  );
  const esriRoads = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, opacity: 0.95 }
  );
  const esriRef = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, opacity: 0.9 }
  );
  satelliteLayer = L.layerGroup([esriSat, esriRoads, esriRef]).addTo(adminMap);

  // Mapa de ruas Esri World Street Map (gratuito, sem API key, sem bloqueio de Referer e com nomes de ruas)
  osmLayer = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 19,
      attribution: "Tiles © Esri"
    }
  );

  boundaryGroup = L.layerGroup().addTo(adminMap);
  markersGroup = L.layerGroup().addTo(adminMap);

  loadAllKmlBoundaries();

  adminMap.on("click", (e) => {
    if (!pickingCoordForPoint) return;
    moveDraftCoordPin(e.latlng.lat, e.latlng.lng);
  });
}

async function loadAllKmlBoundaries() {
  if (!boundaryGroup) return;
  boundaryGroup.clearLayers();
  const allComms = getAllCommunitiesMeta();
  for (const c of allComms) {
    if (!c.kmlUrl) continue;
    try {
      const res = await fetch(c.kmlUrl);
      if (!res.ok) continue;
      const text = await res.text();
      if (text.trim().startsWith("{")) {
        const gj = JSON.parse(text);
        L.geoJSON(gj, { style: { color: "#ef4444", weight: 2.5, fill: false }, interactive: false }).addTo(boundaryGroup);
        continue;
      }
      const xml = new DOMParser().parseFromString(text, "text/xml");
      const coordsNodes = xml.getElementsByTagName("coordinates");
      for (let i = 0; i < coordsNodes.length; i++) {
        const ring = coordsNodes[i].textContent
          .trim()
          .split(/\s+/)
          .map((pair) => {
            const [lng, lat] = pair.split(",").map(Number);
            return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
          })
          .filter(Boolean);
        if (ring.length >= 3) {
          L.polygon(ring, {
            color: "#ef4444",
            weight: 2.5,
            fill: false,
            interactive: false
          }).addTo(boundaryGroup);
        }
      }
    } catch (_) {}
  }
}

function createAdminManchaLayer(coords) {
  const LayerClass = L.Layer.extend({
    initialize: function (pts) { this._pts = pts || []; },
    onAdd: function (m) {
      this._map = m;
      const c = L.DomUtil.create("canvas", "leaflet-layer mancha-canvas-layer");
      c.style.position = "absolute";
      c.style.top = "0";
      c.style.left = "0";
      this._canvas = c;
      m.getPanes().overlayPane.appendChild(c);
      m.on("moveend zoomend resize", this._redraw, this);
      this._redraw();
    },
    onRemove: function (m) {
      m.off("moveend zoomend resize", this._redraw, this);
      if (this._canvas?.parentNode) this._canvas.parentNode.removeChild(this._canvas);
    },
    _redraw: function () {
      if (!this._map || !this._canvas) return;
      const size = this._map.getSize();
      L.DomUtil.setPosition(this._canvas, this._map.containerPointToLayerPoint([0, 0]));
      this._canvas.width = size.x;
      this._canvas.height = size.y;
      const ctx = this._canvas.getContext("2d");
      ctx.clearRect(0, 0, size.x, size.y);
      if (!this._pts.length) return;

      const r = Math.max(22, Math.min(48, 16 + (this._map.getZoom() - 11) * 6));
      const tmp = document.createElement("canvas");
      tmp.width = size.x;
      tmp.height = size.y;
      const tctx = tmp.getContext("2d");

      this._pts.forEach((ll) => {
        const p = this._map.latLngToContainerPoint(ll);
        const g = tctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r);
        g.addColorStop(0, "rgba(0,0,0,0.4)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        tctx.fillStyle = g;
        tctx.beginPath();
        tctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        tctx.fill();
      });

      const img = tctx.getImageData(0, 0, size.x, size.y);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a < 10) { d[i + 3] = 0; continue; }
        const t = Math.min(1, a / 190);
        d[i] = t < 0.5 ? Math.round(34 + 422 * t) : 235;
        d[i + 1] = t < 0.5 ? 197 : Math.round(197 - 318 * (t - 0.5));
        d[i + 2] = 40;
        d[i + 3] = Math.min(200, Math.round(50 + t * 150));
      }
      ctx.putImageData(img, 0, 0);
    }
  });
  return new LayerClass(coords);
}

// ============================================================================
// CONTROLES, FILTROS E RENDERIZAÇÃO
// ============================================================================
function initDashboardControls() {
  document.getElementById("filter-community").addEventListener("change", () => {
    populateCategoryFilterOptions();
    renderAll();
    const sel = document.getElementById("filter-community").value;
    if (sel !== "all" && adminMap) {
      const comm = getAllCommunitiesMeta().find((c) => c.id === sel);
      if (comm) adminMap.flyTo(comm.center, comm.zoom || 15, { duration: 0.5 });
    } else if (adminMap) {
      adminMap.flyTo([-8.075, -34.948], 12, { duration: 0.5 });
    }
  });

  document.getElementById("filter-category")?.addEventListener("change", renderTableAndMap);
  document.getElementById("filter-status").addEventListener("change", renderTableAndMap);
  document.getElementById("filter-manual-only").addEventListener("change", renderTableAndMap);
  document.getElementById("search-input").addEventListener("input", renderTableAndMap);

  document.getElementById("btn-map-base").addEventListener("click", (e) => {
    if (!adminMap) return;
    usingSatellite = !usingSatellite;
    if (usingSatellite) {
      adminMap.removeLayer(osmLayer);
      satelliteLayer.addTo(adminMap);
      e.target.textContent = "Satélite";
    } else {
      adminMap.removeLayer(satelliteLayer);
      osmLayer.addTo(adminMap);
      e.target.textContent = "Mapa";
    }
  });

  document.getElementById("btn-toggle-mancha").addEventListener("click", (e) => {
    showMancha = !showMancha;
    e.target.classList.toggle("active", showMancha);
    renderMapPoints(getFilteredPoints());
  });

  document.getElementById("btn-confirm-pick")?.addEventListener("click", async () => {
    if (!pickingCoordForPoint || !draftCoordLatLng) return;
    const pt = pickingCoordForPoint;
    const lat = Number(draftCoordLatLng.lat.toFixed(6));
    const lng = Number(draftCoordLatLng.lng.toFixed(6));
    stopCoordPicking();
    await applyCoordFix(pt, lat, lng);
  });
  document.getElementById("btn-cancel-pick").addEventListener("click", stopCoordPicking);
  document.getElementById("btn-save-project").addEventListener("click", saveLocalOverridesToProject);
  document.getElementById("btn-import-seed")?.addEventListener("click", importLocalSeedToCloud);
  document.getElementById("btn-banner-import-seed")?.addEventListener("click", importLocalSeedToCloud);
  document.getElementById("btn-banner-download-seed-csv")?.addEventListener("click", downloadSeedCsvForSheets);
  document.getElementById("btn-export-geojson").addEventListener("click", exportPrivateGeoJSON);
  document.getElementById("btn-export-csv").addEventListener("click", exportPrivateCSV);
  document.getElementById("btn-backup-now")?.addEventListener("click", triggerAdminBackup);
  document.getElementById("btn-panel-backup-now")?.addEventListener("click", triggerAdminBackup);
  document.getElementById("btn-panel-schedule-backup")?.addEventListener("click", activateDailyBackupTrigger);
  document.getElementById("btn-print-boletim")?.addEventListener("click", openBoletimConfigModal);
  document.getElementById("form-boletim-config")?.addEventListener("submit", handleGenerateBoletimSubmit);

  document.getElementById("toggle-public-submissions")?.addEventListener("change", (e) => {
    appConfigAdmin.public_submissions_enabled = Boolean(e.target.checked);
    renderAppControlsTab();
    persistAppConfigAdmin();
  });
  document.getElementById("btn-save-all-controls")?.addEventListener("click", () => persistAppConfigAdmin());
  document.getElementById("btn-goto-controles")?.addEventListener("click", () => {
    document.querySelector('.side-nav-btn[data-section="view-controles"]')?.click();
  });

  document.getElementById("filter-audit-type")?.addEventListener("change", renderAuditLogPanel);
  document.getElementById("btn-refresh-audit")?.addEventListener("click", async () => {
    if (sessionMode !== "cloud") {
      showToast("Conecte no modo Google Sheets (Nuvem) para puxar o AuditLog ao vivo.", 4000);
      return;
    }
    showToast("Atualizando AuditLog e pesquisadores da nuvem...", 2200);
    await loadAllData();
    renderAll();
  });

  document.getElementById("btn-logout").addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    document.getElementById("admin-app").classList.add("hidden");
    document.getElementById("auth-gate").classList.remove("hidden");
  });
}

function getCommunityScopedPoints() {
  const commFilter = document.getElementById("filter-community").value;
  if (commFilter === "all") return allPoints;
  return allPoints.filter((p) => p._communityId === commFilter);
}

function normalizeMappingTypeLabel(raw) {
  const s = String(raw || "").trim();
  const n = s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!n) return "Outro";
  if (n.includes("problema") || n.includes("risco")) return "Problemas e Riscos";
  if (n.includes("potencial") || n.includes("forca")) return "Potencialidades";
  if (n.includes("demanda") || n.includes("necessidade")) return "Demandas";
  if (n.includes("inundac") || n.includes("alta:") || n.includes("media:") || n.includes("baixa:")) return "Inundação";
  if (n.includes("alagament")) return "Alagamento";
  if (n.includes("desliz")) return "Deslizamento";
  if (n.includes("oficina") || n.includes("referenc")) return "Ponto de Referência / Oficina";
  return s;
}

function populateCategoryFilterOptions() {
  const sel = document.getElementById("filter-category");
  if (!sel) return;
  const previous = sel.value || "all";
  const scoped = getCommunityScopedPoints();
  const counts = {};
  scoped.forEach((p) => {
    const label = normalizeMappingTypeLabel(p._category);
    counts[label] = (counts[label] || 0) + 1;
  });

  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  sel.innerHTML = '<option value="all">Todos os tipos de mapeamento</option>';
  sorted.forEach(([label, count]) => {
    const opt = document.createElement("option");
    opt.value = label;
    opt.textContent = `${label} (${count})`;
    sel.appendChild(opt);
  });

  if (previous !== "all" && counts[previous]) {
    sel.value = previous;
  } else {
    sel.value = "all";
  }
}

function getFilteredPoints() {
  const base = getCommunityScopedPoints();
  const catFilter = document.getElementById("filter-category")?.value || "all";
  const statusFilter = document.getElementById("filter-status").value;
  const manualOnly = document.getElementById("filter-manual-only").checked;
  const q = document.getElementById("search-input").value.trim().toLowerCase();

  return base.filter((p) => {
    if (catFilter !== "all" && normalizeMappingTypeLabel(p._category) !== catFilter) return false;
    if (statusFilter !== "all" && p._status !== statusFilter) return false;
    if (manualOnly && p._lat !== null && p._lng !== null) return false;
    if (q) {
      const hay = `${p._id} ${p.endereco || ""} ${p.descricao || ""} ${p._category || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderAll() {
  populateCategoryFilterOptions();
  renderKpisAndAnalytics();
  renderTableAndMap();
}

function renderKpisAndAnalytics() {
  const pts = getCommunityScopedPoints();
  const total = pts.length;
  const valid = pts.filter((p) => p._lat !== null && p._lng !== null).length;
  const manual = total - valid;
  const progressed = pts.filter((p) => p._status !== "Registrado").length;

  document.getElementById("kpi-total").textContent = total;
  document.getElementById("kpi-valid").textContent = valid;
  document.getElementById("kpi-manual").textContent = manual;
  document.getElementById("kpi-progressed").textContent = progressed;
  document.getElementById("kpi-valid-sub").textContent =
    total > 0 ? `${Math.round((valid / total) * 100)}% georreferenciados` : "sem registros";

  // Barras: Status do Ciclo
  const statusCounts = { Registrado: 0, Confirmado: 0, Encaminhado: 0, Resolvido: 0 };
  pts.forEach((p) => {
    statusCounts[p._status] = (statusCounts[p._status] || 0) + 1;
  });
  renderBars(
    "chart-status",
    Object.keys(statusCounts).map((k) => ({
      label: k,
      count: statusCounts[k],
      total,
      color: STATUS_META[k].color
    }))
  );

  // Barras: Comunidades
  renderBars(
    "chart-communities",
    getAllCommunitiesMeta().map((c) => {
      const count = allPoints.filter((p) => p._communityId === c.id).length;
      return { label: c.shortName, count, total: allPoints.length || 1, color: "#e67e22" };
    })
  );

  // Barras: Top Categorias
  const catMap = {};
  pts.forEach((p) => {
    const k = String(p._category || "Outro").trim();
    catMap[k] = (catMap[k] || 0) + 1;
  });
  const topCats = Object.entries(catMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, count]) => ({ label, count, total, color: "#3b82f6" }));
  renderBars("chart-categories", topCats);

  // Ranking de Validação Comunitária & Priorização (BI)
  renderPriorityRanking(pts);
  renderBackupStatus();
  renderResearchersAdminList();

  // AuditLog completo com data/hora, filtro e destaque para pesquisadores
  renderAuditLogPanel();
}

function renderAuditLogPanel() {
  const auditUl = document.getElementById("audit-log-list");
  if (!auditUl) return;

  if (sessionMode !== "cloud" && !auditEntries.length) {
    auditUl.innerHTML =
      '<li>Você está no <strong>Modo Local</strong>. Os logins e ações de pesquisadores ficam gravados na nuvem (aba <code>AuditLog</code> do Google Sheets). Entre no modo <strong>Google Sheets (Nuvem)</strong> para visualizar em tempo real.</li>';
    return;
  }

  const filterType = document.getElementById("filter-audit-type")?.value || "all";
  const filtered = auditEntries.filter((a) => {
    const act = String(a.Acao || a.acao || "").toUpperCase();
    const isRes = act.includes("PESQUISADOR");
    if (filterType === "researcher") return isRes;
    if (filterType === "admin") return !isRes;
    return true;
  });

  if (!filtered.length) {
    auditUl.innerHTML = "<li>Nenhum registro de auditoria encontrado para este filtro.</li>";
    return;
  }

  auditUl.innerHTML = filtered
    .slice(0, 50)
    .map((a) => {
      const act = String(a.Acao || a.acao || "EVENTO");
      const who = String(a.Ponto_ID || a.ponto_id || "");
      const prev = String(a.Valor_Anterior || a.anterior || "");
      const next = String(a.Valor_Novo || a.novo || "");
      const obs = String(a.Observacao || a.obs || "");
      const rawTs = a.Timestamp || a.timestamp || "";
      let tsStr = "";
      if (rawTs) {
        const d = new Date(rawTs);
        tsStr = !Number.isNaN(d.getTime()) ? d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : String(rawTs).slice(0, 16);
      }
      const isRes = act.toUpperCase().includes("PESQUISADOR");
      const badgeStyle = isRes
        ? "background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(59,130,246,0.4);"
        : "background:rgba(230,126,34,0.18);color:#fdba74;border:1px solid rgba(230,126,34,0.35);";

      return `
        <li style="display:flex;flex-direction:column;gap:3px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span style="font-size:0.68rem;font-weight:800;padding:1px 7px;border-radius:999px;${badgeStyle}">${escapeHtml(act)}</span>
            <span style="font-size:0.69rem;color:#94a3b8;">${escapeHtml(tsStr)}</span>
          </div>
          <div><strong>${escapeHtml(who)}</strong>${prev ? ` • ${escapeHtml(prev)}` : ""}${next ? ` → <strong>${escapeHtml(next)}</strong>` : ""}</div>
          ${obs ? `<div style="font-size:0.71rem;color:#94a3b8;">${escapeHtml(obs)}</div>` : ""}
        </li>
      `;
    })
    .join("");
}

function renderBars(containerId, rows) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = rows
    .map((r) => {
      const pct = r.total > 0 ? Math.round((r.count / r.total) * 100) : 0;
      const w = r.count > 0 ? Math.max(4, pct) : 0;
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span>${escapeHtml(r.label)}</span>
            <strong>${r.count} (${pct}%)</strong>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${w}%;background:${r.color}"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderTableAndMap() {
  const filtered = getFilteredPoints();
  document.getElementById("table-count-label").textContent = `${filtered.length} registro(s) exibido(s)`;
  renderMapPoints(filtered);

  const tbody = document.getElementById("points-tbody");
  tbody.innerHTML = filtered
    .slice(0, 250)
    .map((p) => {
      const hasGps = p._lat !== null && p._lng !== null;
      const addr = p.endereco || p.apontamento || "Sem endereço informado";
      const desc = p.descricao || p.problema_principal || p.demanda_urgente || "";
      const options = Object.keys(STATUS_META)
        .map(
          (st) =>
            `<option value="${st}"${p._status === st ? " selected" : ""}>${st}</option>`
        )
        .join("");

      return `
        <tr>
          <td class="cell-id">${escapeHtml(p._id)}</td>
          <td>${escapeHtml(p._communityName)}</td>
          <td>
            <div class="cell-title">${escapeHtml(addr)}</div>
            <div class="cell-desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>
          </td>
          <td>${escapeHtml(p._category)}</td>
          <td>
            <span class="geo-tag ${hasGps ? "geo-ok" : "geo-manual"}">
              ${hasGps ? "Validado" : "Revisão Manual"}
            </span>
          </td>
          <td>
            <span class="confirm-pill ${p._confirmacoes > 0 ? "" : "confirm-pill-zero"}">
              ✓ ${p._confirmacoes}
            </span>
          </td>
          <td>
            <select class="status-select" data-id="${escapeHtml(p._id)}" data-status="${escapeHtml(p._status)}">
              ${options}
            </select>
          </td>
          <td>
            <div class="action-btns">
              ${
                hasGps
                  ? `<button type="button" class="btn btn-sm btn-outline btn-focus-pt" data-id="${escapeHtml(p._id)}">Mapa</button>` +
                    `<button type="button" class="btn btn-sm btn-ghost btn-pick-gps" data-id="${escapeHtml(p._id)}" title="Reposicionar pino no mapa">Mover</button>`
                  : `<button type="button" class="btn btn-sm btn-primary btn-pick-gps" data-id="${escapeHtml(p._id)}">Fixar GPS</button>`
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll(".status-select").forEach((sel) => {
    sel.addEventListener("change", (e) => {
      const id = e.target.dataset.id;
      const newStatus = e.target.value;
      e.target.dataset.status = newStatus;
      handleStatusChange(id, newStatus);
    });
  });

  tbody.querySelectorAll(".btn-focus-pt").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pt = allPoints.find((x) => x._id === btn.dataset.id);
      if (pt && pt._lat !== null && adminMap) {
        document.querySelector(".map-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
        adminMap.flyTo([pt._lat, pt._lng], 17, { duration: 0.5 });
      }
    });
  });

  tbody.querySelectorAll(".btn-pick-gps").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pt = allPoints.find((x) => x._id === btn.dataset.id);
      if (pt) startCoordPicking(pt);
    });
  });
}

function renderMapPoints(points) {
  if (!adminMap || !markersGroup) return;
  markersGroup.clearLayers();
  if (manchaLayer && adminMap.hasLayer(manchaLayer)) {
    adminMap.removeLayer(manchaLayer);
    manchaLayer = null;
  }

  const heatCoords = [];
  points.forEach((p) => {
    if (p._lat === null || p._lng === null) return;
    heatCoords.push([p._lat, p._lng]);
    const color = STATUS_META[p._status]?.color || "#64748b";
    L.circleMarker([p._lat, p._lng], {
      radius: showMancha ? 4.5 : 7,
      fillColor: color,
      color: "#ffffff",
      weight: 2,
      fillOpacity: 0.92
    })
      .bindPopup(
        `<strong>${escapeHtml(p.endereco || p._id)}</strong><br/>` +
          `Comunidade: ${escapeHtml(p._communityName)}<br/>` +
          `Status: <strong>${escapeHtml(p._status)}</strong><br/>` +
          `${escapeHtml(p.descricao || "")}`
      )
      .addTo(markersGroup);
  });

  if (showMancha && heatCoords.length) {
    manchaLayer = createAdminManchaLayer(heatCoords).addTo(adminMap);
  }
}

// ============================================================================
// ALTERAÇÃO DE STATUS DO CICLO E CURADORIA GPS (EXCLUSIVO ADMIN)
// ============================================================================
async function handleStatusChange(pointId, newStatus) {
  const pt = allPoints.find((x) => x._id === pointId);
  if (!pt) return;
  const oldStatus = pt._status;
  pt._status = newStatus;
  pt.status_ciclo = newStatus;

  auditEntries.unshift({
    Acao: "STATUS_CICLO",
    Ponto_ID: pointId,
    Valor_Anterior: oldStatus,
    Valor_Novo: newStatus
  });

  if (sessionMode === "cloud") {
    try {
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "admin_update_status",
          admin_token: cloudConfig.token,
          ponto_id: pointId,
          status_ciclo: newStatus
        })
      });
      const data = await res.json();
      if (data.status !== "ok") throw new Error(data.message || "Falha ao gravar na planilha.");
      showToast(`Status de ${pointId} atualizado para "${newStatus}" no Google Sheets.`);
    } catch (err) {
      pt._status = oldStatus;
      showToast("Erro: " + err.message);
    }
  } else {
    if (newStatus === "Registrado") {
      delete statusOverrides[pointId];
    } else {
      statusOverrides[pointId] = newStatus;
    }
    unsavedChanges += 1;
    updateUnsavedButton();
    showToast(`Status alterado para "${newStatus}". Clique em "Salvar no Projeto" para aplicar no app.`);
  }

  renderKpisAndAnalytics();
  renderMapPoints(getFilteredPoints());
}

function updateUnsavedButton() {
  const btn = document.getElementById("btn-save-project");
  const countEl = document.getElementById("unsaved-count");
  if (!btn || !countEl) return;
  countEl.textContent = unsavedChanges;
  btn.classList.toggle("hidden", sessionMode !== "local" || unsavedChanges === 0);
}

async function saveLocalOverridesToProject() {
  try {
    const res = await fetch("/admin-api/save-overrides", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides: statusOverrides })
    });
    const data = await res.json();
    if (!res.ok || data.status !== "ok") throw new Error(data.message || "Erro ao salvar.");
    unsavedChanges = 0;
    updateUnsavedButton();
    showToast("ADMIN_STATUS_OVERRIDES salvo direto em www/app.js com sucesso!");
  } catch (err) {
    showToast("Falha ao salvar: " + err.message);
  }
}

function getAdminDraftPinIcon() {
  return L.divIcon({
    className: "admin-draft-pin",
    html:
      '<svg viewBox="0 0 28 38" width="38" height="50" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M14 2C7.4 2 2 7.4 2 14c0 8.8 10.8 20.6 11.7 21.6a0.5 0.5 0 0 0 0.6 0C15.2 34.6 26 22.8 26 14 26 7.4 20.6 2 14 2z" fill="#e67e22" stroke="#ffffff" stroke-width="2.4"/>' +
      '<circle cx="14" cy="13.5" r="4.5" fill="#ffffff"/>' +
      "</svg>",
    iconSize: [38, 50],
    iconAnchor: [19, 48]
  });
}

function moveDraftCoordPin(lat, lng) {
  draftCoordLatLng = { lat: Number(lat), lng: Number(lng) };
  const liveEl = document.getElementById("coord-pick-live");
  if (liveEl) {
    liveEl.textContent = `${draftCoordLatLng.lat.toFixed(5)}, ${draftCoordLatLng.lng.toFixed(5)}`;
  }

  if (!adminMap) return;
  if (draftCoordMarker) {
    draftCoordMarker.setLatLng([draftCoordLatLng.lat, draftCoordLatLng.lng]);
  } else {
    draftCoordMarker = L.marker([draftCoordLatLng.lat, draftCoordLatLng.lng], {
      icon: getAdminDraftPinIcon(),
      draggable: true,
      zIndexOffset: 1500
    }).addTo(adminMap);

    draftCoordMarker.on("drag", (ev) => {
      const pos = ev.target.getLatLng();
      draftCoordLatLng = { lat: pos.lat, lng: pos.lng };
      if (liveEl) {
        liveEl.textContent = `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      }
    });
    draftCoordMarker.on("dragend", (ev) => {
      const pos = ev.target.getLatLng();
      draftCoordLatLng = { lat: pos.lat, lng: pos.lng };
      if (liveEl) {
        liveEl.textContent = `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      }
    });
  }
}

function startCoordPicking(pt) {
  pickingCoordForPoint = pt;
  const bar = document.getElementById("coord-pick-bar");
  bar.classList.remove("hidden");
  document.getElementById("coord-pick-label").textContent =
    `Arraste o pino laranja ou clique no mapa para "${pt.endereco || pt._id}" (${pt._communityName}) e clique em Salvar GPS.`;

  // Sobe a página automaticamente até o mapa para o admin ver o pino na hora
  document.querySelector(".map-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const comm = COMMUNITIES_META.find((c) => c.id === pt._communityId) || COMMUNITIES_META[0];
  const initialLat = pt._lat !== null ? pt._lat : comm.center[0];
  const initialLng = pt._lng !== null ? pt._lng : comm.center[1];

  moveDraftCoordPin(initialLat, initialLng);
  if (adminMap) {
    adminMap.flyTo([initialLat, initialLng], 16, { duration: 0.45 });
  }
  showToast("Pino laranja posicionado no mapa! Arraste ou clique no local desejado e clique em 'Salvar GPS'.", 4200);
}

function stopCoordPicking() {
  pickingCoordForPoint = null;
  draftCoordLatLng = null;
  if (draftCoordMarker && adminMap) {
    adminMap.removeLayer(draftCoordMarker);
    draftCoordMarker = null;
  }
  document.getElementById("coord-pick-bar").classList.add("hidden");
}

async function applyCoordFix(pt, lat, lng) {
  pt._lat = lat;
  pt._lng = lng;
  pt.latitude = lat;
  pt.longitude = lng;
  pt.geo_status = "VALIDADO_ADMIN";

  auditEntries.unshift({
    Acao: "CURADORIA_GPS",
    Ponto_ID: pt._id,
    Valor_Anterior: "REVISAO_MANUAL",
    Valor_Novo: `${lat}, ${lng}`
  });

  if (sessionMode === "cloud") {
    try {
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "admin_update_coords",
          admin_token: cloudConfig.token,
          ponto_id: pt._id,
          latitude: lat,
          longitude: lng
        })
      });
      const data = await res.json();
      if (data.status !== "ok") throw new Error(data.message || "Erro ao salvar GPS.");
      showToast(`Coordenada de ${pt._id} salva na planilha!`);
    } catch (err) {
      showToast("Erro: " + err.message);
    }
  } else {
    showToast(`GPS de ${pt._id} fixado (${lat}, ${lng}) — pronto para exportar em GeoJSON/CSV.`);
  }

  renderAll();
}

// ============================================================================
// EXPORTAÇÃO PRIVADA (GEOJSON PARA QGIS E CSV PARA EXCEL / LOOKER STUDIO)
// ============================================================================
function exportPrivateGeoJSON() {
  const pts = getFilteredPoints().filter((p) => p._lat !== null && p._lng !== null);
  const fc = {
    type: "FeatureCollection",
    name: "rederisco_admin_export",
    features: pts.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p._lng, p._lat] },
      properties: {
        id: p._id,
        comunidade: p._communityName,
        status_ciclo: p._status,
        categoria: p._category,
        endereco: p.endereco || "",
        descricao: p.descricao || "",
        altura_agua: p.altura_agua || "",
        grau_risco: p.grau_risco || "",
        geo_status: p.geo_status || "",
        data_hora: p.data_hora || ""
      }
    }))
  };

  triggerDownload(
    JSON.stringify(fc, null, 2),
    `rederisco-admin-${new Date().toISOString().slice(0, 10)}.geojson`,
    "application/geo+json;charset=utf-8"
  );
  showToast(`GeoJSON privado exportado (${pts.length} pontos para QGIS).`);
}

function sanitizeCsvCell(val) {
  let s = String(val === undefined || val === null ? "" : val).replace(/\r?\n/g, " ");
  if (/^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function exportPrivateCSV() {
  const pts = getFilteredPoints();
  const cols = [
    "id",
    "comunidade",
    "status_ciclo",
    "categoria",
    "endereco",
    "descricao",
    "latitude",
    "longitude",
    "geo_status",
    "data_hora"
  ];
  const lines = [cols.join(",")];
  pts.forEach((p) => {
    lines.push(
      [
        p._id,
        p._communityName,
        p._status,
        p._category,
        p.endereco || "",
        p.descricao || "",
        p._lat ?? "",
        p._lng ?? "",
        p.geo_status || "",
        p.data_hora || ""
      ]
        .map(sanitizeCsvCell)
        .join(",")
    );
  });

  triggerDownload(
    "\uFEFF" + lines.join("\r\n"),
    `rederisco-admin-${new Date().toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8"
  );
  showToast(`CSV privado exportado (${pts.length} registros).`);
}

function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg, durationMs = 3600) {
  const el = document.getElementById("admin-toast");
  if (!el) return;
  if (toastTimer) clearTimeout(toastTimer);
  el.textContent = msg;
  el.classList.remove("hidden");
  toastTimer = setTimeout(() => el.classList.add("hidden"), durationMs);
}

// ============================================================================
// IMPORTAÇÃO DA BASE INICIAL (292 PONTOS) PARA A PLANILHA GOOGLE SHEETS
// ============================================================================
async function loadLocalSeedPointsRaw() {
  const batches = await Promise.all(
    COMMUNITIES_META.map(async (c) => {
      try {
        const res = await fetch(c.datasetUrl);
        if (!res.ok) return [];
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.data || [];
        return list.map((pt, idx) => {
          const lat = parseFloat(pt.latitude);
          const lng = parseFloat(pt.longitude);
          const descParts = [
            pt.descricao,
            pt.problema_principal ? `Problema: ${pt.problema_principal}` : "",
            pt.apontamento ? `Apontamento: ${pt.apontamento}` : "",
            pt.demanda_urgente ? `Demanda: ${pt.demanda_urgente}` : "",
            pt.espaco_positivo ? `Potencialidade: ${pt.espaco_positivo}` : "",
            pt.grau_risco ? `Grau de risco: ${pt.grau_risco}` : "",
            pt.frequencia ? `Frequência: ${pt.frequencia}` : "",
            pt.impacto ? `Impacto: ${pt.impacto}` : ""
          ].filter(Boolean);

          return {
            id: String(pt.id || `${c.id}-${idx + 1}`),
            data_hora: pt.data_hora || new Date().toISOString(),
            comunidade: c.name,
            categoria: pt.tipo_observacao || pt.tipo_apontamento || pt.categoria || "Inundação",
            altura_agua: pt.altura_agua || "",
            endereco: pt.endereco || "",
            descricao: descParts.join(" | ").slice(0, 980),
            latitude: Number.isFinite(lat) ? lat : "",
            longitude: Number.isFinite(lng) ? lng : "",
            geo_status: pt.geo_status || (Number.isFinite(lat) && Number.isFinite(lng) ? "VALIDADO_AUTO" : "REVISAO_MANUAL"),
            status_ciclo: pt.status_ciclo || "Registrado",
            foto_url: pt.foto_url || ""
          };
        });
      } catch (_) {
        return [];
      }
    })
  );
  return batches.flat();
}

async function importLocalSeedToCloud() {
  if (sessionMode !== "cloud" || !cloudConfig.url || !cloudConfig.token) {
    showToast("Conecte-se primeiro ao Google Sheets (Nuvem).");
    return;
  }

  const btnTop = document.getElementById("btn-import-seed");
  const btnBanner = document.getElementById("btn-banner-import-seed");
  if (btnTop) { btnTop.disabled = true; btnTop.textContent = "Importando..."; }
  if (btnBanner) { btnBanner.disabled = true; btnBanner.textContent = "Importando 292 pontos..."; }

  try {
    const seedPoints = await loadLocalSeedPointsRaw();
    const res = await fetch(cloudConfig.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "admin_bulk_import",
        admin_token: cloudConfig.token,
        points: seedPoints
      })
    });
    const data = await res.json();
    if (data.status !== "ok") {
      throw new Error(data.message || "Seu Apps Script ainda não tem a função admin_bulk_import.");
    }

    showToast(`Importação concluída: ${data.inserted} inseridos (${data.skipped} já existiam).`, 5000);
    await loadAllData();
    renderAll();
  } catch (err) {
    const banner = document.getElementById("cloud-empty-banner");
    if (banner) {
      const span = banner.querySelector("span");
      if (span) {
        span.innerHTML =
          "<strong>Seu Apps Script ainda está na versão anterior</strong> (por isso o botão direto não importou). " +
          "Clique em <strong>\"Baixar CSV p/ Sheets\"</strong> ao lado para subir os 292 pontos agora via Google Sheets (Arquivo → Importar), " +
          "OU cole o novo <code>Code.gs</code> no Apps Script e publique uma <strong>Nova versão</strong>.";
      }
    }
    showToast("Apps Script desatualizado — use 'Baixar CSV p/ Sheets' ou publique Nova versão do Code.gs.", 7000);
  } finally {
    if (btnTop) { btnTop.disabled = false; btnTop.textContent = "Importar Base (292 pts)"; }
    if (btnBanner) { btnBanner.disabled = false; btnBanner.textContent = "Importar 292 pontos agora"; }
  }
}

async function downloadSeedCsvForSheets() {
  const seedPoints = await loadLocalSeedPointsRaw();
  const headers = [
    "id", "data_hora", "comunidade", "categoria", "altura_agua", "endereco",
    "descricao", "latitude", "longitude", "precisao", "geo_status",
    "status_ciclo", "foto_url", "foto_id", "Device_ID", "Device_Type"
  ];
  const lines = [headers.join(",")];
  seedPoints.forEach((pt) => {
    lines.push(
      [
        pt.id, pt.data_hora, pt.comunidade, pt.categoria, pt.altura_agua, pt.endereco,
        pt.descricao, pt.latitude, pt.longitude, "", pt.geo_status,
        pt.status_ciclo, pt.foto_url, "", "IMPORT_ADMIN", "Admin"
      ]
        .map(sanitizeCsvCell)
        .join(",")
    );
  });
  triggerDownload(
    "\uFEFF" + lines.join("\r\n"),
    "rederisco-aba-Ocorrencias-292pts.csv",
    "text/csv;charset=utf-8"
  );
  showToast("CSV gerado! No Google Sheets: abra a aba 'Ocorrencias' -> Arquivo -> Importar -> Substituir página atual.");
}

// ============================================================================
// BI DE PRIORIZAÇÃO COMUNITÁRIA + ROTINA DE BACKUP AUTOMATIZADO
// ============================================================================
function computePriorityScore(pt) {
  let score = (pt._confirmacoes || 0) * 3;
  const txt = `${pt._category || ""} ${pt.altura_agua || ""} ${pt.grau_risco || ""} ${pt.descricao || ""}`.toLowerCase();
  if (txt.includes("muito alto") || txt.includes("alta:") || txt.includes("80 cm") || txt.includes("desliz")) score += 4;
  else if (txt.includes("alto") || txt.includes("problema") || txt.includes("risco") || txt.includes("alagament")) score += 2;
  if (pt._status === "Resolvido") score = Math.max(0, score - 5);
  return score;
}

function renderPriorityRanking(pts) {
  const ul = document.getElementById("priority-ranking-list");
  if (!ul) return;

  const ranked = pts
    .slice()
    .map((p) => ({ pt: p, score: computePriorityScore(p) }))
    .sort((a, b) => b.pt._confirmacoes - a.pt._confirmacoes || b.score - a.score)
    .slice(0, 6);

  if (!ranked.length) {
    ul.innerHTML = "<li>Sem ocorrências no filtro atual.</li>";
    return;
  }

  ul.innerHTML = ranked
    .map(({ pt }) => {
      const label = pt.endereco || pt._id;
      const canPromote = pt._status === "Registrado";
      return `
        <li class="priority-item">
          <div style="min-width:0;">
            <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:210px;" title="${escapeHtml(label)}">${escapeHtml(label)}</strong>
            <span style="color:#94a3b8;font-size:0.71rem;">${escapeHtml(pt._communityName)} • ${escapeHtml(pt._status)} • ✓ ${pt._confirmacoes} conf.</span>
          </div>
          ${
            canPromote
              ? `<button type="button" class="btn btn-sm btn-outline btn-promote-confirmed" data-id="${escapeHtml(pt._id)}">Confirmar</button>`
              : `<span class="confirm-pill">${escapeHtml(pt._status)}</span>`
          }
        </li>
      `;
    })
    .join("");

  ul.querySelectorAll(".btn-promote-confirmed").forEach((btn) => {
    btn.addEventListener("click", () => handleStatusChange(btn.dataset.id, "Confirmado"));
  });
}

function renderBackupStatus() {
  const textEl = document.getElementById("backup-status-text");
  const schedBtn = document.getElementById("btn-panel-schedule-backup");
  if (!textEl) return;

  if (sessionMode === "cloud") {
    schedBtn?.classList.remove("hidden");
    const lastStr = backupInfo.last_backup_at
      ? new Date(backupInfo.last_backup_at).toLocaleString("pt-BR")
      : "Ainda não executado";
    const schedLabel = backupInfo.daily_trigger_active ? "Diário 03h ATIVO ✓" : "Diário 03h inativo";
    textEl.textContent = `Último backup Drive: ${lastStr} • ${schedLabel}`;
    if (schedBtn) {
      schedBtn.textContent = backupInfo.daily_trigger_active ? "Reagendar 03h ✓" : "Ativar Diário (03h)";
    }
  } else {
    schedBtn?.classList.add("hidden");
    textEl.textContent = "Modo Local: clique abaixo para baixar snapshot completo em JSON.";
  }
}

async function triggerAdminBackup() {
  if (sessionMode === "cloud" && cloudConfig.url && cloudConfig.token) {
    try {
      showToast("Gerando backup privado no Google Drive...", 4000);
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "admin_run_backup", admin_token: cloudConfig.token })
      });
      const data = await res.json();
      if (data.status !== "ok") {
        throw new Error(data.message || "Atualize o Code.gs para habilitar backup direto no Drive.");
      }
      backupInfo.last_backup_at = data.generated_at;
      backupInfo.last_backup_file = data.file_name;
      renderBackupStatus();
      showToast(`Backup salvo no Drive: ${data.file_name} (${data.counts?.ocorrencias || 0} registros).`, 5000);
      return;
    } catch (err) {
      showToast("Baixando backup JSON local (para salvar no Drive, publique o novo Code.gs).", 5000);
    }
  }

  const snapshot = {
    generated_at: new Date().toISOString(),
    total: allPoints.length,
    ocorrencias: allPoints,
    audit_log: auditEntries
  };
  triggerDownload(
    JSON.stringify(snapshot, null, 2),
    `rederisco-backup-${new Date().toISOString().slice(0, 10)}.json`,
    "application/json;charset=utf-8"
  );
  showToast(`Snapshot JSON baixado (${allPoints.length} registros).`);
}

async function activateDailyBackupTrigger() {
  if (sessionMode !== "cloud") return;
  try {
    const res = await fetch(cloudConfig.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "admin_setup_backup_trigger", admin_token: cloudConfig.token })
    });
    const data = await res.json();
    if (data.status !== "ok") throw new Error(data.message || "Atualize o Code.gs primeiro.");
    backupInfo.daily_trigger_active = true;
    renderBackupStatus();
    showToast(data.message || "Backup diário às 03h ativado no Google Drive!", 5000);
  } catch (err) {
    showToast("Para ativar o agendamento diário, publique a nova versão do Code.gs no Apps Script.", 6000);
  }
}

function renderResearchersAdminList() {
  const ul = document.getElementById("researchers-list");
  if (!ul) return;
  if (sessionMode !== "cloud") {
    ul.innerHTML = "<li>Disponível no modo Google Sheets (Nuvem).</li>";
    return;
  }
  if (!researchersList.length) {
    ul.innerHTML = "<li>Nenhum pesquisador cadastrado ainda. Use a aba 'Cadastrar Pesquisador' no app (com ADMIN_TOKEN).</li>";
    return;
  }

  ul.innerHTML = researchersList
    .map((r) => {
      const isAtivo = String(r.ativo || "").toUpperCase() === "SIM";
      return `
        <li class="priority-item">
          <div style="min-width:0;">
            <strong>${escapeHtml(r.nome || r.login)}</strong>
            <span style="display:block;font-size:0.71rem;color:#94a3b8;">@${escapeHtml(r.login)} • ${escapeHtml(r.cargo || "")} • Acesso permanente</span>
          </div>
          <button
            type="button"
            class="btn btn-sm ${isAtivo ? "btn-ghost" : "btn-primary"} btn-toggle-researcher"
            data-login="${escapeHtml(r.login)}"
            data-next="${isAtivo ? "disable" : "approve"}"
          >
            ${isAtivo ? "Desativar" : "Ativar"}
          </button>
        </li>
      `;
    })
    .join("");

  ul.querySelectorAll(".btn-toggle-researcher").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const login = btn.dataset.login;
      const subaction = btn.dataset.next;
      try {
        const res = await fetch(cloudConfig.url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "admin_manage_researcher",
            admin_token: cloudConfig.token,
            subaction,
            login
          })
        });
        const data = await res.json();
        if (data.status !== "ok") throw new Error(data.message || "Falha ao atualizar pesquisador.");
        researchersList = data.pesquisadores || researchersList;
        renderResearchersAdminList();
        showToast(`Acesso de @${login} ${subaction === "approve" ? "ativado" : "desativado"}!`);
      } catch (err) {
        showToast("Erro: " + err.message, 5000);
      }
    });
  });
}


// ============================================================================
// AUTOMAÇÃO: CADASTRAR COMUNIDADES, IMPORTAR CSV (GEOCODIFICAÇÃO) E NOVO PONTO
// ============================================================================
const BUILTIN_BOUNDS_ADMIN = {
  "nova-descoberta": { minLat: -8.020, maxLat: -7.980, minLng: -34.945, maxLng: -34.905 },
  "jardim-uchoa":    { minLat: -8.105, maxLat: -8.070, minLng: -34.955, maxLng: -34.920 },
  "dois-carneiros":  { minLat: -8.148, maxLat: -8.088, minLng: -34.995, maxLng: -34.930 }
};

function getBoundsForCommunityAdmin(commId) {
  if (BUILTIN_BOUNDS_ADMIN[commId]) return BUILTIN_BOUNDS_ADMIN[commId];
  const comm = getAllCommunitiesMeta().find((c) => c.id === commId);
  if (comm && comm.bounds) return comm.bounds;
  if (comm && Array.isArray(comm.center)) {
    return {
      minLat: comm.center[0] - 0.025,
      maxLat: comm.center[0] + 0.025,
      minLng: comm.center[1] - 0.025,
      maxLng: comm.center[1] + 0.025
    };
  }
  return { minLat: -8.25, maxLat: -7.90, minLng: -35.10, maxLng: -34.80 };
}

function isInsideBoundsAdmin(lat, lng, bounds) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= bounds.minLat &&
    lat <= bounds.maxLat &&
    lng >= bounds.minLng &&
    lng <= bounds.maxLng
  );
}

function syncCommunitySelects() {
  const comms = getAllCommunitiesMeta();
  const filterSel = document.getElementById("filter-community");
  if (filterSel) {
    const prev = filterSel.value || "all";
    filterSel.innerHTML = `<option value="all">Todas as comunidades (${comms.length})</option>`;
    comms.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      filterSel.appendChild(opt);
    });
    if (prev !== "all" && comms.some((c) => c.id === prev)) filterSel.value = prev;
  }

  ["csv-target-community", "pt-comunidade"].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = "";
    comms.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    });
    if (prev && comms.some((c) => c.id === prev)) sel.value = prev;
  });
  if (typeof renderAppControlsTab === "function") {
    renderAppControlsTab();
  }
}

function renderCommunitiesAdminList() {
  const ul = document.getElementById("communities-admin-list");
  if (!ul) return;
  const all = getAllCommunitiesMeta();
  ul.innerHTML = all
    .map((c) => {
      const tag = c.secao === "atlas" ? "Atlas Interativo" : "Rede de Comunidades";
      const isAtivo = String(c.ativo || "SIM").toUpperCase() === "SIM";
      const actions = c.builtin
        ? `<span class="confirm-pill" style="font-size:0.68rem;">Base</span>`
        : `<button type="button" class="btn btn-sm ${isAtivo ? "btn-ghost" : "btn-primary"} btn-toggle-comm" data-id="${escapeHtml(c.id)}" data-next="${isAtivo ? "NAO" : "SIM"}">${isAtivo ? "Desativar" : "Ativar"}</button>`;
      return `
        <li class="priority-item">
          <div style="min-width:0;">
            <strong>${escapeHtml(c.shortName)}</strong>
            <span style="display:block;font-size:0.7rem;color:#94a3b8;">${escapeHtml(tag)}${c.kmlUrl ? " • KML ✓" : ""}</span>
          </div>
          ${actions}
        </li>
      `;
    })
    .join("");

  ul.querySelectorAll(".btn-toggle-comm").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const next = btn.dataset.next;
      if (sessionMode === "cloud") {
        try {
          const res = await fetch(cloudConfig.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "admin_toggle_community", admin_token: cloudConfig.token, id, ativo: next })
          });
          const data = await res.json();
          if (data.status !== "ok") throw new Error(data.message || "Falha ao atualizar comunidade.");
          dynamicCommunities = data.comunidades || dynamicCommunities;
        } catch (err) {
          showToast("Erro: " + err.message, 5000);
          return;
        }
      } else {
        const target = dynamicCommunities.find((x) => x.id === id);
        if (target) target.ativo = next;
        try { localStorage.setItem(LOCAL_COMMUNITIES_KEY, JSON.stringify(dynamicCommunities)); } catch (_) {}
      }
      try {
    const rawCfg = localStorage.getItem(LOCAL_APP_CONFIG_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      appConfigAdmin = {
        public_submissions_enabled: parsed.public_submissions_enabled !== false,
        submissions_by_community: Object.assign({}, parsed.submissions_by_community || {}),
        tabs_enabled: Object.assign(
          { rede: true, atlas: true, planos: true, hexaclima: true, confirmacoes: true },
          parsed.tabs_enabled || {}
        )
      };
    }
  } catch (_) {}
  renderAppControlsTab();
  syncCommunitySelects();
      renderCommunitiesAdminList();
      showToast(`Comunidade ${next === "SIM" ? "ativada" : "desativada"}!`);
    });
  });
}

function initAutomationModals() {
  // Fechamento genérico de modais
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const modalId = btn.dataset.closeModal;
      if (modalId === "modal-csv-import") csvGeocodeCancelled = true;
      document.getElementById(modalId)?.classList.add("hidden");
    });
  });

  // 1. MODAL CADASTRAR NOVA COMUNIDADE
  document.getElementById("btn-open-new-community")?.addEventListener("click", () => {
    document.getElementById("comm-form-status")?.classList.add("hidden");
    document.getElementById("modal-new-community")?.classList.remove("hidden");
  });

  document.getElementById("btn-comm-use-map-center")?.addEventListener("click", () => {
    if (!adminMap) return;
    const center = adminMap.getCenter();
    document.getElementById("comm-lat").value = center.lat.toFixed(5);
    document.getElementById("comm-lng").value = center.lng.toFixed(5);
    document.getElementById("comm-zoom").value = Math.min(18, Math.max(12, adminMap.getZoom()));
    showToast("Coordenadas centrais capturadas do mapa!");
  });

  document.getElementById("form-new-community")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("comm-form-status");
    errEl?.classList.add("hidden");

    const nomeCurto = document.getElementById("comm-nome-curto").value.trim();
    const municipio = document.getElementById("comm-municipio").value.trim();
    const rpa = document.getElementById("comm-rpa").value.trim();
    const secao = document.getElementById("comm-secao").value;
    const kmlUrl = document.getElementById("comm-kml-url").value.trim();
    const lat = parseFloat(document.getElementById("comm-lat").value);
    const lng = parseFloat(document.getElementById("comm-lng").value);
    const zoom = parseInt(document.getElementById("comm-zoom").value, 10) || 15;
    const pills = document.getElementById("comm-pills").value.trim();
    const resumo = document.getElementById("comm-resumo").value.trim();

    if (nomeCurto.length < 2 || municipio.length < 2 || !rpa || !pills || resumo.length < 10 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      errEl.textContent = "Preencha todos os campos obrigatórios (nome, município, RPA, coordenadas, métricas e resumo).";
      errEl.classList.remove("hidden");
      return;
    }

    const slug = nomeCurto
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    const payload = {
      id: slug,
      nome: `${nomeCurto} - ${municipio}`,
      nome_curto: nomeCurto,
      municipio,
      rpa_bairro: rpa,
      secao,
      center_lat: lat,
      center_lng: lng,
      zoom,
      min_lat: Number((lat - 0.022).toFixed(5)),
      max_lat: Number((lat + 0.022).toFixed(5)),
      min_lng: Number((lng - 0.022).toFixed(5)),
      max_lng: Number((lng + 0.022).toFixed(5)),
      kml_url: kmlUrl,
      metricas_pills: pills,
      resumo_texto: resumo,
      ativo: "SIM"
    };

    const submitBtn = document.getElementById("btn-submit-community");
    submitBtn.disabled = true;
    submitBtn.textContent = "Salvando...";

    try {
      if (sessionMode === "cloud") {
        const res = await fetch(cloudConfig.url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(Object.assign({ action: "admin_save_community", admin_token: cloudConfig.token }, payload))
        });
        const data = await res.json();
        if (data.status !== "ok") throw new Error(data.message || "Atualize o Code.gs para salvar comunidades na nuvem.");
        dynamicCommunities = data.comunidades || dynamicCommunities;
      } else {
        const idx = dynamicCommunities.findIndex((c) => c.id === payload.id);
        if (idx >= 0) dynamicCommunities[idx] = payload;
        else dynamicCommunities.push(payload);
        try { localStorage.setItem(LOCAL_COMMUNITIES_KEY, JSON.stringify(dynamicCommunities)); } catch (_) {}
      }

      e.target.reset();
      document.getElementById("modal-new-community")?.classList.add("hidden");
      try {
    const rawCfg = localStorage.getItem(LOCAL_APP_CONFIG_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      appConfigAdmin = {
        public_submissions_enabled: parsed.public_submissions_enabled !== false,
        submissions_by_community: Object.assign({}, parsed.submissions_by_community || {}),
        tabs_enabled: Object.assign(
          { rede: true, atlas: true, planos: true, hexaclima: true, confirmacoes: true },
          parsed.tabs_enabled || {}
        )
      };
    }
  } catch (_) {}
  renderAppControlsTab();
  syncCommunitySelects();
      renderCommunitiesAdminList();
      loadAllKmlBoundaries();
      renderAll();
      showToast(`Comunidade "${nomeCurto}" cadastrada com sucesso!`, 4500);
    } catch (err) {
      errEl.textContent = err.message || "Erro ao cadastrar comunidade.";
      errEl.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Salvar Comunidade";
    }
  });

  // 2. MODAL IMPORTAR CSV DE OFICINAS PASSADAS (GEOCODIFICAÇÃO AUTOMÁTICA)
  document.getElementById("btn-open-csv-import")?.addEventListener("click", () => {
    try {
    const rawCfg = localStorage.getItem(LOCAL_APP_CONFIG_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      appConfigAdmin = {
        public_submissions_enabled: parsed.public_submissions_enabled !== false,
        submissions_by_community: Object.assign({}, parsed.submissions_by_community || {}),
        tabs_enabled: Object.assign(
          { rede: true, atlas: true, planos: true, hexaclima: true, confirmacoes: true },
          parsed.tabs_enabled || {}
        )
      };
    }
  } catch (_) {}
  renderAppControlsTab();
  syncCommunitySelects();
    document.getElementById("csv-form-status")?.classList.add("hidden");
    document.getElementById("modal-csv-import")?.classList.remove("hidden");
  });

  document.getElementById("csv-file-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { headers, rows } = parseCsvFlexible(text);
    if (!headers.length || !rows.length) {
      const errEl = document.getElementById("csv-form-status");
      errEl.textContent = "CSV vazio ou formato inválido.";
      errEl.classList.remove("hidden");
      return;
    }
    parsedCsvHeaders = headers;
    parsedCsvRows = rows;
    processedCsvPoints = [];
    populateCsvColumnSelectors(headers);
    document.getElementById("csv-mapping-box")?.classList.remove("hidden");
    document.getElementById("btn-csv-process")?.classList.remove("hidden");
    document.getElementById("btn-csv-commit")?.classList.add("hidden");
    document.getElementById("csv-progress-wrap")?.classList.add("hidden");
    document.getElementById("csv-preview-summary").textContent =
      `${rows.length} linha(s) detectada(s) em "${file.name}". Confira o mapeamento e clique em "Processar & Geocodificar".`;
    document.getElementById("csv-preview-tbody").innerHTML = "";
  });

  document.getElementById("btn-csv-process")?.addEventListener("click", processAndGeocodeCsvRows);
  document.getElementById("btn-csv-commit")?.addEventListener("click", commitProcessedCsvPoints);

  // 3. MODAL NOVO PONTO PADRONIZADO (FORMULÁRIO OBRIGATÓRIO)
  const ptCatSel = document.getElementById("pt-categoria");
  const ptAltGroup = document.getElementById("pt-altura-group");
  const ptAltSel = document.getElementById("pt-altura");

  document.getElementById("btn-open-new-point")?.addEventListener("click", () => {
    try {
    const rawCfg = localStorage.getItem(LOCAL_APP_CONFIG_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      appConfigAdmin = {
        public_submissions_enabled: parsed.public_submissions_enabled !== false,
        submissions_by_community: Object.assign({}, parsed.submissions_by_community || {}),
        tabs_enabled: Object.assign(
          { rede: true, atlas: true, planos: true, hexaclima: true, confirmacoes: true },
          parsed.tabs_enabled || {}
        )
      };
    }
  } catch (_) {}
  renderAppControlsTab();
  syncCommunitySelects();
    document.getElementById("pt-form-status")?.classList.add("hidden");
    if (adminMap) {
      const c = adminMap.getCenter();
      document.getElementById("pt-lat").value = c.lat.toFixed(6);
      document.getElementById("pt-lng").value = c.lng.toFixed(6);
    }
    document.getElementById("modal-new-point")?.classList.remove("hidden");
  });

  ptCatSel?.addEventListener("change", () => {
    const isFlood = ptCatSel.value === "Inundação" || ptCatSel.value === "Alagamento";
    ptAltGroup?.classList.toggle("hidden", !isFlood);
    if (ptAltSel) ptAltSel.required = isFlood;
    if (!isFlood && ptAltSel) ptAltSel.value = "";
  });

  document.getElementById("btn-pt-use-map-center")?.addEventListener("click", () => {
    if (!adminMap) return;
    const c = adminMap.getCenter();
    document.getElementById("pt-lat").value = c.lat.toFixed(6);
    document.getElementById("pt-lng").value = c.lng.toFixed(6);
    showToast("Coordenadas capturadas do centro do mapa!");
  });

  document.getElementById("btn-pt-geocode-addr")?.addEventListener("click", async () => {
    const addr = document.getElementById("pt-endereco").value.trim();
    const commId = document.getElementById("pt-comunidade").value;
    if (addr.length < 3) {
      showToast("Digite o endereço antes de geocodificar.");
      return;
    }
    showToast("Geocodificando endereço via Nominatim...", 2500);
    const hit = await geocodeSingleAddressNominatim(addr, commId);
    if (hit) {
      document.getElementById("pt-lat").value = hit.lat.toFixed(6);
      document.getElementById("pt-lng").value = hit.lng.toFixed(6);
      showToast("Endereço geocodificado dentro da cerca da comunidade!");
    } else {
      showToast("Não encontrado dentro da cerca. Posicione o mapa e use 'Usar centro do mapa'.", 4500);
    }
  });

  document.getElementById("form-new-point")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("pt-form-status");
    errEl?.classList.add("hidden");

    const commId = document.getElementById("pt-comunidade").value;
    const commObj = getAllCommunitiesMeta().find((c) => c.id === commId);
    const categoria = ptCatSel.value.trim();
    const altura = ptAltSel.value.trim();
    const endereco = document.getElementById("pt-endereco").value.trim();
    const descricao = document.getElementById("pt-descricao").value.trim();
    const lat = parseFloat(document.getElementById("pt-lat").value);
    const lng = parseFloat(document.getElementById("pt-lng").value);
    const statusCiclo = document.getElementById("pt-status").value;

    if (!commObj || !categoria || endereco.length < 3 || descricao.length < 5 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      errEl.textContent = "Todos os campos obrigatórios devem ser preenchidos corretamente.";
      errEl.classList.remove("hidden");
      return;
    }
    if ((categoria === "Inundação" || categoria === "Alagamento") && !altura) {
      errEl.textContent = "Selecione a altura máxima da água para Inundação/Alagamento.";
      errEl.classList.remove("hidden");
      return;
    }

    const submitBtn = document.getElementById("btn-submit-new-point");
    submitBtn.disabled = true;
    submitBtn.textContent = "Salvando...";

    try {
      let newId = "adm-" + Date.now();
      if (sessionMode === "cloud") {
        const res = await fetch(cloudConfig.url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "admin_create_point",
            admin_token: cloudConfig.token,
            comunidade: commObj.name,
            categoria,
            altura_agua: altura,
            endereco,
            descricao,
            latitude: lat,
            longitude: lng,
            status_ciclo: statusCiclo
          })
        });
        const data = await res.json();
        if (data.status !== "ok") throw new Error(data.message || "Falha ao gravar ponto.");
        newId = data.id || newId;
        await loadAllData();
      } else {
        allPoints.unshift(
          normalizePoint(
            {
              id: newId,
              data_hora: new Date().toISOString(),
              comunidade: commObj.name,
              categoria,
              altura_agua: altura,
              endereco,
              descricao,
              latitude: lat,
              longitude: lng,
              geo_status: "VALIDADO_ADMIN",
              status_ciclo: statusCiclo
            },
            commObj.id,
            0
          )
        );
      }

      e.target.reset();
      ptAltGroup?.classList.add("hidden");
      document.getElementById("modal-new-point")?.classList.add("hidden");
      renderAll();
      showToast(`Ponto "${endereco}" registrado com sucesso!`);
    } catch (err) {
      errEl.textContent = err.message || "Erro ao salvar ponto.";
      errEl.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Salvar Ponto";
    }
  });
}

function parseCsvFlexible(rawText) {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return { headers: [], rows: [] };
  const firstLine = clean.split(/\r?\n/)[0] || "";
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";

  const rows = [];
  let currentRow = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && next === "\n") i++;
      currentRow.push(field.trim());
      if (currentRow.some((c) => c !== "")) rows.push(currentRow);
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }
  currentRow.push(field.trim());
  if (currentRow.some((c) => c !== "")) rows.push(currentRow);

  const headers = rows.shift() || [];
  return { headers, rows };
}

function populateCsvColumnSelectors(headers) {
  const matchIdx = (patterns) => {
    for (let i = 0; i < headers.length; i++) {
      const h = headers[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (patterns.some((p) => h.includes(p))) return String(i);
    }
    return "";
  };

  const configs = [
    { id: "csv-col-addr", guess: matchIdx(["enderec", "rua", "local", "logradouro", "referenc"]) },
    { id: "csv-col-cat", guess: matchIdx(["categ", "tipo", "camada", "apontamento"]) },
    { id: "csv-col-desc", guess: matchIdx(["descric", "relato", "observa", "problema", "demanda", "impacto"]) },
    { id: "csv-col-altura", guess: matchIdx(["altura", "nivel", "risco", "grau"]) },
    { id: "csv-col-lat", guess: matchIdx(["latitude", "lat"]) },
    { id: "csv-col-lng", guess: matchIdx(["longitude", "lng", "lon"]) }
  ];

  configs.forEach(({ id, guess }) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = '<option value="">-- Não usar --</option>';
    headers.forEach((h, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = h || `Coluna ${i + 1}`;
      sel.appendChild(opt);
    });
    if (guess !== "") sel.value = guess;
  });
}

async function geocodeSingleAddressNominatim(rawAddress, commId) {
  const comm = getAllCommunitiesMeta().find((c) => c.id === commId);
  const bounds = getBoundsForCommunityAdmin(commId);
  const cityHint = comm ? `${comm.shortName}, ${comm.municipio || "Recife"}, PE, Brasil` : "Recife, PE, Brasil";
  const query = rawAddress.toLowerCase().includes("recife") || rawAddress.toLowerCase().includes("jaboatao") || rawAddress.toLowerCase().includes("jaboatão")
    ? `${rawAddress}, PE, Brasil`
    : `${rawAddress}, ${cityHint}`;

  const viewbox = `${bounds.minLng},${bounds.maxLat},${bounds.maxLng},${bounds.minLat}`;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=3&countrycodes=br&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${encodeURIComponent(query)}`;

  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const list = await res.json();
    if (Array.isArray(list)) {
      for (const hit of list) {
        const lat = parseFloat(hit.lat);
        const lng = parseFloat(hit.lon);
        if (isInsideBoundsAdmin(lat, lng, bounds)) {
          return { lat, lng };
        }
      }
    }
  } catch (_) {}
  return null;
}

async function processAndGeocodeCsvRows() {
  const commId = document.getElementById("csv-target-community").value;
  const comm = getAllCommunitiesMeta().find((c) => c.id === commId);
  const bounds = getBoundsForCommunityAdmin(commId);
  const colAddr = document.getElementById("csv-col-addr").value;
  const colCat = document.getElementById("csv-col-cat").value;
  const colDesc = document.getElementById("csv-col-desc").value;
  const colAltura = document.getElementById("csv-col-altura").value;
  const colLat = document.getElementById("csv-col-lat").value;
  const colLng = document.getElementById("csv-col-lng").value;
  const autoGeocode = document.getElementById("csv-auto-geocode").checked;

  const errEl = document.getElementById("csv-form-status");
  errEl?.classList.add("hidden");
  if (colAddr === "" && (colLat === "" || colLng === "")) {
    errEl.textContent = "Selecione pelo menos a coluna de Endereço (ou Latitude e Longitude).";
    errEl.classList.remove("hidden");
    return;
  }

  csvGeocodeCancelled = false;
  processedCsvPoints = [];
  const btnProcess = document.getElementById("btn-csv-process");
  const btnCommit = document.getElementById("btn-csv-commit");
  const progWrap = document.getElementById("csv-progress-wrap");
  const progBar = document.getElementById("csv-progress-bar");
  const progLabel = document.getElementById("csv-progress-label");
  const progPct = document.getElementById("csv-progress-pct");
  const tbody = document.getElementById("csv-preview-tbody");

  btnProcess.disabled = true;
  btnCommit.classList.add("hidden");
  progWrap.classList.remove("hidden");
  tbody.innerHTML = "";

  let validCount = 0;
  let manualCount = 0;

  for (let i = 0; i < parsedCsvRows.length; i++) {
    if (csvGeocodeCancelled) break;
    const row = parsedCsvRows[i];
    const addr = colAddr !== "" ? String(row[Number(colAddr)] || "").trim() : "";
    const cat = colCat !== "" ? String(row[Number(colCat)] || "").trim() : "Problemas/Riscos";
    const desc = colDesc !== "" ? String(row[Number(colDesc)] || "").trim() : addr;
    const altura = colAltura !== "" ? String(row[Number(colAltura)] || "").trim() : "";

    let lat = colLat !== "" ? parseFloat(String(row[Number(colLat)] || "").replace(",", ".")) : NaN;
    let lng = colLng !== "" ? parseFloat(String(row[Number(colLng)] || "").replace(",", ".")) : NaN;
    let geoStatus = "REVISAO_MANUAL";

    if (isInsideBoundsAdmin(lat, lng, bounds)) {
      geoStatus = "VALIDADO_AUTO";
    } else {
      lat = NaN;
      lng = NaN;
      if (autoGeocode && addr.length >= 3) {
        progLabel.textContent = `Geocodificando ${i + 1}/${parsedCsvRows.length}: ${addr.slice(0, 42)}...`;
        const hit = await geocodeSingleAddressNominatim(addr, commId);
        if (hit) {
          lat = hit.lat;
          lng = hit.lng;
          geoStatus = "VALIDADO_AUTO";
        }
        // Intervalo respeitoso Nominatim (1.05s)
        await new Promise((r) => setTimeout(r, 1050));
      }
    }

    if (Number.isFinite(lat) && Number.isFinite(lng)) validCount++;
    else manualCount++;

    processedCsvPoints.push({
      id: `csv-${commId}-${Date.now().toString(36)}-${i + 1}`,
      data_hora: new Date().toISOString(),
      comunidade: comm ? comm.name : commId,
      categoria: cat || "Problemas/Riscos",
      altura_agua: altura,
      endereco: addr || "Endereço da oficina",
      descricao: desc || addr || "Importado de oficina passada",
      latitude: Number.isFinite(lat) ? lat : "",
      longitude: Number.isFinite(lng) ? lng : "",
      geo_status: geoStatus,
      status_ciclo: "Registrado"
    });

    const pct = Math.round(((i + 1) / parsedCsvRows.length) * 100);
    progBar.style.width = `${pct}%`;
    progPct.textContent = `${pct}%`;

    if (i < 40) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${i + 1}</td><td>${escapeHtml(addr || "—")}</td><td>${escapeHtml(cat || "Registro")}</td><td><span class="geo-tag ${Number.isFinite(lat) ? "geo-ok" : "geo-manual"}">${Number.isFinite(lat) ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : "Revisão Manual"}</span></td>`;
      tbody.appendChild(tr);
    }
  }

  btnProcess.disabled = false;
  progLabel.textContent = `Concluído: ${validCount} validados na cerca • ${manualCount} em revisão manual.`;
  document.getElementById("csv-preview-summary").textContent =
    `Pronto para gravar ${processedCsvPoints.length} registro(s): ${validCount} georreferenciados + ${manualCount} para curadoria GPS.`;
  if (processedCsvPoints.length > 0) {
    btnCommit.classList.remove("hidden");
  }
}

async function commitProcessedCsvPoints() {
  if (!processedCsvPoints.length) return;
  const btn = document.getElementById("btn-csv-commit");
  btn.disabled = true;
  btn.textContent = "Gravando...";

  try {
    if (sessionMode === "cloud") {
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "admin_bulk_import",
          admin_token: cloudConfig.token,
          points: processedCsvPoints
        })
      });
      const data = await res.json();
      if (data.status !== "ok") throw new Error(data.message || "Falha ao importar lote.");
      await loadAllData();
      showToast(`CSV importado na planilha: ${data.inserted} novos pontos gravados!`, 5000);
    } else {
      const commId = document.getElementById("csv-target-community").value;
      processedCsvPoints.forEach((pt, i) => {
        allPoints.unshift(normalizePoint(pt, commId, i));
      });
      showToast(`${processedCsvPoints.length} pontos adicionados à sessão local (exporte CSV/GeoJSON ou conecte à nuvem).`, 4500);
    }

    document.getElementById("modal-csv-import")?.classList.add("hidden");
    renderAll();
  } catch (err) {
    const errEl = document.getElementById("csv-form-status");
    errEl.textContent = err.message || "Erro ao salvar lote.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Salvar Lote na Base";
  }
}


// ============================================================================
// NAVEGAÇÃO LATERAL POR ZONAS DEDICADAS + GERENCIADOR DO ATLAS INTERATIVO
// ============================================================================
function initSidebarNavigation() {
  const buttons = document.querySelectorAll(".side-nav-btn[data-section]");
  const views = document.querySelectorAll(".admin-view");

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.section;
      buttons.forEach((b) => b.classList.toggle("active", b === btn));
      views.forEach((v) => {
        const isTarget = v.id === targetId;
        v.classList.toggle("active", isTarget);
        v.classList.toggle("hidden", !isTarget);
      });

      if (targetId === "view-ocorrencias" && adminMap) {
        setTimeout(() => adminMap.invalidateSize(), 120);
      }
      if (targetId === "view-atlas") {
        ensureAtlasPreviewMap();
        renderAtlasLayersAdminList();
      }
      if (targetId === "view-controles") {
        renderAppControlsTab();
      }
      if (targetId === "view-popup") {
        syncPopupEditorFromConfig();
      }
      if (targetId === "view-contato") {
        if (sessionMode === "cloud") {
          loadAllData().then(() => renderContactsTab());
        } else {
          try {
            contactsList = JSON.parse(localStorage.getItem(LOCAL_CONTACTS_KEY) || "[]");
          } catch (_) {}
          renderContactsTab();
        }
      }
      if (targetId === "view-equipe" && sessionMode === "cloud") {
        loadAllData().then(() => renderAll());
      }
    });
  });
}

function parseKmlStringToGeoJsonAdmin(kmlText) {
  const xml = new DOMParser().parseFromString(kmlText, "text/xml");
  const features = [];
  const placemarks = xml.getElementsByTagName("Placemark");
  const readCoords = (node) => {
    const cNode = node.getElementsByTagName("coordinates")[0];
    if (!cNode) return [];
    return cNode.textContent
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const p = pair.split(",").map(Number);
        return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
      })
      .filter(Boolean);
  };

  for (let i = 0; i < placemarks.length; i++) {
    const pm = placemarks[i];
    const nameEl = pm.getElementsByTagName("name")[0];
    const props = { name: nameEl ? nameEl.textContent.trim() : `Feição ${i + 1}` };
    const polys = pm.getElementsByTagName("Polygon");
    for (let j = 0; j < polys.length; j++) {
      const outer = polys[j].getElementsByTagName("outerBoundaryIs")[0];
      const coords = outer ? readCoords(outer) : [];
      if (coords.length >= 3) {
        features.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [coords] } });
      }
    }
    const lines = pm.getElementsByTagName("LineString");
    for (let j = 0; j < lines.length; j++) {
      const coords = readCoords(lines[j]);
      if (coords.length >= 2) {
        features.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords } });
      }
    }
    const pts = pm.getElementsByTagName("Point");
    for (let j = 0; j < pts.length; j++) {
      const coords = readCoords(pts[j]);
      if (coords.length >= 1) {
        features.push({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: coords[0] } });
      }
    }
  }
  return { type: "FeatureCollection", features };
}

function ensureAtlasPreviewMap() {
  const el = document.getElementById("atlas-preview-map");
  if (!el) return;
  if (!atlasPreviewMap) {
    atlasPreviewMap = L.map("atlas-preview-map", {
      center: [-8.1178, -34.9675],
      zoom: 14,
      zoomControl: true
    });
    const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19 });
    const roads = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, opacity: 0.9 });
    L.layerGroup([sat, roads]).addTo(atlasPreviewMap);
    atlasPreviewGroup = L.layerGroup().addTo(atlasPreviewMap);
    // Carrega o contorno base de Dois Carneiros como referência no preview do Atlas
    fetch("./data/dois-carneiros.kml")
      .then((r) => (r.ok ? r.text() : ""))
      .then((txt) => {
        if (!txt) return;
        const gj = parseKmlStringToGeoJsonAdmin(txt);
        L.geoJSON(gj, { style: { color: "#ef4444", weight: 2.5, fill: false }, interactive: false }).addTo(atlasPreviewMap);
      })
      .catch(() => {});
  }
  setTimeout(() => {
    atlasPreviewMap?.invalidateSize();
    renderAtlasPreviewLayers();
  }, 150);
}

async function renderAtlasPreviewLayers() {
  if (!atlasPreviewMap || !atlasPreviewGroup) return;
  atlasPreviewGroup.clearLayers();

  for (const layer of atlasLayersList) {
    if (String(layer.ativo || "SIM").toUpperCase() !== "SIM") continue;
    try {
      const isRaster = String(layer.layer_type || "vector").toLowerCase() === "raster";
      if (isRaster) {
        const imgUrl = layer.raster_url || layer.raster_base64 || "";
        const bounds = layer.bounds_json ? JSON.parse(layer.bounds_json) : null;
        if (imgUrl && Array.isArray(bounds) && bounds.length === 2) {
          const op = Math.min(1, Math.max(0.1, Number(layer.opacidade) || 0.75));
          L.imageOverlay(imgUrl, bounds, { opacity: op }).addTo(atlasPreviewGroup);
        }
        continue;
      }

      let gj = null;
      if (layer.geojson_inline) {
        gj = JSON.parse(layer.geojson_inline);
      } else if (layer.kml_url) {
        const res = await fetch(layer.kml_url);
        if (res.ok) {
          const txt = await res.text();
          gj = txt.trim().startsWith("{") ? JSON.parse(txt) : parseKmlStringToGeoJsonAdmin(txt);
        }
      }
      if (!gj) continue;
      const color = layer.cor || "#e67e22";
      const fillOpacity = Math.min(0.9, Math.max(0.1, Number(layer.opacidade) || 0.35));
      L.geoJSON(gj, {
        style: { color, weight: 2.5, fillColor: color, fillOpacity },
        pointToLayer: (_, latlng) => L.circleMarker(latlng, { radius: 6, fillColor: color, color: "#fff", weight: 1.5, fillOpacity: 0.9 })
      })
        .bindPopup(`<strong>${escapeHtml(layer.nome)}</strong><br/>${escapeHtml(layer.grupo || "")}`)
        .addTo(atlasPreviewGroup);
    } catch (_) {}
  }
}

function syncAtlasCommunityOptions() {
  const sel = document.getElementById("atlas-comm");
  if (!sel) return;
  const all = getAllCommunitiesMeta();
  const atlasComms = all.filter((c) => c.secao === "atlas" || c.id === "dois-carneiros");
  const list = atlasComms.length ? atlasComms : all;
  const prev = sel.value || "dois-carneiros";
  sel.innerHTML = list.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
  if (list.some((c) => c.id === prev)) sel.value = prev;
}

function renderAtlasLayersAdminList() {
  syncAtlasCommunityOptions();
  const countBadge = document.getElementById("nav-atlas-count");
  const countLabel = document.getElementById("atlas-layers-count-label");
  const ul = document.getElementById("atlas-layers-list");
  if (countBadge) countBadge.textContent = String(atlasLayersList.length);
  if (countLabel) countLabel.textContent = `${atlasLayersList.length} camada(s) temática(s) cadastrada(s)`;
  if (!ul) return;

  if (!atlasLayersList.length) {
    ul.innerHTML =
      "<li>Nenhuma camada temática adicional cadastrada ainda. Use o formulário ao lado para adicionar o primeiro layer do Atlas Interativo!</li>";
    renderAtlasPreviewLayers();
    return;
  }

  ul.innerHTML = atlasLayersList
    .map((layer) => {
      const isAtivo = String(layer.ativo || "SIM").toUpperCase() === "SIM";
      const isRaster = String(layer.layer_type || "vector").toLowerCase() === "raster";
      const srcTag = isRaster ? "RASTER Classificado" : (layer.kml_url ? "Link KML/GeoJSON" : "Vetor embutido");
      return `
        <li class="priority-item">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <span class="atlas-layer-swatch" style="background:${isRaster ? "linear-gradient(135deg,#16a34a,#facc15,#dc2626)" : escapeHtml(layer.cor || "#e67e22")}"></span>
            <div style="min-width:0;">
              <strong>${escapeHtml(layer.nome)}</strong>
              <span style="display:block;font-size:0.71rem;color:#94a3b8;">
                ${escapeHtml(layer.grupo || "Temático")} • ${escapeHtml(layer.comunidade_id)} • ${srcTag}
              </span>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0;">
            <button type="button" class="btn btn-sm ${isAtivo ? "btn-outline" : "btn-primary"} btn-atlas-toggle" data-id="${escapeHtml(layer.id)}" data-next="${isAtivo ? "NAO" : "SIM"}">
              ${isAtivo ? "Ocultar" : "Ativar"}
            </button>
            <button type="button" class="btn btn-sm btn-ghost btn-atlas-delete" data-id="${escapeHtml(layer.id)}" title="Excluir camada">
              &times;
            </button>
          </div>
        </li>
      `;
    })
    .join("");

  ul.querySelectorAll(".btn-atlas-toggle").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const ativo = btn.dataset.next;
      if (sessionMode === "cloud") {
        try {
          const res = await fetch(cloudConfig.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "admin_toggle_atlas_layer", admin_token: cloudConfig.token, id, ativo })
          });
          const data = await res.json();
          if (data.status !== "ok") throw new Error(data.message || "Erro ao atualizar camada.");
          atlasLayersList = data.atlas_layers || atlasLayersList;
        } catch (err) {
          showToast("Erro: " + err.message, 5000);
          return;
        }
      } else {
        const item = atlasLayersList.find((x) => x.id === id);
        if (item) item.ativo = ativo;
        try { localStorage.setItem(LOCAL_ATLAS_LAYERS_KEY, JSON.stringify(atlasLayersList)); } catch (_) {}
      }
      renderAtlasLayersAdminList();
      showToast(`Camada ${ativo === "SIM" ? "ativada no Atlas" : "ocultada"}!`);
    });
  });

  ul.querySelectorAll(".btn-atlas-delete").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (sessionMode === "cloud") {
        try {
          const res = await fetch(cloudConfig.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "admin_delete_atlas_layer", admin_token: cloudConfig.token, id })
          });
          const data = await res.json();
          if (data.status !== "ok") throw new Error(data.message || "Erro ao remover camada.");
          atlasLayersList = data.atlas_layers || atlasLayersList;
        } catch (err) {
          showToast("Erro: " + err.message, 5000);
          return;
        }
      } else {
        atlasLayersList = atlasLayersList.filter((x) => x.id !== id);
        try { localStorage.setItem(LOCAL_ATLAS_LAYERS_KEY, JSON.stringify(atlasLayersList)); } catch (_) {}
      }
      renderAtlasLayersAdminList();
      showToast("Camada removida do Atlas.");
    });
  });

  renderAtlasPreviewLayers();
}

function initAtlasManager() {
  const opRange = document.getElementById("atlas-opacidade");
  const opVal = document.getElementById("atlas-op-val");
  opRange?.addEventListener("input", () => {
    if (opVal) opVal.textContent = `${opRange.value}%`;
  });

  // Alternância Vetor vs Raster Classificado
  const vectorFields = document.getElementById("atlas-vector-fields");
  const rasterFields = document.getElementById("atlas-raster-fields");
  document.querySelectorAll(".atlas-mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeAtlasInputMode = tab.dataset.atlasType === "raster" ? "raster" : "vector";
      document.querySelectorAll(".atlas-mode-tab").forEach((t) => t.classList.toggle("active", t === tab));
      vectorFields?.classList.toggle("hidden", activeAtlasInputMode !== "vector");
      rasterFields?.classList.toggle("hidden", activeAtlasInputMode !== "raster");
    });
  });

  // --- MODO VETORIAL ---
  const fileInput = document.getElementById("atlas-file-input");
  const fileStatus = document.getElementById("atlas-file-status");
  fileInput?.addEventListener("change", async (e) => {
    pendingAtlasGeoJsonText = "";
    const file = e.target.files?.[0];
    if (!file) {
      if (fileStatus) fileStatus.textContent = "";
      return;
    }
    try {
      const raw = await file.text();
      const gj = file.name.toLowerCase().endsWith(".kml")
        ? parseKmlStringToGeoJsonAdmin(raw)
        : JSON.parse(raw);
      const compact = JSON.stringify(gj);
      if (compact.length > 46000) {
        if (fileStatus) {
          fileStatus.textContent = `Arquivo convertido tem ${(compact.length / 1024).toFixed(1)} KB (limite direto na célula: 45 KB). Hospede e cole o link HTTPS abaixo.`;
        }
        return;
      }
      pendingAtlasGeoJsonText = compact;
      if (fileStatus) {
        fileStatus.textContent = `Pronto: "${file.name}" (${gj.features?.length || 1} feições • ${(compact.length / 1024).toFixed(1)} KB).`;
      }
      const nomeInput = document.getElementById("atlas-nome");
      if (nomeInput && !nomeInput.value.trim()) {
        nomeInput.value = file.name.replace(/\.(kml|geojson|json)$/i, "").replace(/[_-]+/g, " ");
      }
    } catch (_) {
      if (fileStatus) fileStatus.textContent = "Erro ao ler arquivo KML/GeoJSON.";
    }
  });

  // --- MODO RASTER (GeoTIFF / PNG / JPG) + CLASSIFICADOR ESTILO QGIS ---
  const rasterFileEl = document.getElementById("atlas-raster-file");
  const rasterStatusEl = document.getElementById("atlas-raster-status");
  const rasterBox = document.getElementById("raster-classifier-box");
  const rasterStatsPill = document.getElementById("raster-stats-pill");
  const rasterOpEl = document.getElementById("raster-opacity");
  const rasterOpVal = document.getElementById("raster-op-val");

  const getBoundsFromInputs = () => {
    const s = parseFloat(document.getElementById("raster-south")?.value);
    const n = parseFloat(document.getElementById("raster-north")?.value);
    const w = parseFloat(document.getElementById("raster-west")?.value);
    const e = parseFloat(document.getElementById("raster-east")?.value);
    if ([s, n, w, e].every(Number.isFinite)) return [[s, w], [n, e]];
    return currentParsedRaster?.bounds || [[-8.145, -34.995], [-8.095, -34.94]];
  };

  const setBoundsInputs = (bounds) => {
    if (!Array.isArray(bounds) || bounds.length !== 2) return;
    document.getElementById("raster-south").value = Number(bounds[0][0]).toFixed(6);
    document.getElementById("raster-west").value = Number(bounds[0][1]).toFixed(6);
    document.getElementById("raster-north").value = Number(bounds[1][0]).toFixed(6);
    document.getElementById("raster-east").value = Number(bounds[1][1]).toFixed(6);
  };

  const renderClassesEditorUI = () => {
    const wrap = document.getElementById("raster-classes-editor");
    if (!wrap) return;
    const method = document.getElementById("raster-class-method")?.value || "equal";
    if (method === "original_rgb") {
      wrap.innerHTML = '<div class="panel-hint">Modo Cores Originais (RGB): preserva as cores nativas da imagem raster.</div>';
      return;
    }
    wrap.innerHTML = currentRasterClasses
      .map(
        (cls, idx) => `
          <div class="raster-class-row" data-cls-idx="${idx}">
            <input type="color" class="rc-color" value="${escapeHtml(cls.color)}" title="Cor da classe ${idx + 1}" />
            <input type="number" step="any" class="rc-max" value="${escapeHtml(cls.max)}" title="Valor máximo (quebra superior)" />
            <input type="text" class="rc-label" value="${escapeHtml(cls.label)}" placeholder="Rótulo da legenda" maxlength="80" />
          </div>
        `
      )
      .join("");

    wrap.querySelectorAll(".raster-class-row").forEach((row) => {
      const idx = Number(row.dataset.clsIdx);
      row.querySelector(".rc-color")?.addEventListener("change", (ev) => {
        currentRasterClasses[idx].color = ev.target.value;
        applyRasterPreviewOverlay();
      });
      row.querySelector(".rc-max")?.addEventListener("change", (ev) => {
        const val = parseFloat(ev.target.value);
        if (Number.isFinite(val)) {
          currentRasterClasses[idx].max = val;
          if (currentRasterClasses[idx + 1]) currentRasterClasses[idx + 1].min = val;
          document.getElementById("raster-class-method").value = "manual";
          applyRasterPreviewOverlay();
        }
      });
      row.querySelector(".rc-label")?.addEventListener("input", (ev) => {
        currentRasterClasses[idx].label = ev.target.value;
      });
    });
  };

  const applyRasterPreviewOverlay = () => {
    if (!currentParsedRaster || !window.RasterEngine) return;
    const method = document.getElementById("raster-class-method")?.value || "equal";
    const op = (Number(rasterOpEl?.value) || 75) / 100;
    currentRasterDataUrl = window.RasterEngine.renderRasterToDataUrl(
      currentParsedRaster,
      currentRasterClasses,
      method
    );

    ensureAtlasPreviewMap();
    const bounds = getBoundsFromInputs();
    if (draftRasterPreviewOverlay && atlasPreviewMap?.hasLayer(draftRasterPreviewOverlay)) {
      atlasPreviewMap.removeLayer(draftRasterPreviewOverlay);
    }
    if (atlasPreviewMap && bounds) {
      draftRasterPreviewOverlay = L.imageOverlay(currentRasterDataUrl, bounds, { opacity: op }).addTo(atlasPreviewMap);
      atlasPreviewMap.fitBounds(bounds, { padding: [20, 20], maxZoom: 16 });
    }
  };

  const recalculateRasterClassesAndPreview = () => {
    if (!currentParsedRaster || !window.RasterEngine) return;
    const method = document.getElementById("raster-class-method")?.value || "equal";
    const numClasses = Number(document.getElementById("raster-num-classes")?.value) || 5;
    const paletteId = document.getElementById("raster-palette")?.value || "risco";
    const invert = Boolean(document.getElementById("raster-invert-palette")?.checked);

    if (method !== "manual") {
      currentRasterClasses = window.RasterEngine.buildClasses(currentParsedRaster, {
        method,
        numClasses,
        paletteId,
        invert
      });
    }
    renderClassesEditorUI();
    applyRasterPreviewOverlay();
  };

  rasterOpEl?.addEventListener("input", () => {
    if (rasterOpVal) rasterOpVal.textContent = `${rasterOpEl.value}%`;
    if (draftRasterPreviewOverlay) {
      draftRasterPreviewOverlay.setOpacity((Number(rasterOpEl.value) || 75) / 100);
    }
  });

  ["raster-class-method", "raster-num-classes", "raster-palette", "raster-invert-palette"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", recalculateRasterClassesAndPreview);
  });
  document.getElementById("btn-raster-reclassify")?.addEventListener("click", recalculateRasterClassesAndPreview);

  document.getElementById("btn-raster-use-preview-bounds")?.addEventListener("click", () => {
    if (!atlasPreviewMap) return;
    const b = atlasPreviewMap.getBounds();
    setBoundsInputs([
      [b.getSouth(), b.getWest()],
      [b.getNorth(), b.getEast()]
    ]);
    applyRasterPreviewOverlay();
    showToast("Extensão do raster ajustada à área visível do mapa!");
  });

  rasterFileEl?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.RasterEngine) return;
    if (rasterStatusEl) rasterStatusEl.textContent = "Lendo pixels e projeção do raster...";

    try {
      const lower = file.name.toLowerCase();
      const commId = document.getElementById("atlas-comm")?.value || "dois-carneiros";
      const b = getBoundsForCommunityAdmin(commId);
      const fallbackBounds = [[b.minLat, b.minLng], [b.maxLat, b.maxLng]];

      currentParsedRaster =
        lower.endsWith(".tif") || lower.endsWith(".tiff")
          ? await window.RasterEngine.parseGeoTiffFile(file)
          : await window.RasterEngine.parseImageRasterFile(file, fallbackBounds);

      if (!currentParsedRaster.bounds) {
        currentParsedRaster.bounds = fallbackBounds;
      }
      setBoundsInputs(currentParsedRaster.bounds);

      if (rasterStatsPill) {
        rasterStatsPill.textContent =
          `Min: ${window.RasterEngine.formatNum(currentParsedRaster.min)} • ` +
          `Max: ${window.RasterEngine.formatNum(currentParsedRaster.max)} • ` +
          `${currentParsedRaster.origWidth}×${currentParsedRaster.origHeight}px • ${currentParsedRaster.crs}`;
      }
      if (rasterStatusEl) {
        rasterStatusEl.textContent = `Raster "${file.name}" carregado! Ajuste a classificação abaixo e veja na prévia ao lado.`;
      }
      const nomeInput = document.getElementById("atlas-nome");
      if (nomeInput && !nomeInput.value.trim()) {
        nomeInput.value = file.name.replace(/\.(tif|tiff|png|jpg|jpeg|webp)$/i, "").replace(/[_-]+/g, " ");
      }
      rasterBox?.classList.remove("hidden");
      recalculateRasterClassesAndPreview();
    } catch (err) {
      if (rasterStatusEl) rasterStatusEl.textContent = "Erro ao ler raster: " + (err.message || err);
    }
  });

  // --- SUBMISSÃO DO LAYER (VETORIAL OU RASTER CLASSIFICADO) ---
  document.getElementById("form-atlas-layer")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("atlas-form-error");
    errEl?.classList.add("hidden");

    const comunidade_id = document.getElementById("atlas-comm").value || "dois-carneiros";
    const grupo = document.getElementById("atlas-grupo").value;
    const nome = document.getElementById("atlas-nome").value.trim();
    const descricao = document.getElementById("atlas-desc").value.trim();

    if (nome.length < 2) {
      errEl.textContent = "Informe o nome da camada temática.";
      errEl.classList.remove("hidden");
      return;
    }

    const submitBtn = document.getElementById("btn-submit-atlas-layer");
    submitBtn.disabled = true;
    submitBtn.textContent = activeAtlasInputMode === "raster" ? "Enviando Raster..." : "Publicando...";

    let payload;
    if (activeAtlasInputMode === "raster") {
      if (!currentParsedRaster || !currentRasterDataUrl) {
        errEl.textContent = "Selecione um arquivo Raster (.tif/.tiff/.png/.jpg) para classificar e publicar.";
        errEl.classList.remove("hidden");
        submitBtn.disabled = false;
        submitBtn.textContent = "Publicar Layer no Atlas Interativo";
        return;
      }
      const method = document.getElementById("raster-class-method")?.value || "equal";
      const opacidade = (Number(rasterOpEl?.value) || 75) / 100;
      const bounds = getBoundsFromInputs();
      const legendMeta = {
        method,
        palette: document.getElementById("raster-palette")?.value || "risco",
        min: currentParsedRaster.min,
        max: currentParsedRaster.max,
        classes: method === "original_rgb" ? [] : currentRasterClasses
      };

      payload = {
        id: "atlas-r-" + Date.now().toString(36),
        comunidade_id,
        nome,
        grupo,
        cor: currentRasterClasses[Math.floor(currentRasterClasses.length / 2)]?.color || "#e67e22",
        opacidade,
        kml_url: "",
        geojson_inline: "",
        descricao,
        ativo: "SIM",
        layer_type: "raster",
        raster_base64: currentRasterDataUrl,
        raster_url: sessionMode === "local" ? currentRasterDataUrl : "",
        bounds_json: JSON.stringify(bounds),
        legend_json: JSON.stringify(legendMeta)
      };
    } else {
      const cor = document.getElementById("atlas-cor").value || "#e67e22";
      const opacidade = (Number(document.getElementById("atlas-opacidade").value) || 35) / 100;
      const kml_url = document.getElementById("atlas-kml-url").value.trim();
      if (!kml_url && !pendingAtlasGeoJsonText) {
        errEl.textContent = "Envie um arquivo .kml/.geojson ou informe um link HTTPS.";
        errEl.classList.remove("hidden");
        submitBtn.disabled = false;
        submitBtn.textContent = "Publicar Layer no Atlas Interativo";
        return;
      }
      payload = {
        id: "atlas-" + Date.now().toString(36),
        comunidade_id,
        nome,
        grupo,
        cor,
        opacidade,
        kml_url,
        geojson_inline: pendingAtlasGeoJsonText,
        descricao,
        ativo: "SIM",
        layer_type: "vector",
        raster_url: "",
        bounds_json: "",
        legend_json: ""
      };
    }

    try {
      if (sessionMode === "cloud") {
        const res = await fetch(cloudConfig.url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(Object.assign({ action: "admin_save_atlas_layer", admin_token: cloudConfig.token }, payload))
        });
        const data = await res.json();
        if (data.status !== "ok") {
          throw new Error(data.message || "Atualize o Code.gs para v6.2.0 para publicar rasters no Atlas.");
        }
        atlasLayersList = data.atlas_layers || atlasLayersList;
      } else {
        const localCopy = Object.assign({}, payload);
        if (localCopy.layer_type === "raster") {
          localCopy.raster_url = localCopy.raster_base64;
        }
        atlasLayersList.unshift(localCopy);
        try { localStorage.setItem(LOCAL_ATLAS_LAYERS_KEY, JSON.stringify(atlasLayersList)); } catch (_) {}
      }

      e.target.reset();
      pendingAtlasGeoJsonText = "";
      currentParsedRaster = null;
      currentRasterClasses = [];
      currentRasterDataUrl = "";
      if (draftRasterPreviewOverlay && atlasPreviewMap?.hasLayer(draftRasterPreviewOverlay)) {
        atlasPreviewMap.removeLayer(draftRasterPreviewOverlay);
        draftRasterPreviewOverlay = null;
      }
      rasterBox?.classList.add("hidden");
      if (fileStatus) fileStatus.textContent = "";
      if (rasterStatusEl) rasterStatusEl.textContent = "GeoTIFF em WGS84 ou SIRGAS 2000 / UTM 25S (QGIS) tem coordenadas lidas automaticamente!";
      if (opVal) opVal.textContent = "35%";
      if (rasterOpVal) rasterOpVal.textContent = "75%";
      renderAtlasLayersAdminList();
      showToast(`Layer "${nome}" publicado no Atlas Interativo!`, 4500);
    } catch (err) {
      errEl.textContent = err.message || "Erro ao publicar layer.";
      errEl.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Publicar Layer no Atlas Interativo";
    }
  });
}


// ============================================================================
// ABA DEDICADA: CONTROLES DO APP (GERAL, POR COMUNIDADE/PROJETO E POR ABA)
// ============================================================================
const APP_TABS_META = [
  { key: "rede", title: "Aba Rede de Comunidades", desc: "Botão com morfing das comunidades na barra inferior." },
  { key: "atlas", title: "Aba Atlas Interativo Dois Carneiros", desc: "Botão de acesso direto ao Atlas Interativo na barra inferior." },
  { key: "pmrr", title: "Aba PMRR (Jaboatão e Olinda)", desc: "Botão PMRR com setores de risco e mapas temáticos na barra inferior." },
  { key: "planos", title: "Aba Planos de Ação Comunitário", desc: "Aba de Planos de Ação na barra inferior." },
  { key: "hexaclima", title: "Botão HexaClima", desc: "Atalho de monitoramento HexaClima no card flutuante e menu completo." },
  { key: "confirmacoes", title: "Validação Comunitária (\"Eu confirmo\")", desc: "Botão de confirmação nos popups dos pontos no mapa." }
];

function renderAppControlsTab() {
  const masterChk = document.getElementById("toggle-public-submissions");
  const masterLbl = document.getElementById("public-submissions-state-label");
  const masterCard = document.getElementById("master-submission-card");
  const quickStatus = document.getElementById("quick-coleta-status");

  const globalOn = appConfigAdmin.public_submissions_enabled !== false;
  if (masterChk) masterChk.checked = globalOn;
  if (masterCard) masterCard.classList.toggle("is-off", !globalOn);
  if (masterLbl) {
    masterLbl.textContent = globalOn
      ? "ATIVADA — o botão laranja '+' aparece nas comunidades habilitadas abaixo."
      : "DESATIVADA — o botão '+' e o Registrar estão ocultos em TODO o aplicativo.";
  }

  const comms = getAllCommunitiesMeta();
  const disabledCommsCount = comms.filter((c) => appConfigAdmin.submissions_by_community[c.id] === false).length;
  if (quickStatus) {
    quickStatus.textContent = !globalOn
      ? "Coleta Pública: Desativada (Geral)"
      : disabledCommsCount > 0
        ? `Coleta Pública: Parcial (${comms.length - disabledCommsCount}/${comms.length})`
        : "Coleta Pública: Ativada";
  }

  // Lista por Comunidade / Projeto
  const commListEl = document.getElementById("controls-communities-list");
  if (commListEl) {
    commListEl.innerHTML = comms
      .map((c) => {
        const enabled = appConfigAdmin.submissions_by_community[c.id] !== false;
        const effectiveOn = globalOn && enabled;
        const kindLabel = c.secao === "atlas" ? "Atlas Interativo" : "Rede de Comunidades";
        return `
          <label class="control-switch-row ${effectiveOn ? "" : "is-off"}">
            <div>
              <strong>${escapeHtml(c.name)}</strong>
              <small>${kindLabel} • ${
                !globalOn
                  ? "Bloqueado pela chave mestra global"
                  : enabled
                    ? "Público pode adicionar pontos nesta comunidade"
                    : "Somente visualização (botão '+' oculto aqui)"
              }</small>
            </div>
            <span class="switch-wrap">
              <input type="checkbox" class="ctrl-comm-toggle" data-comm-id="${escapeHtml(c.id)}" ${enabled ? "checked" : ""} />
              <span class="switch-slider"></span>
            </span>
          </label>
        `;
      })
      .join("");

    commListEl.querySelectorAll(".ctrl-comm-toggle").forEach((chk) => {
      chk.addEventListener("change", () => {
        const cid = chk.dataset.commId;
        appConfigAdmin.submissions_by_community[cid] = Boolean(chk.checked);
        renderAppControlsTab();
        persistAppConfigAdmin();
      });
    });
  }

  // Lista por Aba / Módulo
  const tabsListEl = document.getElementById("controls-tabs-list");
  if (tabsListEl) {
    tabsListEl.innerHTML = APP_TABS_META.map((t) => {
      const enabled = appConfigAdmin.tabs_enabled[t.key] !== false;
      return `
        <label class="control-switch-row ${enabled ? "" : "is-off"}">
          <div>
            <strong>${escapeHtml(t.title)}</strong>
            <small>${escapeHtml(t.desc)} • <b>${enabled ? "Visível" : "Oculta"}</b></small>
          </div>
          <span class="switch-wrap">
            <input type="checkbox" class="ctrl-tab-toggle" data-tab-key="${escapeHtml(t.key)}" ${enabled ? "checked" : ""} />
            <span class="switch-slider"></span>
          </span>
        </label>
      `;
    }).join("");

    tabsListEl.querySelectorAll(".ctrl-tab-toggle").forEach((chk) => {
      chk.addEventListener("change", () => {
        const k = chk.dataset.tabKey;
        appConfigAdmin.tabs_enabled[k] = Boolean(chk.checked);
        renderAppControlsTab();
        persistAppConfigAdmin();
      });
    });
  }
}

async function persistAppConfigAdmin() {
  if (sessionMode === "cloud") {
    try {
      const res = await fetch(cloudConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "admin_set_config",
          admin_token: cloudConfig.token,
          config: appConfigAdmin
        })
      });
      const data = await res.json();
      if (data.status !== "ok") {
        throw new Error(data.message || "Atualize o Code.gs para v6.4.0 para salvar controles por comunidade/aba.");
      }
      if (data.config) appConfigAdmin = data.config;
      renderAppControlsTab();
      showToast("Controles do aplicativo sincronizados na nuvem! Reflete ao vivo no app.", 3600);
    } catch (err) {
      showToast("Erro ao salvar controles: " + err.message, 5500);
    }
  } else {
    try {
      localStorage.setItem(LOCAL_APP_CONFIG_KEY, JSON.stringify(appConfigAdmin));
      localStorage.setItem(SHARED_PUBLIC_CONFIG_KEY, JSON.stringify(appConfigAdmin));
    } catch (_) {}
    showToast("Controles salvos no Modo Local (reflete em localhost:8080; conecte ao Google Sheets para aplicar nos celulares).", 3600);
  }
}

// ============================================================================
// ABA DEDICADA: POP-UP DE INÍCIO (BOAS-VINDAS PADRÃO OU ANÚNCIO/EVENTO) — v7.1.0
// ============================================================================
function getPopupConfigFromForm() {
  const mode = document.querySelector('input[name="popup-mode"]:checked')?.value || "default";
  return {
    mode,
    badge: (document.getElementById("popup-badge")?.value || "").trim(),
    title: (document.getElementById("popup-title")?.value || "").trim() || "Bem-vindo ao RedeRisco!",
    body:
      (document.getElementById("popup-body")?.value || "").trim() ||
      "Conectar para Prevenir. Ajude a mapear áreas de risco e fortalecer nossas comunidades.",
    cta_text: (document.getElementById("popup-cta-text")?.value || "").trim() || "Entendi",
    cta_url: (document.getElementById("popup-cta-url")?.value || "").trim(),
    image_url: (document.getElementById("popup-image-url")?.value || "").trim(),
    image_base64: pendingPopupImageBase64 || "",
    updated_at: new Date().toISOString()
  };
}

function updatePopupPreviewCard() {
  const cfg = getPopupConfigFromForm();
  const customBox = document.getElementById("popup-custom-fields");
  const prevCard = document.getElementById("popup-preview-card");
  const offNote = document.getElementById("popup-preview-off-note");
  const prevLogo = document.getElementById("prev-popup-logo");
  const prevBanner = document.getElementById("prev-popup-banner");
  const prevBadge = document.getElementById("prev-popup-badge");
  const prevTitle = document.getElementById("prev-popup-title");
  const prevBody = document.getElementById("prev-popup-body");
  const prevLink = document.getElementById("prev-popup-link");
  const prevCta = document.getElementById("prev-popup-cta");

  document.querySelectorAll(".popup-mode-card").forEach((c) => {
    c.classList.toggle("active", c.dataset.popupModeCard === cfg.mode);
  });
  customBox?.classList.toggle("hidden", cfg.mode !== "custom");

  if (cfg.mode === "off") {
    prevCard?.classList.add("hidden");
    offNote?.classList.remove("hidden");
    return;
  }
  prevCard?.classList.remove("hidden");
  offNote?.classList.add("hidden");

  if (cfg.mode === "default") {
    prevLogo?.classList.remove("hidden");
    prevBanner?.classList.add("hidden");
    prevBadge?.classList.add("hidden");
    prevLink?.classList.add("hidden");
    if (prevTitle) prevTitle.textContent = "Bem-vindo ao RedeRisco!";
    if (prevBody) prevBody.textContent = "Conectar para Prevenir. Ajude a mapear áreas de risco e fortalecer nossas comunidades.";
    if (prevCta) prevCta.textContent = "Mapear!";
    return;
  }

  const bannerSrc = cfg.image_base64 || cfg.image_url;
  const hasBanner = Boolean(bannerSrc);
  if (prevBanner) {
    prevBanner.classList.toggle("hidden", !hasBanner);
    if (hasBanner) prevBanner.src = bannerSrc;
  }
  prevLogo?.classList.toggle("hidden", hasBanner);
  if (prevBadge) {
    prevBadge.textContent = cfg.badge;
    prevBadge.classList.toggle("hidden", !cfg.badge);
  }
  if (prevTitle) prevTitle.textContent = cfg.title || "Aviso RedeRisco";
  if (prevBody) prevBody.textContent = cfg.body || "";
  if (prevLink) prevLink.classList.toggle("hidden", !/^https:\/\//i.test(cfg.cta_url));
  if (prevCta) prevCta.textContent = cfg.cta_text || "Entendi";
}

function syncPopupEditorFromConfig() {
  const pop = appConfigAdmin.welcome_popup || { mode: "default" };
  const mode = ["default", "custom", "off"].includes(pop.mode) ? pop.mode : "default";
  const radio = document.querySelector(`input[name="popup-mode"][value="${mode}"]`);
  if (radio) radio.checked = true;
  if (document.getElementById("popup-badge")) document.getElementById("popup-badge").value = pop.badge || "";
  if (document.getElementById("popup-title")) document.getElementById("popup-title").value = pop.title || "";
  if (document.getElementById("popup-body")) document.getElementById("popup-body").value = pop.body || "";
  if (document.getElementById("popup-cta-text")) document.getElementById("popup-cta-text").value = pop.cta_text || "Entendi";
  if (document.getElementById("popup-cta-url")) document.getElementById("popup-cta-url").value = pop.cta_url || "";
  if (document.getElementById("popup-image-url")) document.getElementById("popup-image-url").value = pop.image_url || "";
  pendingPopupImageBase64 = "";
  updatePopupPreviewCard();
}

function initPopupConfigManager() {
  document.querySelectorAll('input[name="popup-mode"]').forEach((r) => {
    r.addEventListener("change", updatePopupPreviewCard);
  });
  ["popup-badge", "popup-title", "popup-body", "popup-cta-text", "popup-cta-url", "popup-image-url"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updatePopupPreviewCard);
  });

  document.getElementById("popup-image-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    const st = document.getElementById("popup-image-status");
    pendingPopupImageBase64 = "";
    if (!file) {
      if (st) st.textContent = "";
      updatePopupPreviewCard();
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      if (st) st.textContent = "Imagem excede 2 MB. Escolha uma imagem menor.";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      pendingPopupImageBase64 = String(reader.result || "");
      if (st) st.textContent = `Banner "${file.name}" pronto para publicação!`;
      updatePopupPreviewCard();
    };
    reader.readAsDataURL(file);
  });

  document.getElementById("btn-save-popup-config")?.addEventListener("click", async () => {
    const popCfg = getPopupConfigFromForm();
    appConfigAdmin.welcome_popup = popCfg;
    if (sessionMode === "local" && popCfg.image_base64 && !popCfg.image_url) {
      appConfigAdmin.welcome_popup.image_url = popCfg.image_base64;
    }
    await persistAppConfigAdmin();
    pendingPopupImageBase64 = "";
    syncPopupEditorFromConfig();
  });
}

// ============================================================================
// ABA DEDICADA: CONTATO / MENSAGENS DA COMUNIDADE — v7.1.0
// ============================================================================
function initContactsManager() {
  document.getElementById("contact-search-input")?.addEventListener("input", renderContactsTab);
  document.getElementById("contact-status-filter")?.addEventListener("change", renderContactsTab);
  document.getElementById("btn-refresh-contacts")?.addEventListener("click", async () => {
    if (sessionMode === "cloud") {
      await loadAllData();
    } else {
      try {
        contactsList = JSON.parse(localStorage.getItem(LOCAL_CONTACTS_KEY) || "[]");
      } catch (_) {}
    }
    renderContactsTab();
    showToast("Lista de mensagens atualizada!");
  });
}

function renderContactsTab() {
  const total = contactsList.length;
  const novos = contactsList.filter((c) => (c.status || "Novo") === "Novo").length;
  const lidos = contactsList.filter((c) => c.status === "Lido").length;
  const resp = contactsList.filter((c) => c.status === "Respondido").length;

  const badge = document.getElementById("nav-contacts-count");
  if (badge) badge.textContent = String(novos);
  if (document.getElementById("kpi-cnt-total")) document.getElementById("kpi-cnt-total").textContent = String(total);
  if (document.getElementById("kpi-cnt-new")) document.getElementById("kpi-cnt-new").textContent = String(novos);
  if (document.getElementById("kpi-cnt-read")) document.getElementById("kpi-cnt-read").textContent = String(lidos);
  if (document.getElementById("kpi-cnt-done")) document.getElementById("kpi-cnt-done").textContent = String(resp);

  const q = (document.getElementById("contact-search-input")?.value || "").trim().toLowerCase();
  const stFilter = document.getElementById("contact-status-filter")?.value || "all";

  const filtered = contactsList.filter((c) => {
    const st = c.status || "Novo";
    if (stFilter !== "all" && st !== stFilter) return false;
    if (q) {
      const hay = `${c.nome || ""} ${c.telefone || ""} ${c.mensagem || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const lbl = document.getElementById("contacts-count-label");
  if (lbl) lbl.textContent = `${filtered.length} de ${total} mensagem(ns)`;

  const tbody = document.getElementById("contacts-tbody");
  if (!tbody) return;

  if (!filtered.length) {
    tbody.innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px;">Nenhuma mensagem recebida ainda. Mensagens enviadas pelo botão de contato na aba Sobre aparecem aqui!</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((c) => {
      const rawTs = c.timestamp || "";
      let tsStr = rawTs;
      if (rawTs) {
        const d = new Date(rawTs);
        if (!Number.isNaN(d.getTime())) {
          tsStr = d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        }
      }
      const digits = String(c.telefone || "").replace(/\D/g, "");
      const waPhone = digits.length >= 10 && digits.length <= 11 ? "55" + digits : digits;
      const waLink = waPhone
        ? `https://wa.me/${waPhone}?text=${encodeURIComponent(`Olá ${c.nome || ""}! Aqui é a equipe RedeRisco (GEOTEC/UFPE), sobre sua mensagem enviada no aplicativo:`)}`
        : "";
      const spamOk = String(c.spam_flag || "LIMPO").toUpperCase() === "LIMPO";
      const curSt = c.status || "Novo";

      return `
        <tr>
          <td style="white-space:nowrap;font-size:0.76rem;color:#94a3b8;">${escapeHtml(tsStr)}</td>
          <td><strong>${escapeHtml(c.nome || "—")}</strong></td>
          <td style="white-space:nowrap;">${escapeHtml(c.telefone || "—")}</td>
          <td style="max-width:340px;white-space:pre-wrap;font-size:0.8rem;">${escapeHtml(c.mensagem || "")}</td>
          <td><span class="${spamOk ? "spam-badge-ok" : "spam-badge-warn"}">${escapeHtml(c.spam_flag || "LIMPO")}</span></td>
          <td>
            <select class="select-ctrl cnt-status-select" data-cnt-id="${escapeHtml(c.id || "")}">
              ${["Novo", "Lido", "Respondido", "Arquivado"]
                .map((opt) => `<option value="${opt}" ${opt === curSt ? "selected" : ""}>${opt}</option>`)
                .join("")}
            </select>
          </td>
          <td style="white-space:nowrap;">
            ${waLink ? `<a href="${escapeHtml(waLink)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-success" style="text-decoration:none;">WhatsApp ↗</a>` : "—"}
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll(".cnt-status-select").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const id = sel.dataset.cntId;
      const nextStatus = sel.value;
      if (sessionMode === "cloud") {
        try {
          const res = await fetch(cloudConfig.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
              action: "admin_update_contact_status",
              admin_token: cloudConfig.token,
              id,
              status: nextStatus
            })
          });
          const data = await res.json();
          if (data.status !== "ok") throw new Error(data.message || "Erro ao atualizar status.");
          if (Array.isArray(data.contatos)) contactsList = data.contatos;
        } catch (err) {
          showToast("Erro: " + err.message, 4500);
          return;
        }
      } else {
        const item = contactsList.find((x) => x.id === id);
        if (item) item.status = nextStatus;
        try { localStorage.setItem(LOCAL_CONTACTS_KEY, JSON.stringify(contactsList)); } catch (_) {}
      }
      renderContactsTab();
      showToast(`Status da mensagem alterado para "${nextStatus}".`);
    });
  });
}


// ============================================================================
// CONFIGURADOR & DISPARO DO BOLETIM TÉCNICO-TERRITORIAL (IA + GRÁFICOS + CLIMA)
// ============================================================================
function openBoletimConfigModal() {
  const scopeSel = document.getElementById("bol-scope");
  const catSel = document.getElementById("bol-category");
  const errEl = document.getElementById("bol-form-error");
  errEl?.classList.add("hidden");

  if (scopeSel) {
    const comms = getAllCommunitiesMeta();
    scopeSel.innerHTML = `<option value="all">Projeto RedeRisco (Consolidado — ${comms.length} territórios)</option>`;
    comms.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      scopeSel.appendChild(opt);
    });
    const currentFilter = document.getElementById("filter-community")?.value || "all";
    if (currentFilter !== "all" && comms.some((c) => c.id === currentFilter)) {
      scopeSel.value = currentFilter;
    }
  }

  if (catSel) {
    const counts = {};
    allPoints.forEach((p) => {
      const lbl = normalizeMappingTypeLabel(p._category);
      counts[lbl] = (counts[lbl] || 0) + 1;
    });
    catSel.innerHTML = '<option value="all">Todas as categorias</option>';
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .forEach(([lbl, count]) => {
        const opt = document.createElement("option");
        opt.value = lbl;
        opt.textContent = `${lbl} (${count})`;
        catSel.appendChild(opt);
      });
  }

  const titleEl = document.getElementById("bol-title");
  if (titleEl) {
    const monthYear = new Date().toLocaleDateString("pt-BR", { month: "2-digit", year: "numeric" });
    titleEl.value = `Boletim Técnico-Territorial RedeRisco — ${monthYear}`;
  }

  document.getElementById("modal-boletim-config")?.classList.remove("hidden");
}

async function handleGenerateBoletimSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById("bol-form-error");
  const btn = document.getElementById("btn-generate-boletim-now");
  errEl?.classList.add("hidden");

  if (!window.BoletimEngine) {
    errEl.textContent = "Motor do Boletim não carregado. Recarregue a página.";
    errEl.classList.remove("hidden");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Consultando clima e gerando boletim...";

  try {
    await window.BoletimEngine.generateAndOpenBoletim(allPoints, getAllCommunitiesMeta(), {
      communityId: document.getElementById("bol-scope")?.value || "all",
      category: document.getElementById("bol-category")?.value || "all",
      status: document.getElementById("bol-status")?.value || "all",
      periodDays: Number(document.getElementById("bol-period")?.value || 0),
      title: document.getElementById("bol-title")?.value || "Boletim Técnico-Territorial RedeRisco",
      author: document.getElementById("bol-author")?.value || "GEOTEC / PPGEO / UFPE",
      normalizeCat: normalizeMappingTypeLabel
    });
    document.getElementById("modal-boletim-config")?.classList.add("hidden");
    showToast("Boletim Técnico-Territorial gerado! Use o botão 'Imprimir / Salvar em PDF' na janela aberta.", 4500);
  } catch (err) {
    errEl.textContent = err.message || "Não foi possível gerar o boletim.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Gerar Boletim (Prévia + PDF)";
  }
}
