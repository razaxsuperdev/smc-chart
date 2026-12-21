import { getSettings, applyBackground, isLocked, pad } from './common.js';

const $ = (id) => document.getElementById(id);
const pw = $('pw'), msg = $('msg'), form = $('form');
let waitTimer = null;

function tick() {
  const d = new Date();
  $('clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $('date').textContent = d.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
}

function countdown(sec) {
  clearInterval(waitTimer);
  pw.disabled = true;
  const end = Date.now() + sec * 1000;
  const step = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left <= 0) { clearInterval(waitTimer); pw.disabled = false; msg.textContent = ''; pw.focus(); return; }
    msg.textContent = `Prea multe încercări. Așteaptă ${left}s.`;
  };
  step();
  waitTimer = setInterval(step, 500);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pw.value || pw.disabled) return;
  msg.textContent = 'Se verifică…';
  const res = await chrome.runtime.sendMessage({ type: 'unlock', password: pw.value });
  pw.value = '';
  if (res && res.ok) { msg.textContent = ''; document.body.classList.add('unlocking'); return; }
  form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
  if (res && res.wait > 0) countdown(res.wait);
  else msg.textContent = 'Parolă greșită.';
});

(async () => {
  const s = await getSettings();
  applyBackground($('bg'), s);
  if (s.name) $('who').textContent = s.name;
  tick(); setInterval(tick, 1000);
  // Dacă pagina a rămas deschisă după deblocare (ex. deschisă manual), du-te mai departe.
  if (!(await isLocked())) {
    const back = location.hash.slice(1);
    location.replace(back || 'newtab.html');
  }
})();
