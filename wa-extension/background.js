// CoreDesk Sales WA Extension - Background Service Worker

const DEFAULT_SERVER_URL = 'https://sales.tntkreatif.com';

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

async function getConfig() {
  const data = await chrome.storage.local.get(['serverUrl', 'picToken']);
  return {
    serverUrl: (data.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, ''),
    picToken: (data.picToken || '').trim(),
  };
}

async function apiFetch({ path, method = 'GET', body = null }) {
  const { serverUrl, picToken } = await getConfig();

  const url = `${serverUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = {};
  if (picToken) {
    headers.Authorization = `Bearer ${picToken}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      status: res.status,
      data: json,
      error:
        json?.error ||
        (res.status === 401
          ? 'Belum login di sales.tntkreatif.com (atau Token PIC belum diisi).'
          : res.ok
            ? null
            : `HTTP ${res.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Gagal terhubung ke server CRM',
    };
  }
}

async function findTabByUrls(urls) {
  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = activeTabs?.[0];
  if (activeTab?.url) {
    const matchesActive = urls.some((pattern) => {
      const hostPart = pattern.replace('https://', '').replace('/*', '').replace('*.', '');
      return activeTab.url.includes(hostPart);
    });
    if (matchesActive) return activeTab;
  }

  const tabs = await chrome.tabs.query({ url: urls });
  if (!tabs || tabs.length === 0) return null;
  return tabs.find((t) => t.active) || tabs[0];
}

async function sendMessageWithAutoInject(tabId, message, jsFiles, cssFiles = []) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, message);
    return res ?? { ok: true };
  } catch (err) {
    const msg = err?.message || '';
    if (msg.includes('Receiving end does not exist') || msg.includes('Could not establish connection')) {
      try {
        if (cssFiles.length > 0) {
          await chrome.scripting.insertCSS({ target: { tabId }, files: cssFiles }).catch(() => {});
        }
        await chrome.scripting.executeScript({ target: { tabId }, files: jsFiles });
        await new Promise((r) => setTimeout(r, 300));
        const retryRes = await chrome.tabs.sendMessage(tabId, message);
        return retryRes ?? { ok: true };
      } catch (injectErr) {
        return {
          ok: false,
          error: `Gagal inject script ke tab (${injectErr?.message || msg}). Silakan refresh halaman (F5) sekali.`,
        };
      }
    }
    return { ok: false, error: msg || 'Gagal berkomunikasi dengan tab.' };
  }
}

async function sendToWhatsAppTab(message) {
  const tab = await findTabByUrls(['https://web.whatsapp.com/*']);
  if (!tab?.id) {
    return { ok: false, error: 'Tab web.whatsapp.com belum dibuka.' };
  }
  return sendMessageWithAutoInject(tab.id, message, ['content.js'], ['content.css']);
}

async function sendToTikTokTab(message) {
  const tab = await findTabByUrls([
    'https://*.tiktok.com/*',
    'https://*.tiktokshop.com/*',
    'https://*.tokopedia.com/*',
    'https://*.tiktokglobalshop.com/*',
  ]);
  if (!tab?.id) {
    return { ok: false, error: 'Tab TikTok Shop belum dibuka.' };
  }
  return sendMessageWithAutoInject(tab.id, message, ['tiktok-scraper.js']);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'API_FETCH') {
    apiFetch(message.payload || {}).then(sendResponse);
    return true;
  }

  if (message.type === 'WA_TAB_COMMAND') {
    sendToWhatsAppTab(message.payload || {}).then(sendResponse);
    return true;
  }

  if (message.type === 'TIKTOK_TAB_COMMAND') {
    sendToTikTokTab(message.payload || {}).then(sendResponse);
    return true;
  }

  if (
    message.type === 'ACTIVE_CHAT_CHANGED' ||
    message.type === 'CHAT_SYNCED' ||
    message.type === 'SCRAPE_PROGRESS' ||
    message.type === 'SCRAPE_DONE'
  ) {
    chrome.runtime.sendMessage(message).catch(() => {});
    return false;
  }

  return false;
});
