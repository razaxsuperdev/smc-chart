import { LOCK_PAGE, isLocked, hasPassword, checkPassword, getSettings } from './common.js';

const LOCK_URL = chrome.runtime.getURL(LOCK_PAGE);
const RULE_ID = 1;

const isLockUrl = (url) => !!url && url.startsWith(LOCK_URL);
const isOwnPage = (url) => !!url && url.startsWith(chrome.runtime.getURL(''));

// ---------- Reguli de rețea: când e blocat, orice pagină http(s) e redirecționată spre ecranul de blocare ----------
async function enableBlockRule() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_ID],
    addRules: [{
      id: RULE_ID,
      priority: 1,
      action: { type: 'redirect', redirect: { regexSubstitution: `${LOCK_URL}#\\1` } },
      condition: { regexFilter: '^((?:https?|ftp)://.*)$', resourceTypes: ['main_frame'] },
    }],
  });
}
async function disableBlockRule() {
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE_ID] });
}

// Trimite un tab spre ecranul de blocare, păstrând adresa ca să o putem restaura.
async function guardTab(tab) {
  if (!tab || tab.id == null) return;
  const url = tab.pendingUrl || tab.url || '';
  if (isLockUrl(url)) return;
  if (tab.incognito) {
    const s = await getSettings();
    if (s.blockIncognito) { chrome.windows.remove(tab.windowId).catch(() => {}); return; }
  }
  const back = isOwnPage(url) ? '' : url;
  await chrome.tabs.update(tab.id, { url: `${LOCK_URL}#${back}` }).catch(() => {});
}

async function lockNow() {
  if (!(await hasPassword())) {
    chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html#settings') });
    return;
  }
  await chrome.storage.session.set({ unlocked: false });
  await enableBlockRule();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(guardTab));
}

async function unlock() {
  await chrome.storage.session.set({ unlocked: true });
  await disableBlockRule();
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    const url = t.url || t.pendingUrl || '';
    if (!isLockUrl(url)) continue;
    const back = url.split('#').slice(1).join('#');
    await chrome.tabs.update(t.id, { url: back || 'chrome://newtab/' }).catch(() => {});
  }
}

// ---------- Protecție la încercări repetate ----------
async function tryUnlock(password) {
  const { fail = { count: 0, until: 0 } } = await chrome.storage.local.get('fail');
  const now = Date.now();
  if (fail.until > now) return { ok: false, wait: Math.ceil((fail.until - now) / 1000) };
  if (await checkPassword(password)) {
    await chrome.storage.local.set({ fail: { count: 0, until: 0 } });
    await unlock();
    return { ok: true };
  }
  const count = fail.count + 1;
  // după 3 greșeli: 30s, apoi dublu la fiecare greșeală (max 15 min)
  const delay = count >= 3 ? Math.min(30_000 * 2 ** (count - 3), 15 * 60_000) : 0;
  await chrome.storage.local.set({ fail: { count, until: now + delay } });
  return { ok: false, wait: Math.ceil(delay / 1000), count };
}

// ---------- Sincronizarea stării la pornire ----------
async function syncState() {
  if (await isLocked()) await lockNow();
  else await disableBlockRule();
  await configureIdle();
}

async function configureIdle() {
  const s = await getSettings();
  const seconds = s.autoLockMin > 0 ? Math.max(15, Math.round(s.autoLockMin * 60)) : 60 * 60 * 4;
  chrome.idle.setDetectionInterval(seconds);
}

// ---------- Ascultători (înregistrați la nivel de top, cum cere MV3) ----------
chrome.runtime.onStartup.addListener(syncState);

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install' && !(await hasPassword())) {
    chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html#settings') });
  }
  await syncState();
});

chrome.action.onClicked.addListener(lockNow);
chrome.commands.onCommand.addListener((cmd) => { if (cmd === 'lock-browser') lockNow(); });

chrome.tabs.onCreated.addListener(async (tab) => { if (await isLocked()) guardTab(tab); });
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'loading') return;
  if (await isLocked()) guardTab(tab);
});
chrome.windows.onCreated.addListener(async (win) => {
  if (win.incognito && (await isLocked()) && (await getSettings()).blockIncognito) {
    chrome.windows.remove(win.id).catch(() => {});
  }
});

chrome.windows.onRemoved.addListener(async () => {
  const s = await getSettings();
  if (!s.lockOnLastWindowClose || !(await hasPassword())) return;
  const wins = await chrome.windows.getAll();
  if (wins.length === 0) {
    await chrome.storage.session.set({ unlocked: false });
    await enableBlockRule();
  }
});

chrome.idle.onStateChanged.addListener(async (state) => {
  if (!(await hasPassword()) || (await isLocked())) return;
  const s = await getSettings();
  if ((state === 'locked' && s.lockOnSystemLock) || (state === 'idle' && s.autoLockMin > 0)) lockNow();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) configureIdle();
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!isOwnPage(sender.url)) return;
  (async () => {
    switch (msg.type) {
      case 'unlock': return tryUnlock(msg.password);
      case 'lock': await lockNow(); return { ok: true };
      case 'passwordSet': await chrome.storage.session.set({ unlocked: true }); return { ok: true };
      case 'status': return { locked: await isLocked(), hasPassword: await hasPassword() };
      default: return null;
    }
  })().then(reply);
  return true;
});

syncState();
