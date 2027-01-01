// Живи данни: малък четец на GTFS-Realtime (protobuf) + опресняване.
const BASE = 'https://gtfs.sofiatraffic.bg/api/v1/';
const td = new TextDecoder();

// Обхожда полетата на едно protobuf съобщение.
function* fields(b, p = 0, e = b.length) {
  const varint = () => { let x = 0, m = 1, c; do { c = b[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  while (p < e) {
    const t = varint(), f = Math.floor(t / 8), w = t & 7;
    if (w === 0) yield [f, varint()];
    else if (w === 2) { const l = varint(); yield [f, b.subarray(p, p + l)]; p += l; }
    else if (w === 5) { yield [f, new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true)]; p += 4; }
    else if (w === 1) { yield [f, new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true)]; p += 8; }
    else throw new Error('Непознат формат');
  }
}
const obj = (b) => { const o = {}; for (const [f, v] of fields(b)) (o[f] ||= []).push(v); return o; };
const str = (v) => (v ? td.decode(v[0]) : '');

function* entities(buf) {
  for (const [f, v] of fields(new Uint8Array(buf))) if (f === 2) yield obj(v);
}

export function parseVehicles(buf) {
  const out = [];
  for (const e of entities(buf)) {
    if (!e[4]) continue;
    const v = obj(e[4][0]), trip = v[1] ? obj(v[1][0]) : {}, pos = v[2] && obj(v[2][0]);
    if (!pos?.[1] || !pos[2]) continue;
    out.push({
      id: (v[8] && str(obj(v[8][0])[1])) || str(e[1]), trip: str(trip[1]), route: str(trip[5]),
      lat: pos[1][0], lon: pos[2][0], speed: pos[5]?.[0], stop: str(v[7]), ts: v[5]?.[0] || 0, occ: v[9]?.[0],
    });
  }
  return out;
}

export function parseTrips(buf) {
  const out = new Map();
  for (const e of entities(buf)) {
    if (!e[3]) continue;
    const u = obj(e[3][0]); if (!u[1]) continue;
    const trip = obj(u[1][0]);
    const cancelled = trip[4]?.[0] === 3, st = [];
    for (const s of u[2] || []) {
      const o = obj(s), when = o[3] || o[2], t = when && obj(when[0])[2]?.[0];
      if (t && o[4]) st.push([str(o[4]), t]);
    }
    out.set(str(trip[1]), { route: str(trip[5]), cancelled, st });
  }
  return out;
}

export function parseAlerts(buf) {
  const out = [], seen = new Map();
  for (const e of entities(buf)) {
    if (!e[5]) continue;
    const a = obj(e[5][0]);
    const text = (f) => {
      const tr = f ? (obj(f[0])[1] || []).map((x) => obj(x)) : [];
      const pick = tr.find((x) => str(x[2]) === 'bg') || tr[0];
      return pick ? plain(str(pick[1])) : '';
    };
    const ent = (a[5] || []).map((x) => obj(x));
    const x = {
      id: str(e[1]), title: text(a[10]), text: text(a[11]),
      routes: [...new Set(ent.map((x) => str(x[2])).filter(Boolean))], stops: [...new Set(ent.map((x) => str(x[5])).filter(Boolean))],
      periods: (a[1] || []).map((x) => { const o = obj(x); return [o[1]?.[0] || 0, o[2]?.[0] || 0]; }),
    };
    // градът праща едно и също съобщение по веднъж за всяка линия: събираме ги в едно
    const key = x.title + '|' + x.text + '|' + x.periods.join(';'), o = seen.get(key);
    if (o) { o.routes = [...new Set([...o.routes, ...x.routes])]; o.stops = [...new Set([...o.stops, ...x.stops])]; continue; }
    seen.set(key, x); out.push(x);
  }
  return out;
}

// Текстовете идват като HTML; взимаме само чистия текст.
function plain(html) {
  const doc = new DOMParser().parseFromString(html.replace(/<\/(p|li|div)>|<br\s*\/?>/gi, '$&\n'), 'text/html');
  doc.querySelectorAll('script,style').forEach((x) => x.remove());
  return doc.body.textContent.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

async function get(name) {
  const r = await fetch(BASE + name, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.arrayBuffer();
}

/** Състояние на живите данни. Колите се теглят често, прогнозите само когато някой екран ги ползва. */
export const live = { vehicles: [], byTrip: new Map(), trips: new Map(), alerts: [], vAt: 0, tAt: 0, aAt: 0, failed: false, tFailed: false, skew: 0 };
let needTrips = false, onChange = () => {}, busyV = false, busyT = false;

async function pullVehicles() {
  if (busyV) return; busyV = true;
  try {
    live.vehicles = parseVehicles(await get('vehicle-positions'));
    const now = Date.now() / 1000 + live.skew;
    live.byTrip = new Map(live.vehicles.filter((v) => v.trip && now - v.ts < 120).map((v) => [v.trip, v])); // спрял GPS не е „на живо“
    live.vAt = Date.now(); live.failed = false; onChange('v');
  } catch { live.failed = true; onChange('err'); } finally { busyV = false; }
}
async function pullTrips() {
  if (busyT) return; busyT = true;
  try { live.trips = parseTrips(await get('trip-updates')); live.tAt = Date.now(); live.tFailed = false; onChange('t'); } catch { live.tFailed = true; /* пробваме пак след малко */ } finally { busyT = false; }
}
async function pullAlerts() {
  try { live.alerts = parseAlerts(await get('alerts')); live.aAt = Date.now(); onChange('a'); } catch { /* пробваме пак */ }
}

function tick() {
  if (document.hidden) return;
  const now = Date.now();
  // градът обновява GPS-а на ~4 сек; прогнозите са голям файл, затова са по-рядко
  if (now - live.vAt > 4500) pullVehicles();
  if (needTrips && now - live.tAt > 14500) pullTrips();
  if (now - live.aAt > 600000) pullAlerts();
}
export function startLive(cb) {
  onChange = cb; tick(); setInterval(tick, 2500);
  document.addEventListener('visibilitychange', tick);
}
export const wanted = () => needTrips;
export function wantTrips(on) { needTrips = on; if (on) tick(); }
/** Изчаква прогнозите, но не повече от ms. */
export async function freshTrips(ms = 4000) {
  if (Date.now() - live.tAt < 15000) return;
  await Promise.race([pullTrips(), new Promise((r) => setTimeout(r, ms))]);
}
