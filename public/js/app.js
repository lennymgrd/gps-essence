import { loadStations, geocode, route, currentPosition } from "./api.js";
import { buildRouteIndex, stationsAlongRoute } from "./geo.js";

// ---------------------------------------------------------------------------
// Constantes & état
// ---------------------------------------------------------------------------
const FUELS = [
  ["gazole", "Gazole"], ["e10", "E10"], ["sp95", "SP95"],
  ["sp98", "SP98"], ["e85", "E85"], ["gplc", "GPL"],
];
const FUEL_LABEL = Object.fromEntries(FUELS);
const ENGINE_FUELS = { diesel: ["gazole"], gpl: ["gplc"], e85: ["e85"] }; // essence : cases à cocher

const ROAD_FACTOR = 1.4;   // détour estimé = 2 × écart à vol d'oiseau × facteur
const REFINE_TOP = 6;      // nb de stations dont on calcule le vrai détour
const STALE_DAYS = 3;      // au-delà, le prix est signalé comme ancien
const MAX_RESULTS = 40;

const LS_SETTINGS = "gpsessence.settings";
const LS_FAVS = "gpsessence.favorites";
const LS_VEHICLES = "gpsessence.vehicles";

const settings = Object.assign(
  { fuel: "gazole", maxKm: 1, litres: 40, conso: 6.5, sort: "cost", vehicleId: null },
  JSON.parse(localStorage.getItem(LS_SETTINGS) || "{}")
);
let favorites = JSON.parse(localStorage.getItem(LS_FAVS) || "[]");
let vehicles = JSON.parse(localStorage.getItem(LS_VEHICLES) || "[]");

const HERE = { here: true, label: "Ma position" };
const places = { from: null, to: null };   // lieu sélectionné pour chaque champ
let current = null;                         // dernier résultat calculé
let searchSeq = 0;

const $ = (sel) => document.querySelector(sel);
const fmtEUR = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const fmtNum = (n, d = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });
const fmtPrice = (p) => p.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const fmtKm = (km) => km < 1 ? `${Math.round(km * 1000)} m` : `${fmtNum(km)} km`;
const fmtDuration = (s) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

function saveSettings() { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); }
function saveFavs() { localStorage.setItem(LS_FAVS, JSON.stringify(favorites)); }
function saveVehicles() { localStorage.setItem(LS_VEHICLES, JSON.stringify(vehicles)); }

function setStatus(msg, isError = false) {
  const el = $("#status");
  el.textContent = msg || "";
  el.classList.toggle("error", isError);
}

// ---------------------------------------------------------------------------
// Voiture active → carburants, conso, litres
// ---------------------------------------------------------------------------
function activeVehicle() {
  return vehicles.find((v) => v.id === settings.vehicleId) || null;
}

function profile() {
  const v = activeVehicle();
  if (v) return { fuels: v.fuels, conso: v.conso, litres: v.litres, name: v.name };
  return { fuels: [settings.fuel], conso: settings.conso, litres: settings.litres, name: null };
}

const fuelsText = (fuels) => fuels.map((f) => FUEL_LABEL[f]).join(", ");

// ---------------------------------------------------------------------------
// Carte
// ---------------------------------------------------------------------------
const map = L.map("map", { zoomControl: true, zoomSnap: 0.25 }).setView([46.6, 2.4], 6);
L.tileLayer(
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
  { maxZoom: 19, attribution: '&copy; <a href="https://www.ign.fr/">IGN</a>' }
).addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const stationLayer = L.layerGroup().addTo(map);
const markers = new Map();

// ---------------------------------------------------------------------------
// Sélecteur de voiture / carburant
// ---------------------------------------------------------------------------
function renderVehiclePicker() {
  const v = activeVehicle();
  const box = $("#vehicles");
  if (vehicles.length) {
    box.innerHTML = vehicles.map((x) =>
      `<button type="button" role="radio" data-vehicle="${esc(x.id)}" aria-checked="${x.id === settings.vehicleId}">
        <strong>${esc(x.name)}</strong><span>${esc(fuelsText(x.fuels))} · ${fmtNum(x.conso)} L/100</span>
      </button>`).join("") +
      `<button type="button" role="radio" data-vehicle="" aria-checked="${!v}"><strong>Autre</strong><span>choisir le carburant</span></button>`;
  } else {
    box.innerHTML = `<button type="button" class="add" data-add-vehicle>+ Ajouter ma voiture</button>`;
  }
  $("#fuels").hidden = !!v;
  document.querySelectorAll(".manual-only").forEach((el) => { el.hidden = !!v; });
  $("#fuels").innerHTML = FUELS.map(([id, label]) =>
    `<button type="button" role="radio" data-fuel="${id}" aria-checked="${id === settings.fuel}">${label}</button>`
  ).join("");
}

$("#vehicles").addEventListener("click", (e) => {
  if (e.target.closest("[data-add-vehicle]")) { openGarage(true); return; }
  const b = e.target.closest("button[data-vehicle]");
  if (!b) return;
  settings.vehicleId = b.dataset.vehicle || null;
  saveSettings();
  renderVehiclePicker();
  if (current) search();
});

$("#fuels").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-fuel]");
  if (!b) return;
  settings.fuel = b.dataset.fuel;
  saveSettings();
  renderVehiclePicker();
  if (current) search();
});

// ---------------------------------------------------------------------------
// Fenêtre « Mes voitures »
// ---------------------------------------------------------------------------
const garage = $("#garage");
const vForm = $("#vehicle-form");
let editingId = null;

function openGarage(directToForm = false) {
  if (directToForm || !vehicles.length) showVehicleForm(null);
  else showGarageList();
  if (!garage.open) garage.showModal();
}

function showGarageList() {
  $("#garage-list-view").hidden = false;
  vForm.hidden = true;
  $("#garage-empty").hidden = vehicles.length > 0;
  $("#garage-list").innerHTML = vehicles.map((v) =>
    `<li><div><strong>${esc(v.name)}</strong>
      <span>${esc(fuelsText(v.fuels))} · ${fmtNum(v.conso)} L/100 km · plein de ${v.litres} L</span></div>
      <button type="button" class="ghost" data-edit="${esc(v.id)}">Modifier</button></li>`).join("");
}

function showVehicleForm(v) {
  editingId = v?.id ?? null;
  $("#garage-list-view").hidden = true;
  vForm.hidden = false;
  $("#vehicle-form-title").textContent = v ? `Modifier ${v.name}` : "Ajouter une voiture";
  $("#v-delete").hidden = !v;
  $("#v-name").value = v?.name ?? "";
  $("#v-conso").value = v?.conso ?? "";
  $("#v-conso").placeholder = "ex. 6,5";
  $("#v-litres").value = v?.litres ?? "";
  $("#v-litres").placeholder = "ex. 40";
  const engine = v?.engine ?? "essence";
  vForm.querySelector(`input[name="engine"][value="${engine}"]`).checked = true;
  const petrol = engine === "essence" ? v?.fuels ?? ["e10", "sp95", "sp98"] : ["e10", "sp95", "sp98"];
  vForm.querySelectorAll('input[name="pfuel"]').forEach((cb) => { cb.checked = petrol.includes(cb.value); });
  $("#v-petrol").hidden = engine !== "essence";
  setTimeout(() => $("#v-name").focus(), 50);
}

$("#open-garage").addEventListener("click", () => openGarage());
$("#add-vehicle").addEventListener("click", () => showVehicleForm(null));
$("#garage-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-edit]");
  if (b) showVehicleForm(vehicles.find((v) => v.id === b.dataset.edit));
});
garage.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]") || e.target === garage) garage.close();
});
$("#v-engine").addEventListener("change", () => {
  $("#v-petrol").hidden = vForm.engine.value !== "essence";
});
$("#v-cancel").addEventListener("click", () => {
  if (vehicles.length) showGarageList(); else garage.close();
});
$("#v-delete").addEventListener("click", () => {
  const v = vehicles.find((x) => x.id === editingId);
  if (!v || !confirm(`Supprimer ${v.name} ?`)) return;
  vehicles = vehicles.filter((x) => x.id !== editingId);
  if (settings.vehicleId === editingId) settings.vehicleId = vehicles[0]?.id ?? null;
  saveVehicles(); saveSettings();
  renderVehiclePicker();
  if (vehicles.length) showGarageList(); else garage.close();
  if (current) search();
});

vForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const engine = vForm.engine.value;
  const fuels = engine === "essence"
    ? [...vForm.querySelectorAll('input[name="pfuel"]:checked')].map((cb) => cb.value)
    : ENGINE_FUELS[engine];
  if (!fuels.length) { alert("Coche au moins un carburant."); return; }
  const data = {
    name: $("#v-name").value.trim(),
    engine,
    fuels,
    conso: Number($("#v-conso").value),
    litres: Number($("#v-litres").value),
  };
  if (editingId) {
    Object.assign(vehicles.find((v) => v.id === editingId), data);
  } else {
    const id = Date.now().toString(36);
    vehicles.push({ id, ...data });
    settings.vehicleId = id;   // la voiture qu'on vient d'ajouter devient la voiture active
  }
  saveVehicles(); saveSettings();
  renderVehiclePicker();
  garage.close();
  if (current) search();
});

// ---------------------------------------------------------------------------
// Réglages & autocomplétion
// ---------------------------------------------------------------------------
for (const id of ["maxKm", "litres", "conso", "sort"]) {
  const el = $("#" + id);
  el.value = settings[id];
  el.addEventListener("change", () => {
    settings[id] = id === "sort" ? el.value : Number(el.value);
    saveSettings();
    if (!current) return;
    if (id === "maxKm") return search();
    current.profile = profile();
    computeCosts(current.results);
    renderResults();
  });
}

function setPlace(field, place) {
  places[field] = place;
  const input = $("#" + field);
  input.value = place ? place.label : "";
  input.classList.toggle("is-here", !!place?.here);
}

function setupAutocomplete(field) {
  const input = $("#" + field);
  const list = $(`#${field}-sugg`);
  let items = [], active = -1, timer = null, ctrl = null;

  const close = () => { list.hidden = true; active = -1; };
  const render = () => {
    list.innerHTML = items.map((it, i) =>
      `<li role="option" data-i="${i}" aria-selected="${i === active}">${esc(it.label)}</li>`).join("");
    list.hidden = items.length === 0;
  };
  const pick = (i) => {
    setPlace(field, items[i]);
    close();
    if (field === "from") $("#to").focus();
  };

  input.addEventListener("input", () => {
    places[field] = null;
    input.classList.remove("is-here");
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { items = []; close(); return; }
    timer = setTimeout(async () => {
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        items = await geocode(q, ctrl.signal);
        active = -1;
        render();
      } catch (e) { if (e.name !== "AbortError") close(); }
    }, 220);
  });
  input.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown") { active = (active + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = (active - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if (e.key === "Enter" && active >= 0) { pick(active); e.preventDefault(); }
    else if (e.key === "Escape") close();
  });
  list.addEventListener("pointerdown", (e) => {
    const li = e.target.closest("li");
    if (li) { e.preventDefault(); pick(Number(li.dataset.i)); }
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
  input.addEventListener("focus", () => { if (places[field]?.here) input.select(); });
}
setupAutocomplete("from");
setupAutocomplete("to");

$("#locate").addEventListener("click", () => setPlace("from", HERE));
$("#swap").addEventListener("click", () => {
  const f = places.from, t = places.to;
  const fv = $("#from").value, tv = $("#to").value;
  setPlace("from", t); setPlace("to", f);
  if (!t) $("#from").value = tv;
  if (!f) $("#to").value = fv;
});

async function resolvePlace(field) {
  const p = places[field];
  if (p?.here) return { ...(await currentPosition()), label: "Ma position", here: true };
  if (p) return p;
  const q = $("#" + field).value.trim();
  if (!q) throw new Error(field === "from" ? "Indique un point de départ." : "Indique où tu vas.");
  const [first] = await geocode(q);
  if (!first) throw new Error(`Adresse introuvable : « ${q} ».`);
  setPlace(field, first);
  return first;
}

// ---------------------------------------------------------------------------
// Recherche
// ---------------------------------------------------------------------------
$("#trip").addEventListener("submit", (e) => { e.preventDefault(); search(); });

async function search() {
  const seq = ++searchSeq;
  const btn = $("#go");
  btn.disabled = true;
  setStatus("Calcul de l'itinéraire…");
  try {
    const prof = profile();
    const [from, to] = await Promise.all([resolvePlace("from"), resolvePlace("to")]);
    const [data, base] = await Promise.all([loadStations(), route(from, to)]);
    if (seq !== searchSeq) return;

    const index = buildRouteIndex(base.coords);
    const results = stationsAlongRoute(index, data.stations, prof.fuels, settings.maxKm);
    for (const s of results) {
      // Carburant le moins cher parmi ceux que la voiture accepte
      let best = null;
      for (const f of prof.fuels) {
        const p = s.p[f];
        if (p && (!best || p[0] < best[1])) best = [f, p[0], p[1]];
      }
      [s.fuel, s.price, s.maj] = best;
      s.detourKm = 2 * s.dist * ROAD_FACTOR;
      s.detourS = null;
      s.exact = false;
    }
    current = { from, to, base, results, profile: prof };
    computeCosts(results);
    drawRoute(base.coords);
    renderResults(true);

    if (!results.length) {
      setStatus(`Aucune station à moins de ${fmtKm(settings.maxKm)} de la route. Tu peux augmenter l'écart dans les réglages.`);
      return;
    }
    setStatus("Calcul des détours…");
    await refineDetours(seq);
    if (seq === searchSeq) setStatus("");
  } catch (err) {
    if (seq === searchSeq) setStatus(err.message || String(err), true);
    console.error(err);
  } finally {
    if (seq === searchSeq) btn.disabled = false;
  }
}

function computeCosts(results) {
  const { conso, litres } = current.profile;
  for (const s of results) {
    s.detourCost = s.detourKm * (conso / 100) * s.price;
    s.cost = s.price * litres + s.detourCost;
  }
}

function sorted(results) {
  const key = { cost: (s) => s.cost, price: (s) => s.price, along: (s) => s.along }[settings.sort];
  return [...results].sort((a, b) => key(a) - key(b) || a.price - b.price);
}

/** Calcule le vrai détour (itinéraire via la station) pour les meilleures stations. */
async function refineDetours(seq) {
  const done = new Set();
  // Si une station vérifiée recule au classement, la suivante est vérifiée à son tour.
  for (let round = 0; round < 3; round++) {
    const byCost = [...current.results].sort((a, b) => a.cost - b.cost);
    const todo = byCost.slice(0, REFINE_TOP).filter((s) => !done.has(s.i));
    if (!todo.length) break;
    await Promise.all(todo.map(async (s) => {
      done.add(s.i);
      try {
        const r = await route(current.from, current.to, { lat: s.la, lon: s.lo }, { geometry: false });
        s.detourKm = Math.max(0, (r.distance - current.base.distance) / 1000);
        s.detourS = Math.max(0, r.duration - current.base.duration);
        s.exact = true;
      } catch { /* on garde l'estimation */ }
    }));
    if (seq !== searchSeq) return;
    computeCosts(current.results);
    renderResults();
  }
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------
function drawRoute(coords) {
  routeLayer.clearLayers();
  const latlngs = coords.map(([lo, la]) => [la, lo]);
  const line = L.polyline(latlngs, { color: "#2563eb", weight: 6, opacity: .9 });
  // routeLayer.getLayers()[0] doit rester le tracé (utilisé pour recadrer la carte)
  line.addTo(routeLayer);
  L.polyline(latlngs, { color: "#fff", weight: 10, opacity: .9, interactive: false }).addTo(routeLayer).bringToBack();
  const [s, e] = [coords[0], coords[coords.length - 1]];
  L.circleMarker([s[1], s[0]], { radius: 7, color: "#0f766e", fillColor: "#fff", fillOpacity: 1, weight: 3 }).addTo(routeLayer);
  L.circleMarker([e[1], e[0]], { radius: 7, color: "#fff", fillColor: "#0f766e", fillOpacity: 1, weight: 3 }).addTo(routeLayer);
  map.fitBounds(line.getBounds(), { padding: [30, 30] });
}

function priceClass(price, min, max) {
  if (max - min < 0.005) return "cheap";
  const r = (price - min) / (max - min);
  return r < 0.34 ? "cheap" : r < 0.67 ? "mid" : "pricey";
}

function ageLabel(ts) {
  const days = Math.floor((Date.now() / 1000 - ts) / 86400);
  if (days <= 0) return "prix du jour";
  if (days === 1) return "prix d'hier";
  return `prix d'il y a ${days} j`;
}

function navLinks(s) {
  const o = current.from, d = current.to;
  const g = new URL("https://www.google.com/maps/dir/");
  g.searchParams.set("api", "1");
  g.searchParams.set("origin", `${o.lat},${o.lon}`);
  g.searchParams.set("destination", `${d.lat},${d.lon}`);
  g.searchParams.set("waypoints", `${s.la},${s.lo}`);
  g.searchParams.set("travelmode", "driving");
  const waze = `https://waze.com/ul?ll=${s.la},${s.lo}&navigate=yes`;
  return { google: g.toString(), waze };
}

function renderResults(fresh = false) {
  const { results, base, profile: prof } = current;
  $("#results").hidden = false;

  const n = `${results.length} station${results.length > 1 ? "s" : ""} sur la route`;
  $("#sum-main").textContent = prof.name ? `${prof.name} : ${n}` : `${FUEL_LABEL[prof.fuels[0]]} : ${n}`;
  $("#sum-sub").textContent = `${fmtKm(base.distance / 1000)}, ${fmtDuration(base.duration)}. ${current.from.label} → ${current.to.label}`;

  const order = sorted(results);
  const list = order.slice(0, MAX_RESULTS);
  const prices = results.map((s) => s.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const multiFuel = prof.fuels.length > 1;

  // Écart entre le plein le moins cher et le plus cher du trajet
  const sav = $("#savings");
  if (results.length >= 2) {
    const costs = results.map((s) => s.cost);
    const lo = Math.min(...costs), hi = Math.max(...costs);
    sav.hidden = hi - lo < 0.5;
    sav.innerHTML = `Sur ce trajet, un plein de ${prof.litres} L coûte entre <strong>${fmtEUR.format(lo)}</strong> et ${fmtEUR.format(hi)}, détour compris.`;
  } else sav.hidden = true;

  const bestId = order[0]?.i;
  $("#list").innerHTML = list.map((s, idx) => {
    const cls = priceClass(s.price, min, max);
    const links = navLinks(s);
    const stale = (Date.now() / 1000 - s.maj) / 86400 > STALE_DAYS;
    const detour = s.detourKm < 0.15 ? "sur la route"
      : `${s.exact ? "" : "≈ "}+${fmtKm(s.detourKm)}${s.detourS != null ? ` / +${Math.max(1, Math.round(s.detourS / 60))} min` : ""} de détour`;
    return `<li class="station ${s.i === bestId && settings.sort === "cost" ? "best" : ""}" data-id="${s.i}">
      <span class="rank">${idx + 1}</span>
      <span class="price ${cls}">${fmtPrice(s.price)} <small>€/L${multiFuel ? ` · ${FUEL_LABEL[s.fuel]}` : ""}</small></span>
      <span class="actions">
        <a class="go" href="${esc(links.google)}" target="_blank" rel="noopener">Y aller</a>
        <a href="${esc(links.waze)}" target="_blank" rel="noopener">Waze</a>
      </span>
      <span class="addr">${esc(titleCase(s.a))}, ${esc(s.v)}</span>
      <span class="meta">
        <span>km ${Math.round(s.along)}</span>
        <span>${detour}</span>
        <span>Plein de ${prof.litres} L : <strong>${fmtEUR.format(s.cost)}</strong></span>
        ${s.h ? '<span class="badge">24/24</span>' : ""}
        <span class="${stale ? "stale" : ""}">${ageLabel(s.maj)}</span>
      </span>
    </li>`;
  }).join("");

  // Étiquette de prix pour les 10 meilleures, simple point pour les autres (lisibilité en ville)
  stationLayer.clearLayers();
  markers.clear();
  const rank = new Map(order.map((s, i) => [s.i, i]));
  for (const s of results) {
    const cls = priceClass(s.price, min, max);
    const r = rank.get(s.i);
    const html = r < 10
      ? `<span class="price-pin ${cls} ${r < 3 ? "top" : ""}">${s.price.toFixed(3).replace(".", ",")}</span>`
      : `<span class="price-dot ${cls}" title="${s.price.toFixed(3).replace(".", ",")} €/L"></span>`;
    const icon = L.divIcon({ className: "", html, iconSize: null });
    const m = L.marker([s.la, s.lo], { icon, zIndexOffset: 1000 - r * 10, riseOnHover: true })
      .on("click", () => focusStation(s.i, true))
      .addTo(stationLayer);
    markers.set(s.i, m);
  }
  if (fresh) $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
}

function focusStation(id, fromMap = false) {
  document.querySelectorAll(".station.focus").forEach((el) => el.classList.remove("focus"));
  document.querySelectorAll(".price-pin.focus, .price-dot.focus").forEach((el) => el.classList.remove("focus"));
  const li = document.querySelector(`.station[data-id="${id}"]`);
  li?.classList.add("focus");
  const m = markers.get(id);
  m?.getElement()?.querySelector(".price-pin, .price-dot")?.classList.add("focus");
  if (fromMap) {
    if (li && !document.body.classList.contains("view-map")) li.scrollIntoView({ behavior: "smooth", block: "center" });
  } else if (m) {
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 14));
  }
}

$("#list").addEventListener("click", (e) => {
  if (e.target.closest("a")) return;
  const li = e.target.closest(".station");
  if (li) focusStation(Number(li.dataset.id));
});

document.querySelector(".view-toggle").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-view]");
  if (!b) return;
  document.querySelectorAll(".view-toggle button").forEach((x) => x.classList.toggle("active", x === b));
  document.body.classList.toggle("view-map", b.dataset.view === "map");
  if (b.dataset.view === "map") {
    $(".view-toggle").scrollIntoView({ behavior: "smooth", block: "start" });
    // La carte était masquée : Leaflet doit recalculer sa taille une fois affichée.
    requestAnimationFrame(() => {
      map.invalidateSize({ pan: false });
      const line = routeLayer.getLayers()[0];
      if (line) map.fitBounds(line.getBounds(), { padding: [30, 30], animate: false });
    });
  }
});

// ---------------------------------------------------------------------------
// Trajets enregistrés
// ---------------------------------------------------------------------------
const placeForStorage = (p) => p.here ? HERE : { label: p.label, lat: p.lat, lon: p.lon };

function renderFavorites() {
  $("#favorites").innerHTML = favorites.map((f, i) =>
    `<span class="chip"><button type="button" data-fav="${i}">★ ${esc(f.name)}</button><button type="button" class="del" data-del="${i}" aria-label="Supprimer ${esc(f.name)}">×</button></span>`
  ).join("");
}
$("#favorites").addEventListener("click", (e) => {
  const fav = e.target.closest("[data-fav]");
  const del = e.target.closest("[data-del]");
  if (fav) {
    const f = favorites[Number(fav.dataset.fav)];
    setPlace("from", f.from);
    setPlace("to", f.to);
    search();
  } else if (del) {
    const f = favorites[Number(del.dataset.del)];
    if (confirm(`Supprimer le trajet « ${f.name} » ?`)) {
      favorites.splice(Number(del.dataset.del), 1);
      saveFavs();
      renderFavorites();
    }
  }
});
$("#save-fav").addEventListener("click", () => {
  if (!current) return;
  const name = prompt("Nom du trajet (ex. « Retour maison ») :", "");
  if (!name?.trim()) return;
  favorites.push({ name: name.trim(), from: placeForStorage(current.from), to: placeForStorage(current.to) });
  saveFavs();
  renderFavorites();
  setStatus(`« ${name.trim()} » est enregistré en haut de la page.`);
});

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------
if (settings.vehicleId && !activeVehicle()) settings.vehicleId = null;
renderVehiclePicker();
renderFavorites();
if (!places.from) setPlace("from", HERE);

loadStations().then((d) => {
  const mins = Math.round((Date.now() / 1000 - d.updated) / 60);
  $("#freshness").textContent = mins < 60 ? `Prix mis à jour il y a ${mins} min`
    : `Prix du ${new Date(d.updated * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`;
}).catch((e) => setStatus(e.message, true));

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
