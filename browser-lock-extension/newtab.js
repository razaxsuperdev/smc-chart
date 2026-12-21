import {
  getSettings, saveSettings, applyBackground, isLocked, hasPassword, checkPassword,
  setPassword, todayKey, pad, LOCK_PAGE,
} from './common.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
let settings;

// Dacă browserul e blocat, tab-ul nou nu se afișează.
if (await isLocked()) location.replace(chrome.runtime.getURL(LOCK_PAGE) + '#');

settings = await getSettings();
applyBackground($('bg'), settings);

// ---------- Ceas & salut ----------
function tick() {
  const d = new Date();
  $('clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}` + (settings.showSeconds ? `:${pad(d.getSeconds())}` : '');
  const h = d.getHours();
  const part = h < 5 ? 'Noapte bună' : h < 12 ? 'Bună dimineața' : h < 18 ? 'Bună ziua' : 'Bună seara';
  $('greeting').textContent = settings.name ? `${part}, ${settings.name}.` : `${part}.`;
  timerTick();
}

// ---------- Citat ----------
const QUOTES = [
  'Un gând bun mic poate schimba toată ziua.',
  'Fă azi ce te va face mândru mâine.',
  'Progresul, nu perfecțiunea.',
  'Un pas mic e tot un pas înainte.',
  'Concentrează-te pe ce poți controla.',
  'Simplitatea este forma supremă a rafinamentului.',
  'Începe de unde ești. Folosește ce ai. Fă ce poți.',
  'Disciplina e puntea dintre obiective și rezultate.',
  'Odihna face parte din muncă.',
  'Ziua de azi e o pagină albă. Scrie ceva frumos.',
  'Cele mai bune lucruri se construiesc încet.',
  'Mai puțin, dar mai bine.',
  'Curajul nu e lipsa fricii, ci mersul înainte cu ea.',
  'Claritatea vine din acțiune, nu din gânduri.',
];
function showQuote() {
  const q = $('quote');
  if (!settings.showQuote) { q.textContent = ''; return; }
  const d = new Date();
  const n = Math.floor(d.setHours(0, 0, 0, 0) / 864e5);
  q.textContent = `„${QUOTES[n % QUOTES.length]}”`;
}

// ---------- Obiectivul zilei ----------
async function renderFocus() {
  const { focus } = await store.get('focus');
  const f = focus && focus.date === todayKey() ? focus : null;
  $('focusAsk').hidden = !!f;
  $('focusShow').hidden = !f;
  if (f) {
    $('focusText').textContent = f.text;
    $('focusDone').checked = !!f.done;
    $('focusShow').classList.toggle('done', !!f.done);
  }
}
$('focusInput').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  await store.set({ focus: { date: todayKey(), text: e.target.value.trim(), done: false } });
  e.target.value = '';
  renderFocus();
});
$('focusDone').addEventListener('change', async (e) => {
  const { focus } = await store.get('focus');
  await store.set({ focus: { ...focus, done: e.target.checked } });
  renderFocus();
});
$('focusClear').addEventListener('click', async () => { await store.remove('focus'); renderFocus(); });

// ---------- Panouri ----------
function openPanel(name) {
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `panel-${name}` || !p.hidden; });
}
document.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openPanel(b.dataset.panel); }));
document.addEventListener('click', (e) => {
  if (!e.target.closest('.panel')) document.querySelectorAll('.panel').forEach((p) => (p.hidden = true));
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.panel').forEach((p) => (p.hidden = true)); });

// ---------- Task-uri ----------
async function getTasks() { return (await store.get('tasks')).tasks || []; }
async function renderTasks() {
  const tasks = await getTasks();
  const ul = $('taskList');
  ul.replaceChildren();
  if (!tasks.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Niciun task. Adaugă unul mai jos.'; ul.append(li); }
  tasks.forEach((t) => {
    const li = document.createElement('li');
    li.className = t.done ? 'done' : '';
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: t.done });
    cb.addEventListener('change', async () => { t.done = cb.checked; await store.set({ tasks }); renderTasks(); });
    const span = Object.assign(document.createElement('span'), { textContent: t.text });
    const del = Object.assign(document.createElement('button'), { className: 'mini', textContent: '✕', title: 'Șterge' });
    del.addEventListener('click', async () => { await store.set({ tasks: tasks.filter((x) => x !== t) }); renderTasks(); });
    li.append(cb, span, del);
    ul.append(li);
  });
}
$('taskForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const tasks = await getTasks();
  tasks.push({ text: $('taskInput').value.trim(), done: false });
  $('taskInput').value = '';
  await store.set({ tasks });
  renderTasks();
});
$('clearDone').addEventListener('click', async () => { await store.set({ tasks: (await getTasks()).filter((t) => !t.done) }); renderTasks(); });

// ---------- Link-uri ----------
async function getLinks() { return (await store.get('links')).links || []; }
async function renderLinks() {
  const links = await getLinks();
  const ul = $('linkList');
  ul.replaceChildren();
  if (!links.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Adaugă site-urile tale preferate.'; ul.append(li); }
  links.forEach((l) => {
    const li = document.createElement('li');
    const a = Object.assign(document.createElement('a'), { href: l.url, textContent: l.title });
    const del = Object.assign(document.createElement('button'), { className: 'mini', textContent: '✕', title: 'Șterge' });
    del.addEventListener('click', async () => { await store.set({ links: links.filter((x) => x !== l) }); renderLinks(); });
    li.append(a, del);
    ul.append(li);
  });
}
$('linkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  let url = $('linkUrl').value.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const links = await getLinks();
  links.push({ title: $('linkTitle').value.trim(), url });
  $('linkTitle').value = ''; $('linkUrl').value = '';
  await store.set({ links });
  renderLinks();
});

// ---------- Timer de focus ----------
let timerState = null; // { end, len }
async function addFocusMinutes(min) {
  const { focusLog } = await store.get('focusLog');
  const log = focusLog && focusLog.date === todayKey() ? focusLog : { date: todayKey(), minutes: 0 };
  log.minutes += Math.max(0, Math.round(min));
  await store.set({ focusLog: log });
  renderFocusedToday();
}
async function renderFocusedToday() {
  const { focusLog } = await store.get('focusLog');
  const m = focusLog && focusLog.date === todayKey() ? focusLog.minutes : 0;
  $('focusedToday').textContent = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
function timerTick() {
  if (!timerState) return;
  const left = timerState.end - Date.now();
  if (left <= 0) {
    const done = timerState;
    timerState = null;
    // mai multe tab-uri pot vedea finalul; doar primul care găsește timer-ul în storage îl contorizează
    store.get('timer').then(({ timer }) => {
      if (timer && timer.end === done.end) { store.remove('timer'); addFocusMinutes(done.len); }
    });
    $('timer').textContent = 'Gata! 🎉';
    $('timer').classList.remove('running');
    return;
  }
  const s = Math.ceil(left / 1000);
  $('timer').textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
$('timerStart').addEventListener('click', async () => {
  const len = +$('timerLen').value;
  timerState = { end: Date.now() + len * 60000, len };
  await store.set({ timer: timerState });
  $('timer').classList.add('running');
  timerTick();
});
$('timerStop').addEventListener('click', async () => {
  if (timerState) await addFocusMinutes((timerState.len * 60000 - (timerState.end - Date.now())) / 60000);
  timerState = null;
  await store.remove('timer');
  $('timer').classList.remove('running');
  $('timer').textContent = `${pad(+$('timerLen').value)}:00`;
});
$('timerLen').addEventListener('change', () => { if (!timerState) $('timer').textContent = `${pad(+$('timerLen').value)}:00`; });
{
  const { timer } = await store.get('timer');
  if (timer) { timerState = timer; $('timer').classList.add('running'); }
}

// ---------- Vreme (Open-Meteo, fără cheie API) ----------
const WMO = (c) => c === 0 ? '☀️' : c <= 2 ? '🌤️' : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 67 ? '🌧️' : c <= 77 ? '🌨️' : c <= 82 ? '🌦️' : c <= 86 ? '🌨️' : '⛈️';
async function loadWeather() {
  const city = settings.city.trim();
  $('weather').hidden = !city;
  if (!city) return;
  const { weather } = await store.get('weather');
  let w = weather && weather.city === city && Date.now() - weather.at < 30 * 60000 ? weather : null;
  if (!w) {
    try {
      const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=ro&name=${encodeURIComponent(city)}`)).json();
      const loc = g.results && g.results[0];
      if (!loc) { $('wTemp').textContent = '?'; $('wCity').textContent = 'Oraș negăsit'; return; }
      const f = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code&timezone=auto`)).json();
      w = { city, name: loc.name, temp: Math.round(f.current.temperature_2m), code: f.current.weather_code, at: Date.now() };
      await store.set({ weather: w });
    } catch { if (weather) w = weather; else return; }
  }
  $('wTemp').textContent = `${WMO(w.code)} ${w.temp}°`;
  $('wCity').textContent = w.name;
}

// ---------- Blocare ----------
$('lockBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'lock' }));
$('nextBg').addEventListener('click', async () => {
  settings = await saveSettings({ bgMode: settings.bgMode === 'custom' ? 'custom' : 'photo', bgSeed: Math.random().toString(36).slice(2) });
  applyBackground($('bg'), settings);
});

// ---------- Setări ----------
async function renderSettings() {
  const has = await hasPassword();
  $('pwCurrent').hidden = !has;
  $('pwCurrent').required = has;
  $('pwHint').textContent = has
    ? 'Parola e setată. Browserul cere parola la fiecare pornire și când îl blochezi.'
    : '⚠️ Nu ai setat încă o parolă – blocarea nu e activă. Alege una acum.';
  $('sLockSys').checked = settings.lockOnSystemLock;
  $('sLockClose').checked = settings.lockOnLastWindowClose;
  $('sIncog').checked = settings.blockIncognito;
  $('sAuto').value = String(settings.autoLockMin);
  $('sName').value = settings.name;
  $('sCity').value = settings.city;
  $('sSeconds').checked = settings.showSeconds;
  $('sQuote').checked = settings.showQuote;
  $('sBg').value = settings.bgMode;
  $('customRow').hidden = settings.bgMode !== 'custom';
}
const bind = (id, key, get = (el) => el.checked, after) => $(id).addEventListener('change', async (e) => {
  settings = await saveSettings({ [key]: get(e.target) });
  after && after();
  tick();
});
bind('sLockSys', 'lockOnSystemLock');
bind('sLockClose', 'lockOnLastWindowClose');
bind('sIncog', 'blockIncognito');
bind('sAuto', 'autoLockMin', (el) => +el.value);
bind('sName', 'name', (el) => el.value.trim());
bind('sCity', 'city', (el) => el.value.trim(), loadWeather);
bind('sSeconds', 'showSeconds');
bind('sQuote', 'showQuote', undefined, showQuote);
bind('sBg', 'bgMode', (el) => el.value, () => { $('customRow').hidden = settings.bgMode !== 'custom'; applyBackground($('bg'), settings); });
$('sFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const r = new FileReader();
  r.onload = async () => { settings = await saveSettings({ customBg: r.result, bgMode: 'custom' }); applyBackground($('bg'), settings); };
  r.readAsDataURL(file);
});

$('pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('pwMsg');
  if ($('pwNew').value !== $('pwNew2').value) { msg.textContent = 'Parolele nu coincid.'; return; }
  if ((await hasPassword()) && !(await checkPassword($('pwCurrent').value))) { msg.textContent = 'Parola curentă e greșită.'; return; }
  await setPassword($('pwNew').value);
  await chrome.runtime.sendMessage({ type: 'passwordSet' });
  e.target.reset();
  msg.textContent = '✓ Parola a fost salvată. Blocarea e activă.';
  renderSettings();
});

// ---------- Pornire ----------
tick();
setInterval(tick, 1000);
showQuote();
renderFocus();
renderTasks();
renderLinks();
renderFocusedToday();
renderSettings();
loadWeather();
if (location.hash === '#settings' || !(await hasPassword())) openPanel('settings');

chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if (c.tasks) renderTasks();
  if (c.focus) renderFocus();
  if (c.links) renderLinks();
  if (c.focusLog) renderFocusedToday();
  if (c.timer) { timerState = c.timer.newValue || null; $('timer').classList.toggle('running', !!timerState); }
});
