// Разписание: зареждане, часове в София, табло за спирка, търсене.
import { live } from './rt.js';

export let net = null, meta = null;
export let stopById = new Map(), routeById = new Map();
export let atStop = [];           // спирка -> [[шаблон, позиция], ...]
export let routePats = [];        // линия -> [шаблони]
export const TYPES = { 1: 'Метро', 0: 'Трамваи', 11: 'Тролеи', 3: 'Автобуси' };

const fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' });
const fmtParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const nowSec = () => Date.now() / 1000 + live.skew;
/** Ако часовникът на телефона е грешен, всички минути биха били грешни. Сверяваме го със сървъра. */
export async function syncClock() {
  try {
    const a = Date.now(), r = await fetch('data/meta.json?t=' + a, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(4000) }), b = Date.now();
    const off = (Date.parse(r.headers.get('date')) + 500 - (a + b) / 2) / 1000;
    live.skew = Math.abs(off) > 5 && b - a < 3000 ? off : 0;
  } catch { /* остава часовникът на телефона */ }
}
export const dayOf = (sec) => fmtDay.format(sec * 1000).replaceAll('-', '');
export const clock = (sec) => fmtParts.format(sec * 1000);
export const shiftDay = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) + n)).toISOString().slice(0, 10).replaceAll('-', '');

/** Начало на транспортния ден (по GTFS: обяд минус 12 часа), в секунди. */
export function dayStart(d) {
  const noonUtc = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6), 12) / 1000;
  const [h, m] = clock(noonUtc).split(':');
  return noonUtc - ((+h - 12) * 3600 + +m * 60) - 43200;
}
/** 'YYYYMMDD' + 'HH:MM' софийско време -> секунди */
export function sofiaTime(d, hm) {
  const [h, m] = hm.split(':');
  const guess = dayStart(d) + h * 3600 + m * 60;
  const [h2, m2] = clock(guess).split(':');
  let diff = (h * 60 + +m) - (h2 * 60 + +m2);
  if (diff > 720) diff -= 1440; if (diff < -720) diff += 1440;
  return guess + diff * 60;
}

async function json(path) {
  const r = await fetch('data/' + path);
  if (!r.ok) throw new Error(path + ' ' + r.status);
  return r.json();
}

export async function loadNet() {
  const m = await fetch('data/meta.json', { cache: 'no-cache' });
  if (!m.ok) throw new Error('meta ' + m.status);
  meta = await m.json();
  net = await json('net.json?v=' + meta.v);
  net.stops.forEach((s, i) => stopById.set(s[0], i));
  net.routes.forEach((r, i) => routeById.set(r[0], i));
  atStop = net.stops.map(() => []); routePats = net.routes.map(() => []);
  net.patterns.forEach((p, i) => { routePats[p[0]].push(i); p[2].forEach((s, k) => atStop[s].push([i, k])); });
  net.routes.forEach((r, i) => { r.key = i; });
}

const shapeCache = new Map();
export function shapesOf(route) {
  if (!shapeCache.has(route)) shapeCache.set(route, json(`shapes/${route}.json?v=${meta.v}`).catch((e) => { shapeCache.delete(route); throw e; }));
  return shapeCache.get(route);
}
export function decodeLine(s) {
  const out = []; let i = 0, a = 0, o = 0;
  const next = () => { let r = 0, sh = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { a += next(); o += next(); out.push([a / 1e5, o / 1e5]); }
  return out;
}

/* ---------- разписание за период ---------- */
const dayCache = new Map();
function loadDay(d) {
  if (!meta.days.includes(d)) return Promise.resolve(null);
  if (!dayCache.has(d)) dayCache.set(d, json(`day/${d}.json?v=${meta.v}`).then((j) => {
    if (j.v && j.v !== meta.v) throw new Error('Има ново разписание'); // сайтът се е обновил, докато е бил отворен
    j.cum = j.prof.map((p) => { const a = new Int32Array(p.length + 1); p.forEach((x, i) => { a[i + 1] = a[i] + x * j.unit; }); return a; });
    return j;
  }).catch((e) => { dayCache.delete(d); throw e; }));
  return dayCache.get(d);
}

const ttCache = new Map();
/** Кои дни трябват за момента t. Сменя се през деня, затова отвореният екран трябва да го следи. */
export function daysFor(t = nowSec()) {
  const d = dayOf(t), hour = +clock(t).slice(0, 2), list = [d];
  if (hour < 6) list.unshift(shiftDay(d, -1));
  if (hour >= 18) list.push(shiftDay(d, 1));
  return list;
}
/** Разписание около момента t: масив по шаблон {start, prof, id}, подредено по час. */
export async function timetable(t = nowSec()) {
  const list = daysFor(t), key = list.join();
  if (!ttCache.has(key)) {
    const days = await Promise.all(list.map(loadDay));
    const pats = net.patterns.map(() => ({ start: [], prof: [], id: [] })), trips = new Map();
    days.forEach((D, k) => {
      if (!D) return;
      const base = dayStart(list[k]);
      for (const [p, a] of D.pat) for (let i = 0; i < a.length; i += 3) {
        pats[p].start.push(base + a[i] * D.unit); pats[p].prof.push(D.cum[a[i + 1]]); pats[p].id.push(a[i + 2]);
      }
    });
    pats.forEach((P, p) => {
      const ord = P.start.map((_, i) => i).sort((x, y) => P.start[x] - P.start[y]);
      for (const f of ['start', 'prof', 'id']) P[f] = ord.map((i) => P[f][i]);
      P.id.forEach((id, i) => { if (!trips.has(id)) trips.set(id, []); trips.get(id).push([p, i]); });
      const n = net.patterns[p][2].length; P.min = new Int32Array(n).fill(1e9); P.max = new Int32Array(n);
      for (const c of new Set(P.prof)) for (let i = 0; i < n; i++) { if (c[i] < P.min[i]) P.min[i] = c[i]; if (c[i] > P.max[i]) P.max[i] = c[i]; }
    });
    if (ttCache.size > 3) ttCache.clear();
    ttCache.set(key, { pats, trips, empty: !trips.size, get now() { return list.includes(dayOf(nowSec())); }, noPlan: new Set(), seen: 0 });
  }
  return ttCache.get(key);
}

/** Живите данни важат само ако са пресни. Стари прогнози не показваме като „на живо“. */
export const fresh = () => Date.now() - live.tAt < 90000 && Date.now() - live.vAt < 60000;

/** Маршрут, който го няма в разписанието (напр. обход): правим го от спирките в живите данни. */
function newPattern(tt, r, st) {
  const seq = st.map(([s]) => stopById.get(s));
  if (seq.length < 2 || seq.some((s) => s == null)) return -1;
  const last = seq[seq.length - 1], same = routePats[r].find((p) => net.patterns[p][2].at(-1) === last), p = net.patterns.length;
  net.patterns.push([r, same == null ? net.stops[last][2] : net.patterns[same][1], seq]);
  routePats[r].push(p); seq.forEach((s, k) => atStop[s].push([p, k]));
  for (const t of new Set([tt, ...ttCache.values()])) while (t.pats.length < net.patterns.length) {
    const n = net.patterns[t.pats.length][2].length;
    t.pats.push({ start: [], prof: [], id: [], min: new Int32Array(n).fill(1e9), max: new Int32Array(n) });
  }
  return p;
}
/** Линията на картата за шаблон; ако няма записана, минава през спирките. */
export async function pathOf(p) {
  const sh = await shapesOf(net.patterns[p][0]);
  return sh[p] ? decodeLine(sh[p]) : net.patterns[p][2].map((s) => [net.stops[s][3], net.stops[s][4]]);
}

/**
 * Понякога по улиците има курсове, които ги няма в разписанието: след полунощ градът маха
 * вчерашния ден, а нощните автобуси се водят към него. Добавяме ги от живите данни.
 */
export function adopt(tt) {
  if (!tt.now || tt.seen === live.tAt || !fresh()) return;
  tt.seen = live.tAt;
  for (const [id, x] of live.trips) {
    if (tt.trips.has(id) || x.cancelled) continue;
    const u = { route: x.route, st: x.st.filter(([s]) => stopById.has(s)) }; // спирки, които градът е махнал от списъка, прескачаме
    if (!u.st.length) continue;
    const r = routeById.get(u.route); if (r == null) continue;
    const ends = routePats[r].filter((p) => { const q = net.patterns[p][2], o = q.length - u.st.length; return o >= 0 && u.st.every(([s], j) => net.stops[q[o + j]][0] === s); });
    if (!ends.length) { const np = newPattern(tt, r, u.st); if (np < 0) continue; ends.push(np); }
    const p = ends.reduce((a, b) => (tt.pats[b].start.length > tt.pats[a].start.length ? b : a));
    const P = tt.pats[p], n = net.patterns[p][2].length, k = n - u.st.length, t = u.st[0][1];
    // същият курс с нов номер?
    let best = -1, bd = 301;
    P.start.forEach((s, i) => { const d = Math.abs(s + P.prof[i][k] - t); if (d < bd && !live.trips.has(P.id[i]) && !live.byTrip.has(P.id[i])) { bd = d; best = i; } });
    if (best >= 0) {
      const old = P.id[best], rest = tt.trips.get(old).filter(([a, b]) => a !== p || b !== best);
      if (rest.length) tt.trips.set(old, rest); else tt.trips.delete(old);
      P.id[best] = id; tt.trips.set(id, [[p, best]]);
      if (bd > 30) tt.noPlan.add(id);
      continue;
    }
    const base = P.prof[0], c = new Int32Array(n);
    for (let i = 0; i < n; i++) c[i] = i <= k ? (base ? base[i] : i * 90) : Math.max(c[i - 1], c[k] + Math.round(u.st[i - k][1] - t));
    const start = t - c[k]; let at = P.start.findIndex((s) => s > start); if (at < 0) at = P.start.length;
    P.start.splice(at, 0, start); P.prof.splice(at, 0, c); P.id.splice(at, 0, id);
    for (let i = 0; i < n; i++) { if (c[i] < P.min[i]) P.min[i] = c[i]; if (c[i] > P.max[i]) P.max[i] = c[i]; }
    for (const l of tt.trips.values()) for (const e of l) if (e[0] === p && e[1] >= at) e[1]++;
    tt.trips.set(id, [[p, at]]); tt.noPlan.add(id);
  }
}

/** Кой запис от разписанието е този курс (един и същ номер може да се повтаря в различни дни). */
export function findTrip(tt, id, near = nowSec()) {
  adopt(tt);
  const l = tt.trips.get(id);
  if (!l) return null;
  const mid = ([p, i]) => { const P = tt.pats[p], c = P.prof[i]; return Math.abs(P.start[i] + c[c.length - 1] / 2 - near); };
  return l.reduce((a, b) => (mid(b) < mid(a) ? b : a));
}

/** Очаквани часове по спирки за курс: {t: час, live, passed, delay} */
export function tripTimes(tt, p, i) {
  const P = tt.pats[p], seq = net.patterns[p][2], c = P.prof[i], id = P.id[i];
  const plan = seq.map((_, k) => P.start[i] + c[k]);
  // същият номер се повтаря и в други дни: живите данни са само за днешния курс
  const ok = fresh() && Math.abs(nowSec() - (plan[0] + plan[plan.length - 1]) / 2) < 6 * 3600, u = ok ? live.trips.get(id) : null, v = ok ? live.byTrip.get(id) : null;
  const res = { plan, t: plan.slice(), live: false, first: 0, delay: 0, cancelled: !!u?.cancelled, vehicle: v || null, noPlan: tt.noPlan.has(id) };
  // трябваше вече да е тръгнал, а градът не го вижда по GPS
  res.lost = ok && !v && net.routes[net.patterns[p][0]][3] !== 1 && nowSec() - P.start[i] > 180 && nowSec() < plan[plan.length - 1];
  if (!u?.st.length || Math.abs(u.st[0][1] - plan[plan.length - 1]) > 4 * 3600) return res;
  // Прогнозите са за последните u.st.length спирки; напасваме отзад напред.
  let k = seq.length - 1, first = -1;
  for (let j = u.st.length - 1; j >= 0; j--) {
    let q = k; while (q >= 0 && net.stops[seq[q]][0] !== u.st[j][0]) q--;
    if (q < 0) continue;
    res.t[q] = u.st[j][1]; first = q; k = q - 1;
  }
  if (first < 0) return res;
  for (let q = first + 1; q < seq.length; q++) if (res.t[q] < res.t[q - 1]) res.t[q] = res.t[q - 1];
  if (v) { // превозното средство казва коя е следващата му спирка
    for (let q = first; q < Math.min(first + 4, seq.length); q++) if (net.stops[seq[q]][0] === v.stop) { first = q; break; }
    // градът минава на следващата спирка още щом автобусът стигне; докато стои, той още е тук
    const back = first > 0 && net.stops[seq[first - 1]];
    if (back && v.speed < 4 && dist(v.lat, v.lon, back[3], back[4]) < 45) { first--; res.t[first] = nowSec(); res.here = true; }
    res.t[first] = Math.max(res.t[first], nowSec());
    for (let q = first + 1; q < seq.length; q++) if (res.t[q] < res.t[q - 1]) res.t[q] = res.t[q - 1];
  }
  res.first = v ? first : 0; res.live = !!v; res.delay = v ? res.t[first] - plan[first] : 0;
  if (!v) { res.t = plan.slice(); }
  return res;
}

/** Следващи тръгвания от спирка, групирани по линия и посока. */
export function board(tt, s, from = nowSec(), horizon = 5400) {
  adopt(tt);
  const groups = new Map();
  for (const [p, k] of atStop[s]) {
    const pat = net.patterns[p], P = tt.pats[p];
    if (!P || k === pat[2].length - 1) continue;
    for (let i = 0; i < P.start.length; i++) {
      const plan = P.start[i] + P.prof[i][k];
      if (plan < from - 3600) continue;
      if (plan > from + horizon) { if (P.start[i] + P.min[k] > from + horizon) break; continue; }
      const T = tripTimes(tt, p, i);
      if (T.cancelled || (T.live && k < T.first)) continue;
      const t = T.t[k];
      if (t < from - 20) continue;
      const key = pat[0] + '|' + pat[1];
      if (!groups.has(key)) groups.set(key, { route: pat[0], head: pat[1], deps: [] });
      groups.get(key).deps.push({ t, plan, live: T.live, lost: T.lost, noPlan: T.noPlan, id: P.id[i], occ: T.vehicle?.occ, here: T.here && k === T.first, k });
    }
  }
  const out = [...groups.values()];
  for (const g of out) g.deps.sort((a, b) => a.t - b.t);
  return out.sort((a, b) => a.deps[0].t - b.deps[0].t);
}

/* ---------- място ---------- */
export function dist(a, b, c, d) { return Math.hypot((a - c) * 111200, (b - d) * 81700); }
export function near(lat, lon, r, max = 99) {
  const out = [];
  for (let i = 0; i < net.stops.length; i++) {
    const s = net.stops[i];
    if (Math.abs(s[3] - lat) * 111200 > r) continue;
    const d = dist(lat, lon, s[3], s[4]);
    if (d <= r) out.push([i, d]);
  }
  return out.sort((a, b) => a[1] - b[1]).slice(0, max);
}

/* ---------- търсене: кирилица, латиница и шльокавица ---------- */
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: '4', ш: '6', щ: '6t', ъ: 'a', ь: 'i', ю: 'iu', я: 'ia', ы: 'i', э: 'e', і: 'i' };
export function fold(s) {
  s = s.toLowerCase().replace(/[а-яі]/g, (c) => TR[c] ?? '');
  return s.replace(/sht/g, '6t').replace(/sh/g, '6').replace(/ch/g, '4').replace(/zh/g, 'j').replace(/ts/g, 'c').replace(/kh/g, 'h').replace(/w/g, 'v')
    .replace(/([a-z])y(?=[au])/g, '$1i').replace(/\by(?=[au])/g, 'i').replace(/[yq]/g, (c) => (c === 'q' ? 'ia' : 'i')).replace(/ii/g, 'i').replace(/x/g, 'h').replace(/[^a-z0-9]+/g, ' ').trim();
}
let index = null;
export function searchStops(q, max = 12) {
  index ||= net.stops.map((s, i) => ({ i, f: ' ' + fold(s[2]), n: atStop[i].length }));
  let words = fold(q).split(' ').filter(Boolean);
  const main = words.filter((w) => !['jk', 'ul', 'bul', 'kv', 'pl'].includes(w)); if (main.length) words = main; // „жк Дружба“ = „Дружба“
  if (!words.length) return [];
  const code = /^\d{1,4}$/.test(q.trim()) ? q.trim().padStart(4, '0') : null, out = [];
  for (const e of index) {
    let score = 0;
    if (code && net.stops[e.i][1].padStart(4, '0') === code) score = 1000;
    else if (words.every((w) => e.f.includes(' ' + w))) score = 100;
    else if (words.every((w) => e.f.includes(w))) score = 40;
    if (score) out.push([e.i, score + Math.min(e.n, 20) + (net.routes[net.patterns[atStop[e.i][0]?.[0]]?.[0]]?.[3] === 1 ? 30 : 0)]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, max).map((x) => x[0]);
}
export function searchRoutes(q) {
  const f = fold(q).replace(/ /g, '');
  if (!f || f.length > 5) return [];
  return net.routes.map((r, i) => [i, fold(r[1])]).filter(([, n]) => n.startsWith(f)).sort((a, b) => a[1].length - b[1].length || a[1].localeCompare(b[1])).slice(0, 8).map((x) => x[0]);
}

/** Накъде отива транспортът от тази спирка (следващата спирка най-често). */
export function towards(s) {
  const c = new Map();
  for (const [p, k] of atStop[s]) { const n = net.patterns[p][2][k + 1]; if (n != null) c.set(n, (c.get(n) || 0) + 1); }
  const best = [...c].sort((a, b) => b[1] - a[1])[0];
  return best ? net.stops[best[0]][2] : null;
}
export const linesAt = (s) => [...new Set(atStop[s].filter(([p, k]) => k < net.patterns[p][2].length - 1).map(([p]) => net.patterns[p][0]))]
  .sort((a, b) => routeOrder(a) - routeOrder(b));
export const routeOrder = (r) => ({ 1: 0, 0: 1, 11: 2, 3: 3 }[net.routes[r][3]] ?? 4) * 1e5 + (/^[NXE]/.test(net.routes[r][1]) ? 5e4 : 0) + (parseInt(net.routes[r][1].replace(/^\D+/, ''), 10) || 0);
