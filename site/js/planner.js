// Търсене на маршрут от А до Б (алгоритъм RAPTOR), с живите закъснения.
import { net, atStop, dist, near, tripTimes, findTrip, adopt } from './data.js';
import { live } from './rt.js';

const WALK = 1.2, DETOUR = 1.3;          // м/с и колко по-дълъг е пътят от правата линия
const walkSec = (m) => Math.round(m * DETOUR / WALK);
const ROUNDS = 4, SLACK = 45;
let hops = null;                          // спирка -> близки спирки пеша

function buildHops() {
  const cell = new Map(), key = (a, o) => Math.floor(a * 250) + ':' + Math.floor(o * 180);
  net.stops.forEach((s, i) => { const k = key(s[3], s[4]); if (!cell.has(k)) cell.set(k, []); cell.get(k).push(i); });
  hops = net.stops.map((s, i) => {
    const out = [], a = Math.floor(s[3] * 250), o = Math.floor(s[4] * 180);
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const j of cell.get((a + x) + ':' + (o + y)) || []) {
      if (j === i) continue;
      const d = dist(s[3], s[4], net.stops[j][3], net.stops[j][4]);
      if (d <= 380) out.push([j, walkSec(d)]);
    }
    return out;
  });
}

function access(pt) {
  let l = near(pt.lat, pt.lon, 900, 40);
  if (l.length < 4) l = near(pt.lat, pt.lon, 2500, 8);
  return l.map(([s, d]) => [s, pt.stop === s ? 0 : walkSec(d)]);
}

function liveDelays(tt) {
  const m = new Map();
  for (const v of live.vehicles) {
    const f = findTrip(tt, v.trip);
    if (!f) continue;
    const T = tripTimes(tt, f[0], f[1]);
    // часът за всяка спирка поотделно; минатите спирки вече не стават за качване
    if (T.live && Math.abs(T.delay) < 3600) m.set(f[0] + ':' + f[1], { delay: T.delay, t: T.t.map((x, k) => (k < T.first ? -1e12 : x)) });
  }
  for (const [id, u] of live.trips) if (u.cancelled) { const f = findTrip(tt, id); if (f) m.set(f[0] + ':' + f[1], NaN); }
  return m;
}

function run(tt, delay, from, to, t0) {
  const N = net.stops.length, P = tt.pats, best = new Float64Array(N).fill(Infinity);
  const tau = [new Float64Array(N).fill(Infinity)], ride = [null], foot = [null];
  let marked = new Set(), bestEnd = Infinity;
  const egress = new Map(access(to));
  for (const [s, w] of access(from)) { tau[0][s] = best[s] = t0 + w; marked.add(s); }
  const at = (p, i, k) => delay.get(p + ':' + i)?.t?.[k] ?? P[p].start[i] + P[p].prof[i][k];
  const gone = (p, i) => Number.isNaN(delay.get(p + ':' + i));

  function earliest(p, k, t) {
    const S = P[p].start, lo = t - P[p].max[k] - 1800;
    let a = 0, b = S.length;
    while (a < b) { const m = (a + b) >> 1; if (S[m] < lo) a = m + 1; else b = m; }
    let bt = Infinity, bi = -1;
    for (; a < S.length && S[a] + P[p].min[k] - 300 < bt; a++) {
      const x = at(p, a, k);
      if (x >= t && x < bt && !gone(p, a)) { bt = x; bi = a; }
    }
    return bi;
  }

  const ends = [];
  for (let r = 1; r <= ROUNDS; r++) {
    tau[r] = tau[r - 1].slice(); ride[r] = new Map(); foot[r] = new Map();
    const queue = new Map();
    for (const s of marked) for (const [p, k] of atStop[s]) if (P[p]?.start.length && k < (queue.get(p) ?? 1e9)) queue.set(p, k);
    const next = new Set(), arr = new Map();
    for (const [p, k0] of queue) {
      const seq = net.patterns[p][2]; let i = -1, bk = 0;
      for (let k = k0; k < seq.length; k++) {
        const s = seq[k];
        if (i >= 0) {
          const a = at(p, i, k);
          if (a < Math.min(best[s], bestEnd)) { tau[r][s] = best[s] = a; ride[r].set(s, [p, i, bk, k]); foot[r].delete(s); arr.set(s, a); next.add(s); }
        }
        const ready = tau[r - 1][s] + (r > 1 ? SLACK : 0);
        if (ready < Infinity && k < seq.length - 1 && (i < 0 || ready <= at(p, i, k))) {
          const j = earliest(p, k, ready);
          if (j >= 0 && (i < 0 || (j !== i && at(p, j, k) < at(p, i, k)))) { i = j; bk = k; }
        }
      }
    }
    let end = null;
    for (const [s, a] of arr) if (egress.has(s) && a + egress.get(s) < bestEnd) { bestEnd = a + egress.get(s); end = s; }
    if (end != null) ends.push([r, end, bestEnd]);
    for (const [s, a] of arr) for (const [j, w] of hops[s]) if (a + w < Math.min(best[j], bestEnd)) {
      tau[r][j] = best[j] = a + w; foot[r].set(j, s); next.add(j);
    }
    marked = next;
    if (!marked.size) break;
  }

  // Сглобяваме пътуванията отзад напред.
  return ends.map(([r, end, arrive]) => {
    const legs = []; let s = end;
    for (let k = r; k >= 1; k--) {
      const L = ride[k].get(s);
      if (!L) return null;
      const [p, i, a, b] = L, seq = net.patterns[p][2];
      legs.unshift({ p, i, a, b, id: P[p].id[i], dep: at(p, i, a), arr: at(p, i, b), plan: P[p].start[i] + P[p].prof[i][a], delay: at(p, i, a) - P[p].start[i] - P[p].prof[i][a], live: delay.has(p + ':' + i), noPlan: tt.noPlan.has(P[p].id[i]) });
      s = seq[a];
      if (k > 1) { // как сме стигнали до тази спирка в предния кръг
        let q = k - 1;
        while (q > 0 && !(foot[q].has(s) || ride[q].has(s))) q--;
        if (q < 1) break;
        if (foot[q].has(s)) s = foot[q].get(s);
        k = q + 1;
      }
    }
    return { legs, arrive };
  }).filter(Boolean);
}

/** Връща до 6 варианта, най-ранно пристигане първо. from/to: {lat, lon, name, stop?} */
export function plan(tt, from, to, t0, useLive) {
  if (!hops) buildHops();
  if (useLive) adopt(tt);
  const delay = useLive ? liveDelays(tt) : new Map();
  const wA = new Map(access(from)), wB = new Map(access(to)), found = new Map();
  let t = t0;
  for (let n = 0; n < 7; n++) {
    const js = run(tt, delay, from, to, t);
    if (!js.length) break;
    let soon = Infinity;
    for (const j of js) {
      const first = j.legs[0], last = j.legs[j.legs.length - 1];
      j.walkA = wA.get(net.patterns[first.p][2][first.a]) ?? 0;
      j.walkB = wB.get(net.patterns[last.p][2][last.b]) ?? 0;
      j.leave = first.dep - j.walkA;
      soon = Math.min(soon, j.leave);
      const key = j.legs.map((l) => net.patterns[l.p][0] + '@' + Math.round(l.dep / 60)).join('>');
      if (!found.has(key)) found.set(key, j);
    }
    t = Math.max(t, soon) + 60;
    if (t > t0 + 3 * 3600) break;
  }
  const all = [...found.values()];
  const better = (a, b) => a !== b && a.leave >= b.leave && a.arrive <= b.arrive && a.legs.length <= b.legs.length
    && (a.leave > b.leave || a.arrive < b.arrive || a.legs.length < b.legs.length);
  const res = all.filter((b) => !all.some((a) => better(a, b))).sort((a, b) => a.arrive - b.arrive || a.legs.length - b.legs.length).slice(0, 6);
  const m = dist(from.lat, from.lon, to.lat, to.lon), w = walkSec(m);
  const walkOnly = m < 2500 && (!res.length || w < (res[0].arrive - t0) * 1.6) ? { secs: w, meters: Math.round(m * DETOUR) } : null;
  return { res, walkOnly };
}
