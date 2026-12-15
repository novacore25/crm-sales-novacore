// CoreDesk Sales WA Extension - WhatsApp Web Content Script

(() => {
  const FUNNEL_STATUSES = [
    'Leads',
    'Chated',
    'Responsed',
    'Set Meeting',
    'Hold',
    'Close Win',
    'Close Lost',
    'Failed',
  ];

  const QUICK_REPLIES = [
    {
      label: 'Intro Penawaran',
      text: 'Halo Kak, salam kenal dari tim Thick and Thin Media Indonesia. Untuk brand {brand}, kami ingin menawarkan kolaborasi campaign TikTok/Affiliate. Boleh kami kirimkan deck & ratecard-nya?',
    },
    {
      label: 'Follow-Up Deck',
      text: 'Halo Kak, izin follow-up terkait penawaran campaign untuk {brand}. Apakah deck & ratecard-nya sudah sempat dicek? Jika ada yang ingin didiskusikan boleh kabari ya Kak.',
    },
    {
      label: 'Set Meeting',
      text: 'Halo Kak, terima kasih responnya untuk {brand}. Agar lebih jelas terkait scope & proyeksi hasil, kira-kira kapan ada waktu luang untuk online meeting singkat 15-20 menit?',
    },
    {
      label: 'Reminder Proposal',
      text: 'Halo Kak, izin reminder untuk proposal / quotation {brand} yang sudah kami kirimkan. Mohon infonya jika ada penyesuaian agar bisa segera kami proses ya Kak.',
    },
  ];

  const lookupCache = new Map(); // phone -> lookup result
  const titleToPhoneCache = new Map(); // lowercased WA display title -> normalized phone
  let activePhone = '';
  let activeLookup = null;
  let filterStatus = 'ALL';
  let filterFocusOnly = false;
  let scanTimer = null;
  let uiEnabled = true;

  function teardownInPageUi() {
    document.getElementById('coredesk-top-bar')?.remove();
    document.getElementById('coredesk-quick-replies')?.remove();
    document.getElementById('coredesk-pane-filter')?.remove();
    document.querySelectorAll('.cd-chat-alias, .cd-chat-status-pill').forEach((el) => el.remove());
    const paneSide = document.querySelector('#pane-side');
    if (paneSide) {
      paneSide.querySelectorAll('[role="listitem"], [role="row"]').forEach((row) => {
        row.style.display = '';
      });
    }
  }

  chrome.storage.local.get(['extUiEnabled', 'waTitlePhoneMap'], (data) => {
    uiEnabled = data.extUiEnabled !== false;
    if (data.waTitlePhoneMap && typeof data.waTitlePhoneMap === 'object') {
      for (const [k, v] of Object.entries(data.waTitlePhoneMap)) {
        titleToPhoneCache.set(k, v);
      }
    }
    if (!uiEnabled) teardownInPageUi();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.extUiEnabled) {
      uiEnabled = changes.extUiEnabled.newValue !== false;
      if (!uiEnabled) {
        teardownInPageUi();
      } else {
        renderTopBar();
        renderQuickReplies();
        scanLeftPane();
      }
    }
  });

  function normalizePhone(raw) {
    if (!raw) return '';
    let d = String(raw).replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('620')) d = '62' + d.slice(3);
    if (d.startsWith('0')) d = '62' + d.slice(1);
    if (d.startsWith('8') && d.length >= 8 && d.length <= 13) d = '62' + d;
    if (d.length < 8 || d.length > 16) return '';
    return d;
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'chated') return 'cd-status-chated';
    if (s === 'responsed') return 'cd-status-responsed';
    if (s === 'set meeting') return 'cd-status-meeting';
    if (s === 'hold') return 'cd-status-hold';
    if (s === 'close win') return 'cd-status-win';
    if (s === 'close lost' || s === 'failed') return 'cd-status-lost';
    return 'cd-status-leads';
  }

  function formatRupiah(num) {
    const n = Number(num || 0);
    if (!n) return 'Rp 0';
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(n);
  }

  function apiFetch(path, method = 'GET', body = null) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'API_FETCH', payload: { path, method, body } },
        (res) => resolve(res || { ok: false, error: 'No response' }),
      );
    });
  }

  /**
   * Detect active chat phone accurately from #main messages data-id or #main header,
   * never from stale URL ?phone= query params.
   */
  function detectActivePhone() {
    const main = document.querySelector('#main');
    if (!main) return '';

    // 1. Check message bubbles with data-id containing @c.us
    const msgNodes = main.querySelectorAll('[data-id*="@c.us"]');
    for (let i = msgNodes.length - 1; i >= 0; i--) {
      const dataId = msgNodes[i].getAttribute('data-id') || '';
      const match = dataId.match(/_(\d{8,15})@c\.us/);
      if (match && match[1]) {
        const norm = normalizePhone(match[1]);
        if (norm) return norm;
      }
    }

    // 2. Check header avatar img src (u=628xxx) or header text
    const header = main.querySelector('header');
    if (header) {
      const imgs = header.querySelectorAll('img');
      for (const img of imgs) {
        const src = img.getAttribute('src') || '';
        const m = src.match(/u=(\d{8,15})/);
        if (m && m[1]) {
          const norm = normalizePhone(m[1]);
          if (norm) return norm;
        }
      }
      const headerText = header.innerText || '';
      const phoneMatch = headerText.match(/(\+?\d[\d\s-]{7,18}\d)/);
      if (phoneMatch && phoneMatch[1]) {
        const norm = normalizePhone(phoneMatch[1]);
        if (norm) return norm;
      }
    }

    return '';
  }

  function extractMessagesFromDom() {
    const main = document.querySelector('#main');
    if (!main) return [];

    const nodes = Array.from(main.querySelectorAll('[data-id*="@c.us"]'));
    const inbound = [];
    const outbound = [];

    for (const node of nodes) {
      const waMessageId = node.getAttribute('data-id') || '';
      if (!waMessageId) continue;

      const isOut = waMessageId.startsWith('true_') || Boolean(node.closest('.message-out')) || node.classList.contains('message-out');
      const direction = isOut ? 'out' : 'in';

      const textEl = node.querySelector('.selectable-text, [data-testid="msg-text"]');
      const messageText = textEl ? textEl.innerText.trim() : '';

      const metaEl = node.querySelector('[data-pre-plain-text]');
      const prePlain = metaEl ? metaEl.getAttribute('data-pre-plain-text') || '' : '';
      let sentAtRaw = prePlain;
      let senderName = '';
      const preMatch = prePlain.match(/^\[([^\]]+)\]\s*(.*?):\s*$/);
      if (preMatch) {
        sentAtRaw = preMatch[1];
        senderName = preMatch[2];
      }

      const item = {
        waMessageId,
        direction,
        senderName: senderName || null,
        messageText: messageText || '[Media/Attachment]',
        messageType: messageText ? 'text' : 'media',
        sentAt: new Date().toISOString(),
        sentAtRaw,
      };

      if (direction === 'in') inbound.push(item);
      else outbound.push(item);
    }

    return [...inbound.slice(-10), ...outbound.slice(-10)];
  }

  async function syncCurrentChatMessages(silent = true) {
    if (!activePhone) return { ok: false, error: 'Nomor chat aktif tidak terdeteksi' };
    const messages = extractMessagesFromDom();
    const res = await apiFetch('/api/wa-extension/messages', 'POST', {
      phone: activePhone,
      leadId: activeLookup?.lead?.id || null,
      messages,
    });
    if (res.ok && !silent) {
      await refreshActiveLookup(activePhone, true);
    }
    chrome.runtime.sendMessage({
      type: 'CHAT_SYNCED',
      payload: { phone: activePhone, count: messages.length },
    }).catch(() => {});
    return res;
  }

  function renderTopBar() {
    if (!uiEnabled) return;
    const main = document.querySelector('#main');
    if (!main) return;
    const header = main.querySelector('header');
    if (!header) return;

    let bar = document.getElementById('coredesk-top-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'coredesk-top-bar';
      header.insertAdjacentElement('afterend', bar);
    }

    if (!activePhone) {
      bar.innerHTML = `
        <div class="cd-row">
          <span class="cd-brand">CoreDesk CRM</span>
          <span style="color:#64748b;">Nomor chat tidak terdeteksi (grup / kontak tersimpan tanpa nomor)</span>
        </div>
      `;
      return;
    }

    const lead = activeLookup?.lead;
    const scraped = activeLookup?.scrapedLead;

    if (!lead) {
      const preBrand = scraped?.brandName || '';
      const preCategory = scraped?.category || '';
      const badgeHtml = scraped
        ? `<span class="cd-pill cd-status-hold">Penampungan (${scraped.status})</span>`
        : `<span class="cd-pill cd-status-leads">Belum di CRM</span>`;

      bar.innerHTML = `
        <div class="cd-row">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="cd-brand">${scraped ? scraped.brandName : `+${activePhone}`}</span>
            ${badgeHtml}
            ${scraped && scraped.category ? `<span style="color:#64748b;">• ${scraped.category}</span>` : ''}
          </div>
          <button id="cd-sync-btn" class="cd-btn-secondary">Sync Chat</button>
        </div>
        <div class="cd-row">
          <div style="display:flex;align-items:center;gap:6px;flex:1;flex-wrap:wrap;">
            <input id="cd-new-brand" type="text" value="${preBrand.replace(/"/g, '&quot;')}" placeholder="Nama Brand..." style="min-width:130px;flex:1;" />
            <input id="cd-new-category" type="text" value="${preCategory.replace(/"/g, '&quot;')}" placeholder="Kategori (mis. Beauty)" style="min-width:120px;" />
            <select id="cd-new-status">
              ${FUNNEL_STATUSES.map((s) => `<option value="${s}" ${s === 'Chated' ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
            <input id="cd-new-note" type="text" placeholder="Catatan..." style="min-width:110px;flex:1;" />
            <button id="cd-new-save" class="cd-btn-primary">+ Simpan ke Leads</button>
          </div>
        </div>
      `;

      bar.querySelector('#cd-sync-btn')?.addEventListener('click', () => syncCurrentChatMessages(false));
      bar.querySelector('#cd-new-save')?.addEventListener('click', async () => {
        const btn = bar.querySelector('#cd-new-save');
        const brandName = (bar.querySelector('#cd-new-brand')?.value || '').trim();
        if (!brandName) {
          alert('Isi Nama Brand terlebih dahulu sebelum menyimpan ke Leads.');
          return;
        }
        const category = (bar.querySelector('#cd-new-category')?.value || '').trim();
        const status = bar.querySelector('#cd-new-status')?.value || 'Chated';
        const note = (bar.querySelector('#cd-new-note')?.value || '').trim();

        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Menyimpan...';
        }

        const res = await apiFetch('/api/wa-extension/lead-upsert', 'POST', {
          phone: activePhone,
          brandName,
          category,
          status,
          note,
        });

        if (res.ok) {
          await refreshActiveLookup(activePhone, true);
          await syncCurrentChatMessages(true);
        } else if (btn) {
          btn.disabled = false;
          btn.textContent = res.error || 'Gagal';
        }
      });
      return;
    }

    const replyBadge = activeLookup?.needsReply
      ? `<span class="cd-pill cd-reply-in">Perlu Balas</span>`
      : `<span class="cd-pill cd-reply-out">Menunggu Klien</span>`;

    bar.innerHTML = `
      <div class="cd-row">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="cd-brand">${lead.brandName}</span>
          <span class="cd-pill ${statusClass(lead.status)}">${lead.status}</span>
          <span class="cd-pill cd-status-leads">${lead.interestLevel || '-'}</span>
          ${replyBadge}
          <span style="color:#475569;font-weight:700;">${formatRupiah(lead.dealValue)}</span>
          ${lead.category ? `<span style="color:#64748b;">• ${lead.category}</span>` : ''}
          ${lead.waLastFollowupBy ? `<span style="color:#64748b;">• Follow-up: ${lead.waLastFollowupBy}</span>` : ''}
        </div>
        <button id="cd-sync-btn" class="cd-btn-secondary">Sync 10+10</button>
      </div>
      <div class="cd-row">
        <div style="display:flex;align-items:center;gap:6px;flex:1;flex-wrap:wrap;">
          <select id="cd-inline-status">
            ${FUNNEL_STATUSES.map((s) => `<option value="${s}" ${lead.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select id="cd-inline-interest">
            ${['HOT', 'WARM', 'COLD', '-'].map((lvl) => `<option value="${lvl}" ${lead.interestLevel === lvl ? 'selected' : ''}>${lvl}</option>`).join('')}
          </select>
          <input id="cd-inline-note" type="text" placeholder="Tambah catatan follow-up..." style="flex:1;min-width:160px;" />
          <button id="cd-inline-save" class="cd-btn-primary">Simpan</button>
        </div>
      </div>
    `;

    bar.querySelector('#cd-sync-btn')?.addEventListener('click', async () => {
      const btn = bar.querySelector('#cd-sync-btn');
      if (btn) btn.textContent = 'Syncing...';
      await syncCurrentChatMessages(false);
    });

    bar.querySelector('#cd-inline-save')?.addEventListener('click', async () => {
      const btn = bar.querySelector('#cd-inline-save');
      const status = bar.querySelector('#cd-inline-status')?.value;
      const interestLevel = bar.querySelector('#cd-inline-interest')?.value;
      const note = bar.querySelector('#cd-inline-note')?.value || '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
      }
      const res = await apiFetch('/api/wa-extension/lead-update', 'POST', {
        leadId: lead.id,
        status,
        interestLevel,
        note,
      });
      if (res.ok) {
        await refreshActiveLookup(activePhone, true);
      } else if (btn) {
        btn.disabled = false;
        btn.textContent = 'Gagal';
      }
    });
  }

  async function clearComposer() {
    const main = document.querySelector('#main');
    if (!main) return false;
    const footer = main.querySelector('footer');
    if (!footer) return false;
    const editor = footer.querySelector('div[contenteditable="true"][role="textbox"], div[contenteditable="true"]');
    if (!editor) return false;

    for (let attempt = 0; attempt < 3; attempt++) {
      if ((editor.innerText || '').trim().length === 0) break;
      editor.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.execCommand('selectAll', false, null);
      await wait(45);
      document.execCommand('delete', false, null);
      await wait(45);

      if ((editor.innerText || '').trim().length > 0) {
        editor.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteContentBackward',
          }),
        );
        document.execCommand('delete', false, null);
        await wait(45);
      }
    }
    return true;
  }

  /**
   * Inject multi-line text into WA Web Lexical compose box preserving all newlines.
   * Always clears any leftover draft first so old text never gets mixed in.
   */
  async function insertTextIntoComposer(text) {
    const cleared = await clearComposer();
    if (!text) return cleared;

    const main = document.querySelector('#main');
    if (!main) return false;
    const footer = main.querySelector('footer');
    if (!footer) return false;

    const editor = footer.querySelector('div[contenteditable="true"][role="textbox"], div[contenteditable="true"]');
    if (!editor) return false;

    const normalized = String(text).replace(/\r\n/g, '\n');
    editor.focus();
    await wait(30);

    // 1. Try synthetic paste event (Lexical preserves all newlines & emojis natively)
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', normalized);
      const pasteEv = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(pasteEv);
      await wait(40);
    } catch {}

    // 2. Fallback: insert line by line with insertLineBreak (never plain Enter)
    if ((editor.innerText || '').trim().length === 0) {
      const lines = normalized.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]) {
          document.execCommand('insertText', false, lines[i]);
        }
        if (i < lines.length - 1) {
          document.execCommand('insertLineBreak');
        }
      }
    }

    return true;
  }

  function clickSendButton() {
    const main = document.querySelector('#main');
    if (!main) return false;
    const sendBtn =
      main.querySelector('footer button[aria-label="Send"], footer button[aria-label="Kirim"]') ||
      main.querySelector('footer span[data-icon="send"]')?.closest('button');
    if (sendBtn) {
      sendBtn.click();
      return true;
    }
    return false;
  }

  function renderQuickReplies() {
    if (!uiEnabled) return;
    const main = document.querySelector('#main');
    if (!main) return;
    const footer = main.querySelector('footer');
    if (!footer) return;

    let strip = document.getElementById('coredesk-quick-replies');
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'coredesk-quick-replies';
      footer.parentElement?.insertBefore(strip, footer);
    }

    const brandLabel = activeLookup?.lead?.brandName || activeLookup?.scrapedLead?.brandName || 'Kakak';
    strip.innerHTML = `<span class="cd-qr-label">Quick Reply:</span>`;

    for (const qr of QUICK_REPLIES) {
      const btn = document.createElement('button');
      btn.className = 'cd-qr-chip';
      btn.type = 'button';
      btn.textContent = qr.label;
      btn.addEventListener('click', () => {
        const msg = qr.text.replace(/\{brand\}/gi, brandLabel);
        insertTextIntoComposer(msg);
      });
      strip.appendChild(btn);
    }
  }

  async function refreshActiveLookup(phone, force = false) {
    if (!phone) {
      activeLookup = null;
      renderTopBar();
      renderQuickReplies();
      return;
    }

    if (!force && lookupCache.has(phone)) {
      activeLookup = lookupCache.get(phone);
      renderTopBar();
      renderQuickReplies();
      return;
    }

    const res = await apiFetch('/api/wa-extension/lookup', 'POST', { phones: [phone] });
    if (res.ok && res.data?.results?.[phone]) {
      lookupCache.set(phone, res.data.results[phone]);
      if (activePhone === phone) {
        activeLookup = res.data.results[phone];
        renderTopBar();
        renderQuickReplies();
      }
    }
  }

  function ensurePaneFilterBar() {
    const paneSide = document.querySelector('#pane-side');
    if (!paneSide || document.getElementById('coredesk-pane-filter')) return;

    const bar = document.createElement('div');
    bar.id = 'coredesk-pane-filter';
    bar.innerHTML = `
      <span>🏷️</span>
      <select id="cd-pane-status-filter" title="Filter Status Funnel">
        <option value="ALL">Semua Status</option>
        ${FUNNEL_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join('')}
      </select>
      <label title="Hanya tampilkan chat yang terdaftar di CRM">
        <input type="checkbox" id="cd-pane-focus" />
        <span>Fokus CRM</span>
      </label>
    `;

    paneSide.parentElement?.insertBefore(bar, paneSide);

    bar.querySelector('#cd-pane-status-filter')?.addEventListener('change', (e) => {
      filterStatus = e.target.value;
      applyLeftPaneLabels();
    });

    bar.querySelector('#cd-pane-focus')?.addEventListener('change', (e) => {
      filterFocusOnly = e.target.checked;
      applyLeftPaneLabels();
    });
  }

  function extractRowPhone(rowEl) {
    const img = rowEl.querySelector('img');
    if (img) {
      const src = img.getAttribute('src') || '';
      const m = src.match(/u=(\d{8,15})/);
      if (m && m[1]) {
        const norm = normalizePhone(m[1]);
        if (norm) return norm;
      }
    }
    const titleEl = rowEl.querySelector('span[title]');
    const titleText = (titleEl?.getAttribute('title') || '').trim();
    const phoneMatch = titleText.match(/(\+?\d[\d\s-]{7,18}\d)/);
    if (phoneMatch && phoneMatch[1]) {
      return normalizePhone(phoneMatch[1]);
    }
    if (titleText) {
      const mapped = titleToPhoneCache.get(titleText.toLowerCase());
      if (mapped) return mapped;
    }
    return '';
  }

  async function scanLeftPane() {
    if (!uiEnabled) return;
    ensurePaneFilterBar();
    const paneSide = document.querySelector('#pane-side');
    if (!paneSide) return;

    const rows = Array.from(paneSide.querySelectorAll('[role="listitem"], [role="row"]'));
    const missingPhones = new Set();

    for (const row of rows) {
      const phone = extractRowPhone(row);
      if (phone) {
        row.dataset.cdPhone = phone;
        if (!lookupCache.has(phone)) {
          missingPhones.add(phone);
        }
      }
    }

    if (missingPhones.size > 0) {
      const batch = Array.from(missingPhones).slice(0, 60);
      const res = await apiFetch('/api/wa-extension/lookup', 'POST', { phones: batch });
      if (res.ok && res.data?.results) {
        for (const [p, val] of Object.entries(res.data.results)) {
          lookupCache.set(p, val);
        }
      }
    }

    applyLeftPaneLabels();
  }

  function applyLeftPaneLabels() {
    const paneSide = document.querySelector('#pane-side');
    if (!paneSide) return;

    const rows = Array.from(paneSide.querySelectorAll('[role="listitem"], [role="row"]'));
    for (const row of rows) {
      const phone = row.dataset.cdPhone || extractRowPhone(row);
      const info = phone ? lookupCache.get(phone) : null;
      const lead = info?.lead;

      // Filter visibility
      let visible = true;
      if (filterFocusOnly && !lead) visible = false;
      if (filterStatus !== 'ALL' && lead?.status !== filterStatus) visible = false;
      row.style.display = visible ? '' : 'none';

      if (!lead) continue;

      const titleSpan = row.querySelector('span[title]');
      if (titleSpan && !row.querySelector('.cd-chat-alias')) {
        const alias = document.createElement('span');
        alias.className = 'cd-chat-alias';
        alias.textContent = lead.brandName;
        titleSpan.parentElement?.appendChild(alias);
      }

      if (!row.querySelector('.cd-chat-status-pill')) {
        const pill = document.createElement('div');
        pill.className = `cd-chat-status-pill ${statusClass(lead.status)}`;
        pill.textContent = `${lead.status}${lead.interestLevel && lead.interestLevel !== '-' ? ` • ${lead.interestLevel}` : ''}`;
        const subContainer = row.querySelector('span[dir="ltr"]')?.parentElement?.parentElement || titleSpan?.parentElement?.parentElement;
        subContainer?.appendChild(pill);
      }
    }
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function setNativeInputValue(inputEl, val) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) {
      proto.set.call(inputEl, val);
    } else {
      inputEl.value = val;
    }
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findDrawerSearchInput() {
    const candidates = Array.from(
      document.querySelectorAll(
        'div[contenteditable="true"][data-tab="3"], div[contenteditable="true"][aria-label*="Search"], div[contenteditable="true"][aria-label*="Cari"], div[role="textbox"][contenteditable="true"], input[aria-label*="Search"], input[placeholder*="Search"], input[placeholder*="Cari"], input[type="text"]',
      ),
    ).filter((el) => !el.closest('#main') && el.offsetParent !== null);
    return candidates[0] || null;
  }

  function getHeaderTitle() {
    const header = document.querySelector('#main header');
    if (!header) return '';
    const el = header.querySelector('span[title], span[dir="auto"]');
    return (el?.getAttribute('title') || el?.innerText || header.innerText || '').split('\n')[0].trim();
  }

  function phoneMatches(a, b) {
    const na = normalizePhone(a);
    const nb = normalizePhone(b);
    if (!na || !nb) return false;
    return na === nb || na.slice(-9) === nb.slice(-9);
  }

  function getRoomState(expectedPhone = '') {
    const main = document.querySelector('#main');
    if (!main) {
      return {
        ok: false,
        hasMain: false,
        activePhone: '',
        headerTitle: '',
        matchesExpected: false,
        hasMessages: false,
        totalMessages: 0,
        inCount: 0,
        outCount: 0,
        lastMessageText: '',
      };
    }

    const detected = detectActivePhone();
    const headerTitle = getHeaderTitle();
    const msgNodes = Array.from(main.querySelectorAll('[data-id*="@c.us"], .message-in, .message-out'));
    let inCount = 0;
    let outCount = 0;
    let lastMessageText = '';

    for (const node of msgNodes) {
      const dataId = node.getAttribute('data-id') || '';
      const isOut =
        dataId.startsWith('true_') ||
        Boolean(node.closest('.message-out')) ||
        node.classList.contains('message-out');
      if (isOut) outCount++;
      else inCount++;

      const textEl = node.querySelector('.selectable-text, [data-testid="msg-text"]');
      if (textEl && textEl.innerText.trim()) {
        lastMessageText = textEl.innerText.trim();
      }
    }

    let matchesExpected = true;
    if (expectedPhone) {
      if (detected) {
        matchesExpected = phoneMatches(detected, expectedPhone);
      } else {
        const headerDigits = headerTitle.replace(/\D/g, '');
        matchesExpected = headerDigits.length >= 8 ? phoneMatches(headerDigits, expectedPhone) : false;
      }
    }

    return {
      ok: true,
      hasMain: true,
      activePhone: detected,
      headerTitle,
      matchesExpected,
      hasMessages: msgNodes.length > 0,
      totalMessages: msgNodes.length,
      inCount,
      outCount,
      lastMessageText: lastMessageText.slice(0, 120),
    };
  }

  /**
   * Open chat without reloading the WhatsApp Web tab, and strictly verify
   * that #main actually switched to the target phone number.
   */
  async function openChatByPhone(rawPhone) {
    const phone = normalizePhone(rawPhone);
    if (!phone) return { ok: false, error: 'Nomor tidak valid' };

    const prevPhone = detectActivePhone();
    const prevHeader = getHeaderTitle();

    const isNewChatOpen = Boolean(
      document.querySelector('header [aria-label="Back"], header span[data-icon="back"]') &&
        !document.querySelector('#pane-side'),
    );

    if (!isNewChatOpen) {
      const iconAddTitle = Array.from(document.querySelectorAll('svg title')).find(
        (t) => t.textContent === 'ic-add',
      );
      const newChatBtn =
        document.querySelector('span[data-icon="new-chat-outline"]')?.closest('button') ||
        document.querySelector('button[aria-label*="Obrolan baru"], button[aria-label*="New chat"]') ||
        iconAddTitle?.closest('button');

      if (newChatBtn) {
        newChatBtn.click();
        await wait(450);
      }
    }

    let clickedDrawerMatch = false;
    const searchInput = findDrawerSearchInput();
    if (searchInput) {
      searchInput.focus();
      if (searchInput.tagName === 'INPUT') {
        setNativeInputValue(searchInput, `+${phone}`);
      } else {
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        document.execCommand('insertText', false, `+${phone}`);
      }
      await wait(1100);

      const results = Array.from(
        document.querySelectorAll(
          '[data-testid="cell-frame-container"], [role="listitem"], [role="button"]',
        ),
      ).filter(
        (el) =>
          !el.closest('#main') &&
          el.offsetParent !== null &&
          !/^(new group|new contact|new community|grup baru|kontak baru|komunitas baru)$/i.test(
            (el.innerText || '').trim(),
          ),
      );

      // STRICT match only — NEVER fall back to results[0] to avoid opening the wrong contact!
      const matchingResult = results.find((el) =>
        (el.innerText || '').replace(/\D/g, '').includes(phone.slice(-8)),
      );

      if (matchingResult) {
        matchingResult.click();
        clickedDrawerMatch = true;
      }
    }

    if (!clickedDrawerMatch) {
      // Fallback: anchor link click (WA Web handles /send?phone= internally)
      const a = document.createElement('a');
      a.href = `https://web.whatsapp.com/send?phone=${phone}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    // Poll up to 6 seconds to verify room switched & handle trust/invalid modals
    for (let attempt = 0; attempt < 12; attempt++) {
      await wait(500);

      const dialog = document.querySelector('[role="dialog"], div[data-animate-modal-popup="true"]');
      if (dialog) {
        const dialogTxt = (dialog.innerText || '').toLowerCase();
        if (
          dialogTxt.includes('invalid') ||
          dialogTxt.includes('tidak valid') ||
          dialogTxt.includes('not on whatsapp') ||
          dialogTxt.includes('tidak terdaftar') ||
          dialogTxt.includes("isn't on whatsapp")
        ) {
          const okBtn = dialog.querySelector('button, [role="button"]');
          if (okBtn) okBtn.click();
          return { ok: false, error: `Nomor +${phone} tidak terdaftar / tidak valid di WhatsApp` };
        }

        const dialogBtns = Array.from(dialog.querySelectorAll('button, [role="button"]'));
        const continueBtn = dialogBtns.find((b) =>
          /^(lanjutkan obrolan|continue to chat|continue|lanjutkan)$/i.test((b.innerText || '').trim()),
        );
        if (continueBtn) {
          continueBtn.click();
          await wait(500);
        }
      }

      const currentPhone = detectActivePhone();
      const currentHeader = getHeaderTitle();
      if (currentPhone && phoneMatches(currentPhone, phone)) {
        return { ok: true, phone, verified: true };
      }

      // Empty new chat with Verified Business name (no message bubbles yet, header changed from previous)
      if (
        !currentPhone &&
        document.querySelector('#main') &&
        currentHeader &&
        currentHeader !== prevHeader &&
        (!prevPhone || !phoneMatches(prevPhone, phone))
      ) {
        return { ok: true, phone, verified: true, byHeaderChange: true };
      }
    }

    // If still stuck on the previous chat room, ABORT loudly so we never double-send!
    const finalPhone = detectActivePhone();
    if (prevPhone && finalPhone && phoneMatches(finalPhone, prevPhone) && !phoneMatches(prevPhone, phone)) {
      return {
        ok: false,
        error: `Chat gagal berpindah ke +${phone} (masih di room +${finalPhone}). Dibatalkan agar tidak kirim 2x!`,
      };
    }

    return {
      ok: false,
      error: `Room chat +${phone} tidak dapat diverifikasi (kemungkinan nomor tidak terdaftar di WA).`,
    };
  }

  function rememberActiveTitlePhone(phone) {
    if (!phone) return;
    const headerTitleEl = document.querySelector('#main header span[title], #main header span[dir="auto"]');
    const title = (headerTitleEl?.getAttribute('title') || headerTitleEl?.innerText || '').trim().toLowerCase();
    if (title && !/^\+?\d[\d\s-]+$/.test(title) && titleToPhoneCache.get(title) !== phone) {
      titleToPhoneCache.set(title, phone);
      const obj = Object.fromEntries(Array.from(titleToPhoneCache.entries()).slice(-300));
      chrome.storage.local.set({ waTitlePhoneMap: obj }).catch(() => {});
      applyLeftPaneLabels();
    }
  }

  function checkActiveChatChange() {
    const detected = detectActivePhone();
    if (detected !== activePhone) {
      activePhone = detected;
      if (detected) rememberActiveTitlePhone(detected);
      activeLookup = detected ? lookupCache.get(detected) || null : null;
      renderTopBar();
      renderQuickReplies();
      refreshActiveLookup(detected);

      chrome.runtime.sendMessage({
        type: 'ACTIVE_CHAT_CHANGED',
        payload: { phone: activePhone },
      }).catch(() => {});
    } else if (document.querySelector('#main') && !document.getElementById('coredesk-top-bar')) {
      renderTopBar();
      renderQuickReplies();
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return false;

    if (msg.action === 'GET_ACTIVE_CHAT') {
      sendResponse({ ok: true, phone: activePhone, lookup: activeLookup });
      return false;
    }

    if (msg.action === 'GET_ROOM_STATE') {
      sendResponse(getRoomState(msg.expectedPhone || ''));
      return false;
    }

    if (msg.action === 'OPEN_CHAT') {
      openChatByPhone(msg.phone).then(sendResponse);
      return true;
    }

    if (msg.action === 'INSERT_TEXT') {
      insertTextIntoComposer(msg.text || '').then((ok) => sendResponse({ ok }));
      return true;
    }

    if (msg.action === 'CLEAR_COMPOSER') {
      clearComposer().then((ok) => sendResponse({ ok }));
      return true;
    }

    if (msg.action === 'SEND_TEXT') {
      (async () => {
        const expectedPhone = msg.expectedPhone || '';
        const allowExisting = Boolean(msg.allowExistingChat);

        // Pre-insert room verification
        const preState = getRoomState(expectedPhone);
        if (!preState.ok || !preState.hasMain) {
          sendResponse({ ok: false, error: 'Room chat WA belum terbuka' });
          return;
        }
        if (expectedPhone && preState.activePhone && !preState.matchesExpected) {
          sendResponse({ ok: false, error: `Room aktif (+${preState.activePhone}) tidak cocok dengan +${expectedPhone}` });
          return;
        }
        if (!allowExisting && preState.hasMessages) {
          sendResponse({ ok: false, error: 'Room sudah berisi chat — dibatalkan agar tidak kirim 2x!' });
          return;
        }

        const inserted = await insertTextIntoComposer(msg.text || '');
        if (!inserted) {
          sendResponse({ ok: false, error: 'Kolom ketik WA belum siap' });
          return;
        }

        await wait(320);

        // Final re-check milliseconds before clicking Send
        const finalState = getRoomState(expectedPhone);
        if (expectedPhone && finalState.activePhone && !finalState.matchesExpected) {
          await clearComposer();
          sendResponse({ ok: false, error: 'Room berpindah sesaat sebelum kirim — dibatalkan!' });
          return;
        }
        if (!allowExisting && finalState.hasMessages) {
          await clearComposer();
          sendResponse({ ok: false, error: 'Terdeteksi chat di room sesaat sebelum kirim — dibatalkan!' });
          return;
        }

        const editor = document.querySelector('#main footer div[contenteditable="true"][role="textbox"], #main footer div[contenteditable="true"]');
        const actualText = (editor?.innerText || '').trim();
        if (!actualText) {
          sendResponse({ ok: false, error: 'Kotak pesan kosong setelah diisi — dibatalkan!' });
          return;
        }

        const expectedStr = String(msg.text || '').trim();
        if (actualText.length >= 60 && expectedStr.length >= 30) {
          const sig = expectedStr.slice(0, 30);
          const firstIdx = actualText.indexOf(sig);
          const secondIdx = firstIdx !== -1 ? actualText.indexOf(sig, firstIdx + 30) : -1;
          if (secondIdx !== -1 && expectedStr.indexOf(sig, 30) === -1) {
            await clearComposer();
            sendResponse({ ok: false, error: 'Terdeteksi teks ganda di kotak ketik — dibatalkan!' });
            return;
          }
        }

        const sent = clickSendButton();
        sendResponse({ ok: sent, error: sent ? null : 'Tombol Send tidak ditemukan' });
      })();
      return true;
    }

    if (msg.action === 'SYNC_CHAT') {
      syncCurrentChatMessages(false).then(sendResponse);
      return true;
    }

    if (msg.action === 'REFRESH_PHONE' && msg.phone) {
      const p = normalizePhone(msg.phone);
      if (p) {
        apiFetch('/api/wa-extension/lookup', 'POST', { phones: [p] }).then((res) => {
          if (res.ok && res.data?.results?.[p]) {
            lookupCache.set(p, res.data.results[p]);
            if (activePhone === p) {
              activeLookup = res.data.results[p];
              renderTopBar();
              renderQuickReplies();
            }
            applyLeftPaneLabels();
          }
          sendResponse({ ok: true });
        });
        return true;
      }
    }

    return false;
  });

  // Observe DOM changes passively
  const observer = new MutationObserver(() => {
    checkActiveChatChange();
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanLeftPane, 700);
  });

  observer.observe(document.body, { childList: true, subtree: true });
  setInterval(checkActiveChatChange, 1500);
})();
