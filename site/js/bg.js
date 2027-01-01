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
  v.onloadeddata = () => panel.classList.add('hasbg');
  v.onerror = () => { v.remove(); el = null; }; // ако клипа го няма, сайтът остава без фон
  // слагаме го веднага: iPhone не зарежда видео, което още не е пуснато
  v.src = VIDEO; el = v; panel.prepend(v); play();
  try { indexedDB.deleteDatabase('spirka'); } catch { /* стари фонове от бутона */ }
}
document.addEventListener('visibilitychange', play);
document.addEventListener('pointerdown', () => { if (el?.paused) play(); });
