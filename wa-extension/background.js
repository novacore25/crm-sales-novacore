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
  if (!picToken) {
    return { ok: false, status: 401, error: 'Token PIC belum diisi di Pengaturan Side Panel.' };
  }

  const url = `${serverUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = {
    Authorization: `Bearer ${picToken}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      status: res.status,
      data: json,
      error: json?.error || (res.ok ? null : `HTTP ${res.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Gagal terhubung ke server CRM',
    };
  }
}

async function findWhatsAppTab() {
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (!tabs || tabs.length === 0) return null;
  const active = tabs.find((t) => t.active);
  return active || tabs[0];
}

async function sendToWhatsAppTab(message) {
  const tab = await findWhatsAppTab();
  if (!tab?.id) {
    return { ok: false, error: 'Tab web.whatsapp.com belum dibuka.' };
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, message);
    return res ?? { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Gagal berkomunikasi dengan tab WhatsApp Web. Coba refresh tab WA.' };
  }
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

  if (message.type === 'ACTIVE_CHAT_CHANGED' || message.type === 'CHAT_SYNCED') {
    // Broadcast to side panel if open
    chrome.runtime.sendMessage(message).catch(() => {});
    return false;
  }

  return false;
});
