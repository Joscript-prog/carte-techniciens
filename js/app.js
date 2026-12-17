/* Carte des techniciens — qui appeler pour un secteur donné ?
   Site statique (GitHub Pages). Services gratuits sans clé :
   - géocodage : Géoplateforme IGN (ex-API Adresse BAN)
   - distances routières : OSRM (router.project-osrm.org), secours : itinéraire IGN, puis estimation */
(function () {
  'use strict';

  // ------------------------------------------------------------------
  // Configuration
  // ------------------------------------------------------------------
  const CFG = {
    geocode: 'https://data.geopf.fr/geocodage/search',
    osrm: 'https://router.project-osrm.org',
    ign: 'https://data.geopf.fr/navigation/itineraire',
    roadFactor: 1.3,          // estimation : distance à vol d'oiseau x 1,3
    estSpeed: 75,             // km/h moyens pour l'estimation de durée
    geoKey: 'carteTechs.geocache.v1',
    sheetjs: [
      'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
    ]
  };

  // Couleurs d'équipe : code couleur des fibres optiques, ajusté pour l'écran.
  const TEAM_COLORS = ['#d7263d', '#1f5fbf', '#2e9e44', '#c99a00', '#7b3fb5', '#ef7d12',
    '#8b5a2b', '#1e2731', '#0ea5a5', '#e0559a', '#7a8b1f', '#3f9bdc', '#5d6873'];
  const COVER_COLORS = ['#e3e5e8', '#cddcec', '#98b9dc', '#5c8fc6', '#2b5f9e'];

  const DOM_DEPTS = {
    '971': ['Guadeloupe', [16.25, -61.58]], '972': ['Martinique', [14.64, -61.02]],
    '973': ['Guyane', [4.0, -53.0]], '974': ['La Réunion', [-21.13, 55.53]], '976': ['Mayotte', [-12.82, 45.15]]
  };

  // ------------------------------------------------------------------
  // Utilitaires
  // ------------------------------------------------------------------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const str = (v) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const debounce = (fn, ms) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(t); return d; };
  const hashStr = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const capitalize = (s) => str(s).toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

  function store(key, val) {
    try {
      if (val === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
      if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { return null; }
    return null;
  }

  async function fetchJSON(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 9000);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }

  async function pool(items, size, fn) {
    let i = 0;
    const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) { const k = i++; await fn(items[k], k); }
    });
    await Promise.all(workers);
  }

  function haversine(a, b) {
    const R = 6371, toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function formatPhone(raw) {
    let s = str(raw);
    if (!s) return null;
    let d = s.replace(/[^\d+]/g, '');
    if (d.startsWith('+33')) d = '0' + d.slice(3);
    else if (d.startsWith('0033')) d = '0' + d.slice(4);
    else if (/^33\d{9}$/.test(d)) d = '0' + d.slice(2);
    if (/^[1-9]\d{8}$/.test(d)) d = '0' + d;        // zéro initial perdu par Excel
    if (/^0\d{9}$/.test(d)) return { display: d.replace(/(\d{2})(?=\d)/g, '$1 '), href: 'tel:+33' + d.slice(1) };
    return { display: s, href: 'tel:' + s.replace(/[^\d+]/g, '') };
  }

  function fmtKm(km) {
    if (km == null || !isFinite(km)) return '–';
    return km < 10 ? km.toFixed(1).replace('.', ',') : String(Math.round(km));
  }
  function fmtMin(min) {
    if (min == null || !isFinite(min)) return '';
    const m = Math.round(min);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), r = m % 60;
    return h + ' h' + (r ? ' ' + String(r).padStart(2, '0') : '');
  }

  // ------------------------------------------------------------------
  // Départements
  // ------------------------------------------------------------------
  const DEPTS = new Map();   // code -> { code, nom, centre:[lat,lon], feature }
  (window.DEPARTEMENTS_GEOJSON ? window.DEPARTEMENTS_GEOJSON.features : []).forEach((f) => {
    const p = f.properties;
    DEPTS.set(p.code, { code: p.code, nom: p.nom, centre: p.centre, feature: f });
  });
  Object.entries(DOM_DEPTS).forEach(([code, [nom, centre]]) => DEPTS.set(code, { code, nom, centre, feature: null }));
  const deptLabel = (code) => { const d = DEPTS.get(code); return d ? d.nom + ' (' + code + ')' : code; };

  function normDept(tok) {
    let t = str(tok).toUpperCase().replace(/\s/g, '');
    if (!t) return null;
    if (/^\d$/.test(t)) t = '0' + t;
    if (/^0?2[AB]$/.test(t)) t = t.slice(-2);
    if (/^\d{3}$/.test(t) && !t.startsWith('97')) t = t.replace(/^0/, '');
    return t;
  }

  /** "75;92, 93/2A" -> { list:['75','92','93','2A'], invalid:[] } */
  function parseDepts(input) {
    const tokens = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[;,/|+\s]+/);
    const list = [], invalid = [];
    tokens.forEach((tok) => {
      const t = normDept(tok);
      if (!t) return;
      if (t === '20') { ['2A', '2B'].forEach((c) => { if (!list.includes(c)) list.push(c); }); return; }
      if (DEPTS.has(t)) { if (!list.includes(t)) list.push(t); } else invalid.push(str(tok));
    });
    return { list, invalid };
  }

  function matchDepts(q) {
    const n = norm(q);
    if (!n) return [];
    const all = Array.from(DEPTS.values());
    const code = n.replace(/\s/g, '').toUpperCase();
    if (/^(\d{1,3}|2[AB])$/.test(code)) {
      const exact = normDept(code);
      const res = all.filter((d) => d.code === exact);
      all.forEach((d) => { if (d.code !== exact && d.code.startsWith(code)) res.push(d); });
      return res;
    }
    const starts = [], contains = [];
    all.forEach((d) => {
      const dn = norm(d.nom);
      if (dn.startsWith(n)) starts.push(d);
      else if (dn.includes(n) || dn.split(' ').some((w) => w.startsWith(n))) contains.push(d);
    });
    return starts.concat(contains);
  }

  // ------------------------------------------------------------------
  // Données techniciens
  // ------------------------------------------------------------------
  const FIELDS_ORDER = ['code', 'nom', 'prenom', 'societe', 'adresse', 'cp', 'ville', 'tel', 'tel2', 'email', 'departements', 'consigne', 'type', 'date'];
  let uid = 0;

  function cleanTech(raw) {
    const t = { _id: 't' + (++uid), _dbid: raw.id || null, _ordre: +raw.ordre || 0 };
    FIELDS_ORDER.forEach((k) => { if (k !== 'departements') t[k] = str(raw[k]); });
    t.nom = t.nom.toUpperCase();
    if (t.prenom === t.prenom.toUpperCase() || t.prenom === t.prenom.toLowerCase()) t.prenom = capitalize(t.prenom);
    if (/^\d{4}$/.test(t.cp)) t.cp = '0' + t.cp;     // zéro initial perdu par Excel
    if (t.ville && t.ville === t.ville.toUpperCase()) {   // « SAINT-LAURENT-DE-MURE » -> « Saint-Laurent-de-Mure »
      t.ville = capitalize(t.ville).replace(/([\s\-])(De|Du|Des|La|Le|Les|Sur|Sous|En|Et|Lès|Lez|Aux|Au)(?=[\s\-])/g, (m, a, b) => a + b.toLowerCase());
    }
    t.email = t.email.toLowerCase();
    ['tel', 'tel2'].forEach((k) => { const p = formatPhone(t[k]); if (p) t[k] = p.display; });
    if (t.tel2 && t.tel2 === t.tel) t.tel2 = '';
    const dp = parseDepts(raw.departements);
    t.departements = dp.list;
    t._invalidDepts = dp.invalid;
    const lat = parseFloat(raw.lat), lon = parseFloat(raw.lon);
    if (isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      t.lat = lat; t.lon = lon; t.precision = str(raw.precision) || 'adresse';
    }
    return t;
  }

  // Ligne telle qu'enregistrée dans la table Supabase « techniciens »
  function toRow(t) {
    const o = {};
    FIELDS_ORDER.forEach((k) => { o[k] = k === 'departements' ? t.departements.slice() : (t[k] || ''); });
    const ok = hasOwnPos(t);
    o.lat = ok ? +(+t.lat).toFixed(6) : null;
    o.lon = ok ? +(+t.lon).toFixed(6) : null;
    o.precision = ok ? (t.precision || 'adresse') : null;
    return o;
  }

  const hasOwnPos = (t) => t.lat != null && t.lon != null && isFinite(t.lat) && isFinite(t.lon);
  const keyOf = (t) => norm(t.code) + '|' + norm(t.nom) + '|' + norm(t.prenom);
  const fullName = (t) => (t.nom + ' ' + t.prenom).trim();
  const addrKey = (t) => norm([t.adresse, t.cp, t.ville].join(' '));

  const S = {
    techs: [], user: null, role: null, lastLoad: 0, lastChange: null,
    teams: new Map(), coverage: new Map(),
    current: null, focusTech: null, activeId: null,
    roadCache: new Map(), routeLayer: null
  };

  // ------------------------------------------------------------------
  // Base de données (Supabase)
  // ------------------------------------------------------------------
  const sb = window.supabase.createClient(window.CONFIG.supabaseUrl, window.CONFIG.supabaseKey);
  const isAdmin = () => S.role === 'admin';
  const dbError = (e) => (e && (e.message || e.error_description)) || String(e);
  const nextOrdre = () => S.techs.reduce((m, t) => Math.max(m, t._ordre || 0), 0) + 1;

  async function loadTechs() {
    const { data, error } = await sb.from('techniciens').select('*').order('ordre').order('nom');
    if (error) throw error;
    const focusId = S.focusTech && S.focusTech._dbid;
    S.techs = data.map(cleanTech);
    S.focusTech = focusId ? S.techs.find((t) => t._dbid === focusId) || null : null;
    S.lastLoad = Date.now();
    const last = data.reduce((m, r) => (!m || r.maj_le > m.maj_le ? r : m), null);
    S.lastChange = last ? { at: last.maj_le, by: last.maj_par } : null;
    applyGeocache();
    rebuildDerived();
  }

  async function refreshFromDb(msg) {
    try { await loadTechs(); } catch (e) { setStatus('Impossible de charger la liste : ' + dbError(e)); return; }
    afterDataChange();
    if (msg) setStatus(msg);
  }

  function rebuildDerived() {
    // Équipes (société) et couleurs, dans l'ordre d'apparition
    S.teams = new Map();
    S.techs.forEach((t) => {
      const k = norm(t.societe) ? 'soc:' + norm(t.societe) : 'solo:' + keyOf(t);
      t._team = k;
      if (!S.teams.has(k)) S.teams.set(k, { key: k, name: t.societe || fullName(t), named: !!t.societe, color: TEAM_COLORS[S.teams.size % TEAM_COLORS.length], members: [] });
      S.teams.get(k).members.push(t);
      t._color = S.teams.get(k).color;
    });
    // Couverture : département -> équipes
    S.coverage = new Map();
    S.techs.forEach((t) => t.departements.forEach((d) => {
      if (!S.coverage.has(d)) S.coverage.set(d, new Set());
      S.coverage.get(d).add(t._team);
    }));
    // Position affichée (domicile, ou à défaut celle d'un coéquipier)
    S.techs.forEach((t) => {
      if (hasOwnPos(t)) { t._pos = { lat: t.lat, lon: t.lon, how: t.precision || 'adresse' }; return; }
      const mate = S.teams.get(t._team).members.find((m) => m !== t && hasOwnPos(m));
      t._pos = mate ? { lat: mate.lat, lon: mate.lon, how: 'equipe', mate } : null;
    });
  }

  // ------------------------------------------------------------------
  // Géocodage (Géoplateforme IGN)
  // ------------------------------------------------------------------
  function geoParams(params) {
    const u = new URL(CFG.geocode);
    Object.entries(params).forEach(([k, v]) => { if (v !== '' && v != null) u.searchParams.set(k, v); });
    return u.toString();
  }

  function featureDept(f) {
    const p = f.properties || {};
    if (p.depcode) return normDept(p.depcode);
    if (p.context) return normDept(p.context.split(',')[0]);
    const pc = p.postcode || '';
    if (/^97/.test(pc)) return pc.slice(0, 3);
    if (/^20/.test(pc)) return +pc < 20200 ? '2A' : '2B';
    return pc.slice(0, 2);
  }

  function applyGeocache() {
    const cache = store(CFG.geoKey) || {};
    S.techs.forEach((t) => {
      if (hasOwnPos(t)) return;
      const c = cache[addrKey(t)];
      if (c) { t.lat = c.lat; t.lon = c.lon; t.precision = c.precision; }
    });
  }

  async function geocodeTech(t) {
    if (t.adresse) {
      try {
        const j = await fetchJSON(geoParams({ q: [t.adresse, t.cp, t.ville].join(' '), limit: 1, autocomplete: 0 }));
        const f = j.features && j.features[0];
        if (f && f.properties.score >= 0.6 && ['housenumber', 'street'].includes(f.properties.type) && (!t.cp || f.properties.postcode === t.cp)) {
          return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], precision: 'adresse' };
        }
      } catch (e) { /* on tente la commune */ }
    }
    if (!t.cp && !t.ville) return null;
    const j = await fetchJSON(geoParams({ q: [t.cp, t.ville].join(' ').trim(), limit: 5, autocomplete: 0 }));
    const feats = j.features || [];
    const f = feats.find((x) => x.properties.type === 'municipality' && (!t.cp || x.properties.postcode === t.cp)) ||
      feats.find((x) => x.properties.type === 'municipality') || feats[0];
    return f ? { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], precision: 'commune' } : null;
  }

  let locating = false;
  async function locateTechs() {
    if (locating) return;
    const todo = S.techs.filter((t) => !hasOwnPos(t) && (t.adresse || t.cp || t.ville) && !t._geoFailed);
    if (!todo.length) { updateStatus(); return; }
    locating = true;
    let done = 0;
    const cache = store(CFG.geoKey) || {};
    await pool(todo, 4, async (t) => {
      try {
        const r = await geocodeTech(t);
        if (r) { Object.assign(t, r); cache[addrKey(t)] = r; } else t._geoFailed = true;
      } catch (e) { t._geoFailed = true; }
      done++;
      setStatus('Localisation des adresses… ' + done + '/' + todo.length);
    });
    store(CFG.geoKey, cache);
    if (isAdmin()) {   // les positions trouvées sont enregistrées pour tout le monde
      const found = todo.filter((t) => hasOwnPos(t) && t._dbid);
      await pool(found, 4, async (t) => { await sb.from('techniciens').update({ lat: t.lat, lon: t.lon, precision: t.precision }).eq('id', t._dbid); });
    }
    locating = false;
    rebuildDerived();
    renderMarkers(); renderTechList(); updateStatus();
    if (S.current) runSearch(S.current, true);
  }

  // ------------------------------------------------------------------
  // Distances routières
  // ------------------------------------------------------------------
  const ck = (p) => p.lat.toFixed(5) + ',' + p.lon.toFixed(5);
  const lonlat = (p) => p.lon.toFixed(6) + ',' + p.lat.toFixed(6);

  function estimate(from, to) {
    const km = haversine(from, to) * CFG.roadFactor;
    return { km, min: km / CFG.estSpeed * 60, mode: 'estimation' };
  }

  async function roadDistances(dest, techs) {
    const out = new Map(), need = [];
    techs.forEach((t) => {
      const key = ck(t._pos) + '>' + ck(dest);
      if (S.roadCache.has(key)) out.set(t._id, S.roadCache.get(key)); else need.push(t);
    });
    if (need.length) {
      let ok = false;
      try {
        const coords = [dest].concat(need.map((t) => t._pos)).map(lonlat).join(';');
        const sources = need.map((_, i) => i + 1).join(';');
        const j = await fetchJSON(CFG.osrm + '/table/v1/driving/' + coords + '?sources=' + sources + '&destinations=0&annotations=distance,duration', 12000);
        if (j.code !== 'Ok') throw new Error(j.code);
        need.forEach((t, i) => {
          const m = j.distances[i] && j.distances[i][0], s = j.durations[i] && j.durations[i][0];
          if (m != null) out.set(t._id, { km: m / 1000, min: s / 60, mode: 'route' });
        });
        ok = true;
      } catch (e) { console.warn('OSRM indisponible, essai itinéraire IGN', e); }
      if (!ok) {
        await pool(need, 3, async (t) => {
          try {
            const u = CFG.ign + '?resource=bdtopo-osrm&profile=car&optimization=fastest&start=' + lonlat(t._pos) + '&end=' + lonlat(dest) +
              '&distanceUnit=kilometer&timeUnit=minute&geometryFormat=geojson&getSteps=false&getBbox=false';
            const j = await fetchJSON(u, 12000);
            if (isFinite(j.distance)) out.set(t._id, { km: +j.distance, min: +j.duration, mode: 'route' });
          } catch (e) { /* estimation plus bas */ }
        });
      }
      need.forEach((t) => {
        if (!out.has(t._id)) out.set(t._id, estimate(t._pos, dest));
        const r = out.get(t._id);
        if (r.mode === 'route') S.roadCache.set(ck(t._pos) + '>' + ck(dest), r);
      });
    }
    return out;
  }

  async function routeGeometry(from, to) {
    try {
      const j = await fetchJSON(CFG.osrm + '/route/v1/driving/' + lonlat(from) + ';' + lonlat(to) + '?overview=simplified&geometries=geojson', 12000);
      if (j.code === 'Ok' && j.routes[0]) return j.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]);
    } catch (e) { /* secours IGN */ }
    try {
      const j = await fetchJSON(CFG.ign + '?resource=bdtopo-osrm&profile=car&optimization=fastest&start=' + lonlat(from) + '&end=' + lonlat(to) + '&geometryFormat=geojson&getSteps=false&getBbox=false', 12000);
      if (j.geometry && j.geometry.coordinates) return j.geometry.coordinates.map((c) => [c[1], c[0]]);
    } catch (e) { /* ligne droite */ }
    return null;
  }

  // ------------------------------------------------------------------
  // Carte
  // ------------------------------------------------------------------
  const map = L.map('map', { minZoom: 4, zoomSnap: 0.5, attributionControl: true }).setView([46.6, 2.5], 6);
  const planIGN = L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    { maxZoom: 18, attribution: '&copy; <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> Géoplateforme' });
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
  planIGN.addTo(map);
  L.control.layers({ 'Plan IGN': planIGN, 'OpenStreetMap': osm }, null, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  [['depts', 350], ['hilite', 420], ['lines', 430], ['techs', 610], ['target', 650]].forEach(([n, z]) => { map.createPane(n).style.zIndex = z; });

  const franceBounds = L.latLngBounds([41.2, -5.3], [51.2, 9.7]);
  const fitFrance = () => map.fitBounds(franceBounds, { padding: [10, 10] });

  // Plus on zoome, plus les aplats s'effacent pour laisser lire les rues
  const fillK = () => { const z = map.getZoom(); return z >= 10 ? 0.45 : z >= 8 ? 0.7 : 1; };

  function deptStyle(code) {
    if (S.focusTech) {
      const inSector = S.focusTech.departements.includes(code);
      return inSector
        ? { pane: 'depts', fillColor: S.focusTech._color, fillOpacity: 0.42 * fillK(), color: S.focusTech._color, weight: 1.6, opacity: 0.9 }
        : { pane: 'depts', fillColor: '#ffffff', fillOpacity: 0.25, color: '#c4cbd2', weight: 0.8, opacity: 0.9 };
    }
    const n = S.coverage.has(code) ? S.coverage.get(code).size : 0;
    return { pane: 'depts', fillColor: COVER_COLORS[Math.min(n, 4)], fillOpacity: (n ? 0.62 : 0.5) * fillK(), color: '#ffffff', weight: 1, opacity: 0.95 };
  }

  function deptTooltip(code) {
    const set = S.coverage.get(code);
    const teams = set ? Array.from(set).map((k) => S.teams.get(k).name) : [];
    return '<strong>' + esc(deptLabel(code)) + '</strong><br>' +
      (teams.length ? esc(teams.length + (teams.length > 1 ? ' équipes : ' : ' équipe : ') + teams.join(', ')) : '<span style="color:#b3261e">Aucun technicien</span>');
  }

  const deptLayer = L.geoJSON(window.DEPARTEMENTS_GEOJSON || { type: 'FeatureCollection', features: [] }, {
    pane: 'depts',
    style: (f) => deptStyle(f.properties.code),
    onEachFeature: (f, layer) => {
      const code = f.properties.code;
      layer.bindTooltip(() => deptTooltip(code), { sticky: true, className: 'dept-tip', direction: 'top', offset: [0, -8] });
      layer.on('click', () => {
        $('#q').value = deptLabel(code);
        runSearch(deptTarget(code));
      });
    }
  }).addTo(map);

  const restyleDepts = () => deptLayer.eachLayer((l) => l.setStyle(deptStyle(l.feature.properties.code)));
  map.on('zoomend', restyleDepts);
  if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize()).observe($('#map'));

  const markerLayer = L.layerGroup().addTo(map);
  const searchLayer = L.layerGroup().addTo(map);
  const markers = new Map();
  const lines = new Map();

  function renderMarkers() {
    markerLayer.clearLayers(); markers.clear();
    const groups = new Map();
    S.techs.forEach((t) => {
      if (!t._pos) return;
      const k = ck(t._pos);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    groups.forEach((list) => list.forEach((t, i) => {
      let { lat, lon } = t._pos;
      if (list.length > 1) {   // décale légèrement les techniciens à la même position
        const a = (2 * Math.PI * i) / list.length;
        lat += Math.sin(a) * 0.012; lon += Math.cos(a) * 0.018;
      }
      const m = L.circleMarker([lat, lon], {
        pane: 'techs', radius: 7, color: '#ffffff', weight: 2, fillColor: t._color, fillOpacity: 1,
        dashArray: t._pos.how === 'equipe' ? '3 3' : null
      });
      m.bindTooltip(esc(fullName(t)) + (t.societe ? '<br><span style="color:#5f6b76">' + esc(t.societe) + '</span>' : ''), { direction: 'top', offset: [0, -6] });
      m.bindPopup(() => techPopup(t), { maxWidth: 300 });
      m.on('click', () => focusTech(t, true));
      m.addTo(markerLayer);
      markers.set(t._id, m);
    }));
  }

  function pinIcon() {
    return L.divIcon({
      className: 'pin', iconSize: [26, 36], iconAnchor: [13, 35],
      html: '<svg width="26" height="36" viewBox="0 0 26 36" aria-hidden="true"><path d="M13 1C6.4 1 1 6.3 1 12.9 1 22 13 35 13 35s12-13 12-22.1C25 6.3 19.6 1 13 1z" fill="#f2c200" stroke="#17212b" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#17212b"/></svg>'
    });
  }

  function drawSearch(target, shown, noFit) {
    searchLayer.clearLayers(); lines.clear(); S.routeLayer = null;
    const d = DEPTS.get(target.dept);
    if (d && d.feature) {
      L.geoJSON(d.feature, { pane: 'hilite', style: { color: '#17212b', weight: 5, opacity: 0.85, fill: false }, interactive: false }).addTo(searchLayer);
      L.geoJSON(d.feature, { pane: 'hilite', style: { color: '#f2c200', weight: 2.5, opacity: 1, fill: false }, interactive: false }).addTo(searchLayer);
    }
    const dest = [target.lat, target.lon];
    L.marker(dest, { pane: 'target', icon: pinIcon(), keyboard: false, title: target.label }).addTo(searchLayer);
    const pts = [dest];
    shown.forEach((t) => {
      if (!t._pos) return;
      const ln = L.polyline([[t._pos.lat, t._pos.lon], dest], { pane: 'lines', color: t._color, weight: 2, opacity: 0.55, dashArray: '6 6', interactive: false }).addTo(searchLayer);
      lines.set(t._id, ln);
      pts.push([t._pos.lat, t._pos.lon]);
    });
    if (noFit) return;
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 10 });
    else map.setView(dest, 9);
  }

  function highlightLine(id, on) {
    lines.forEach((ln, k) => ln.setStyle(k === id && on ? { weight: 4, opacity: 1, dashArray: null } : { weight: 2, opacity: 0.55, dashArray: '6 6' }));
    const m = markers.get(id);
    if (m) m.setRadius(on ? 10 : 7);
  }

  async function showRoute(t) {
    if (!S.current || !t._pos) return;
    S.activeId = t._id;
    $$('.card').forEach((c) => c.classList.toggle('is-active', c.dataset.id === t._id));
    const dest = { lat: S.current.lat, lon: S.current.lon };
    const target = S.current;
    const coords = await routeGeometry(t._pos, dest);
    if (S.current !== target || S.activeId !== t._id) return;
    if (S.routeLayer) searchLayer.removeLayer(S.routeLayer);
    const pts = coords || [[t._pos.lat, t._pos.lon], [dest.lat, dest.lon]];
    S.routeLayer = L.layerGroup([
      L.polyline(pts, { pane: 'lines', color: '#17212b', weight: 7, opacity: 0.7, interactive: false }),
      L.polyline(pts, { pane: 'lines', color: t._color, weight: 4, opacity: 1, dashArray: coords ? null : '8 8', interactive: false })
    ]).addTo(searchLayer);
    map.fitBounds(L.latLngBounds(pts), { padding: [50, 50] });
    if (!coords) setStatus('Tracé indisponible : ligne droite affichée.');
  }

  function focusTech(t, fromMarker) {
    S.focusTech = t;
    restyleDepts();
    renderLegend();
    $('#btn-overview').hidden = false;
    $$('.tech-row').forEach((r) => r.classList.toggle('is-active', r.dataset.id === t._id));
    const feats = t.departements.map((c) => DEPTS.get(c)).filter((d) => d && d.feature).map((d) => d.feature);
    const b = feats.length ? L.geoJSON({ type: 'FeatureCollection', features: feats }).getBounds() : null;
    if (b && t._pos) b.extend([t._pos.lat, t._pos.lon]);
    if (b && b.isValid()) map.fitBounds(b, { padding: [40, 40], maxZoom: 9 });
    const m = markers.get(t._id);
    if (m && !fromMarker) m.openPopup();
  }

  function overview() {
    S.focusTech = null; S.current = null; S.activeId = null;
    searchLayer.clearLayers(); lines.clear();
    restyleDepts(); renderLegend();
    $('#btn-overview').hidden = true;
    $$('.tech-row').forEach((r) => r.classList.remove('is-active'));
    map.closePopup();
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    fitFrance();
  }

  function renderLegend() {
    const el = $('#legend');
    if (S.focusTech) {
      const t = S.focusTech;
      el.innerHTML = '<h3>Secteur de <span class="focus-name" style="color:' + t._color + '">' + esc(fullName(t)) + '</span></h3>' +
        '<div>' + t.departements.length + ' département' + (t.departements.length > 1 ? 's' : '') + ' : ' + esc(t.departements.join(', ')) + '</div>';
      return;
    }
    const labels = ['0', '1', '2', '3', '4+'];
    el.innerHTML = '<h3>Équipes qui couvrent le département</h3><div class="legend-scale">' +
      labels.map((l, i) => '<span><i style="background:' + COVER_COLORS[i] + '"></i>' + l + '</span>').join('') + '</div>';
  }

  // ------------------------------------------------------------------
  // Recherche
  // ------------------------------------------------------------------
  function deptTarget(code) {
    const d = DEPTS.get(code);
    return { kind: 'dept', dept: code, label: d.nom, lat: d.centre[0], lon: d.centre[1] };
  }

  function featureTarget(f) {
    const p = f.properties;
    return { kind: 'place', placeType: p.type, label: p.label, dept: featureDept(f), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  }

  const KIND_LABEL = { dept: 'Département', municipality: 'Commune', housenumber: 'Adresse', street: 'Rue', locality: 'Lieu-dit' };
  let suggestToken = 0, suggestItems = [], suggestIdx = -1;

  async function suggest(q) {
    const my = ++suggestToken;
    const local = matchDepts(q).slice(0, 4).map((d) => ({ kind: 'dept', label: d.nom + ' (' + d.code + ')', target: () => deptTarget(d.code) }));
    renderSuggestions(local);
    const isCode = /^\s*(\d{1,3}|2[ab])\s*$/i.test(q);
    if (q.trim().length < 3 || isCode) return;
    try {
      const j = await fetchJSON(geoParams({ q, limit: 6, autocomplete: 1 }), 6000);
      if (my !== suggestToken || str($('#q').value) !== str(q)) return;
      let feats = j.features || [];
      if (!/\d/.test(q)) feats = feats.filter((f) => f.properties.type === 'municipality').concat(feats.filter((f) => f.properties.type !== 'municipality'));
      const remote = feats.map((f) => ({
        kind: f.properties.type, label: f.properties.label,
        sub: f.properties.type === 'municipality' ? f.properties.postcode : f.properties.context && f.properties.context.split(',')[0],
        target: () => featureTarget(f)
      }));
      renderSuggestions(local.concat(remote));
    } catch (e) { /* suggestions locales seulement */ }
  }

  function renderSuggestions(items) {
    suggestItems = items; suggestIdx = -1;
    const ul = $('#suggestions');
    if (!items.length) { ul.hidden = true; $('#q').setAttribute('aria-expanded', 'false'); return; }
    ul.innerHTML = items.map((it, i) => '<li role="option" id="sug-' + i + '" data-i="' + i + '"><span>' + esc(it.label) +
      (it.sub && it.kind === 'municipality' ? ' <span class="muted">' + esc(it.sub) + '</span>' : '') + '</span><span class="kind">' + esc(KIND_LABEL[it.kind] || it.kind) + '</span></li>').join('');
    ul.hidden = false;
    $('#q').setAttribute('aria-expanded', 'true');
  }

  function closeSuggestions() { $('#suggestions').hidden = true; $('#q').setAttribute('aria-expanded', 'false'); suggestIdx = -1; }

  function moveSuggest(delta) {
    if ($('#suggestions').hidden || !suggestItems.length) return;
    suggestIdx = (suggestIdx + delta + suggestItems.length) % suggestItems.length;
    $$('#suggestions li').forEach((li, i) => li.setAttribute('aria-selected', i === suggestIdx ? 'true' : 'false'));
    $('#q').setAttribute('aria-activedescendant', 'sug-' + suggestIdx);
  }

  function pickSuggestion(i) {
    const it = suggestItems[i];
    if (!it) return;
    debSuggest.cancel(); suggestToken++;
    $('#q').value = it.label;
    closeSuggestions();
    runSearch(it.target());
  }

  async function resolveQuery(q) {
    q = str(q);
    if (!q) return;
    closeSuggestions();
    const code = normDept(q.replace(/^(dept|departement|département)\s*/i, ''));
    if (code && DEPTS.has(code) && /^(\d{1,3}|2[AB])$/.test(code)) return runSearch(deptTarget(code));
    const exact = Array.from(DEPTS.values()).find((d) => norm(d.nom) === norm(q) || norm(d.nom + ' ' + d.code) === norm(q));
    if (exact) return runSearch(deptTarget(exact.code));
    showResultsMessage('Recherche de « ' + q + ' »…');
    try {
      const j = await fetchJSON(geoParams({ q, limit: 5, autocomplete: 0 }));
      const f = bestFeature(j.features || [], q);
      if (!f) return showResultsMessage('Aucun lieu trouvé pour « ' + q + ' ». Vérifiez l\'orthographe ou ajoutez le code postal.', true);
      runSearch(featureTarget(f));
    } catch (e) {
      showResultsMessage('Le service d\'adresses ne répond pas. Réessayez dans un instant, ou tapez un numéro de département.', true);
    }
  }

  // Sans chiffre dans la recherche, on privilégie une commune (« Narbonne » plutôt que « rue de Narbonne »)
  function bestFeature(feats, q) {
    if (!feats.length) return null;
    if (/\d/.test(q)) return feats[0];
    const nq = norm(q);
    return feats.find((f) => f.properties.type === 'municipality' && norm(f.properties.city || f.properties.name) === nq) ||
      feats.find((f) => f.properties.type === 'municipality') || feats[0];
  }

  function showResultsMessage(msg, isError) {
    switchTab('results');
    $('#results').innerHTML = '<div class="empty"><p' + (isError ? ' class="warn"' : '') + '>' + esc(msg) + '</p></div>';
  }

  async function runSearch(target, silent) {
    S.current = target; S.focusTech = null; S.activeId = null;
    if (!silent) switchTab('results');
    restyleDepts(); renderLegend();
    $('#btn-overview').hidden = false;
    try { history.replaceState(null, '', '#' + encodeURIComponent(target.kind === 'dept' ? target.dept : target.label)); } catch (e) { /* ignore */ }

    const dest = { lat: target.lat, lon: target.lon };
    const covering = S.techs.filter((t) => t.departements.includes(target.dept));
    covering.forEach((t) => { t._crow = t._pos ? haversine(t._pos, dest) : Infinity; t._road = null; });
    covering.sort((a, b) => a._crow - b._crow);
    const others = S.techs.filter((t) => !t.departements.includes(target.dept) && t._pos);
    others.forEach((t) => { t._crow = haversine(t._pos, dest); t._road = null; });
    others.sort((a, b) => a._crow - b._crow);
    const outside = others.slice(0, covering.length ? 3 : 5);

    renderResults(target, covering, outside, true);
    drawSearch(target, covering.length ? covering : outside, silent);

    const withPos = covering.concat(outside).filter((t) => t._pos);
    if (!withPos.length) return;
    const dist = await roadDistances(dest, withPos);
    if (S.current !== target) return;
    withPos.forEach((t) => { t._road = dist.get(t._id) || null; });
    const byRoad = (a, b) => (a._road ? a._road.km : a._crow * 10) - (b._road ? b._road.km : b._crow * 10);
    covering.sort(byRoad); outside.sort(byRoad);
    renderResults(target, covering, outside, false);
  }

  function distHtml(t, loading) {
    if (!t._pos) return '<div class="dist estimate"><span class="km">?</span><span class="min">adresse inconnue</span></div>';
    if (loading || !t._road) return '<div class="dist loading"><span class="km">calcul…</span><span class="min">≈ ' + fmtKm(t._crow) + ' km à vol d\'oiseau</span></div>';
    const r = t._road;
    if (r.mode === 'estimation') {
      return '<div class="dist estimate" title="Service d\'itinéraire indisponible : distance à vol d\'oiseau x 1,3"><span class="km">≈ ' + fmtKm(r.km) + '<small>km</small></span><span class="min">estimation</span></div>';
    }
    return '<div class="dist"><span class="km">' + fmtKm(r.km) + '<small>km</small></span><span class="min">≈ ' + fmtMin(r.min) + '</span></div>';
  }

  function fromText(t) {
    if (!t._pos) return 'Adresse introuvable : distance non calculée';
    if (t._pos.how === 'equipe') return 'Adresse non renseignée : départ estimé depuis ' + (t._pos.mate.ville || 'son équipe') + ' (équipe)';
    const city = [t.ville, t.cp ? '(' + t.cp + ')' : ''].join(' ').trim();
    if (t._pos.how === 'commune' || !t.adresse) return 'Départ : ' + city + ', centre de la commune';
    return 'Départ : ' + t.adresse + ', ' + city;
  }

  function phoneLinks(t, cls) {
    const out = [];
    [t.tel, t.tel2].forEach((raw, i) => {
      const p = formatPhone(raw);
      if (p && !out.some((o) => o.display === p.display)) out.push({ ...p, secondary: i > 0 });
    });
    return out.map((p) => '<a class="phone' + (p.secondary ? ' secondary' : '') + (cls ? ' ' + cls : '') + '" href="' + esc(p.href) + '">' + esc(p.display) + '</a>' +
      '<button type="button" class="copy" data-copy="' + esc(p.display) + '" aria-label="Copier le numéro ' + esc(p.display) + '">Copier</button>').join('');
  }

  function backupHtml(t) {
    const team = S.teams.get(t._team);
    if (!team || !team.named) return '';
    const mates = team.members.filter((m) => m !== t);
    if (!mates.length) return '';
    return '<p class="backup">Même équipe : ' + mates.map((m) => {
      const p = formatPhone(m.tel) || formatPhone(m.tel2);
      return '<strong>' + esc(fullName(m)) + '</strong>' + (p ? ' <a href="' + esc(p.href) + '">' + esc(p.display) + '</a>' : '');
    }).join(', ') + '</p>';
  }

  function cardHtml(t, rank, target) {
    const gm = t._pos ? 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + t._pos.lat + ',' + t._pos.lon + '&destination=' + target.lat + ',' + target.lon : '';
    return '<li class="card" data-id="' + t._id + '" style="--team:' + t._color + '" tabindex="0">' +
      '<div class="card-top"><span class="rank">' + rank + '</span>' +
      '<div><div class="who"><span class="nom">' + esc(t.nom) + '</span> ' + esc(t.prenom) + '</div>' +
      (t.societe ? '<div class="team">' + esc(t.societe) + '</div>' : '') + '</div>' +
      distHtml(t, t._road == null && t._pos != null && t._loading) +
      '<div class="from">' + esc(fromText(t)) + '</div></div>' +
      '<div class="contact">' + phoneLinks(t) + (t.email ? '<a class="mail" href="mailto:' + esc(t.email) + '">' + esc(t.email) + '</a>' : '') + '</div>' +
      (t.consigne ? '<p class="consigne">' + esc(t.consigne) + '</p>' : '') +
      backupHtml(t) +
      '<div class="card-actions">' +
      (t._pos ? '<button type="button" class="link-btn" data-act="route">Voir le trajet</button>' : '') +
      (gm ? '<a href="' + esc(gm) + '" target="_blank" rel="noopener">Ouvrir dans Google Maps</a>' : '') +
      '<button type="button" class="link-btn" data-act="sector">Voir son secteur</button></div></li>';
  }

  function renderResults(target, covering, outside, loading) {
    [...covering, ...outside].forEach((t) => { t._loading = loading; });
    const d = DEPTS.get(target.dept);
    const deptName = d ? d.nom : 'département ' + target.dept;
    let h = '<div class="res-head">';
    if (target.kind === 'dept') {
      h += '<h2><span class="dept-tag">' + esc(target.dept) + '</span>' + esc(deptName) + '</h2>';
      h += '<p class="res-note">Distances calculées jusqu\'au centre du département. Pour plus de précision, tapez la ville ou l\'adresse.</p>';
    } else {
      h += '<h2>' + esc(target.label) + '</h2><p class="where"><span class="dept-tag">' + esc(target.dept) + '</span>' + esc(deptName) + '</p>';
    }
    h += '</div>';

    if (covering.length) {
      h += '<p class="subnote">' + covering.length + (covering.length > 1 ? ' techniciens couvrent ce secteur, du plus proche au plus loin (distance par la route depuis leur domicile).' : ' technicien couvre ce secteur (distance par la route depuis son domicile).') + '</p>';
      h += '<ol class="cards">' + covering.map((t, i) => cardHtml(t, i + 1, target)).join('') + '</ol>';
      if (outside.length) {
        h += '<details class="outside-wrap"><summary class="subhead">Les plus proches hors secteur (' + outside.length + ')</summary>' +
          '<p class="subnote">Ces techniciens n\'ont pas ce département dans leur secteur : à appeler seulement en dépannage.</p>' +
          '<ol class="cards outside">' + outside.map((t, i) => cardHtml(t, i + 1, target)).join('') + '</ol></details>';
      }
    } else {
      h += '<div class="no-cover">Aucun technicien n\'a le ' + esc(target.dept) + ' (' + esc(deptName) + ') dans son secteur.</div>';
      if (outside.length) {
        h += '<h3 class="subhead">Les plus proches, hors secteur</h3><p class="subnote">À appeler en dépannage, en précisant que c\'est hors de leur zone habituelle.</p>' +
          '<ol class="cards outside">' + outside.map((t, i) => cardHtml(t, i + 1, target)).join('') + '</ol>';
      }
    }
    const wasOpen = $('#results .outside-wrap') && $('#results .outside-wrap').open;
    $('#results').innerHTML = h;
    if (wasOpen && $('#results .outside-wrap')) $('#results .outside-wrap').open = true;
    if (S.activeId) { const c = $('.card[data-id="' + S.activeId + '"]'); if (c) c.classList.add('is-active'); }
  }

  // ------------------------------------------------------------------
  // Liste des techniciens
  // ------------------------------------------------------------------
  function renderTechList() {
    $('#tech-count').textContent = S.techs.length;
    const f = norm($('#tech-filter').value);
    const list = S.techs.filter((t) => !f || norm([t.nom, t.prenom, t.societe, t.ville, t.cp, t.code, t.departements.join(' ')].join(' ')).includes(f));
    if (!S.techs.length) {
      $('#tech-list').innerHTML = '<li class="empty"><p>La liste est vide. Importez un fichier Excel ou ajoutez un technicien.</p></li>';
      return;
    }
    $('#tech-list').innerHTML = list.map((t) => {
      const where = [t.ville, t.cp ? '(' + t.cp + ')' : ''].join(' ').trim();
      const meta = [t.societe, where].filter(Boolean).join(', ');
      const warn = !t._pos ? '<div class="meta warn">Adresse introuvable : pas de distance calculée. Corrigez le code postal ou la ville.</div>'
        : t._pos.how === 'equipe' ? '<div class="meta">Position estimée : celle de son équipe.</div>' : '';
      const invalid = (t._invalidDepts || []).map((x) => '<span class="chip bad" title="Département non reconnu">' + esc(x) + '</span>').join('');
      return '<li class="tech-row' + (S.focusTech === t ? ' is-active' : '') + '" data-id="' + t._id + '" style="--team:' + t._color + '" tabindex="0">' +
        '<span class="swatch"></span><span class="name">' + esc(fullName(t)) + '</span>' +
        '<span class="row-actions admin-only"><button type="button" class="link-btn" data-act="edit">Modifier</button><button type="button" class="link-btn danger" data-act="delete">Supprimer</button></span>' +
        (meta ? '<div class="meta">' + esc(meta) + '</div>' : '') + warn +
        '<div class="chips">' + (t.departements.length ? t.departements.map((c) => '<span class="chip" title="' + esc(deptLabel(c)) + '">' + c + '</span>').join('') : '<span class="chip bad">aucun département</span>') + invalid + '</div></li>';
    }).join('') || '<li class="empty"><p>Aucun technicien ne correspond à ce filtre.</p></li>';
  }

  function techPopup(t) {
    return '<div class="who"><span class="nom">' + esc(t.nom) + '</span> ' + esc(t.prenom) + '</div>' +
      (t.societe ? '<div class="team">' + esc(t.societe) + '</div>' : '') +
      '<div class="contact">' + phoneLinks(t) + '</div>' +
      (t.consigne ? '<p class="consigne">' + esc(t.consigne) + '</p>' : '') +
      '<p class="muted" style="margin:8px 0 0">Secteur : ' + esc(t.departements.join(', ') || 'aucun') + '</p>';
  }

  // ------------------------------------------------------------------
  // Ajout / modification manuelle
  // ------------------------------------------------------------------
  let editing = null;
  function openEdit(t) {
    editing = t || null;
    const form = $('#edit-form');
    form.reset();
    $('#edit-title').textContent = t ? 'Modifier ' + fullName(t) : 'Ajouter un technicien';
    $('#edit-error').hidden = true;
    if (t) FIELDS_ORDER.forEach((k) => { if (form.elements[k]) form.elements[k].value = k === 'departements' ? t.departements.join(';') : (t[k] || ''); });
    $('#societes').innerHTML = Array.from(S.teams.values()).filter((x) => x.named).map((x) => '<option value="' + esc(x.name) + '">').join('');
    $('#edit-dialog').showModal();
  }

  async function saveEdit(ev) {
    ev.preventDefault();
    const form = $('#edit-form');
    const raw = {};
    FIELDS_ORDER.forEach((k) => { raw[k] = form.elements[k] ? form.elements[k].value : (editing ? editing[k] : ''); });
    const dp = parseDepts(raw.departements);
    if (!str(raw.nom)) return showEditError('Le nom est obligatoire.');
    if (!dp.list.length) return showEditError('Indiquez au moins un département valide (ex. : 75;92;93).');
    if (dp.invalid.length) return showEditError('Départements non reconnus : ' + dp.invalid.join(', ') + '.');
    const t = cleanTech(raw);
    if (editing && addrKey(editing) === addrKey(t) && hasOwnPos(editing)) { t.lat = editing.lat; t.lon = editing.lon; t.precision = editing.precision; }
    const row = toRow(t);
    const btn = $('#edit-save');
    btn.disabled = true;
    const res = editing
      ? await sb.from('techniciens').update(row).eq('id', editing._dbid)
      : await sb.from('techniciens').insert(Object.assign(row, { ordre: nextOrdre() }));
    btn.disabled = false;
    if (res.error) return showEditError('Enregistrement impossible : ' + dbError(res.error));
    $('#edit-dialog').close();
    await refreshFromDb(editing ? fullName(t) + ' : modifications enregistrées.' : fullName(t) + ' ajouté à la liste.');
  }
  function showEditError(msg) { const e = $('#edit-error'); e.textContent = msg; e.hidden = false; }

  async function deleteTech(t) {
    if (!confirm('Supprimer ' + fullName(t) + ' de la liste ? La suppression s\'applique pour toute l\'équipe.')) return;
    const { error } = await sb.from('techniciens').delete().eq('id', t._dbid);
    if (error) return setStatus('Suppression impossible : ' + dbError(error));
    if (S.focusTech === t) S.focusTech = null;
    await refreshFromDb(fullName(t) + ' supprimé de la liste.');
  }

  function afterDataChange() {
    rebuildDerived();
    restyleDepts(); renderLegend(); renderMarkers(); renderTechList(); updateStatus();
    if (S.current) runSearch(S.current, true);
    locateTechs();
  }

  // ------------------------------------------------------------------
  // Import Excel
  // ------------------------------------------------------------------
  const FIELDS = [
    { k: 'code', label: 'Code', syn: ['code', 'code technicien', 'code tech', 'identifiant', 'id', 'ref', 'reference', 'matricule', 'code fournisseur', 'code prestataire'] },
    { k: 'nom', label: 'Nom', req: true, syn: ['nom', 'nom technicien', 'name', 'last name', 'nom de famille', 'technicien', 'nom du technicien'] },
    { k: 'prenom', label: 'Prénom', syn: ['prenom', 'first name', 'firstname', 'prenom technicien'] },
    { k: 'societe', label: 'Société / équipe', syn: ['societe', 'entreprise', 'equipe', 'company', 'sous traitant', 'soustraitant', 'prestataire', 'raison sociale', 'structure'] },
    { k: 'adresse', label: 'Adresse', syn: ['adresse', 'address', 'rue', 'adresse postale', 'voie', 'adresse 1', 'adresse domicile'] },
    { k: 'cp', label: 'Code postal', syn: ['cp', 'code postal', 'codepostal', 'postal', 'zip', 'c p'] },
    { k: 'ville', label: 'Ville', syn: ['ville', 'commune', 'city', 'localite'] },
    { k: 'tel', label: 'Téléphone', overflow: 'tel2', syn: ['tel', 'telephone', 'portable', 'mobile', 'gsm', 'tel 1', 'telephone 1', 'numero', 'phone', 'tel portable', 'n tel'] },
    { k: 'tel2', label: 'Téléphone 2', syn: ['tel 2', 'telephone 2', 'tel2', 'fixe', 'autre telephone', 'telephone fixe', 'tel fixe'] },
    { k: 'email', label: 'E-mail', syn: ['email', 'e mail', 'mail', 'courriel', 'adresse mail', 'adresse email'] },
    { k: 'departements', label: 'Départements couverts', req: true, syn: ['departements', 'departement', 'depts', 'dept', 'secteur', 'secteurs', 'zone', 'zones', 'zone d intervention', 'departements couverts', 'dep', 'deps'] },
    { k: 'consigne', label: "Consigne d'appel", syn: ['consigne', 'consigne d appel', 'remarque', 'remarques', 'commentaire', 'commentaires', 'notes', 'observations', 'info', 'infos'] },
    { k: 'type', label: 'Type', syn: ['type', 'metier', 'categorie', 'activite'] },
    { k: 'date', label: 'Date', syn: ['date', 'date ajout', 'date d ajout', 'date creation', 'date de creation', 'date entree'] },
    { k: 'bloque', label: 'Bloqué (lignes cochées non importées)', syn: ['bloque', 'bloquee', 'bloques', 'bloquees'] }
  ];
  const RE_PHONE = /^(\+|00)?[\d\s.\-()]{9,}$/;
  const RE_DEPTS = /^\s*(\d{1,3}|2[ab])(\s*[;,/|+ ]\s*(\d{1,3}|2[ab]))*\s*[;,]?\s*$/i;
  const RE_DEPTS_MULTI = /^\s*(\d{1,3}|2[ab])(\s*[;,/|+]\s*(\d{1,3}|2[ab]))+\s*[;,]?\s*$/i;
  const IMP = { rows: [], cols: [], mapping: {}, wb: null, fileName: '' };

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('load ' + src)); };
      document.head.appendChild(s);
    });
  }
  async function loadSheetJS() {
    if (window.XLSX) return window.XLSX;
    for (const src of CFG.sheetjs) {
      try { await loadScript(src); if (window.XLSX) return window.XLSX; } catch (e) { /* suivant */ }
    }
    throw new Error('Impossible de charger la bibliothèque Excel (connexion internet ?).');
  }

  const colLetter = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

  async function handleFile(file) {
    const box = $('#import-mapping');
    box.innerHTML = '<p class="muted">Lecture de « ' + esc(file.name) + ' »…</p>';
    try {
      const XLSX = await loadSheetJS();
      const buf = await file.arrayBuffer();
      IMP.wb = XLSX.read(buf, { type: 'array' });
      IMP.fileName = file.name;
      const names = IMP.wb.SheetNames;
      const withHeader = names.find((n) => { const r = sheetRows(n); return r.length > 1 && r.slice(0, 10).some((row) => headerScore(row) >= 2); });
      const best = withHeader || names.find((n) => sheetRows(n).length > 1) || names[0];
      prepareSheet(best);
    } catch (e) {
      box.innerHTML = '<div class="import-report has-warn">Le fichier n\'a pas pu être lu : ' + esc(e.message) + '</div>';
    }
  }

  function sheetRows(name) {
    const ws = IMP.wb.Sheets[name];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
    return rows.map((r) => r.map((c) => str(c)));
  }

  function headerScore(row) {
    let n = 0;
    row.forEach((c) => { const h = norm(c); if (h && FIELDS.some((f) => f.syn.includes(h))) n++; });
    return n;
  }

  function prepareSheet(name) {
    IMP.sheet = name;
    prepareRows(sheetRows(name), IMP.fileName);
  }

  /** Lignes collées depuis l'outil (colonnes séparées par des tabulations) */
  function preparePaste(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
    if (!lines.length) return;
    if (!lines.some((l) => l.includes('\t'))) {
      $('#import-mapping').innerHTML = '<div class="import-report has-warn">Collage non reconnu : copiez les lignes directement depuis le tableau de votre outil (ou depuis Excel) pour garder les colonnes.</div>';
      return;
    }
    IMP.wb = null; IMP.sheet = null; IMP.fileName = 'Lignes collées';
    prepareRows(lines.map((l) => l.split('\t')), IMP.fileName);
  }

  function colRatio(ci, re) {
    const vals = IMP.rows.slice(0, 40).map((r) => r[ci]).filter(Boolean);
    return vals.length ? vals.filter((v) => re.test(v)).length / vals.length : null;
  }

  // Les titres collent-ils au contenu ? (sinon : lignes collées décalées sous un en-tête)
  function headerConsistent(m) {
    const checks = { email: /@/, cp: /^\d{4,5}$/, tel: RE_PHONE, tel2: RE_PHONE, departements: RE_DEPTS };
    return Object.keys(checks).every((k) => {
      if (m[k] == null) return true;
      const r = colRatio(m[k], checks[k]);
      return r === null || r >= 0.5;
    });
  }

  function prepareRows(rawRows, label) {
    const rows = rawRows.map((r) => r.map((c) => str(c))).filter((r) => r.some((c) => c));
    let hIdx = -1, best = 1;
    rows.slice(0, 10).forEach((r, i) => { const sc = headerScore(r); if (sc > best) { best = sc; hIdx = i; } });
    const width = rows.reduce((mx, r) => Math.max(mx, r.length), 0);
    const header = hIdx >= 0 ? rows[hIdx] : [];
    IMP.label = label;
    IMP.rows = rows.slice(hIdx + 1);
    IMP.hasHeader = hIdx >= 0;
    const allCols = Array.from({ length: width }, (_, i) => ({ i, name: str(header[i]), letter: colLetter(i) }));
    const withValues = allCols.filter((c) => IMP.rows.some((r) => r[c.i]));
    IMP.useHeader = IMP.hasHeader;
    IMP.headerIgnored = false;
    IMP.cols = IMP.hasHeader ? allCols.filter((c) => c.name || IMP.rows.some((r) => r[c.i])) : withValues;
    let m = guessMapping(IMP.useHeader);
    if (IMP.useHeader && !headerConsistent(m)) {
      IMP.useHeader = false; IMP.headerIgnored = true;
      IMP.cols = withValues;
      m = guessMapping(false);
    }
    IMP.mapping = m;
    IMP.skipBlocked = true;
    renderMapping();
  }

  function guessMapping(useHeader) {
    const m = {};
    const used = new Set();
    const assign = (k, col) => { if (m[k] == null && col != null && !used.has(col)) { m[k] = col; used.add(col); } };
    if (useHeader) {
      // 1) correspondance exacte
      IMP.cols.forEach((c) => {
        const h = norm(c.name);
        const f = FIELDS.find((x) => x.syn.includes(h));
        if (!f) return;
        if (m[f.k] == null) assign(f.k, c.i); else if (f.overflow) assign(f.overflow, c.i);   // « Gsm » + « Tél » -> Téléphone + Téléphone 2
      });
      // 2) l'en-tête contient un synonyme (le plus long d'abord)
      const pairs = [];
      FIELDS.forEach((f) => f.syn.forEach((sy) => { if (sy.length >= 3) pairs.push([f.k, sy]); }));
      pairs.sort((a, b) => b[1].length - a[1].length);
      pairs.forEach(([k, sy]) => IMP.cols.forEach((c) => {
        const h = ' ' + norm(c.name) + ' ';
        if (m[k] == null && !used.has(c.i) && h.includes(' ' + sy + ' ')) assign(k, c.i);
      }));
    }
    // 3) reconnaissance par le contenu
    const ratio = (ci, re) => colRatio(ci, re) || 0;
    const free = () => IMP.cols.filter((c) => !used.has(c.i));
    const sniff = (k, re, min) => { if (m[k] != null) return; const c = free().map((x) => [x.i, ratio(x.i, re)]).sort((a, b) => b[1] - a[1])[0]; if (c && c[1] >= (min || 0.6)) assign(k, c[0]); };
    sniff('email', /@/);
    if (m.departements == null) {   // de préférence la colonne avec des listes « 69;42;38 »
      const c = free().map((x) => [x.i, ratio(x.i, RE_DEPTS), ratio(x.i, RE_DEPTS_MULTI)])
        .filter((x) => x[1] >= 0.8 && x[2] > 0)
        .sort((a, b) => b[2] - a[2] || b[1] - a[1] || b[0] - a[0])[0];
      if (c) assign('departements', c[0]);
    }
    sniff('code', /^[a-z]{2,4}\d{2,3}[a-z]?-\w+$/i);
    sniff('cp', /^\d{4,5}$/);
    sniff('tel', RE_PHONE);
    sniff('tel2', RE_PHONE, 0.3);
    sniff('date', /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/);
    if (m.departements == null) sniff('departements', RE_DEPTS, 0.8);   // lignes avec un seul département
    // 4) voisinage typique de l'extract : [Bloqué] CODE, NOM, PRÉNOM … ADRESSE, CP, VILLE
    const isText = (ci) => ratio(ci, /[a-zà-ÿ]/i) >= 0.6;
    const exists = (ci) => IMP.cols.some((c) => c.i === ci);
    if (m.nom == null && m.code != null && exists(m.code + 1) && isText(m.code + 1)) assign('nom', m.code + 1);
    if (m.prenom == null && m.nom != null && exists(m.nom + 1) && isText(m.nom + 1)) assign('prenom', m.nom + 1);
    if (m.ville == null && m.cp != null && exists(m.cp + 1) && isText(m.cp + 1)) assign('ville', m.cp + 1);
    if (m.adresse == null && m.cp != null) {
      const prev = IMP.cols.filter((c) => c.i < m.cp && !used.has(c.i)).pop();
      if (prev && ratio(prev.i, /\d+.*[a-z]{3,}/i) >= 0.3) assign('adresse', prev.i);
    }
    if (m.bloque == null && m.code != null && exists(m.code - 1) && ratio(m.code - 1, /^(1|x|oui|o|vrai|true|yes|y|✓|✔|☑)$/i) === 1) assign('bloque', m.code - 1);
    return m;
  }

  const isChecked = (v) => /^(1|x|oui|o|vrai|true|yes|y|✓|✔|☑)$/i.test(str(v));
  const isBlockedRow = (r) => IMP.mapping.bloque != null && IMP.skipBlocked && isChecked(r[IMP.mapping.bloque]);

  function mappedRow(r) {
    const o = {};
    FIELDS.forEach((f) => { const ci = IMP.mapping[f.k]; o[f.k] = ci == null ? '' : str(r[ci]); });
    return o;
  }

  function renderMapping() {
    const box = $('#import-mapping');
    const opts = (k) => '<option value="">Ne pas importer</option>' + IMP.cols.map((c) => {
      const ex = (IMP.rows.find((r) => r[c.i]) || [])[c.i] || '';
      const lbl = c.letter + ' : ' + (IMP.useHeader && c.name ? c.name : 'ex. ' + ex.slice(0, 24));
      return '<option value="' + c.i + '"' + (IMP.mapping[k] === c.i ? ' selected' : '') + '>' + esc(lbl) + '</option>';
    }).join('');
    const named = IMP.rows.filter((r) => { const o = mappedRow(r); return o.nom || o.code; });
    const bc = IMP.mapping.bloque;
    const blocked = bc == null ? [] : named.filter((r) => isChecked(r[bc]));
    const valid = named.filter((r) => !isBlockedRow(r));
    const sheets = IMP.wb && IMP.wb.SheetNames.length > 1
      ? '<label class="map-grid" style="margin-bottom:10px"><span>Feuille</span><select id="imp-sheet">' + IMP.wb.SheetNames.map((n) => '<option' + (n === IMP.sheet ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>' : '';
    const prev = valid.slice(0, 5).map(mappedRow);
    const shownFields = FIELDS.filter((f) => IMP.mapping[f.k] != null);
    box.innerHTML = '<div class="mapping"><h3>Correspondance des colonnes</h3>' +
      '<p class="muted">' + esc(IMP.fileName) + ' : ' + valid.length + ' ligne' + (valid.length > 1 ? 's' : '') + ' à importer' + (IMP.headerIgnored ? ' (les titres de colonnes ne correspondent pas au contenu, lignes probablement décalées : colonnes reconnues d\'après leur contenu)' : IMP.hasHeader ? '' : ' (sans ligne de titres : colonnes reconnues d\'après leur contenu)') + '. Vérifiez les correspondances ci-dessous.</p>' +
      sheets +
      (bc != null ? '<label class="radio-row"><span><input type="checkbox" id="imp-skip-blocked"' + (IMP.skipBlocked ? ' checked' : '') + '> Ne pas importer les techniciens cochés « Bloqué » (' + blocked.length + ' dans ce fichier)</span></label>' : '') +
      '<div class="map-grid">' + FIELDS.map((f) => '<span class="' + (f.req ? 'req' : '') + '">' + esc(f.label) + '</span><select data-field="' + f.k + '">' + opts(f.k) + '</select>').join('') + '</div>' +
      (prev.length ? '<div class="preview"><table><thead><tr>' + shownFields.map((f) => '<th>' + esc(f.label) + '</th>').join('') + '</tr></thead><tbody>' +
        prev.map((o) => '<tr>' + shownFields.map((f) => '<td>' + esc(o[f.k]) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '') +
      '<div class="radio-row"><label><input type="radio" name="imp-mode" value="merge" checked> Ajouter à la liste actuelle (un technicien déjà présent, même code et même nom, est mis à jour)</label>' +
      '<label><input type="radio" name="imp-mode" value="replace"> Remplacer toute la liste par ce fichier</label></div>' +
      '<div class="btn-row"><button type="button" class="btn btn-ink" id="imp-go"' + (valid.length ? '' : ' disabled') + '>Importer ' + valid.length + ' technicien' + (valid.length > 1 ? 's' : '') + '</button>' +
      '<button type="button" class="btn" id="imp-cancel">Annuler</button></div>' +
      (IMP.mapping.departements == null ? '<p class="warn">Choisissez la colonne des départements : sans elle, les techniciens n\'apparaîtront dans aucune recherche.</p>' : '') +
      '</div>';
  }

  async function doImport() {
    const mode = ($('input[name="imp-mode"]:checked') || {}).value || 'merge';
    const incoming = [];
    const blockedNames = [];
    let skipped = 0;
    IMP.rows.forEach((r) => {
      const o = mappedRow(r);
      if (!o.nom && !o.code) { skipped++; return; }
      if (isBlockedRow(r)) { blockedNames.push(cleanTech(o)); return; }
      incoming.push(cleanTech(o));
    });
    const existingKeys = new Map(S.techs.map((t) => [keyOf(t), t]));
    const blockedInList = blockedNames.filter((t) => existingKeys.has(keyOf(t))).map((t) => fullName(t));
    // dédoublonnage interne au fichier
    const seen = new Map();
    incoming.forEach((t) => seen.set(keyOf(t), t));
    const list = Array.from(seen.values());
    const warnings = [];
    list.forEach((t) => {
      if (!t.departements.length) warnings.push(fullName(t) + ' : aucun département reconnu');
      if (t._invalidDepts.length) warnings.push(fullName(t) + ' : départements ignorés (' + t._invalidDepts.join(', ') + ')');
      if (!t.cp && !t.ville && !t.adresse) warnings.push(fullName(t) + ' : pas d\'adresse, la distance sera estimée depuis son équipe si possible');
    });
    if (mode === 'replace' && !confirm('Remplacer toute la liste (' + S.techs.length + ' techniciens) par ce fichier (' + list.length + ') ? Les techniciens absents du fichier seront supprimés pour toute l\'équipe.')) return;
    const go = $('#imp-go');
    if (go) { go.disabled = true; go.textContent = 'Import en cours…'; }
    let added = 0, updated = 0;
    try {
      if (mode === 'replace') {
        const del = await sb.from('techniciens').delete().not('id', 'is', null);
        if (del.error) throw del.error;
        const ins = await sb.from('techniciens').insert(list.map((t, i) => Object.assign(toRow(t), { ordre: i + 1 })));
        if (ins.error) throw ins.error;
        added = list.length;
      } else {
        const index = new Map(S.techs.map((t) => [keyOf(t), t]));
        const inserts = [], updates = [];
        let ordre = nextOrdre();
        list.forEach((t) => {
          const ex = index.get(keyOf(t));
          if (!ex) { inserts.push(Object.assign(toRow(t), { ordre: ordre++ })); return; }
          const merged = Object.assign({}, ex);
          FIELDS_ORDER.forEach((k) => {
            if (k === 'departements') { if (t.departements.length) merged.departements = t.departements; }
            else if (t[k]) merged[k] = t[k];
          });
          if (addrKey(merged) !== addrKey(ex)) { merged.lat = null; merged.lon = null; merged.precision = null; }
          updates.push({ id: ex._dbid, row: toRow(merged) });
        });
        if (inserts.length) { const r = await sb.from('techniciens').insert(inserts); if (r.error) throw r.error; }
        await pool(updates, 4, async (u) => { const r = await sb.from('techniciens').update(u.row).eq('id', u.id); if (r.error) throw r.error; });
        added = inserts.length; updated = updates.length;
      }
    } catch (e) {
      await refreshFromDb();
      $('#import-mapping').innerHTML = '<div class="import-report has-warn"><strong>Import interrompu.</strong> ' + esc(dbError(e)) + '</div>';
      return;
    }
    await refreshFromDb();
    pasteBox.value = '';
    if (blockedNames.length) warnings.unshift(blockedNames.length + ' technicien' + (blockedNames.length > 1 ? 's' : '') + ' « Bloqué » non importé' + (blockedNames.length > 1 ? 's' : '') + (blockedInList.length && mode !== 'replace' ? ' ; déjà dans la liste, à supprimer si besoin : ' + blockedInList.join(', ') : ''));
    $('#import-mapping').innerHTML = '<div class="import-report' + (warnings.length ? ' has-warn' : '') + '"><strong>Import terminé.</strong> ' +
      added + ' ajouté' + (added > 1 ? 's' : '') + ', ' + updated + ' mis à jour' + (skipped ? ', ' + skipped + ' ligne' + (skipped > 1 ? 's' : '') + ' vide' + (skipped > 1 ? 's' : '') + ' ignorée' + (skipped > 1 ? 's' : '') : '') + '. La liste est à jour pour toute l\'équipe.' +
      (warnings.length ? '<ul>' + warnings.slice(0, 12).map((w) => '<li>' + esc(w) + '</li>').join('') + (warnings.length > 12 ? '<li>… et ' + (warnings.length - 12) + ' autres</li>' : '') + '</ul>' : '') + '</div>';
  }

  // ------------------------------------------------------------------
  // Exports
  // ------------------------------------------------------------------
  async function exportXLSX() {
    try {
      const XLSX = await loadSheetJS();
      const head = ['Code', 'Nom', 'Prénom', 'Société', 'Adresse', 'Code postal', 'Ville', 'Téléphone', 'Téléphone 2', 'E-mail', 'Départements', "Consigne d'appel", 'Type', 'Date'];
      const rows = S.techs.map((t) => [t.code, t.nom, t.prenom, t.societe, t.adresse, t.cp, t.ville, t.tel, t.tel2, t.email, t.departements.join(';'), t.consigne, t.type, t.date]);
      const ws = XLSX.utils.aoa_to_sheet([head].concat(rows));
      ws['!cols'] = head.map((h, i) => ({ wch: [14, 18, 14, 20, 30, 11, 20, 16, 16, 30, 34, 44, 12, 12][i] }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Techniciens');
      XLSX.writeFile(wb, 'techniciens.xlsx');
    } catch (e) { setStatus(e.message); }
  }

  // ------------------------------------------------------------------
  // Bandeau, statut, onglets
  // ------------------------------------------------------------------
  function setStatus(msg) { $('#status').textContent = msg; }
  function updateStatus() {
    const n = S.techs.length;
    const lost = S.techs.filter((t) => !t._pos).length;
    const approx = S.techs.filter((t) => t._pos && t._pos.how === 'equipe').length;
    const covered = Array.from(S.coverage.keys()).length;
    let msg = n + ' technicien' + (n > 1 ? 's' : '') + ', ' + S.teams.size + ' équipe' + (S.teams.size > 1 ? 's' : '') + ', ' + covered + ' département' + (covered > 1 ? 's' : '') + ' couvert' + (covered > 1 ? 's' : '') + '.';
    if (approx) msg += ' ' + approx + ' position' + (approx > 1 ? 's' : '') + ' estimée' + (approx > 1 ? 's' : '') + ' (adresse manquante).';
    if (lost) msg += ' ' + lost + ' adresse' + (lost > 1 ? 's' : '') + ' introuvable' + (lost > 1 ? 's' : '') + '.';
    if (S.lastChange && S.lastChange.at) msg += ' Dernière modification le ' + new Date(S.lastChange.at).toLocaleDateString('fr-FR') + (S.lastChange.by && S.lastChange.by !== 'import initial' ? ' par ' + S.lastChange.by : '') + '.';
    setStatus(msg);
  }

  function switchTab(name) {
    ['results', 'techs', 'import', 'acces'].forEach((n) => {
      $('#tab-' + n).setAttribute('aria-selected', n === name ? 'true' : 'false');
      $('#view-' + n).hidden = n !== name;
    });
    if (name === 'acces') loadMembers();
  }

  // ------------------------------------------------------------------
  // Événements
  // ------------------------------------------------------------------
  const q = $('#q');
  const debSuggest = debounce((v) => suggest(v), 220);
  q.addEventListener('input', () => { if (str(q.value)) debSuggest(q.value); else closeSuggestions(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSuggest(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSuggest(-1); }
    else if (e.key === 'Escape') closeSuggestions();
  });
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    debSuggest.cancel();
    suggestToken++;
    if (suggestIdx >= 0) pickSuggestion(suggestIdx); else resolveQuery(q.value);
  });
  $('#suggestions').addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) { e.preventDefault(); pickSuggestion(+li.dataset.i); }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search')) closeSuggestions();
    const copy = e.target.closest('.copy');
    if (copy) copyText(copy.dataset.copy, copy);
  });

  $$('.tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => switchTab(b.id.replace('tab-', ''))));
  $('#btn-overview').addEventListener('click', overview);

  const findTech = (id) => S.techs.find((t) => t._id === id);
  $('#results').addEventListener('click', (e) => {
    if (e.target.closest('.copy, a')) return;
    const card = e.target.closest('.card');
    if (!card) return;
    const t = findTech(card.dataset.id);
    if (!t) return;
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'sector') { focusTech(t); return; }
    showRoute(t);
  });
  $('#results').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.classList.contains('card')) { const t = findTech(e.target.dataset.id); if (t) showRoute(t); }
  });
  $('#results').addEventListener('mouseover', (e) => { const c = e.target.closest('.card'); if (c) highlightLine(c.dataset.id, true); });
  $('#results').addEventListener('mouseout', (e) => { const c = e.target.closest('.card'); if (c && !c.contains(e.relatedTarget)) highlightLine(c.dataset.id, false); });

  $('#tech-filter').addEventListener('input', renderTechList);
  $('#tech-list').addEventListener('click', (e) => {
    const row = e.target.closest('.tech-row');
    if (!row) return;
    const t = findTech(row.dataset.id);
    if (!t) return;
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'edit') return openEdit(t);
    if (act && act.dataset.act === 'delete') return deleteTech(t);
    focusTech(t);
  });
  $('#tech-list').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.classList.contains('tech-row')) { const t = findTech(e.target.dataset.id); if (t) focusTech(t); }
  });
  $('#btn-add').addEventListener('click', () => openEdit(null));
  $('#edit-form').addEventListener('submit', saveEdit);
  $('#edit-cancel').addEventListener('click', () => $('#edit-dialog').close());

  $('#file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) handleFile(f); e.target.value = ''; });
  const drop = $('#file-drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
  const pasteBox = $('#paste-input');
  pasteBox.addEventListener('paste', () => setTimeout(() => preparePaste(pasteBox.value), 0));
  $('#paste-go').addEventListener('click', () => preparePaste(pasteBox.value));
  $('#import-mapping').addEventListener('change', (e) => {
    if (e.target.id === 'imp-sheet') return prepareSheet(e.target.value);
    if (e.target.id === 'imp-skip-blocked') { IMP.skipBlocked = e.target.checked; return renderMapping(); }
    const k = e.target.dataset && e.target.dataset.field;
    if (!k) return;
    const v = e.target.value === '' ? null : +e.target.value;
    if (v != null) Object.keys(IMP.mapping).forEach((kk) => { if (IMP.mapping[kk] === v) IMP.mapping[kk] = null; });
    IMP.mapping[k] = v;
    renderMapping();
  });
  $('#import-mapping').addEventListener('click', (e) => {
    if (e.target.id === 'imp-go') doImport();
    if (e.target.id === 'imp-cancel') $('#import-mapping').innerHTML = '';
  });

  $('#btn-export-xlsx').addEventListener('click', exportXLSX);

  async function copyText(text, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (err) { /* rien */ }
      ta.remove();
    }
    const old = btn.textContent; btn.textContent = 'Copié'; setTimeout(() => { btn.textContent = old; }, 1200);
  }

  // ------------------------------------------------------------------
  // Connexion, comptes et accès
  // ------------------------------------------------------------------
  const ROLE_LABEL = { admin: 'Administrateur', lecture: 'Consultation' };

  function showAuth(which) {
    document.body.classList.add('is-locked');
    ['login-form', 'install-form', 'no-access'].forEach((id) => { $('#' + id).hidden = id !== which; });
    const first = $('#' + which + ' input');
    if (first) setTimeout(() => first.focus(), 50);
  }
  function formError(id, msg) { const e = $('#' + id); e.textContent = msg || ''; e.hidden = !msg; }

  async function callAcces(body) {
    const { data, error } = await sb.functions.invoke('acces', { body });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); if (j && j.erreur) msg = j.erreur; } catch (e) { /* message générique */ }
      throw new Error(msg);
    }
    return data;
  }

  async function checkInstall() {
    try { const r = await callAcces({ action: 'etat' }); $('#install-link').hidden = !!r.installe; } catch (e) { /* lien masqué */ }
  }

  let started = false;
  async function enter(session) {
    S.user = session.user;
    const { data: m, error } = await sb.from('membres').select('role,email').eq('user_id', session.user.id).maybeSingle();
    if (error || !m) { showAuth('no-access'); return; }
    S.role = m.role;
    document.body.classList.toggle('is-admin', isAdmin());
    $('#account-who').textContent = (m.email || session.user.email) + ' (' + ROLE_LABEL[m.role] + ')';
    try { await loadTechs(); } catch (e) { setStatus('Impossible de charger la liste : ' + dbError(e)); }
    document.body.classList.remove('is-locked');
    map.invalidateSize();
    if (started) { afterDataChange(); return; }
    started = true;
    restyleDepts(); renderLegend(); renderMarkers(); renderTechList(); updateStatus();
    fitFrance();
    locateTechs();
    if (location.hash.length > 1) {
      const h = decodeURIComponent(location.hash.slice(1));
      q.value = DEPTS.has(h) ? deptLabel(h) : h;
      resolveQuery(h);
    }
  }

  async function logout() {
    store(CFG.geoKey, null);
    await sb.auth.signOut();
    location.replace(location.pathname);
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    formError('login-error');
    const btn = $('#login-btn');
    btn.disabled = true;
    const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    btn.disabled = false;
    if (error) return formError('login-error', /invalid/i.test(error.message) ? 'E-mail ou mot de passe incorrect.' : error.message);
    f.password.value = '';
    await enter(data.session);
  });

  $('#show-install').addEventListener('click', () => showAuth('install-form'));
  $('#back-login').addEventListener('click', () => showAuth('login-form'));
  $('#install-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    formError('install-error');
    if (f.password.value !== f.password2.value) return formError('install-error', 'Les deux mots de passe ne correspondent pas.');
    const btn = $('#install-btn');
    btn.disabled = true;
    try {
      await callAcces({ action: 'installer', code: f.code.value.trim(), email: f.email.value.trim(), motDePasse: f.password.value });
      const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (error) throw error;
      await enter(data.session);
    } catch (err) { formError('install-error', err.message); }
    btn.disabled = false;
  });
  $('#no-access-logout').addEventListener('click', logout);
  $('#btn-logout').addEventListener('click', logout);

  $('#btn-password').addEventListener('click', () => { $('#pwd-form').reset(); formError('pwd-error'); $('#pwd-dialog').showModal(); });
  $('#pwd-cancel').addEventListener('click', () => $('#pwd-dialog').close());
  $('#pwd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    if (f.password.value.length < 8) return formError('pwd-error', 'Au moins 8 caractères.');
    if (f.password.value !== f.password2.value) return formError('pwd-error', 'Les deux mots de passe ne correspondent pas.');
    const { error } = await sb.auth.updateUser({ password: f.password.value });
    if (error) return formError('pwd-error', /same/i.test(error.message) ? 'C\'est déjà votre mot de passe actuel.' : error.message);
    $('#pwd-dialog').close();
    setStatus('Mot de passe modifié.');
  });

  async function loadMembers() {
    const ul = $('#members');
    ul.innerHTML = '<li class="muted">Chargement…</li>';
    const { data, error } = await sb.from('membres').select('user_id,email,role').order('email');
    if (error) { ul.innerHTML = '<li class="warn">' + esc(dbError(error)) + '</li>'; return; }
    ul.innerHTML = data.map((m) => {
      const me = S.user && m.user_id === S.user.id;
      return '<li class="member" data-uid="' + esc(m.user_id) + '" data-email="' + esc(m.email) + '"><span class="email">' + esc(m.email) + (me ? ' <span class="you">(vous)</span>' : '') + '</span>' +
        '<select data-act="role" aria-label="Rôle de ' + esc(m.email) + '"><option value="lecture"' + (m.role === 'lecture' ? ' selected' : '') + '>Consultation</option>' +
        '<option value="admin"' + (m.role === 'admin' ? ' selected' : '') + '>Administrateur</option></select>' +
        '<span class="acts"><button type="button" class="link-btn" data-act="pwd">Donner un nouveau mot de passe</button>' +
        (me ? '' : '<button type="button" class="link-btn danger" data-act="remove">Retirer l\'accès</button>') + '</span></li>';
    }).join('') || '<li class="muted">Personne pour l\'instant.</li>';
  }

  $('#members').addEventListener('change', async (e) => {
    const li = e.target.closest('.member');
    if (!li || e.target.dataset.act !== 'role') return;
    try {
      await callAcces({ action: 'role', user_id: li.dataset.uid, role: e.target.value });
      setStatus('Rôle de ' + li.dataset.email + ' : ' + ROLE_LABEL[e.target.value] + '.');
      if (S.user && li.dataset.uid === S.user.id && e.target.value !== 'admin') location.reload();
    } catch (err) { setStatus(err.message); }
    loadMembers();
  });
  $('#members').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    const li = e.target.closest('.member');
    if (!btn || !li || btn.tagName === 'SELECT') return;
    try {
      if (btn.dataset.act === 'pwd') {
        const pwd = prompt('Nouveau mot de passe pour ' + li.dataset.email + ' (8 caractères minimum) :');
        if (pwd == null) return;
        await callAcces({ action: 'mot_de_passe', user_id: li.dataset.uid, motDePasse: pwd });
        setStatus('Nouveau mot de passe enregistré pour ' + li.dataset.email + '.');
      }
      if (btn.dataset.act === 'remove') {
        if (!confirm('Retirer l\'accès de ' + li.dataset.email + ' ? Son compte sera supprimé.')) return;
        await callAcces({ action: 'supprimer', user_id: li.dataset.uid });
        setStatus('Accès retiré à ' + li.dataset.email + '.');
        loadMembers();
      }
    } catch (err) { setStatus(err.message); }
  });
  $('#member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    formError('member-error');
    const email = f.email.value.trim();
    try {
      await callAcces({ action: 'ajouter', email, motDePasse: f.password.value, role: f.role.value });
      e.target.reset();
      await loadMembers();
      setStatus('Accès créé pour ' + email + '. Transmettez-lui son e-mail et son mot de passe.');
    } catch (err) { formError('member-error', err.message); }
  });

  // Liste rechargée quand on revient sur l'onglet après quelques minutes
  window.addEventListener('focus', () => { if (S.role && Date.now() - S.lastLoad > 120000) refreshFromDb(); });

  // ------------------------------------------------------------------
  // Démarrage
  // ------------------------------------------------------------------
  fitFrance();
  restyleDepts(); renderLegend();
  (async () => {
    const { data } = await sb.auth.getSession();
    if (data && data.session) await enter(data.session);
    else { showAuth('login-form'); checkInstall(); }
    sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && S.role) location.replace(location.pathname); });
  })();

  // Accès pour le débogage depuis la console
  window.carteTechs = { state: S, runSearch, resolveQuery };
})();
