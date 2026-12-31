// Превръща GTFS таблиците в малки JSON файлове, които сайтът чете.
// Без зависимости, за да върви еднакво в Node и в браузър.

function splitCsv(line) {
  if (!line.includes('"')) return line.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// Извиква fn(row, col) за всеки ред; col(name) дава номера на колоната.
function eachRow(text, fn) {
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0, head = null;
  while (pos < text.length) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = text.length;
    const end = text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    if (end > pos) {
      const row = splitCsv(text.slice(pos, end));
      if (!head) { head = {}; row.forEach((n, i) => { head[n.trim()] = i; }); }
      else fn(row, head);
    }
    pos = nl + 1;
  }
}

const ABBR = new Set(['ул', 'бул', 'кв', 'пл', 'ж', 'к', 'жк', 'гр', 'обл', 'проф', 'д-р', 'ген', 'акад', 'инж', 'арх', 'кап', 'полк', 'св', 'бл', 'о', 'с']);
const LINK = new Set(['и', 'на', 'до', 'от', 'в', 'във', 'за', 'по', 'с', 'със', 'при', 'срещу', 'към', 'желание']);
const ACRO = new Set('БАН УМБАЛ МБАЛ СБАЛ НСБАЛ УНСС СУ ТЕЦ ВЕЦ ИЕЦ ИСУЛ ЦУМ ОМВ ВМА ТУ НСА АД ЕАД ООД ЕООД ОУ НУ СОУ СОП ОЦ АП МО МГУ НБУ ЛТУ ВТУ ВСУ УАСГ НИМ ОДЗ СПИ СБА ПГСС ПГВАД ЦСКА ТЮФ АС ИПК КАТ БНР МВР ЖП II III IV VI VII VIII IX XI I V X'.split(' '));

const COMMON = new Set('мост гара град река паметник шосе градина площад пазар болница училище станция университет завод депо стадион център кръстовище площадка разклон възел обръщало гробище гробищен гробищни надлез подлез вход езеро дол хижа село квартал кооперация музей театър библиотека поликлиника детска градина блок спирка изход'.split(' '));

// Имената идват само с ГЛАВНИ букви; тук стават четими.
export function prettyName(s) {
  s = s.trim().replace(/\s+/g, ' ');
  if (s !== s.toUpperCase()) return s;
  return s.replace(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu, (w, at) => {
    const low = w.toLowerCase(), dot = s[at + w.length] === '.';
    if (/^\d+-\p{L}{1,2}$/u.test(w)) return low;
    if ((dot && ABBR.has(low)) || low === 'д-р') return low;
    if (at && !dot && (LINK.has(low) || (COMMON.has(low) && !/[."„(]\s*$/.test(s.slice(0, at))))) return low;
    return w.split('-').map((p) => {
      if (ACRO.has(p) || /^\d/.test(p)) return p;
      if (!dot && p.length > 1 && p.length < 6 && !/[АЕИОУЪЮЯAEIOUY]/.test(p)) return p;
      return p && p[0] + p.slice(1).toLowerCase();
    }).join('-');
  });
}

const toSec = (t) => { const a = t.split(':'); return +a[0] * 3600 + +a[1] * 60 + +(a[2] || 0); };
const r5 = (x) => Math.round(x * 1e5) / 1e5;

function encodeLine(pts) { // Google polyline, 1e5
  let out = '', pa = 0, po = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const [a, o] of pts) {
    const ia = Math.round(a * 1e5), io = Math.round(o * 1e5);
    enc(ia - pa); enc(io - po); pa = ia; po = io;
  }
  return out;
}

function simplify(pts, tol = 3) { // Douglas–Peucker, метри
  if (pts.length < 3) return pts;
  const kx = 81700, ky = 111200, keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const ax = pts[a][1] * kx, ay = pts[a][0] * ky, dx = pts[b][1] * kx - ax, dy = pts[b][0] * ky - ay, L = dx * dx + dy * dy;
    let best = tol, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][1] * kx - ax, py = pts[i][0] * ky - ay;
      const t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > best) { best = d; bi = i; }
    }
    if (bi > 0) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * @param read  async (име на файл) => текст
 * @param dates масив от 'YYYYMMDD', за които да има разписание
 */
export async function buildCore(read, dates) {
  const wanted = new Set(dates);

  // услуга -> дати
  const svc = new Map();
  const weekday = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6))).getUTCDay();
  const cal = await read('calendar.txt').catch(() => '');
  if (cal) eachRow(cal, (r, c) => {
    const cols = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (const d of dates) if (d >= r[c.start_date] && d <= r[c.end_date] && r[c[cols[weekday(d)]]] === '1') {
      if (!svc.has(r[c.service_id])) svc.set(r[c.service_id], new Set());
      svc.get(r[c.service_id]).add(d);
    }
  });
  eachRow(await read('calendar_dates.txt'), (r, c) => {
    const d = r[c.date];
    if (!wanted.has(d)) return;
    const id = r[c.service_id];
    if (r[c.exception_type] === '2') svc.get(id)?.delete(d);
    else { if (!svc.has(id)) svc.set(id, new Set()); svc.get(id).add(d); }
  });

  const routesAll = new Map();
  eachRow(await read('routes.txt'), (r, c) => {
    routesAll.set(r[c.route_id], [r[c.route_id], r[c.route_short_name] || r[c.route_id], prettyName(r[c.route_long_name] || ''), +r[c.route_type], r[c.route_color] || '555555', r[c.route_text_color] || 'FFFFFF']);
  });

  const trips = new Map();
  eachRow(await read('trips.txt'), (r, c) => {
    const s = svc.get(r[c.service_id]);
    if (s?.size && routesAll.has(r[c.route_id])) trips.set(r[c.trip_id], { route: r[c.route_id], svc: s, head: r[c.trip_headsign] || '', shape: r[c.shape_id], st: [] });
  });

  eachRow(await read('stop_times.txt'), (r, c) => {
    const t = trips.get(r[c.trip_id]);
    if (!t) return;
    const time = r[c.departure_time] || r[c.arrival_time];
    t.st.push([+r[c.stop_sequence], r[c.stop_id], time ? toSec(time) : -1]);
  });

  // спирки
  const stopsAll = new Map();
  eachRow(await read('stops.txt'), (r, c) => {
    stopsAll.set(r[c.stop_id], { code: r[c.stop_code], name: r[c.stop_name], lat: +r[c.stop_lat], lon: +r[c.stop_lon], parent: r[c.parent_station] });
  });

  // шаблони (линия + посока + последователност от спирки)
  const routes = [], routeIdx = new Map(), stops = [], stopIdx = new Map(), patterns = [], patIdx = new Map(), patShape = [];
  const days = {}; for (const d of dates) days[d] = { prof: [], profIdx: new Map(), pat: new Map() };
  let unit = 0; const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  const usable = [];
  for (const [id, t] of trips) {
    if (t.st.length < 2) continue;
    t.st.sort((a, b) => a[0] - b[0]);
    const st = t.st;
    if (st[0][2] < 0 || st[st.length - 1][2] < 0 || st.some((x) => !stopsAll.has(x[1]))) continue;
    for (let i = 1, a = 0; i < st.length; i++) if (st[i][2] >= 0) {
      for (let j = a + 1; j < i; j++) st[j][2] = Math.round((st[a][2] + (st[i][2] - st[a][2]) * (j - a) / (i - a)) / 60) * 60;
      a = i;
    }
    for (const x of st) unit = gcd(unit, x[2]);
    usable.push([id, t]);
  }
  unit = unit || 60;
  for (const [id, t] of usable) {
    if (!routeIdx.has(t.route)) { routeIdx.set(t.route, routes.length); routes.push(routesAll.get(t.route)); }
    const seq = t.st.map((x) => {
      if (!stopIdx.has(x[1])) {
        const s = stopsAll.get(x[1]);
        stopIdx.set(x[1], stops.length);
        stops.push([x[1], s.code || '', prettyName(s.name || stopsAll.get(s.parent)?.name || x[1]), r5(s.lat), r5(s.lon)]);
      }
      return stopIdx.get(x[1]);
    });
    const key = t.route + '|' + t.head + '|' + seq.join(',');
    if (!patIdx.has(key)) { patIdx.set(key, patterns.length); patterns.push([routeIdx.get(t.route), prettyName(t.head), seq]); patShape.push(t.shape); }
    const p = patIdx.get(key), t0 = t.st[0][2];
    const deltas = t.st.slice(1).map((x, i) => (x[2] - t.st[i][2]) / unit), pk = deltas.join(',');
    for (const d of t.svc) {
      const D = days[d];
      if (!D.profIdx.has(pk)) { D.profIdx.set(pk, D.prof.length); D.prof.push(deltas); }
      if (!D.pat.has(p)) D.pat.set(p, []);
      D.pat.get(p).push([t0 / unit, D.profIdx.get(pk), id]);
    }
  }

  // форми по линия
  const need = new Map(patShape.map((s) => [s, []]));
  eachRow(await read('shapes.txt'), (r, c) => {
    const a = need.get(r[c.shape_id]);
    if (a) a.push([+r[c.shape_pt_lat], +r[c.shape_pt_lon], +r[c.shape_pt_sequence]]);
  });
  const shapes = {};
  patterns.forEach((p, i) => {
    let pts = need.get(patShape[i]) || [];
    if (pts.length < 2) pts = p[2].map((s, k) => [stops[s][3], stops[s][4], k]);
    else pts = simplify([...pts].sort((a, b) => a[2] - b[2]));
    (shapes[p[0]] ||= {})[i] = encodeLine(pts);
  });

  const outDays = {};
  for (const d of dates) {
    const D = days[d];
    outDays[d] = { unit, prof: D.prof, pat: [...D.pat].map(([p, l]) => [p, l.sort((a, b) => a[0] - b[0]).flat()]) };
  }
  return { net: { stops, routes, patterns }, shapes, days: outDays };
}
