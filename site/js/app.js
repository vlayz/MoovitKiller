import * as D from './data.js';
import { live, startLive, wantTrips, wanted, freshTrips } from './rt.js';
import { plan } from './planner.js';
import { loadBg } from './bg.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view'), panel = $('#panel');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('spirka.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('spirka.' + k, JSON.stringify(v)); } catch { /* частен режим */ } },
};
const mobile = () => matchMedia('(max-width:800px)').matches;
const icon = (p) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const I = {
  star: icon('<path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9z"/>'),
  share: icon('<path d="M12 15V3M7 8l5-5 5 5M5 13v7h14v-7"/>'), swap: icon('<path d="M8 4v16M4 16l4 4 4-4M16 20V4M12 8l4-4 4 4"/>'),
  pin: icon('<path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12z"/><circle cx="12" cy="9" r="2.500"/>'), back: icon('<path d="m14 5-7 7 7 7"/>'),
  me: icon('<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'), stop: icon('<rect x="6" y="3" width="12" height="11" rx="2"/><path d="M12 14v7"/>'),
  home: icon('<path d="M4 11.500 12 4l8 7.500V20h-5.500v-5h-5v5H4z"/>'), school: icon('<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11.500V17c3.500 2.700 8.500 2.700 12 0v-5.500"/>'),
  work: icon('<rect x="3" y="7.500" width="18" height="12.500" rx="2"/><path d="M9 7.500V4.500h6v3M3 13h18"/>'),
};
const css = (r) => { const x = D.net.routes[r]; return `--c:#${x[4]};--t:#${x[5]}`; };
const badge = (r, cls = '') => `<span class="ln ${cls}${D.net.routes[r][3] === 1 ? ' m' : ''}" style="${css(r)}">${esc(D.net.routes[r][1])}</span>`;
const sname = (s) => D.net.stops[s][2];
// закръгляме като градските табла: 7 мин и 50 сек е „8“, а не „7“
const mins = (t) => Math.round((t - D.nowSec()) / 60);
const when = (t) => { const m = mins(t); return m < 1 ? '<b>сега</b>' : m < 60 ? `<b>${m}</b><i>мин</i>` : `<b>${D.clock(t)}</b>`; };
const dur = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' мин' : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const meters = (m) => (m < 950 ? Math.round(m / 10) * 10 + ' м' : (m / 1000).toFixed(1).replace('.', ',') + ' км');
const lateTxt = (d) => (d >= 60 ? `<span class="lt">закъснява ${Math.round(d / 60)} мин</span>` : d <= -60 ? `<span class="lt">подранява ${Math.round(-d / 60)} мин</span>` : '<span class="on">навреме</span>');
const OCC = { 0: 'празен', 1: 'много места', 2: 'малко места', 3: 'само правостоящи', 4: 'претъпкан', 5: 'пълен', 6: 'не качва' };

/* ================= карта ================= */
const map = L.map('map', { zoomControl: false, attributionControl: false, preferCanvas: true, minZoom: 10 }).setView(store.get('pos', [42.6977, 23.3219]), store.get('zoom', 14));
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
// Източниците се виждат 5 секунди, после се свиват до ⓘ. Условията на картата и данните искат да са достъпни.
const credits = L.control({ position: 'bottomright' });
credits.onAdd = () => {
  const el = L.DomUtil.create('div', 'cred open');
  el.innerHTML = `<span>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | <a href="https://photon.komoot.io/">Photon</a> | <a href="https://www.sofiatraffic.bg/">ЦГМ София</a> <a href="https://creativecommons.org/licenses/by/4.0/deed.bg">CC BY</a></span><button aria-label="Източници на картата и данните" aria-expanded="true">${icon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.500v.1"/>')}</button>`;
  const set = (on) => { el.classList.toggle('open', on); $('button', el).setAttribute('aria-expanded', on); };
  L.DomEvent.disableClickPropagation(el);
  $('button', el).onclick = () => set(!el.classList.contains('open'));
  setTimeout(() => set(false), 5000); map.on('dragstart click', () => set(false));
  return el;
};
credits.addTo(map);
if (!mobile()) L.control.zoom({ position: 'topright' }).addTo(map);
map.on('moveend', () => { const c = map.getCenter(); store.set('pos', [c.lat, c.lng]); store.set('zoom', map.getZoom()); drawStops(); drawBuses(); });
const stopLayer = L.layerGroup().addTo(map), selLayer = L.layerGroup().addTo(map), busLayer = L.layerGroup().addTo(map), pinLayer = L.layerGroup().addTo(map);
const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
let focusRoute = null, focusTrip = null, picking = null;

function pad() { return mobile() ? { paddingTopLeft: [30, 70], paddingBottomRight: [30, panel.offsetHeight + 20], maxZoom: 16 } : { padding: [50, 50], maxZoom: 16 }; }
function flyTo(lat, lon, z = 16) {
  const p = map.project([lat, lon], z); if (mobile()) p.y += panel.offsetHeight / 2 - 20;
  map.setView(map.unproject(p, z), z, { animate: true });
}
const stopMarks = new Map();
function drawStops() {
  if (!D.net) return;
  const show = map.getZoom() >= 15 && focusRoute == null && !focusTrip, b = map.getBounds().pad(0.2);
  for (const [i, m] of stopMarks) if (!show || !b.contains(m.getLatLng())) { stopLayer.removeLayer(m); stopMarks.delete(i); }
  if (!show) return;
  D.net.stops.forEach((s, i) => {
    if (stopMarks.has(i) || !b.contains([s[3], s[4]])) return;
    const r = D.atStop[i][0], c = r ? '#' + D.net.routes[D.net.patterns[r[0]][0]][4] : '#555';
    const m = L.circleMarker([s[3], s[4]], { radius: 7, weight: 3, color: c, fillColor: '#fff', fillOpacity: 1 }).addTo(stopLayer);
    m.bindTooltip(esc(s[2])); m.on('click', (e) => { L.DomEvent.stop(e); picking ? pickPoint(stopPlace(i)) : go('#/stop/' + encodeURIComponent(s[0])); });
    stopMarks.set(i, m);
  });
}

const buses = new Map();
function drawBuses() {
  if (!D.net) return;
  const small = map.getZoom() < 14 && focusRoute == null, b = map.getBounds().pad(0.3), seen = new Set(), now = D.nowSec();
  for (const v of live.vehicles) {
    const r = D.routeById.get(v.route);
    if (r == null || now - v.ts > 120) continue;
    if (focusTrip ? v.trip !== focusTrip : focusRoute != null && r !== focusRoute) continue;
    if (!b.contains([v.lat, v.lon])) continue;
    seen.add(v.id);
    let o = buses.get(v.id);
    if (o && o.r !== r) { busLayer.removeLayer(o.m); buses.delete(v.id); o = null; }
    if (!o) {
      const m = L.marker([v.lat, v.lon], { keyboard: false, icon: L.divIcon({ className: 'bus', iconSize: [0, 0], html: `<div style="${css(r)}"><u hidden></u><b>${esc(D.net.routes[r][1])}</b></div>` }) }).addTo(busLayer);
      o = { m, r, lat: v.lat, lon: v.lon }; buses.set(v.id, o);
      m.on('click', (e) => { L.DomEvent.stop(e); go('#/trip/' + encodeURIComponent(o.trip)); });
    } else if (D.dist(o.lat, o.lon, v.lat, v.lon) > 15) {
      const a = Math.atan2((v.lon - o.lon) * 81700, (v.lat - o.lat) * 111200) * 180 / Math.PI, u = $('u', o.m.getElement());
      u.hidden = false; u.style.setProperty('--r', a.toFixed(0) + 'deg');
      o.lat = v.lat; o.lon = v.lon; o.m.setLatLng([v.lat, v.lon]);
    }
    o.trip = v.trip;
    const el = o.m.getElement(); el.classList.toggle('dot', small); el.classList.toggle('sel', !!focusTrip); el.classList.toggle('old', now - v.ts > 40);
  }
  for (const [id, o] of buses) if (!seen.has(id)) { busLayer.removeLayer(o.m); buses.delete(id); }
}
function focus(route = null, trip = null) { focusRoute = route; focusTrip = trip; drawStops(); drawBuses(); }

const pin = (p, t) => L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 36], html: `<div class="pin"><span>${t}</span></div>` }) }).addTo(pinLayer);
function stopDots(p, a, b, color) {
  D.net.patterns[p][2].slice(a, b + 1).forEach((s, i, l) => {
    const S = D.net.stops[s];
    L.circleMarker([S[3], S[4]], { radius: i === 0 || i === l.length - 1 ? 7 : 4.5, weight: 2.5, color, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(esc(S[2])).on('click', () => go('#/stop/' + encodeURIComponent(S[0]))).addTo(selLayer);
  });
}
/** Частта от линията между две спирки. */
async function legLine(p, a, b) {
  const seq = D.net.patterns[p][2], pts = await D.pathOf(p);
  if (a === 0 && b === seq.length - 1) return pts;
  const near = (s, from) => { const S = D.net.stops[s]; let bi = from, bd = 1e9; for (let i = from; i < pts.length; i++) { const d = D.dist(S[3], S[4], pts[i][0], pts[i][1]); if (d < bd) { bd = d; bi = i; } } return bi; };
  const A = D.net.stops[seq[a]], B = D.net.stops[seq[b]], i = near(seq[a], 0), j = near(seq[b], i);
  return [[A[3], A[4]], ...pts.slice(i, j + 1), [B[3], B[4]]];
}
const drawLine = (pts, color) => { L.polyline(pts, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(selLayer); return L.polyline(pts, { color, weight: 5, interactive: false }).addTo(selLayer); };

let me = null, meMark = null;
function locate(quiet) {
  return new Promise((ok) => {
    if (!navigator.geolocation) { if (!quiet) say('Този браузър не дава местоположение.'); return ok(null); }
    navigator.geolocation.getCurrentPosition((p) => {
      me = { lat: p.coords.latitude, lon: p.coords.longitude, name: 'Моето място', me: true, at: Date.now() };
      if (meMark) meMark.setLatLng([me.lat, me.lon]); else meMark = L.marker([me.lat, me.lon], { interactive: false, icon: L.divIcon({ className: 'you', iconSize: [18, 18] }) }).addTo(map);
      ok(me);
    }, () => { if (!quiet) say('Няма достъп до местоположението. Разреши го от настройките на браузъра.'); ok(null); }, { enableHighAccuracy: true, timeout: 9000, maximumAge: 30000 });
  });
}
$('#locate').onclick = async () => { const p = await locate(); if (p) { flyTo(p.lat, p.lon); if (tab === 'stops') render(); } };

let sayT;
function say(t, ms = 5000) { const s = $('#status'); clearTimeout(sayT); s.textContent = t; s.hidden = !t; if (ms) sayT = setTimeout(() => { s.hidden = true; netStatus(); }, ms); }
function netStatus() {
  if ((live.failed && Date.now() - live.vAt > 60000) || (live.tFailed && live.tAt && !document.hidden && wanted() && Date.now() - live.tAt > 120000)) say('Няма връзка с живите данни. Часовете са по разписание.', 0);
  else if (!$('#status').hidden && $('#status').textContent.startsWith('Няма връзка')) $('#status').hidden = true;
}

/* ================= навигация ================= */
let tab = 'home', refresh = null, token = 0;
const go = (h) => { if (location.hash === h) render(); else location.hash = h; };
const head = (h1, sub, btns = '') => `<div class="head"><button class="ib" data-back aria-label="Назад">${I.back}</button><div>${h1}${sub}</div>${btns}</div>`;
const err = (t) => `<p class="empty">${t}</p>`;
function height(h) { panel.dataset.h = h; }

async function render() {
  const my = ++token, [, page = '', a, b] = location.hash.split('?')[0].split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const pages = { '': home, stops: stopsPage, stop: stopPage, places: placesPage, place: placePage, lines: linesPage, line: linePage, trip: tripPage, alerts: alertsPage, go: resultsPage };
  refresh = null; picking = null; selLayer.clearLayers(); pinLayer.clearLayers();
  tab = { stops: 'stops', stop: 'stops', lines: 'lines', line: 'lines', alerts: 'alerts' }[page] || 'home';
  if (page === 'trip') tab = '';
  $$('#tabs a').forEach((x) => (x.dataset.tab === tab ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current')));
  wantTrips(['stop', 'trip', 'go', 'stops', ''].includes(page));
  if (!['line', 'trip'].includes(page)) focus();
  view.scrollTop = 0;
  if (panel.dataset.h === 'low' || ['stop', 'line', 'trip'].includes(page)) height('mid');
  try { await (pages[page] || home)(() => my === token, a, b); } catch (e) {
    console.error(e);
    if (my === token) view.innerHTML = err('Това не се зареди. Провери интернета и опитай пак.') + '<button class="txt" data-retry>Опитай пак</button>';
  }
}
// поредният номер на екрана се пази в историята, за да работи „назад“ и след бутона на телефона
// не пренаписваме екрана, докато пръстът е върху него
let down = false;
addEventListener('pointerdown', () => { down = true; }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { down = false; }, 300), true);
let depth = history.state?.n || 0;
addEventListener('hashchange', () => { if (history.state?.n == null) history.replaceState({ n: depth + 1 }, ''); depth = history.state.n; render(); });
view.addEventListener('click', (e) => {
  if (e.target.closest('[data-back]')) { if (depth > 0) history.back(); else go(tab === 'lines' ? '#/lines' : tab === 'stops' ? '#/stops' : '#/'); }
  if (e.target.closest('[data-retry]')) location.reload();
  const sh = e.target.closest('[data-share]');
  if (sh) share(sh.dataset.share);
  const f = e.target.closest('[data-fav]');
  if (f) { const l = favs(), id = f.dataset.fav, on = l.includes(id); store.set('favs', on ? l.filter((x) => x !== id) : [...l, id]); f.setAttribute('aria-pressed', !on); }
});
async function share(title) {
  try { if (navigator.share) return await navigator.share({ title, url: location.href }); await navigator.clipboard.writeText(location.href); say('Линкът е копиран. Прати го на приятел.'); } catch { /* отказано */ }
}
const favs = () => store.get('favs', []);

/* ================= общи парчета ================= */
const stopItem = (s, right = '') => `<li><a class="it" href="#/stop/${encodeURIComponent(D.net.stops[s][0])}"><div><strong>${esc(sname(s))}</strong><small>${D.net.stops[s][1] ? '№ ' + esc(D.net.stops[s][1]) : ''}${D.towards(s) ? ' · към ' + esc(D.towards(s)) : ''}</small><span class="lns">${D.linesAt(s).slice(0, 12).map((r) => badge(r, 'sm')).join('')}</span></div>${right}</a></li>`;
const foot = () => `<p class="foot">made by vlayyyyyyz</p>`;
/** Часът; ако има разлика, старият е зачеркнат в червено до новия. */
const hm = (t) => D.clock(Math.round(t / 60) * 60); // до най-близката минута, за да съвпада с минутите
const moved = (t, plan) => Math.abs(t - plan) >= 60 && hm(t) !== hm(plan);
const clk = (t, plan) => `${moved(t, plan) ? `<s aria-label="по разписание ${hm(plan)}">${hm(plan)}</s> ` : ''}${hm(t)}`;
function boardRows(groups, max = 99) {
  return groups.slice(0, max).map((g) => {
    const f = g.deps[0], more = g.deps.slice(1, 3).map((d) => { const m = mins(d.t); return m < 60 ? m : D.clock(d.t); });
    const plan = f.live && !f.noPlan ? f.plan : f.t, diff = moved(f.t, plan), was = mins(plan), m = mins(f.t);
    const state = !f.live ? (f.lost ? 'няма GPS, може да не дойде' : 'по разписание') : f.here ? '<span class="on">на спирката е</span>' : f.noPlan ? '<span class="on">на живо</span>' : diff ? lateTxt(f.t - plan) : '<span class="on">навреме</span>';
    return `<a class="r" href="#/trip/${encodeURIComponent(f.id)}">${badge(g.route)}<div class="to"><span>${esc(g.head)}</span><small>тръгва в <b class="dep">${clk(f.t, plan)}</b></small><small>${[state, f.live && OCC[f.occ]].filter(Boolean).join(' · ')}</small></div><div class="tm ${f.live ? 'live' : ''}">${diff && was !== m && was >= 1 && was < 60 && m < 60 ? `<s aria-label="беше ${was}">${was}</s>` : ''}${when(f.t)}${more.length ? `<small>после ${more.join(', ')}</small>` : ''}</div></a>`;
  }).join('');
}
/** Сменя съдържанието само ако е различно, за да не се губят натискания. Връща дали е сменено. */
const put = (el, h) => { if (el.$h === h) return false; el.$h = h; el.innerHTML = h; return true; };

/* ================= начало: маршрут ================= */
const stopPlace = (i) => ({ lat: D.net.stops[i][3], lon: D.net.stops[i][4], name: sname(i), stop: i });
let trip = { from: null, to: null, mode: 'now', day: null, time: null };

/* Вкъщи, Училище, Работа: пазят се само в този браузър */
const PLACES = { home: 'Вкъщи', school: 'Училище', work: 'Работа' };
const saved = () => store.get('places', {});
const savedPlace = (k) => { const p = saved()[k]; return p ? { lat: p.lat, lon: p.lon, name: PLACES[k], k } : null; };
function setPlace(k, p) {
  const l = saved(); if (p) l[k] = { lat: p.lat, lon: p.lon, addr: p.me ? 'Записано от местоположението ти' : p.name }; else delete l[k];
  store.set('places', l);
  // старият адрес не бива да остава в скорошните маршрути и във формата
  store.set('recent', store.get('recent', []).filter((x) => x[0].k !== k && x[1].k !== k));
  for (const q of ['from', 'to']) if (trip[q]?.k === k) trip[q] = null;
}
function quickRow() {
  const l = saved();
  return `<div class="quick">${Object.entries(PLACES).map(([k, n]) => `<button data-q="${k}"${l[k] ? '' : ' class="new"'}>${I[k]}<span>${n}</span>${l[k] ? '' : '<small>добави</small>'}</button>`).join('')}</div>${Object.keys(l).length ? '<a class="txt qe" href="#/places">Промени местата</a>' : ''}`;
}
function bindQuick() {
  $$('[data-q]').forEach((b) => { b.onclick = async () => {
    const to = savedPlace(b.dataset.q);
    if (!to) return go('#/place/' + b.dataset.q);
    b.disabled = true;
    // тръгваме от избраното „От“, иначе от мястото, на което си сега
    const from = trip.picked && trip.from && trip.from.k !== to.k ? trip.from : await locate(true);
    b.disabled = false;
    if (!b.isConnected) return;
    trip.to = to; $('#t').value = to.name;
    if (!from) { trip.from = null; $('#f').value = ''; $('#more')?.click(); $('#f').focus(); return say('Не виждам къде си. Напиши откъде тръгваш.'); }
    if (D.dist(from.lat, from.lon, to.lat, to.lon) < 120) return say(`Вече си на това място: ${to.name}.`);
    trip.from = from; readWhen(); startPlan();
  }; });
}
async function placesPage() {
  const l = saved();
  view.innerHTML = head('<h1>Моите места</h1>', '<p class="sub">Пазят се само в този браузър.</p>') + `<ul class="list">${Object.entries(PLACES).map(([k, n]) => `<li><a class="it" href="#/place/${k}">${I[k]}<div><strong>${n}</strong><small>${l[k] ? esc(l[k].addr) : 'Не е добавено'}</small></div><span class="d">${l[k] ? 'Промени' : 'Добави'}</span></a></li>`).join('')}</ul>`;
}
async function placePage(ok, k) {
  if (!Object.hasOwn(PLACES, k)) return go('#/places');
  const cur = saved()[k], n = PLACES[k];
  view.innerHTML = `${head(`<h1>${n}</h1>`, `<p class="sub">${cur ? 'Сега: ' + esc(cur.addr) : 'Запиши мястото веднъж и после маршрутът е с едно натискане.'}</p>`)}<input class="search" id="pq" type="search" autocomplete="off" aria-label="Адрес за ${n}" placeholder="Адрес, място или спирка"><div id="sug" class="sug"></div>${cur ? '<button class="txt del" id="del">Изтрий това място</button>' : ''}`;
  if (cur) { pin(cur, n[0]); flyTo(cur.lat, cur.lon); }
  const q = $('#pq'), done = (p) => { setPlace(k, p); go('#/'); say(p ? `Записано: ${n}.` : `Изтрито: ${n}.`); };
  q.oninput = () => suggestInto($('#sug'), q.value, done, false); q.onfocus = () => mobile() && height('full');
  suggestInto($('#sug'), '', done, false);
  if (cur) $('#del').onclick = () => done(null);
}

async function home(ok) {
  trip.mode = 'now';
  if (!trip.from || trip.from.me) trip.from = me; // най-често тръгваш оттам, където си
  view.innerHTML = `<h1 style="margin-bottom:12px">Къде отиваш?</h1>${odForm(!trip.from || trip.from.me)}<div id="sug" class="sug"></div>${quickRow()}<div id="rest"></div>`;
  bindForm(); bindQuick();
  const rest = $('#rest');
  const tt = await D.timetable();
  if (!ok()) return;
  let asking = false;
  const table = (s, extra = '') => { const b = D.board(tt, s); return `<h2 class="sh"><a href="#/stop/${encodeURIComponent(D.net.stops[s][0])}">${esc(sname(s))}<small>${D.towards(s) ? 'към ' + esc(D.towards(s)) : ''}${extra}</small></a></h2>${b.length ? `<div class="board">${boardRows(b, 4)}</div>` : err('Няма тръгвания в следващия час и половина.')}`; };
  const paint = () => {
    const f = favs().map((id) => D.stopById.get(id)).filter((x) => x != null);
    const close = me ? D.near(me.lat, me.lon, 700, 12).filter(([s]) => !f.includes(s) && D.linesAt(s).length).slice(0, 3) : [];
    const rec = store.get('recent', []);
    const h = (f.length ? '<h2 class="sec">Любими спирки</h2>' + f.map((s) => table(s)).join('') : '')
      + '<h2 class="sec">Спирки до теб</h2>' + (me ? close.map(([s, d]) => table(s, ` · ${meters(d)}`)).join('') || err(f.length ? 'Няма други спирки наблизо.' : 'Наблизо няма спирки.') : `<button class="near" data-near${asking ? ' disabled' : ''}>${I.me}<span>${asking ? 'Търся те…' : 'Покажи автобусите до мен'}</span></button>`)
      + (f.length ? '' : '<p class="key">Натисни звездата на някоя спирка и тя винаги ще е най-отгоре тук.</p>')
      + (rec.length ? `<h2>Скорошни маршрути</h2><ul class="list">${rec.map((r, i) => `<li><button class="it" data-rec="${i}"><div><strong>${esc(r[1].name)}</strong><small>от ${esc(r[0].name)}</small></div></button></li>`).join('')}</ul>` : '') + foot();
    if (!put(rest, h)) return;
    $$('[data-rec]', rest).forEach((x) => { x.onclick = () => { [trip.from, trip.to] = rec[x.dataset.rec]; readWhen(); startPlan(); }; });
    if ($('[data-near]', rest)) $('[data-near]', rest).onclick = () => find(false);
  };
  const find = async (quiet) => { asking = true; paint(); const p = await locate(quiet); asking = false; if (!ok()) return; if (p && !trip.from) { trip.from = p; if (!$('#f').value) $('#f').value = p.name; } paint(); };
  paint(); refresh = paint;
  // ако вече е разрешено, не караме човека да натиска
  const allowed = await navigator.permissions?.query({ name: 'geolocation' }).then((x) => x.state === 'granted').catch(() => false);
  if (ok() && allowed && (!me || Date.now() - me.at > 60000)) find(true);
}

function odForm(easy = false) {
  const days = D.meta.days.filter((d) => d >= D.dayOf(D.nowSec())), names = new Intl.DateTimeFormat('bg', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const lab = (d, i) => (i === 0 ? 'днес' : i === 1 ? 'утре' : names.format(Date.UTC(+d.slice(0, 4), d.slice(4, 6) - 1, +d.slice(6))));
  return `<form id="od" autocomplete="off"${easy ? ' class="easy"' : ''}><div class="od"><label for="f">От</label><input id="f" placeholder="Адрес, място или спирка" value="${esc(trip.from?.name || '')}" enterkeyhint="search"><div class="sep"></div><label for="t">До</label><input id="t" placeholder="${easy ? 'Напиши адрес, място или спирка' : 'Адрес, място или спирка'}" value="${esc(trip.to?.name || '')}" enterkeyhint="search"><button type="button" class="ib swap" aria-label="Размени от и до">${I.swap}</button></div>
  <div class="when"><select id="mode" aria-label="Кога"><option value="now">Тръгвам сега</option><option value="at"${trip.mode === 'at' ? ' selected' : ''}>Тръгвам в</option></select><span id="at" ${trip.mode === 'at' ? '' : 'hidden'}><select id="day" aria-label="Ден">${days.map((d, i) => `<option value="${d}"${trip.day === d ? ' selected' : ''}>${lab(d, i)}</option>`).join('')}</select> <input type="time" id="time" aria-label="Час" value="${trip.time || D.clock(D.nowSec())}"></span><button class="cta">Търси</button></div>${easy ? '<button type="button" class="txt" id="more">От друго място или в друг час</button>' : ''}</form>`;
}

let sugT, sugN = 0;
/** Показва предложения за q в box и вика pick(място) при избор. */
function suggestInto(box, text, pick, withSaved = true) {
  const q = text.trim(), n = ++sugN, rows = [];
  clearTimeout(sugT);
  if (q.length < 2) {
    rows.push(['me', I.me, 'Моето място', ''], ['map', I.pin, 'Избери от картата', 'После натисни мястото']);
    if (withSaved) for (const k of Object.keys(PLACES)) { const p = savedPlace(k); if (p) rows.push([p, I[k], p.name, saved()[k].addr]); }
  } else D.searchStops(q, 5).forEach((s) => rows.push([stopPlace(s), I.stop, sname(s), `Спирка ${D.net.stops[s][1]}${D.towards(s) ? ' · към ' + D.towards(s) : ''}`]));
  const paint = () => {
    box.innerHTML = `<ul class="list">${rows.map((r, i) => `<li><button type="button" class="it" data-i="${i}">${r[1]}<div><strong>${esc(r[2])}</strong><small>${esc(r[3])}</small></div></button></li>`).join('')}</ul>`;
    $$('button', box).forEach((b) => { b.onclick = async () => {
      const r = rows[b.dataset.i][0];
      if (r === 'me') { const p = await locate(); if (p && box.isConnected) pick(p); }
      else if (r === 'map') { picking = (p) => { height('mid'); pick(p); }; box.innerHTML = err('Натисни мястото на картата.'); if (mobile()) height('low'); }
      else pick(r);
    }; });
  };
  paint();
  if (q.length < 3) return;
  sugT = setTimeout(async () => {
    try { const l = await geocode(q); if (n !== sugN || !box.isConnected) return; l.forEach((p) => rows.push([p, I.pin, p.name, p.sub])); if (!rows.length) box.innerHTML = err('Нищо не излезе. Пробвай с улица и номер или с име на спирка.'); else paint(); } catch { /* остават спирките */ }
  }, 450);
}
function readWhen() { if (trip.mode === 'at') { trip.day = $('#day').value; trip.time = $('#time').value || D.clock(D.nowSec()); } }
function bindForm() {
  const F = $('#f'), T = $('#t'), sug = $('#sug');
  if (!trip.from && me) { trip.from = me; F.value = me.name; }
  const side = (inp) => (inp === F ? 'from' : 'to');
  const choose = (inp, p) => { trip[side(inp)] = p; if (inp === F) trip.picked = true; inp.value = p.name; sug.innerHTML = ''; picking = null; const o = inp === F ? T : F; if (trip.from && trip.to) { readWhen(); startPlan(); } else if (o === F) fromMe(); else o.focus(); };
  const open = () => { $('#od').classList.remove('easy'); $('#more')?.remove(); };
  if ($('#more')) $('#more').onclick = () => { open(); F.focus(); };
  // „От“ е празно: тръгваме оттам, където е човекът
  const fromMe = async () => { const p = await locate(true); if (!F.isConnected) return; if (p) { trip.from = p; F.value = p.name; readWhen(); return startPlan(); } open(); say('Не виждам къде си. Напиши откъде тръгваш.'); F.focus(); };
  const suggest = (inp) => suggestInto(sug, inp.value, (p) => choose(inp, p));
  for (const inp of [F, T]) {
    inp.onfocus = () => { inp.select(); if (mobile()) height('full'); suggest(inp); };
    inp.oninput = () => { trip[side(inp)] = null; suggest(inp); };
  }
  $('.swap').onclick = () => { [trip.from, trip.to] = [trip.to, trip.from]; [F.value, T.value] = [F.value, T.value].reverse(); if (trip.from && trip.to && location.hash.startsWith('#/go')) startPlan(); };
  $('#mode').onchange = (e) => { trip.mode = e.target.value; $('#at').hidden = trip.mode === 'now'; };
  $('#od').onsubmit = async (e) => {
    e.preventDefault();
    readWhen();
    for (const inp of [F, T]) if (!trip[side(inp)]) {
      const q = inp.value.trim();
      if (!q) { if (inp === F) { if (trip.to || T.value.trim()) continue; return T.focus(); } return inp.focus(); }
      const s = D.searchStops(q, 1), p = s.length ? stopPlace(s[0]) : (await geocode(q).catch(() => []))[0];
      if (!p) return say(`Не намирам „${q}“. Избери място от списъка.`);
      trip[side(inp)] = p;
    }
    if (!trip.from) return fromMe();
    startPlan();
  };
}
async function geocode(q) {
  const u = new URL('https://photon.komoot.io/api/');
  u.search = new URLSearchParams({ q, limit: 5, lat: 42.6977, lon: 23.3219, bbox: '23.0,42.5,23.75,42.95' });
  const j = await (await fetch(u, { signal: AbortSignal.timeout(7000) })).json(), seen = new Set();
  return j.features.map((f) => {
    const p = f.properties, addr = [p.street, p.housenumber].filter(Boolean).join(' ');
    return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name: p.name || addr || p.city, sub: [p.name && addr, p.district || p.locality, p.city].filter(Boolean).join(', ') };
  }).filter((p) => { const k = p.name + p.sub; return p.name && !seen.has(k) && seen.add(k); });
}
function pickPoint(p) { const f = picking; picking = null; f(p); }
map.on('click', (e) => { if (picking) pickPoint({ lat: e.latlng.lat, lon: e.latlng.lng, name: 'Точка на картата' }); });

const enc = (p) => [p.lat.toFixed(5), p.lon.toFixed(5), p.name].join('~');
const decP = (q) => { const [a, o, ...n] = (q || '').split('~'); if (!+a || !+o) return null; const p = { lat: +a, lon: +o, name: n.join('~') || 'Точка на картата' }; if (p.name === 'Моето място') p.me = true; const s = D.near(p.lat, p.lon, 3).find(([i]) => sname(i) === p.name); if (s) p.stop = s[0]; return p; };
async function startPlan() {
  // ако мястото е старо, питаме пак: може вече да си другаде
  for (const k of ['from', 'to']) if (trip[k].me && Date.now() - (trip[k].at || 0) > 60000) { const h = location.hash, p = await locate(true); if (location.hash !== h || !trip.from || !trip.to) return; if (p) trip[k] = p; }
  const { from, to } = trip; trip.picked = false;
  if (!from.me && !to.me) store.set('recent', [[from, to], ...store.get('recent', []).filter((r) => r[0].name !== from.name || r[1].name !== to.name)].slice(0, 5));
  const q = new URLSearchParams({ f: enc(from), t: enc(to) });
  if (trip.mode === 'at') { q.set('d', trip.day); q.set('h', trip.time); }
  go('#/go?' + q);
}

async function resultsPage(ok) {
  const q = new URLSearchParams(location.hash.split('?')[1] || ''), from = decP(q.get('f')), to = decP(q.get('t'));
  if (!from || !to) return go('#/');
  // сравняваме и координатите: „Точка на картата“ може да е друга точка
  if (!trip.from || enc(trip.from) !== enc(from)) trip.from = from;
  if (!trip.to || enc(trip.to) !== enc(to)) trip.to = to;
  const later = q.get('d') && q.get('h');
  trip.mode = later ? 'at' : 'now'; if (later) { trip.day = q.get('d'); trip.time = q.get('h'); }
  height('mid');
  view.innerHTML = `${odForm()}<div id="sug" class="sug"></div><div id="res"><p class="empty" style="margin-top:14px">Търся…</p></div>`;
  bindForm(); pin(from, 'А'); pin(to, 'Б'); map.fitBounds([[from.lat, from.lon], [to.lat, to.lon]], pad());
  const t0 = later ? D.sofiaTime(trip.day, trip.time) : D.nowSec(), useLive = Math.abs(t0 - D.nowSec()) < 3600;
  const [tt] = await Promise.all([D.timetable(t0), useLive && freshTrips()]);
  if (!ok()) return;
  await new Promise((r) => setTimeout(r));
  const { res, walkOnly } = plan(tt, trip.from, trip.to, t0, useLive);
  const list = () => {
    selLayer.clearLayers(); focus();
    $('#res').innerHTML = (walkOnly ? `<p class="warn" style="margin:14px 0 0">Пеша: ${dur(walkOnly.secs)}, ${meters(walkOnly.meters)}</p>` : '')
      + (res.length ? `<ul class="list">${res.map((j, i) => {
        const f = j.legs[0], ch = j.legs.length - 1;
        return `<li><button class="opt" data-j="${i}"><div class="a"><b>${D.clock(j.leave)} – ${D.clock(j.arrive)}</b><span>${dur(j.arrive - j.leave)}</span></div><div class="b">${j.legs.map((l) => badge(D.net.patterns[l.p][0])).join('<span aria-label="после">›</span>')}</div><small>${ch ? (ch === 1 ? '1 смяна' : ch + ' смени') : 'Без смяна'} · ${dur(j.walkA + j.walkB)} пеша · в ${clk(f.dep, f.live && !f.noPlan ? f.plan : f.dep)} от ${esc(sname(D.net.patterns[f.p][2][f.a]))}${f.live ? ` след <span class="on">${Math.max(0, mins(f.dep))} мин</span>` : ''}</small></button></li>`;
      }).join('')}</ul>` : `<p class="empty" style="margin-top:14px">${tt.empty ? 'За този ден още няма разписание.' : 'Няма връзка с транспорт по това време. Пробвай друг час.'}</p>`);
    $$('[data-j]').forEach((b) => { b.onclick = () => detail(res[b.dataset.j]); });
  };
  const detail = async (j) => {
    const steps = [], S = (s) => esc(sname(s));
    const seqOf = (l) => D.net.patterns[l.p][2];
    steps.push(`<li class="w"><time>${D.clock(j.leave)}</time><strong>${esc(trip.from.name)}</strong><p class="sub">${j.walkA > 20 ? `Пеша ${dur(j.walkA)} до спирка ${S(seqOf(j.legs[0])[j.legs[0].a])}` : 'Ти си на спирката'}</p></li>`);
    j.legs.forEach((l, i) => {
      const r = D.net.patterns[l.p][0], n = l.b - l.a, seq = seqOf(l), nx = j.legs[i + 1];
      steps.push(`<li class="leg" style="--c:#${D.net.routes[r][4]}"><time>${clk(l.dep, l.live && !l.noPlan ? l.plan : l.dep)}</time><strong>${S(seq[l.a])}</strong><a class="ro" href="#/trip/${encodeURIComponent(l.id)}?t=${Math.round(l.dep)}">${badge(r)}<span>към ${esc(D.net.patterns[l.p][1])}</span></a><small class="sub">${n === 1 ? '1 спирка' : n + ' спирки'}, ${dur(l.arr - l.dep)} · ${l.live ? (l.noPlan ? '<span class="on">на живо</span>' : lateTxt(l.delay)) : 'по разписание'}</small></li>`);
      const same = nx && seqOf(nx)[nx.a] === seq[l.b];
      steps.push(`<li class="w"><time>${D.clock(l.arr)}</time><strong>${S(seq[l.b])}</strong><p class="sub">${nx ? (same ? `Смяна тук, чакаш ${dur(nx.dep - l.arr)}` : `Смяна: пеша до ${S(seqOf(nx)[nx.a])}, имаш ${dur(nx.dep - l.arr)}`) : j.walkB > 20 ? `Слез и върви ${dur(j.walkB)}` : 'Слез тук'}</p></li>`);
    });
    steps.push(`<li><time>${D.clock(j.arrive)}</time><strong>${esc(trip.to.name)}</strong></li>`);
    $('#res').innerHTML = `<button class="txt" id="all">‹ Всички варианти</button><ol class="tl" style="margin-top:8px">${steps.join('')}</ol>`;
    $('#all').onclick = list;
    selLayer.clearLayers(); const pts = [[trip.from.lat, trip.from.lon], [trip.to.lat, trip.to.lon]];
    let prev = pts[0];
    const walk = (a, b) => L.polyline([a, b], { color: cssVar('--soft'), weight: 4, dashArray: '1 8', interactive: false }).addTo(selLayer);
    const lines = await Promise.all(j.legs.map((l) => legLine(l.p, l.a, l.b)));
    if (!ok()) return;
    j.legs.forEach((l, i) => { const c = '#' + D.net.routes[D.net.patterns[l.p][0]][4]; walk(prev, lines[i][0]); drawLine(lines[i], c); stopDots(l.p, l.a, l.b, c); pts.push(...lines[i]); prev = lines[i][lines[i].length - 1]; });
    walk(prev, pts[1]); map.fitBounds(pts, pad());
  };
  list();
}

/* ================= спирки ================= */
async function stopsPage(ok) {
  view.innerHTML = '<input class="search" id="q" type="search" aria-label="Търси спирка" placeholder="Име или номер на спирка"><div id="out"></div>';
  const q = $('#q'), out = $('#out');
  const paint = () => {
    if (q.value.trim()) { const l = D.searchStops(q.value, 25); out.innerHTML = l.length ? `<ul class="list">${l.map((s) => stopItem(s)).join('')}</ul>` : err('Няма такава спирка. Провери името или номера от табелата.'); return; }
    const c = me || { lat: map.getCenter().lat, lon: map.getCenter().lng }, l = D.near(c.lat, c.lon, 1200, 15);
    out.innerHTML = `<h2>${me ? 'Близо до теб' : 'Около центъра на картата'}</h2>${l.length ? `<ul class="list">${l.map(([s, d]) => stopItem(s, `<span class="d">${meters(d)}</span>`)).join('')}</ul>` : err('Наблизо няма спирки.')}`;
  };
  q.oninput = paint; q.onfocus = () => mobile() && height('full');
  paint();
  if (!me && store.get('asked', false) !== true) { store.set('asked', true); await locate(true); } else if (!me) await locate(true);
  if (ok() && me && !q.value) { paint(); flyTo(me.lat, me.lon, 16); }
}

async function stopPage(ok, id) {
  const s = D.stopById.get(id);
  if (s == null) { view.innerHTML = head('<h1>Няма такава спирка</h1>', ''); return; }
  const S = D.net.stops[s], lines = D.linesAt(s); let only = null, far = 5400;
  view.innerHTML = `${head(`<h1>${esc(S[2])}</h1>`, `<p class="sub">${[S[1] && '№ ' + esc(S[1]), D.towards(s) && 'към ' + esc(D.towards(s))].filter(Boolean).join(' · ')}</p>`, `<button class="ib" data-fav="${esc(S[0])}" aria-pressed="${favs().includes(S[0])}" aria-label="Любима спирка">${I.star}</button><button class="ib" data-share="${esc(S[2])}" aria-label="Прати на приятел">${I.share}</button>`)}<div id="al"></div>
  ${lines.length > 1 ? `<div class="chips" role="group" aria-label="Покажи само линия">${lines.map((r) => `<button data-r="${r}" aria-pressed="false">${badge(r)}</button>`).join('')}</div>` : ''}<div id="bd"><p class="empty">Зареждам таблото…</p></div><p><button class="txt" data-to>Маршрут до тук</button></p>`;
  $('[data-to]').onclick = async () => { trip.to = stopPlace(s); trip.from = await locate(true); trip.mode = 'now'; if (!ok()) return; if (trip.from) startPlan(); else { go('#/'); say('Не виждам къде си. Напиши откъде тръгваш.'); } };
  flyTo(S[3], S[4], Math.max(16, map.getZoom()));
  L.circleMarker([S[3], S[4]], { radius: 12, weight: 5, color: cssVar('--led'), fillColor: '#14171c', fillOpacity: 1 }).addTo(selLayer);
  const [tt] = await Promise.all([D.timetable(), freshTrips(3500)]);
  if (!ok()) return;
  const paint = () => {
    const g = D.board(tt, s, D.nowSec(), far).filter((x) => only == null || x.route === only);
    const bd = g.length ? `<div class="board">${boardRows(g)}</div><p class="key">Светещите минути са на живо от GPS, бледите са по разписание. <s>Зачеркнатото</s> е старият час.</p>` : err(`Няма тръгвания в следващите ${far > 5400 ? '6 часа' : 'час и половина'}.`) + (far > 5400 ? '' : '<button class="txt" id="far">Покажи по-късните</button>');
    put($('#bd'), bd);
    if ($('#far')) $('#far').onclick = () => { far = 21600; paint(); };
    const al = live.alerts.filter((a) => active(a) && (a.stops.includes(id) || hasCode(a.text, S[1])));
    const h = al.map((a) => warn(a)).join(''); if ($('#al').dataset.n !== String(al.length)) { $('#al').innerHTML = h; $('#al').dataset.n = al.length; }
  };
  $$('.chips button').forEach((b) => { b.onclick = () => { const r = +b.dataset.r; only = only === r ? null : r; $$('.chips button').forEach((x) => x.setAttribute('aria-pressed', +x.dataset.r === only)); paint(); }; });
  paint(); refresh = paint;
}

/* ================= линии ================= */
async function linesPage() {
  view.innerHTML = '<input class="search" id="q" type="search" aria-label="Търси линия" placeholder="Номер на линия"><div id="out"></div>';
  const paint = () => {
    const q = $('#q').value.trim(), hit = q ? new Set(D.searchRoutes(q)) : null, all = D.net.routes.map((_, i) => i).filter((i) => !hit || hit.has(i)).sort((a, b) => D.routeOrder(a) - D.routeOrder(b));
    $('#out').innerHTML = [1, 0, 11, 3].map((t) => { const l = all.filter((i) => D.net.routes[i][3] === t); return l.length ? `<h2>${D.TYPES[t]}</h2><div class="grid">${l.map((i) => `<a href="#/line/${encodeURIComponent(D.net.routes[i][0])}" title="${esc(D.net.routes[i][2])}">${badge(i)}</a>`).join('')}</div>` : ''; }).join('') || err('Няма такава линия.');
  };
  $('#q').oninput = paint; $('#q').onfocus = () => mobile() && height('full'); paint();
}

async function linePage(ok, id) {
  const r = D.routeById.get(id);
  if (r == null) { view.innerHTML = head('<h1>Няма такава линия</h1>', ''); return; }
  const tt = await D.timetable(); if (!ok()) return;
  // за всяка посока показваме най-честия вариант
  const by = new Map();
  for (const p of D.routePats[r]) { const k = D.net.patterns[p][1], n = tt.pats[p].start.length, o = by.get(k); if (!o || n > o.n) by.set(k, { p, n: n, sum: (o?.sum || 0) + n }); else o.sum += n; }
  let dirs = [...by].map(([h, o]) => ({ h, ...o })).sort((a, b) => b.sum - a.sum); if (dirs[0].sum) dirs = dirs.filter((d) => d.sum);
  const R = D.net.routes[r]; let cur = 0;
  view.innerHTML = `${head(`<h1><span class="ln big${R[3] === 1 ? ' m' : ''}" style="${css(r)}">${esc(R[1])}</span></h1>`, `<p class="sub" id="cnt"></p>`, `<button class="ib" data-share="Линия ${esc(R[1])}" aria-label="Прати на приятел">${I.share}</button>`)}<div id="al">${live.alerts.filter((a) => active(a) && a.routes.includes(id)).map((a) => warn(a)).join('')}</div><div class="seg">${dirs.map((d, i) => `<button data-d="${i}" aria-pressed="${!i}">към ${esc(d.h)}</button>`).join('')}</div><ol class="tl" id="tl"></ol>`;
  focus(r);
  const count = () => { const n = live.vehicles.filter((v) => v.route === id).length; $('#cnt').textContent = R[3] === 1 ? 'Метрото няма живи данни, часовете са по разписание' : n ? (n === 1 ? '1 превозно средство' : n + ' превозни средства') + ' в движение' : 'Сега няма превозни средства в движение'; };
  const show = async () => {
    const p = dirs[cur].p, seq = D.net.patterns[p][2], c = '#' + R[4];
    $('#tl').innerHTML = seq.map((s) => `<li class="s" style="--c:${c}"><a href="#/stop/${encodeURIComponent(D.net.stops[s][0])}"><strong>${esc(sname(s))}</strong> <small>${esc(D.net.stops[s][1])}</small></a></li>`).join('');
    const my = cur, pts = await D.pathOf(p); if (!ok() || my !== cur) return;
    selLayer.clearLayers(); const l = drawLine(pts, c); stopDots(p, 0, seq.length - 1, c); map.fitBounds(l.getBounds(), pad());
  };
  $$('.seg button').forEach((b) => { b.onclick = () => { cur = +b.dataset.d; $$('.seg button').forEach((x) => x.setAttribute('aria-pressed', x === b)); show(); }; });
  count(); refresh = count; await show();
}

/* ================= един курс на живо ================= */
async function tripPage(ok, id) {
  // ?t= е часът на курса, за да се отварят и курсове от друг ден
  const t = +new URLSearchParams(location.hash.split('?')[1]).get('t') || undefined;
  const [tt] = await Promise.all([D.timetable(t), freshTrips(3500)]); if (!ok()) return;
  const f = D.findTrip(tt, id, t);
  if (!f) { view.innerHTML = head('<h1>Този курс вече го няма</h1>', '<p class="sub">Вероятно е приключил. Отвори спирката отново.</p>'); focus(); return; }
  const p = f[0], r = D.net.patterns[p][0], seq = D.net.patterns[p][2], c = '#' + D.net.routes[r][4];
  view.innerHTML = `${head(`<h1><a href="#/line/${encodeURIComponent(D.net.routes[r][0])}">${badge(r, 'big')}</a></h1>`, `<p class="sub">към ${esc(D.net.patterns[p][1])}</p>`, `<button class="ib" data-share="Линия ${esc(D.net.routes[r][1])}" aria-label="Прати на приятел">${I.share}</button>`)}<p id="inf"></p><button class="txt" id="old" hidden></button><ol class="tl" id="tl"></ol>`;
  focus(r, id);
  let follow = true, older = false, zoomed = false; map.once('dragstart', () => { follow = false; });
  const paint = () => {
    const [, i] = D.findTrip(tt, id, t) || f, T = D.tripTimes(tt, p, i), v = T.vehicle, now = D.nowSec(), next = T.live ? T.first : T.t.findIndex((t) => t > now);
    $('#inf').innerHTML = T.cancelled ? '<span class="lt">Този курс е отменен</span>' : v ? [T.noPlan ? '<span class="on">на живо</span>' : lateTxt(T.delay), v.speed != null && `${Math.round(v.speed)} км/ч`, OCC[v.occ], `GPS отпреди ${Math.max(0, Math.round(now - v.ts))} сек`].filter(Boolean).join(' · ') : T.lost ? 'По разписание. Няма GPS сигнал, може и да не дойде.' : 'По разписание, без живо проследяване';
    const hide = older ? 0 : Math.max(0, next - 1);
    $('#old').hidden = hide < 1; $('#old').textContent = `Покажи минатите спирки (${hide})`;
    put($('#tl'), seq.map((s, k) => k < hide ? '' : `<li class="s ${next < 0 || k < next ? 'past' : k === next ? 'me' : ''}" style="--c:${c}"><time>${T.live && !T.noPlan && k >= next ? clk(T.t[k], T.plan[k]) : hm(T.t[k])}</time><a href="#/stop/${encodeURIComponent(D.net.stops[s][0])}">${esc(sname(s))}${k === next && T.t[k] - now < 3600 ? ` <small>${T.here ? 'на спирката е' : mins(T.t[k]) < 1 ? 'пристига' : 'след ' + mins(T.t[k]) + ' мин'}</small>` : ''}</a></li>`).join(''));
    if (v && follow) { flyTo(v.lat, v.lon, zoomed ? map.getZoom() : Math.max(15, map.getZoom())); zoomed = true; }
  };
  $('#old').onclick = () => { older = true; paint(); };
  paint(); refresh = paint;
  const pts = await D.pathOf(p); if (!ok()) return;
  const l = drawLine(pts, c); stopDots(p, 0, seq.length - 1, c); if (!live.byTrip.has(id)) map.fitBounds(l.getBounds(), pad());
}

/* ================= промени ================= */
const active = (a, t = D.nowSec()) => !a.periods.length || a.periods.some(([s, e]) => (!s || s <= t) && (!e || e >= t));
const aRoutes = (a) => a.routes.map((x) => D.routeById.get(x)).filter((x) => x != null);
// номер на спирка в текста, но не година, дата или час („2026 г.“, „04:30“)
const hasCode = (text, c) => /^\d{4}$/.test(c) && new RegExp('(^|[^\\d.:])' + c + '(?![\\d:]|\\.\\d|\\s*г(\\.|\\s|$))').test(text);
/** Съобщенията идват без заглавие: показваме началото, а целият текст се отваря с натискане. */
const warn = (a, cls = 'warn') => {
  const short = a.title || a.text.split('\n')[0], cut = short.length > 130 ? short.slice(0, 130).replace(/\s+\S*$/, '') + '…' : short;
  return cut === a.text ? `<p class="${cls}">${esc(cut)}</p>` : `<details class="${cls}"><summary>${esc(cut)}</summary><p>${esc(a.text)}</p></details>`;
};
async function alertsPage() {
  view.innerHTML = '<h1 style="margin-bottom:8px">Промени в движението</h1><div id="als"></div>';
  const paint = () => {
    const l = live.alerts.filter((a) => active(a) || a.periods.some(([s]) => s > D.nowSec()));
    put($('#als'), l.length ? l.map((a) => `<article class="al"><div class="lns">${aRoutes(a).map((r) => badge(r)).join('')}</div>${warn(a, 'am')}</article>`).join('') : err(live.aAt ? 'Сега няма обявени промени.' : 'Зареждам…'));
  };
  paint(); alertsPage.paint = paint;
}

/* ================= панел на телефон ================= */
{ const g = $('#grip'); let y0 = null, h0, moved;
  g.onpointerdown = (e) => { y0 = e.clientY; h0 = panel.offsetHeight; moved = false; g.setPointerCapture(e.pointerId); panel.classList.add('drag'); };
  g.onpointermove = (e) => { if (y0 == null) return; if (Math.abs(e.clientY - y0) > 5) moved = true; if (moved) panel.style.height = Math.max(110, Math.min(innerHeight * 0.95, h0 + y0 - e.clientY)) + 'px'; };
  g.onpointerup = g.onpointercancel = () => { if (y0 == null) return; const f = panel.offsetHeight / innerHeight; panel.classList.remove('drag'); panel.style.height = ''; if (moved) height(f > 0.7 ? 'full' : f > 0.32 ? 'mid' : 'low'); y0 = null; };
  g.onclick = () => { if (!moved) height({ low: 'mid', mid: 'full', full: 'mid' }[panel.dataset.h]); };
}

/* ================= старт ================= */
loadBg();
try {
  await Promise.all([D.loadNet(), D.syncClock()]);
  startLive((k) => {
    if (k === 'v') drawBuses();
    if (k === 'a') { const n = live.alerts.filter((a) => active(a)).length; $('#alertN').textContent = n; $('#alertN').hidden = !n; if (tab === 'alerts') alertsPage.paint?.(); }
    if (k !== 'a' && !down) refresh?.();
    netStatus();
  });
  // Отворен с часове сайт: сменя разписанието за новия ден, а след дълга пауза се презарежда (номерата на курсовете се сменят всяка нощ).
  const born = Date.now(); let days = D.daysFor().join();
  const wake = () => {
    if (document.hidden) return;
    const typing = document.activeElement?.tagName === 'INPUT';
    if (Date.now() - born > 6 * 3600e3 && navigator.onLine && !typing) return location.reload();
    const now = D.daysFor().join(), page = location.hash.split(/[/?]/)[1] || '';
    if (now !== days && !typing) { days = now; if (['', 'stop', 'line', 'trip'].includes(page)) return render(); }
    if (!down) refresh?.();
    netStatus();
  };
  setInterval(wake, 20000);
  document.addEventListener('visibilitychange', wake);
  if (!D.meta.days.includes(D.dayOf(D.nowSec()))) say('Разписанието е остаряло. Обновяването не е минало скоро.', 0);
  drawStops(); await render();
} catch (e) {
  console.error(e);
  view.innerHTML = err('Разписанието не се зареди. Провери интернета и презареди страницата.');
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
