// Funcții comune: parolă (PBKDF2), setări, stare de blocare.
export const LOCK_PAGE = 'lock.html';
const ITERATIONS = 310000;

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));

async function derive(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations },
    key,
    256
  );
  return toHex(bits);
}

export async function hasPassword() {
  const { auth } = await chrome.storage.local.get('auth');
  return !!(auth && auth.hash);
}

export async function setPassword(password) {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await derive(password, salt, ITERATIONS);
  await chrome.storage.local.set({ auth: { salt, hash, iterations: ITERATIONS } });
}

export async function checkPassword(password) {
  const { auth } = await chrome.storage.local.get('auth');
  if (!auth || !auth.hash) return true;
  const hash = await derive(password, auth.salt, auth.iterations);
  // comparație în timp constant
  let diff = hash.length ^ auth.hash.length;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ auth.hash.charCodeAt(i);
  return diff === 0;
}

export const DEFAULT_SETTINGS = {
  name: '',
  autoLockMin: 0, // 0 = dezactivat
  lockOnSystemLock: true,
  lockOnLastWindowClose: true,
  blockIncognito: true,
  city: '',
  bgMode: 'photo', // photo | gradient | custom
  bgSeed: '',
  customBg: '',
  showSeconds: false,
  showQuote: true,
  showWeather: true,
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const s = await getSettings();
  const next = { ...s, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

// Starea "deblocat" trăiește în storage.session: dispare automat când browserul se închide,
// deci la fiecare pornire browserul e blocat.
export async function isLocked() {
  if (!(await hasPassword())) return false;
  const { unlocked } = await chrome.storage.session.get('unlocked');
  return !unlocked;
}

export const todayKey = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD

export function backgroundUrl(settings) {
  if (settings.bgMode === 'custom' && settings.customBg) return settings.customBg;
  if (settings.bgMode === 'photo') {
    const seed = settings.bgSeed || todayKey();
    return `https://picsum.photos/seed/${encodeURIComponent(seed)}/1920/1080`;
  }
  return '';
}

const GRADIENTS = [
  'linear-gradient(135deg,#0f2027,#203a43,#2c5364)',
  'linear-gradient(135deg,#232526,#414345)',
  'linear-gradient(135deg,#1e3c72,#2a5298)',
  'linear-gradient(135deg,#134e5e,#71b280)',
  'linear-gradient(135deg,#3a1c71,#d76d77,#ffaf7b)',
  'linear-gradient(135deg,#0b486b,#f56217)',
  'linear-gradient(135deg,#283c86,#45a247)',
];
export function gradientForToday() {
  const d = new Date();
  const n = d.getFullYear() * 400 + d.getMonth() * 31 + d.getDate();
  return GRADIENTS[n % GRADIENTS.length];
}

// Aplică fundalul pe un element; dacă poza nu se încarcă (offline), rămâne gradientul.
export function applyBackground(el, settings) {
  el.style.backgroundImage = gradientForToday();
  const url = backgroundUrl(settings);
  if (!url) return;
  const img = new Image();
  img.onload = () => { el.style.backgroundImage = `url("${url}"), ${gradientForToday()}`; el.classList.add('loaded'); };
  img.src = url;
}

export function pad(n) { return String(n).padStart(2, '0'); }
