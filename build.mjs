// Сваля разписанието на София и подготвя site/data.
// Пускане: node build.mjs            (от интернет)
//          node build.mjs файл.zip   (от вече свален файл)
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { buildCore } from './build-core.mjs';

const URL_STATIC = 'https://gtfs.sofiatraffic.bg/api/v1/static';
const DAYS_AHEAD = 14;
const OUT = new URL('./site/data/', import.meta.url);

async function download() {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(URL_STATIC, { signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 4) throw e;
      console.log(`Опит ${i} не стана (${e.message}), пробвам пак...`);
      await new Promise((s) => setTimeout(s, i * 15000));
    }
  }
}

function unzip(b) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Файлът не е zip');
  const files = new Map();
  let p = b.readUInt32LE(e + 16);
  for (let i = b.readUInt16LE(e + 10); i > 0; i--) {
    const nl = b.readUInt16LE(p + 28), lo = b.readUInt32LE(p + 42);
    files.set(b.toString('utf8', p + 46, p + 46 + nl), { m: b.readUInt16LE(p + 10), cs: b.readUInt32LE(p + 20), lo });
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) throw new Error('Липсва ' + name);
    const o = f.lo + 30 + b.readUInt16LE(f.lo + 26) + b.readUInt16LE(f.lo + 28), raw = b.subarray(o, o + f.cs);
    return (f.m === 8 ? inflateRawSync(raw) : raw).toString('utf8');
  };
}

const zip = process.argv[2] ? await readFile(process.argv[2]) : await download();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(new Date());
const dates = [];
for (let i = -1; i <= DAYS_AHEAD; i++) {
  dates.push(new Date(Date.parse(today + 'T12:00:00Z') + i * 864e5).toISOString().slice(0, 10).replaceAll('-', ''));
}
const { net, shapes, days } = await buildCore(unzip(zip), dates);
const count = (d) => days[d].pat.reduce((n, p) => n + p[1].length / 3, 0);
if (net.stops.length < 5 || !count(dates[1])) throw new Error('Няма курсове за днес. Старата версия на сайта остава.');

await rm(OUT, { recursive: true, force: true });
await mkdir(new URL('shapes/', OUT), { recursive: true });
await mkdir(new URL('day/', OUT), { recursive: true });
const v = Date.now(), put = (n, o) => writeFile(new URL(n, OUT), JSON.stringify(o));
const good = dates.filter((d) => count(d) > 0);
await put('net.json', net);
for (const [r, s] of Object.entries(shapes)) await put(`shapes/${r}.json`, s);
for (const d of good) await put(`day/${d}.json`, { ...days[d], v });
await put('meta.json', { v, days: good });
console.log(`Готово: ${net.stops.length} спирки, ${net.routes.length} линии, ${count(dates[1])} курса днес, ${good.length} дни.`);
