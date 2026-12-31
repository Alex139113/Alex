const $ = id => document.getElementById(id), audio = $('audio');
const AUDIO_CACHE = 'vital-audio', SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('vital-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vital-' + k, JSON.stringify(v)); } catch {} }
};
let episodes = [], current = null, progress = store.get('progress', {}), speed = store.get('speed', 1);
let saved = new Set(), busy = {}, seeking = false, lastSave = 0;

const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const mins = s => Math.max(1, Math.round(s / 60)) + ' min';
const url = e => new URL(e.file, location.href).href;
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
const say = t => { $('message').textContent = t; };

function status(e) {
  const p = progress[e.id];
  if (p?.done) return 'Played';
  if (p?.at > 5) return mins(e.seconds - p.at) + ' left';
  return mins(e.seconds);
}
function render() {
  $('summary').textContent = episodes.length === 1 ? '1 episode' : episodes.length + ' episodes';
  const open = new Set([...document.querySelectorAll('details[open]')].map(d => d.dataset.id));
  $('list').replaceChildren(...episodes.map(e => {
    const li = el('li'), row = el('div', '', 'row');
    const date = new Date(e.date + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    li.append(el('p', date + ', ' + status(e) + (saved.has(e.id) ? ', on this phone' : ''), 'meta'), el('h2', e.title), el('p', e.description));
    if (progress[e.id]?.done) { li.className = 'played'; const t = el('span', '✓', 'tick'); t.setAttribute('aria-hidden', 'true'); li.querySelector('h2').prepend(t); }
    const on = current === e && !audio.paused;
    const play = el('button', on ? 'Pause' : progress[e.id]?.at > 5 && !progress[e.id].done ? 'Resume' : 'Play', 'main');
    play.setAttribute('aria-label', play.textContent + ' ' + e.title);
    play.onclick = () => current === e ? toggle() : start(e, true);
    const dl = el('button', e.id in busy ? 'Downloading ' + busy[e.id] + '%' : saved.has(e.id) ? 'Remove download' : 'Download');
    dl.dataset.dl = e.id; dl.disabled = e.id in busy;
    dl.onclick = () => saved.has(e.id) ? removeDownload(e) : download(e);
    row.append(play); if ('caches' in window) row.append(dl);
    li.append(row);
    if (e.sources?.length) {
      const d = el('details'); d.dataset.id = e.id; d.open = open.has(e.id); d.append(el('summary', 'Sources'));
      e.sources.forEach(s => { const a = el('a', s.name); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; d.append(a); });
      li.append(d);
    }
    return li;
  }));
}
function start(e, autoplay) {
  if (current) savePlace();
  current = e; say('');
  const p = progress[e.id], at = p && !p.done ? p.at : 0;
  audio.src = url(e);
  audio.defaultPlaybackRate = audio.playbackRate = speed;
  audio.addEventListener('loadedmetadata', () => { if (at && at < audio.duration - 2) audio.currentTime = at; audio.playbackRate = speed; tick(); }, { once: true });
  $('player').hidden = false; $('now').textContent = e.title;
  store.set('last', e.id);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: e.title, artist: 'Vital Knowledge', artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
  }
  if (autoplay) play();
  $('elapsed').textContent = clock(at); $('left').textContent = '-' + clock(e.seconds - at);
  $('seek').max = e.seconds; $('seek').value = at;
}
function play() { audio.play().catch(err => { if (err.name !== 'AbortError') say('This episode would not play. Check your connection, then tap Play again.'); }); }
function toggle() { audio.paused ? play() : audio.pause(); }
function jump(n) { if (audio.duration) { audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + n)); tick(); savePlace(); } }
function savePlace() {
  if (!current || !audio.duration || audio.ended) return;
  // A finished episode stays marked as played until it is started again.
  if (progress[current.id]?.done && audio.paused) return;
  progress[current.id] = { at: audio.currentTime, done: false }; store.set('progress', progress);
}
function tick() {
  if (!current || !audio.duration) return;
  if (!seeking) { $('seek').max = Math.floor(audio.duration); $('seek').value = audio.currentTime; }
  const t = seeking ? +$('seek').value : audio.currentTime;
  $('elapsed').textContent = clock(t); $('left').textContent = '-' + clock(audio.duration - t);
  $('seek').setAttribute('aria-valuetext', clock(t));
}
function icon() {
  $('playicon').setAttribute('d', audio.paused ? 'M7 4l13 8-13 8z' : 'M6 4h4v16H6zM14 4h4v16h-4z');
  $('play').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause'); render();
}
async function download(e) {
  busy[e.id] = 0; say(''); render();
  try {
    const r = await fetch(url(e)); if (!r.ok) throw new Error(r.status);
    const total = +r.headers.get('content-length') || 0, reader = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length;
      if (total) { busy[e.id] = Math.min(99, Math.round(got / total * 100)); const b = document.querySelector(`[data-dl="${CSS.escape(e.id)}"]`); if (b) b.textContent = 'Downloading ' + busy[e.id] + '%'; } }
    const blob = new Blob(parts, { type: 'audio/mp4' });
    await (await caches.open(AUDIO_CACHE)).put(url(e), new Response(blob, { headers: { 'Content-Type': 'audio/mp4', 'Content-Length': blob.size } }));
    navigator.storage?.persist?.();
    saved.add(e.id);
  } catch { say('The download did not finish. Check your connection and free space, then try again.'); }
  delete busy[e.id]; render();
}
async function removeDownload(e) { await (await caches.open(AUDIO_CACHE)).delete(url(e)); saved.delete(e.id); render(); }

$('play').onclick = toggle; $('back').onclick = () => jump(-15); $('forward').onclick = () => jump(30);
$('speed').onclick = () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; audio.defaultPlaybackRate = audio.playbackRate = speed; store.set('speed', speed); $('speed').textContent = speed + '×'; };
$('seek').oninput = () => { seeking = true; tick(); };
$('seek').onchange = () => { seeking = false; if (audio.duration) audio.currentTime = +$('seek').value; tick(); savePlace(); };
audio.ontimeupdate = () => { tick(); if (!audio.paused && Date.now() - lastSave > 3000) { lastSave = Date.now(); savePlace(); } };
audio.onplay = icon; audio.onpause = () => { savePlace(); icon(); };
audio.onended = () => { progress[current.id] = { at: 0, done: true }; store.set('progress', progress); icon(); };
audio.onerror = () => { if (current) say('This episode could not load. Check your connection, then tap Play again.'); };
addEventListener('pagehide', savePlace);
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlace(); });
if ('mediaSession' in navigator) for (const [a, f] of Object.entries({ play, pause: () => audio.pause(), seekbackward: () => jump(-15), seekforward: () => jump(30), seekto: d => { audio.currentTime = d.seekTime; } })) { try { navigator.mediaSession.setActionHandler(a, f); } catch {} }

(async () => {
  $('speed').textContent = speed + '×';
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    const r = await fetch('episodes.json', { cache: 'no-cache' }); if (!r.ok) throw 0;
    episodes = (await r.json()).sort((a, b) => b.date.localeCompare(a.date));
    if ('caches' in window) { const c = await caches.open(AUDIO_CACHE), keep = new Set(episodes.map(url));
      for (const q of await c.keys()) if (!keep.has(q.url)) await c.delete(q); // clear downloads of removed episodes
      for (const e of episodes) if (await c.match(url(e))) saved.add(e.id); }
    render();
    const last = episodes.find(e => e.id === store.get('last')); if (last) start(last, false);
  } catch { say('Your episodes could not load. Check your connection, then reopen the app.'); }
})();
