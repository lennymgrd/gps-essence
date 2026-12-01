// Appels réseau : prix (JSON statique généré par la GitHub Action),
// géocodage et itinéraire (Géoplateforme IGN, gratuit, sans clé).

const GEOPF = "https://data.geopf.fr";

let stationsPromise = null;
export function loadStations() {
  stationsPromise ??= fetch("data/stations.json", { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error("Impossible de charger les prix (" + r.status + ")");
    return r.json();
  });
  return stationsPromise;
}

/** Suggestions d'adresses / villes pour l'autocomplétion. */
export async function geocode(query, signal) {
  const url = `${GEOPF}/geocodage/search?q=${encodeURIComponent(query)}&limit=5&autocomplete=1`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error("Géocodage indisponible");
  const data = await r.json();
  return data.features.map((f) => ({
    label: f.properties.label,
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
  }));
}

/**
 * Itinéraire voiture. `via` = point intermédiaire optionnel {lat, lon}.
 * Renvoie { coords: [[lon, lat], ...], distance (m), duration (s) }.
 */
export async function route(from, to, via = null, { geometry = true } = {}) {
  const p = new URLSearchParams({
    resource: "bdtopo-osrm",
    profile: "car",
    optimization: "fastest",
    start: `${from.lon},${from.lat}`,
    end: `${to.lon},${to.lat}`,
    geometryFormat: "geojson",
    getSteps: "false",
    getBbox: "false",
  });
  if (via) p.set("intermediates", `${via.lon},${via.lat}`);
  const r = await fetch(`${GEOPF}/navigation/itineraire?${p}`);
  if (!r.ok) throw new Error("Calcul d'itinéraire impossible (" + r.status + ")");
  const d = await r.json();
  return {
    coords: geometry ? d.geometry.coordinates : null,
    distance: d.distance,
    duration: d.duration,
  };
}

export function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Géolocalisation non disponible"));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => reject(new Error("Position refusée ou introuvable")),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  });
}
