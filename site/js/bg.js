// Фон: общо видео за всички (site/bg.mp4) или собствена снимка/видео от устройството.
// Собственият фон се пази само в този браузър (IndexedDB) и не се качва никъде.
const DEFAULT_BG = 'bg.mp4'; // името на клипа в папка site/
const MAX = 60e6;
let el = null, url = null;
export const hasBg = () => !!el;

const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('spirka', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx(mode, fn) {
  const d = await db();
  try {
    return await new Promise((ok, no) => {
      const t = d.transaction('files', mode), q = fn(t.objectStore('files'));
      t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error);
    });
  } finally { d.close(); }
}

function drop() { el?.remove(); el = null; if (url) URL.revokeObjectURL(url); url = null; document.querySelector('#panel').classList.remove('hasbg'); }
async function show(blob) {
  const video = blob.type.startsWith('video/'), u = URL.createObjectURL(blob), n = document.createElement(video ? 'video' : 'img');
  if (video) { n.muted = true; n.loop = true; n.playsInline = true; n.setAttribute('muted', ''); n.setAttribute('playsinline', ''); } else n.alt = '';
  n.id = 'bg'; n.setAttribute('aria-hidden', 'true');
  try {
    await new Promise((ok, no) => { n[video ? 'onloadeddata' : 'onload'] = ok; n.onerror = no; setTimeout(no, 15000); n.src = u; if (video) n.load(); });
  } catch { URL.revokeObjectURL(u); throw new Error('format'); }
  drop(); el = n; url = u;
  document.querySelector('#panel').prepend(n); document.querySelector('#panel').classList.add('hasbg');
  play();
}
function play() {
  if (el?.tagName !== 'VIDEO') return;
  if (document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches) el.pause(); else el.play().catch(() => {});
}
document.addEventListener('visibilitychange', play);
document.addEventListener('pointerdown', () => { if (el?.paused) play(); });

export async function loadBg() {
  try {
    let b = await tx('readonly', (s) => s.get('bg')).catch(() => null); // първо собственият фон
    if (!b) { // няма собствен: общото видео
      const r = await fetch(DEFAULT_BG);
      if (r.ok) b = await r.blob();
    }
    if (b && !el) await show(b);
  } catch { /* без фон */ }
}
/** Връща текст на грешка или null. */
export async function setBg(file) {
  if (!/^(image|video)\//.test(file.type)) return 'Избери снимка или видео.';
  if (file.size > MAX) return 'Файлът е над 60 MB. Избери по-малък.';
  try { await show(file); } catch { return 'Този файл не се отваря тук. Пробвай с MP4 или JPG.'; }
  try { await tx('readwrite', (s) => s.put(file, 'bg')); } catch { return 'Фонът е сложен, но няма място да се запази за следващия път.'; }
  return null;
}
export async function clearBg() { drop(); try { await tx('readwrite', (s) => s.delete('bg')); } catch { /* няма какво */ } }
