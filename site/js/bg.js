// Фон: видеото site/bg.mp4, еднакво за всички. За друг клип смени файла или името тук.
const VIDEO = 'bg.mp4';
let el = null;

function play() {
  if (!el) return;
  if (document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches) el.pause(); else el.play().catch(() => {});
}
export function loadBg() {
  const panel = document.querySelector('#panel'), v = document.createElement('video');
  v.id = 'bg'; v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
  v.onloadeddata = () => { if (el) return; el = v; panel.prepend(v); panel.classList.add('hasbg'); play(); };
  v.src = VIDEO; v.load(); // ако клипа го няма, сайтът остава без фон
  try { indexedDB.deleteDatabase('spirka'); } catch { /* стари фонове от бутона */ }
}
document.addEventListener('visibilitychange', play);
document.addEventListener('pointerdown', () => { if (el?.paused) play(); });
