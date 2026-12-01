// Géométrie : trouver les stations proches du tracé d'un itinéraire.
// Projection équirectangulaire locale (précision largement suffisante pour
// un couloir de quelques km) + grille spatiale pour rester rapide même sur
// un Lille–Marseille (des milliers de segments × des milliers de stations).

const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON_EQ = 111.32;
const CELL_KM = 2;

export function buildRouteIndex(coords) {
  const lat0 = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  const kx = KM_PER_DEG_LON_EQ * Math.cos((lat0 * Math.PI) / 180);
  const ky = KM_PER_DEG_LAT;
  const pts = coords.map(([lon, lat]) => [lon * kx, lat * ky]);

  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }

  const grid = new Map();
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const x0 = Math.floor(Math.min(ax, bx) / CELL_KM), x1 = Math.floor(Math.max(ax, bx) / CELL_KM);
    const y0 = Math.floor(Math.min(ay, by) / CELL_KM), y1 = Math.floor(Math.max(ay, by) / CELL_KM);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const k = x + "," + y;
        let cell = grid.get(k);
        if (!cell) grid.set(k, (cell = []));
        cell.push(i);
      }
    }
  }

  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  return { pts, cum, grid, kx, ky, total: cum[cum.length - 1], bbox: [minLon, minLat, maxLon, maxLat] };
}

/**
 * Distance (km) d'un point au tracé et position le long du trajet (km depuis le départ).
 * Renvoie null si le point est à plus de maxKm.
 */
export function locateOnRoute(index, lon, lat, maxKm) {
  const px = lon * index.kx, py = lat * index.ky;
  const r = Math.ceil(maxKm / CELL_KM);
  const cx = Math.floor(px / CELL_KM), cy = Math.floor(py / CELL_KM);
  let best = Infinity, along = 0;
  const seen = new Set();

  for (let x = cx - r; x <= cx + r; x++) {
    for (let y = cy - r; y <= cy + r; y++) {
      const cell = index.grid.get(x + "," + y);
      if (!cell) continue;
      for (const i of cell) {
        if (seen.has(i)) continue;
        seen.add(i);
        const [ax, ay] = index.pts[i];
        const [bx, by] = index.pts[i + 1];
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
        if (d < best) {
          best = d;
          along = index.cum[i] + t * Math.sqrt(len2);
        }
      }
    }
  }
  return best <= maxKm ? { dist: best, along } : null;
}

/**
 * Stations situées dans le couloir autour du trajet et qui vendent au moins
 * un des carburants demandés (`fuels` : tableau, ex. ["e10", "sp95", "sp98"]).
 */
export function stationsAlongRoute(index, stations, fuels, maxKm) {
  const marginLat = maxKm / KM_PER_DEG_LAT;
  const marginLon = maxKm / index.kx;
  const [minLon, minLat, maxLon, maxLat] = index.bbox;
  const out = [];
  for (const s of stations) {
    if (!fuels.some((f) => s.p[f])) continue;
    if (s.lo < minLon - marginLon || s.lo > maxLon + marginLon) continue;
    if (s.la < minLat - marginLat || s.la > maxLat + marginLat) continue;
    const loc = locateOnRoute(index, s.lo, s.la, maxKm);
    if (loc) out.push({ ...s, dist: loc.dist, along: loc.along });
  }
  return out;
}
