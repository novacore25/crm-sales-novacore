// CoreDesk Sales WA Extension - Side Panel Logic

(() => {
  const DEFAULT_SERVER_URL = 'https://sales.tntkreatif.com';

  let meta = {
    user: null,
    statuses: ['Leads', 'Chated', 'Responsed', 'Set Meeting', 'Hold', 'Close Win', 'Close Lost', 'Failed'],
    interestLevels: ['HOT', 'WARM', 'COLD', '-'],
    pics: [],
  };

  let excelRows = [
    { brand: '', phone: '' },
    { brand: '', phone: '' },
    { brand: '', phone: '' },
  ];

  let queue = []; // { id?, brandName, phone, status?, interestLevel?, category?, picName?, dealValue? }
  let queueIdx = -1;
  let activeLeadData = null;

  let templates = [
    '{Halo|Hai|Permisi} Kak, salam kenal dari Thick and Thin Media Indonesia. Untuk brand {brand}, apakah boleh kami kirimkan penawaran kolaborasi TikTok & Affiliate?',
  ];
  let customVars = {}; // varName -> value

  let blastState = {
    running: false,
    paused: false,
    stopRequested: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function normalizePhone(raw) {
    if (!raw) return '';
    let d = String(raw).replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('620')) d = '62' + d.slice(3);
    if (d.startsWith('0')) d = '62' + d.slice(1);
    if (d.startsWith('8') && d.length >= 8 && d.length <= 13) d = '62' + d;
    return d;
  }

  function apiFetch(path, method = 'GET', body = null) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'API_FETCH', payload: { path, method, body } },
        (res) => resolve(res || { ok: false, error: 'Tidak ada respons' }),
      );
    });
  }

  function sendWaCommand(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'WA_TAB_COMMAND', payload }, (res) =>
        resolve(res || { ok: false, error: 'Gagal mengirim perintah ke WA Web' }),
      );
    });
  }

  // --- Settings & Connection ---
  function renderUiToggle(enabled) {
    const btn = $('toggleUiBtn');
    if (!btn) return;
    btn.textContent = enabled ? 'UI: ON' : 'UI: OFF';
    btn.classList.toggle('on', enabled);
    btn.classList.toggle('off', !enabled);
  }

  async function loadSettings() {
    const data = await chrome.storage.local.get(['serverUrl', 'picToken', 'blastTemplates', 'customVars', 'extUiEnabled']);
    const uiEnabled = data.extUiEnabled !== false;
    renderUiToggle(uiEnabled);
    $('serverUrlInput').value = data.serverUrl || DEFAULT_SERVER_URL;
    $('picTokenInput').value = data.picToken || '';
    if (Array.isArray(data.blastTemplates) && data.blastTemplates.length > 0) {
      templates = data.blastTemplates;
    }
    if (data.customVars && typeof data.customVars === 'object') {
      customVars = data.customVars;
    }
    await testConnection();
  }

  async function testConnection() {
    const res = await apiFetch('/api/wa-extension/me');
    if (res.ok && res.data?.user) {
      meta = {
        user: res.data.user,
        statuses: res.data.statuses || meta.statuses,
        interestLevels: res.data.interestLevels || meta.interestLevels,
        pics: res.data.pics || [],
      };
      $('connDot').classList.add('ok');
      $('userBadge').textContent = `${meta.user.name} (${meta.user.role})`;
      $('settingsMsg').textContent = 'Terhubung ke CRM!';
      $('settingsMsg').style.color = '#059669';
      populateSelects();
    } else {
      $('connDot').classList.remove('ok');
      $('userBadge').textContent = 'Belum terhubung';
      $('settingsMsg').textContent = res.error || 'Token tidak valid';
      $('settingsMsg').style.color = '#e11d48';
    }
  }

  function populateSelects() {
    const statusOptions = `<option value="ALL">Semua Status</option>` +
      meta.statuses.map((s) => `<option value="${s}">${s}</option>`).join('');
    $('qStatusFilter').innerHTML = statusOptions;

    $('editStatusSelect').innerHTML = meta.statuses
      .map((s) => `<option value="${s}">${s}</option>`)
      .join('');

    $('qPicFilter').innerHTML =
      `<option value="ALL">Semua PIC</option><option value="__UNASSIGNED__">Belum ada PIC</option>` +
      meta.pics.map((p) => `<option value="${p.name}">${p.name}</option>`).join('');
  }

  // --- Mini Excel 2 Columns ---
  function renderMiniExcel() {
    const tbody = $('miniExcelBody');
    tbody.innerHTML = '';

    excelRows.forEach((row, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="text-align:center;color:#94a3b8;font-size:10px;">${idx + 1}</td>
        <td><input type="text" data-col="brand" data-idx="${idx}" value="${escapeHtml(row.brand)}" placeholder="Nama Brand" /></td>
        <td><input type="text" data-col="phone" data-idx="${idx}" value="${escapeHtml(row.phone)}" placeholder="0812..." /></td>
        <td style="text-align:center;"><button data-del="${idx}" style="border:none;background:none;color:#94a3b8;cursor:pointer;">✕</button></td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const col = e.target.dataset.col;
        excelRows[idx][col] = e.target.value;
      });

      inp.addEventListener('paste', (e) => {
        const text = (e.clipboardData || window.clipboardData).getData('text');
        if (!text || (!text.includes('\n') && !text.includes('\t'))) return;
        e.preventDefault();

        const startIdx = Number(e.target.dataset.idx);
        const startCol = e.target.dataset.col;
        const lines = text
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((l) => l.trimEnd())
          .filter((l) => l.length > 0);

        lines.forEach((line, offset) => {
          const targetIdx = startIdx + offset;
          while (excelRows.length <= targetIdx) {
            excelRows.push({ brand: '', phone: '' });
          }
          const cols = line.split('\t');
          if (cols.length >= 2) {
            excelRows[targetIdx].brand = cols[0].trim();
            excelRows[targetIdx].phone = cols[1].trim();
          } else {
            excelRows[targetIdx][startCol] = cols[0].trim();
          }
        });
        renderMiniExcel();
      });
    });

    tbody.querySelectorAll('button[data-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.del);
        excelRows.splice(idx, 1);
        if (excelRows.length === 0) excelRows.push({ brand: '', phone: '' });
        renderMiniExcel();
      });
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // --- Queue Management ---
  function setQueue(items) {
    queue = items;
    queueIdx = items.length > 0 ? 0 : -1;
    $('blastTargetCount').textContent = `${queue.length} Target`;
    renderActiveQueueItem();
    renderBlastPreview();
  }

  async function renderActiveQueueItem() {
    $('queueCounter').textContent = `Antrean: ${queue.length > 0 ? queueIdx + 1 : 0} / ${queue.length}`;
    if (queueIdx < 0 || !queue[queueIdx]) {
      $('activeLeadInfo').innerHTML = `<div class="empty-state">Belum ada item antrean yang dipilih.</div>`;
      return;
    }

    const item = queue[queueIdx];
    $('activeLeadInfo').innerHTML = `
      <div><strong>${escapeHtml(item.brandName || 'Tanpa Nama')}</strong> &middot; <span style="color:#4f46e5;">+${escapeHtml(item.phone)}</span></div>
      <div style="color:#64748b;">Status: <strong>${escapeHtml(item.status || '-')}</strong> &middot; Interest: <strong>${escapeHtml(item.interestLevel || '-')}</strong></div>
      ${item.category ? `<div style="color:#64748b;">Kategori: ${escapeHtml(item.category)}</div>` : ''}
      ${item.waClaimedByName ? `<div style="color:#059669;">Di-claim oleh: ${escapeHtml(item.waClaimedByName)}</div>` : ''}
    `;

    // Lookup full details from CRM
    const res = await apiFetch('/api/wa-extension/lookup', 'POST', { phones: [item.phone] });
    if (res.ok && res.data?.results?.[item.phone]) {
      const info = res.data.results[item.phone];
      activeLeadData = info;
      if (info.lead) {
        $('editStatusSelect').value = info.lead.status;
        $('editInterestSelect').value = info.lead.interestLevel || '-';
      }
      renderHistory(info);
    } else {
      activeLeadData = null;
      $('historyBox').innerHTML = `<div class="empty-state">Belum ada histori di CRM.</div>`;
    }
  }

  function renderHistory(info) {
    const box = $('historyBox');
    const parts = [];

    if (Array.isArray(info.recentMessages) && info.recentMessages.length > 0) {
      info.recentMessages.slice(0, 10).forEach((m) => {
        const cls = m.direction === 'in' ? 'hist-in' : 'hist-out';
        const who = m.direction === 'in' ? (m.senderName || 'Klien') : (m.syncedByName || 'Sales');
        parts.push(`<div class="hist-item ${cls}"><strong>${escapeHtml(who)}:</strong> ${escapeHtml(m.messageText)}</div>`);
      });
    }

    if (Array.isArray(info.notes) && info.notes.length > 0) {
      info.notes.forEach((n) => {
        parts.push(`<div class="hist-item"><strong>📝 ${escapeHtml(n.authorName)}:</strong> ${escapeHtml(n.text)}</div>`);
      });
    }

    box.innerHTML = parts.length > 0 ? parts.join('') : `<div class="empty-state">Belum ada pesan atau catatan tersimpan.</div>`;
  }

  // --- CRM Queue Pull & Claim ---
  async function pullCrmQueue() {
    const params = new URLSearchParams({
      status: $('qStatusFilter').value,
      interestLevel: $('qInterestFilter').value,
      picName: $('qPicFilter').value,
      claimMode: $('qClaimFilter').value,
      cooldownHours: $('qCooldownFilter').value,
      replyFilter: $('qReplyFilter').value,
      limit: '50',
    });
    const res = await apiFetch(`/api/wa-extension/leads-queue?${params.toString()}`);
    if (!res.ok) {
      alert(res.error || 'Gagal menarik antrean');
      return;
    }
    setQueue(res.data.items || []);
  }

  async function claimBatch20() {
    const ids = queue.slice(0, 20).map((q) => q.id).filter(Boolean);
    if (ids.length === 0) {
      alert('Tarik antrean CRM terlebih dahulu.');
      return;
    }
    const res = await apiFetch('/api/wa-extension/claim', 'POST', { leadIds: ids, action: 'claim' });
    if (res.ok) {
      alert(`Berhasil mengunci ${res.data.count} leads selama 4 jam!`);
      await pullCrmQueue();
    } else {
      alert(res.error || 'Gagal claim leads');
    }
  }

  async function releaseClaim() {
    const ids = queue.map((q) => q.id).filter(Boolean);
    if (ids.length === 0) return;
    const res = await apiFetch('/api/wa-extension/claim', 'POST', { leadIds: ids, action: 'release' });
    if (res.ok) {
      alert(`Melepas kunci ${res.data.count} leads.`);
      await pullCrmQueue();
    }
  }

  // --- Blast WA Logic ---
  function resolveSpintax(text) {
    return text.replace(/\{([^{}]+)\}/g, (full, inner) => {
      if (!inner.includes('|')) return full;
      const choices = inner.split('|');
      return choices[Math.floor(Math.random() * choices.length)];
    });
  }

  function extractCustomVars() {
    const builtIn = new Set(['brand', 'pic', 'produk']);
    const found = new Set();
    templates.forEach((tpl) => {
      const matches = tpl.match(/\{([a-zA-Z0-9_]+)\}/g) || [];
      matches.forEach((m) => {
        const name = m.slice(1, -1).toLowerCase();
        if (!builtIn.has(name)) found.add(name);
      });
    });
    return Array.from(found);
  }

  function renderTemplates() {
    const list = $('templatesList');
    list.innerHTML = '';
    templates.forEach((tpl, idx) => {
      const div = document.createElement('div');
      div.className = 'tpl-item';
      div.innerHTML = `
        <div class="nav-header" style="margin:0;">
          <span style="font-size:10px;font-weight:800;color:#64748b;">Template #${idx + 1}</span>
          ${templates.length > 1 ? `<button data-del-tpl="${idx}" class="btn btn-secondary" style="padding:2px 6px;">Hapus</button>` : ''}
        </div>
        <textarea data-tpl-idx="${idx}" rows="3">${escapeHtml(tpl)}</textarea>
      `;
      list.appendChild(div);
    });

    list.querySelectorAll('textarea').forEach((ta) => {
      ta.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.tplIdx);
        templates[idx] = e.target.value;
        chrome.storage.local.set({ blastTemplates: templates });
        renderCustomVars();
        renderBlastPreview();
      });
    });

    list.querySelectorAll('button[data-del-tpl]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.delTpl);
        templates.splice(idx, 1);
        chrome.storage.local.set({ blastTemplates: templates });
        renderTemplates();
        renderCustomVars();
        renderBlastPreview();
      });
    });

    renderCustomVars();
  }

  function renderCustomVars() {
    const vars = extractCustomVars();
    const sec = $('customVarsSection');
    const container = $('customVarsInputs');
    if (vars.length === 0) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');
    container.innerHTML = '';
    vars.forEach((v) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.innerHTML = `
        <span>{${v}}</span>
        <input type="text" data-var="${v}" value="${escapeHtml(customVars[v] || '')}" placeholder="Isi ${v}..." />
      `;
      container.appendChild(label);
    });
    container.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        customVars[e.target.dataset.var] = e.target.value;
        chrome.storage.local.set({ customVars });
        renderBlastPreview();
      });
    });
  }

  function buildMessageForTarget(target) {
    const tpl = templates[Math.floor(Math.random() * templates.length)] || '';
    let msg = resolveSpintax(tpl);
    msg = msg.replace(/\{brand\}/gi, target?.brandName || 'Kakak');
    msg = msg.replace(/\{pic\}/gi, target?.picName || meta.user?.name || 'Tim Sales');
    msg = msg.replace(/\{produk\}/gi, Array.isArray(target?.productOffered) && target.productOffered.length ? target.productOffered.join(', ') : 'TNT');
    for (const [k, v] of Object.entries(customVars)) {
      msg = msg.replace(new RegExp(`\\{${k}\\}`, 'gi'), v || '');
    }
    return msg;
  }

  function renderBlastPreview() {
    const sample = queue[0] || { brandName: 'Contoh Brand', picName: meta.user?.name || 'Sales', productOffered: ['TNT'] };
    $('blastPreviewBox').textContent = buildMessageForTarget(sample);
  }

  function appendBlastLog(text) {
    const log = $('blastLog');
    const div = document.createElement('div');
    div.textContent = `[${new Date().toLocaleTimeString('id-ID')}] ${text}`;
    log.prepend(div);
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  let dryRunCreatedIds = [];
  let dryRunTargetPhones = [];

  function fmtWib(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return (
      d.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }) + ' WIB'
    );
  }

  function getLastFunnelDate(lead) {
    if (!lead) return null;
    if (lead.status === 'Chated') return lead.dateChated;
    if (lead.status === 'Responsed') return lead.dateResponsed;
    if (lead.status === 'Set Meeting') return lead.dateSetMeeting;
    if (lead.status === 'Close Win' || lead.status === 'Close Lost') return lead.dateClosed;
    if (lead.status === 'Failed') return lead.dateFailed;
    return lead.waLastFollowupAt || lead.dateChated;
  }

  function askRecontactDecision(lead, phone) {
    return new Promise((resolve) => {
      const modal = $('recontactModal');
      const body = $('recontactBody');
      const pic = lead.waLastFollowupBy || lead.picName || '-';
      const lastContactAt = fmtWib(lead.waLastFollowupAt || getLastFunnelDate(lead));
      const funnelDate = fmtWib(getLastFunnelDate(lead));

      body.innerHTML = `
        <div><strong>Brand:</strong> ${escapeHtml(lead.brandName || '-')} (+${escapeHtml(phone)})</div>
        <div><strong>Dihubungi Oleh:</strong> ${escapeHtml(pic)}</div>
        <div><strong>Terakhir Dihubungi:</strong> ${escapeHtml(lastContactAt)}</div>
        <div><strong>Funnel Terakhir:</strong> <span style="font-weight:800;color:#4f46e5;">${escapeHtml(lead.status)}</span> (${escapeHtml(funnelDate)})</div>
        <div style="margin-top:6px;color:#92400e;">Apakah tetap ingin mengirim chat lagi ke nomor ini?</div>
      `;

      modal.classList.remove('hidden');

      const cleanup = (choice) => {
        modal.classList.add('hidden');
        $('recontactSendBtn').onclick = null;
        $('recontactSkipBtn').onclick = null;
        $('recontactSkipAllBtn').onclick = null;
        $('recontactStopBtn').onclick = null;
        resolve(choice);
      };

      $('recontactSendBtn').onclick = () => cleanup('send');
      $('recontactSkipBtn').onclick = () => cleanup('skip');
      $('recontactSkipAllBtn').onclick = () => cleanup('skip_all');
      $('recontactStopBtn').onclick = () => cleanup('stop');
    });
  }

  function askExistingRoomDecision(target, roomState) {
    return new Promise((resolve) => {
      const modal = $('recontactModal');
      const body = $('recontactBody');

      body.innerHTML = `
        <div><strong>Target:</strong> ${escapeHtml(target.brandName || '-')} (+${escapeHtml(target.phone)})</div>
        <div><strong>Room WA:</strong> ${escapeHtml(roomState.headerTitle || target.phone)}</div>
        <div><strong>Riwayat di Room:</strong> <span style="font-weight:800;color:#b45309;">${roomState.totalMessages} pesan</span> (${roomState.inCount} masuk, ${roomState.outCount} keluar)</div>
        ${roomState.lastMessageText ? `<div style="margin-top:4px;font-style:italic;color:#475569;">"${escapeHtml(roomState.lastMessageText)}"</div>` : ''}
        <div style="margin-top:6px;color:#92400e;">Room chat ini sudah berisi percakapan sebelumnya. Tetap kirim lagi?</div>
      `;

      modal.classList.remove('hidden');

      const cleanup = (choice) => {
        modal.classList.add('hidden');
        $('recontactSendBtn').onclick = null;
        $('recontactSkipBtn').onclick = null;
        $('recontactSkipAllBtn').onclick = null;
        $('recontactStopBtn').onclick = null;
        resolve(choice);
      };

      $('recontactSendBtn').onclick = () => cleanup('send');
      $('recontactSkipBtn').onclick = () => cleanup('skip');
      $('recontactSkipAllBtn').onclick = () => cleanup('skip_all');
      $('recontactStopBtn').onclick = () => cleanup('stop');
    });
  }

  async function runBlast(isDryRun = false) {
    if (queue.length === 0) {
      alert('Target blast kosong! Muat antrean dari Mini Excel atau CRM terlebih dahulu.');
      return;
    }

    const mode = isDryRun ? 'draft' : $('blastMode').value;
    if (!isDryRun && mode === 'send' && !confirm(`Mulai AUTO-SEND ke ${queue.length} target? Pastikan jeda aman aktif.`)) {
      return;
    }

    blastState = { running: true, paused: false, stopRequested: false };
    $('blastStartBtn').disabled = true;
    $('blastDryRunBtn').disabled = true;
    $('blastPauseBtn').disabled = false;
    $('blastStopBtn').disabled = false;
    $('blastLog').innerHTML = '';
    if (isDryRun) {
      appendBlastLog('🧪 MODE DRY RUN AKTIF — Pesan hanya disimulasikan (tidak dikirim ke WA).');
    }

    const delayMin = isDryRun ? 1 : Math.max(5, Number($('blastDelayMin').value || 15));
    const delayMax = isDryRun ? 2 : Math.max(delayMin, Number($('blastDelayMax').value || 30));
    const batchSize = Math.max(1, Number($('blastBatchSize').value || 10));
    const batchDelay = isDryRun ? 2 : Math.max(5, Number($('blastBatchDelay').value || 60));
    const autoStatus = $('blastAutoStatus').value;
    let skipAllContacted = false;
    const seenPhones = new Set();
    const sentStore = await chrome.storage.local.get(['waSentHistory']);
    const waSentHistory = sentStore.waSentHistory && typeof sentStore.waSentHistory === 'object' ? sentStore.waSentHistory : {};

    for (let i = 0; i < queue.length; i++) {
      while (blastState.paused && !blastState.stopRequested) {
        await wait(500);
      }
      if (blastState.stopRequested) break;

      const target = queue[i];
      if (!target.phone || seenPhones.has(target.phone)) {
        appendBlastLog(`⏭️ Dilewati (nomor duplikat/kosong di antrean): ${target.brandName || target.phone}`);
        continue;
      }
      seenPhones.add(target.phone);
      const pct = Math.round(((i + 1) / queue.length) * 100);
      $('blastProgressFill').style.width = `${pct}%`;
      $('blastProgressText').textContent = `${isDryRun ? '[DRY RUN] ' : ''}Memproses ${i + 1}/${queue.length}: ${target.brandName || target.phone}`;

      // Check CRM status & local sent history first
      let existingLead = null;
      let alreadyContacted = false;
      if (target.phone) {
        const checkRes = await apiFetch('/api/wa-extension/lookup', 'POST', { phones: [target.phone] });
        existingLead = checkRes.ok ? checkRes.data?.results?.[target.phone]?.lead : null;
        const localSent = waSentHistory[target.phone];
        alreadyContacted = Boolean(
          (existingLead &&
            (existingLead.status !== 'Leads' || existingLead.waLastFollowupAt || existingLead.dateChated)) ||
            localSent,
        );
        if (!existingLead && localSent) {
          existingLead = {
            brandName: localSent.brandName || target.brandName || target.phone,
            status: 'Pernah Terkirim (Lokal)',
            waLastFollowupBy: meta.user?.name || 'Browser Ini',
            waLastFollowupAt: localSent.sentAt,
          };
        }
        if (alreadyContacted && skipAllContacted) {
          appendBlastLog(`⏭️ Dilewati (pernah dihubungi): ${existingLead.brandName} [${existingLead.status}]`);
          continue;
        }
      }

      // Open the target's WA chat room FIRST so user can inspect it manually if a popup appears
      const openRes = await sendWaCommand({ action: 'OPEN_CHAT', phone: target.phone });
      if (!openRes.ok) {
        appendBlastLog(`❌ Gagal buka ${target.brandName || target.phone}: ${openRes.error || 'Error'}`);
        continue;
      }

      await wait(900);

      // Strict room verification: ensure #main is on target.phone and check for existing messages
      const roomState = await sendWaCommand({ action: 'GET_ROOM_STATE', expectedPhone: target.phone });
      if (!roomState.ok || !roomState.hasMain) {
        appendBlastLog(`❌ Batal (${target.brandName}): Room chat WA belum terbuka.`);
        continue;
      }
      if (roomState.activePhone && !roomState.matchesExpected) {
        appendBlastLog(
          `❌ BATAL AMAN (${target.brandName}): Room aktif (+${roomState.activePhone}) BUKAN target (+${target.phone})!`,
        );
        continue;
      }

      let userConfirmedExisting = false;
      if (alreadyContacted) {
        const decision = await askRecontactDecision(existingLead, target.phone);
        if (decision === 'skip') {
          appendBlastLog(`⏭️ Dilewati user: ${existingLead.brandName} [${existingLead.status}]`);
          continue;
        }
        if (decision === 'skip_all') {
          skipAllContacted = true;
          appendBlastLog(`⏭️ Dilewati semua yg sudah pernah dihubungi (${existingLead.brandName})`);
          continue;
        }
        if (decision === 'stop') {
          blastState.stopRequested = true;
          break;
        }
        userConfirmedExisting = true;
      } else if (roomState.hasMessages) {
        if (skipAllContacted) {
          appendBlastLog(
            `⏭️ Dilewati (room sudah ada ${roomState.totalMessages} chat): ${target.brandName || target.phone}`,
          );
          continue;
        }
        const roomDecision = await askExistingRoomDecision(target, roomState);
        if (roomDecision === 'skip') {
          appendBlastLog(`⏭️ Dilewati user (room sudah ada chat): ${target.brandName || target.phone}`);
          continue;
        }
        if (roomDecision === 'skip_all') {
          skipAllContacted = true;
          appendBlastLog(`⏭️ Dilewati semua yang sudah ada chat (${target.brandName || target.phone})`);
          continue;
        }
        if (roomDecision === 'stop') {
          blastState.stopRequested = true;
          break;
        }
        userConfirmedExisting = true;
      }

      // Safety: ensure any leftover draft in this chat is cleared before inserting new message
      await sendWaCommand({ action: 'CLEAR_COMPOSER' });
      await wait(150);

      const text = buildMessageForTarget(target);
      const sendRes = await sendWaCommand({
        action: mode === 'send' ? 'SEND_TEXT' : 'INSERT_TEXT',
        text,
        expectedPhone: target.phone,
        allowExistingChat: userConfirmedExisting,
      });

      if (sendRes.ok) {
        if (!isDryRun && mode === 'send' && target.phone) {
          waSentHistory[target.phone] = {
            brandName: target.brandName || '',
            sentAt: new Date().toISOString(),
          };
          const trimmedEntries = Object.entries(waSentHistory).slice(-1000);
          chrome.storage.local.set({ waSentHistory: Object.fromEntries(trimmedEntries) }).catch(() => {});
        }
        if (isDryRun) {
          if (target.phone && !dryRunTargetPhones.includes(target.phone)) {
            dryRunTargetPhones.push(target.phone);
          }
          appendBlastLog(`🧪 [DRY RUN] Draft diisi untuk ${target.brandName || target.phone} (+${target.phone}) — tidak dikirim`);
          if (autoStatus && target.phone) {
            const upRes = await apiFetch('/api/wa-extension/lead-upsert', 'POST', {
              phone: target.phone,
              brandName: target.brandName || '',
              category: target.category || '',
              status: autoStatus,
              note: 'Simulasi Dry Run Blast WA',
              dryRun: true,
            });
            if (upRes.ok && upRes.data?.created && upRes.data?.lead?.id) {
              dryRunCreatedIds.push(upRes.data.lead.id);
            }
          }
        } else {
          appendBlastLog(`${mode === 'send' ? '✅ Terkirim' : '📝 Draft'} ke ${target.brandName || target.phone} (+${target.phone})`);
          if (mode === 'send' && autoStatus) {
            if (target.id) {
              await apiFetch('/api/wa-extension/lead-update', 'POST', {
                leadId: target.id,
                status: autoStatus,
                note: 'Auto-update dari Blast WA',
              });
              void sendWaCommand({ action: 'REFRESH_PHONE', phone: target.phone });
            } else if (target.phone) {
              const upRes = await apiFetch('/api/wa-extension/lead-upsert', 'POST', {
                phone: target.phone,
                brandName: target.brandName || '',
                category: target.category || '',
                status: autoStatus,
                note: 'Auto-simpan & update dari Blast WA',
              });
              if (upRes.ok && upRes.data?.lead?.id) {
                target.id = upRes.data.lead.id;
                appendBlastLog(`💾 Tersimpan ke Leads (${upRes.data.created ? 'Baru' : 'Update'} -> ${autoStatus})`);
                void sendWaCommand({ action: 'REFRESH_PHONE', phone: target.phone });
              }
            }
          }
        }
      } else {
        appendBlastLog(`⚠️ Batal/Gagal kirim ke ${target.brandName || target.phone}: ${sendRes.error || 'Error'}`);
      }

      if (i < queue.length - 1 && !blastState.stopRequested) {
        const isBatchEnd = (i + 1) % batchSize === 0;
        const waitSec = isBatchEnd
          ? batchDelay
          : Math.floor(Math.random() * (delayMax - delayMin + 1)) + delayMin;
        appendBlastLog(`⏳ Menunggu ${waitSec} detik${isBatchEnd ? ' (jeda batch)' : ''}...`);
        for (let s = 0; s < waitSec; s++) {
          if (blastState.stopRequested) break;
          while (blastState.paused && !blastState.stopRequested) await wait(500);
          await wait(1000);
        }
      }
    }

    blastState.running = false;
    $('blastStartBtn').disabled = false;
    $('blastDryRunBtn').disabled = false;
    $('blastPauseBtn').disabled = true;
    $('blastStopBtn').disabled = true;
    $('blastProgressText').textContent = blastState.stopRequested
      ? 'Dihentikan'
      : isDryRun
        ? '🧪 Dry Run selesai! Tidak ada pesan yang terkirim.'
        : 'Blast selesai!';
  }

  async function cleanupDryRun() {
    $('blastCleanupDryRunBtn').disabled = true;
    // Clear active composer draft in WA Web, plus any other chats drafted during dry run
    await sendWaCommand({ action: 'CLEAR_COMPOSER' });
    if (dryRunTargetPhones.length > 1) {
      for (const phone of dryRunTargetPhones) {
        await sendWaCommand({ action: 'OPEN_CHAT', phone });
        await wait(900);
        await sendWaCommand({ action: 'CLEAR_COMPOSER' });
      }
    }

    const res = await apiFetch('/api/wa-extension/dry-run-cleanup', 'POST', {
      leadIds: dryRunCreatedIds,
    });
    dryRunCreatedIds = [];
    dryRunTargetPhones = [];
    $('blastCleanupDryRunBtn').disabled = false;

    if (res.ok) {
      $('blastLog').innerHTML = '';
      appendBlastLog(`🧹 ${res.data?.message || 'Hasil Dry Run berhasil dibersihkan!'}`);
      $('blastProgressFill').style.width = '0%';
      $('blastProgressText').textContent = 'Hasil Dry Run sudah dibersihkan.';
    } else {
      alert(res.error || 'Gagal menghapus hasil Dry Run');
    }
  }

  // --- Event Listeners ---
  document.addEventListener('DOMContentLoaded', async () => {
    renderMiniExcel();
    renderTemplates();
    await loadSettings();

    $('toggleSettingsBtn').addEventListener('click', () => {
      $('settingsPanel').classList.toggle('hidden');
    });

    $('toggleUiBtn').addEventListener('click', async () => {
      const data = await chrome.storage.local.get(['extUiEnabled']);
      const next = data.extUiEnabled === false;
      await chrome.storage.local.set({ extUiEnabled: next });
      renderUiToggle(next);
    });

    $('saveSettingsBtn').addEventListener('click', async () => {
      await chrome.storage.local.set({
        serverUrl: $('serverUrlInput').value.trim() || DEFAULT_SERVER_URL,
        picToken: $('picTokenInput').value.trim(),
      });
      await testConnection();
    });

    // Main Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach((c) => c.classList.add('hidden'));
        btn.classList.add('active');
        $(`tab-${btn.dataset.tab}`).classList.remove('hidden');
      });
    });

    // Source Tabs
    document.querySelectorAll('.source-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.source-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.source-panel').forEach((p) => p.classList.add('hidden'));
        btn.classList.add('active');
        $(`source-${btn.dataset.source}`).classList.remove('hidden');
      });
    });

    // Mini Excel Buttons
    $('addExcelRowBtn').addEventListener('click', () => {
      excelRows.push({ brand: '', phone: '' });
      renderMiniExcel();
    });
    $('clearExcelBtn').addEventListener('click', () => {
      excelRows = [{ brand: '', phone: '' }, { brand: '', phone: '' }];
      renderMiniExcel();
    });
    $('loadExcelQueueBtn').addEventListener('click', () => {
      const valid = excelRows
        .map((r) => ({ brandName: r.brand.trim(), phone: normalizePhone(r.phone) }))
        .filter((r) => r.phone.length >= 8);
      if (valid.length === 0) {
        alert('Isi minimal 1 nomor WhatsApp yang valid di Mini Excel.');
        return;
      }
      setQueue(valid);
    });

    // CRM Queue Buttons
    $('pullQueueBtn').addEventListener('click', pullCrmQueue);
    $('claim20Btn').addEventListener('click', claimBatch20);
    $('releaseClaimBtn').addEventListener('click', releaseClaim);

    // Quick Search
    $('quickSearchBtn').addEventListener('click', async () => {
      const q = $('quickSearchInput').value.trim();
      if (!q) return;
      const res = await apiFetch(`/api/wa-extension/search?q=${encodeURIComponent(q)}`);
      const box = $('quickSearchResults');
      box.classList.remove('hidden');
      if (!res.ok || !res.data?.items?.length) {
        box.innerHTML = `<div class="empty-state">Lead tidak ditemukan</div>`;
        return;
      }
      box.innerHTML = res.data.items
        .map(
          (it) => `
          <div class="search-item">
            <div>
              <strong>${escapeHtml(it.brandName)}</strong>
              <div style="font-size:10px;color:#64748b;">+${escapeHtml(it.phone)} &middot; ${escapeHtml(it.status)}</div>
            </div>
            <button class="btn btn-emerald" data-open-phone="${escapeHtml(it.phone)}">Buka</button>
          </div>
        `,
        )
        .join('');
      box.querySelectorAll('button[data-open-phone]').forEach((b) => {
        b.addEventListener('click', () => sendWaCommand({ action: 'OPEN_CHAT', phone: b.dataset.openPhone }));
      });
    });

    // Queue Navigation
    $('prevQueueBtn').addEventListener('click', () => {
      if (queueIdx > 0) {
        queueIdx--;
        renderActiveQueueItem();
      }
    });
    $('nextQueueBtn').addEventListener('click', () => {
      if (queueIdx < queue.length - 1) {
        queueIdx++;
        renderActiveQueueItem();
      }
    });
    $('openChatBtn').addEventListener('click', () => {
      const item = queue[queueIdx];
      if (item?.phone) sendWaCommand({ action: 'OPEN_CHAT', phone: item.phone });
    });
    $('syncChatBtn').addEventListener('click', async () => {
      await sendWaCommand({ action: 'SYNC_CHAT' });
      renderActiveQueueItem();
    });

    // Save Lead
    async function saveCurrentLead(advanceNext = false) {
      const currentItem = queue[queueIdx];
      const leadId = activeLeadData?.lead?.id || currentItem?.id;
      let res;

      if (leadId) {
        res = await apiFetch('/api/wa-extension/lead-update', 'POST', {
          leadId,
          status: $('editStatusSelect').value,
          interestLevel: $('editInterestSelect').value,
          note: $('editNoteInput').value.trim(),
        });
      } else if (currentItem?.phone) {
        res = await apiFetch('/api/wa-extension/lead-upsert', 'POST', {
          phone: currentItem.phone,
          brandName: currentItem.brandName || '',
          category: currentItem.category || '',
          status: $('editStatusSelect').value,
          interestLevel: $('editInterestSelect').value,
          note: $('editNoteInput').value.trim(),
        });
        if (res.ok && res.data?.lead?.id) {
          currentItem.id = res.data.lead.id;
        }
      } else {
        alert('Pilih atau muat target lead terlebih dahulu.');
        return;
      }

      if (!res.ok) {
        alert(res.error || 'Gagal menyimpan');
        return;
      }
      $('editNoteInput').value = '';
      if (advanceNext && queueIdx < queue.length - 1) {
        queueIdx++;
      }
      renderActiveQueueItem();
    }

    $('saveLeadBtn').addEventListener('click', () => saveCurrentLead(false));
    $('saveNextLeadBtn').addEventListener('click', () => saveCurrentLead(true));

    // Blast Controls
    $('addTemplateBtn').addEventListener('click', () => {
      templates.push('Halo Kak, izin follow-up untuk {brand} ya.');
      chrome.storage.local.set({ blastTemplates: templates });
      renderTemplates();
    });
    $('blastStartBtn').addEventListener('click', () => runBlast(false));
    $('blastDryRunBtn').addEventListener('click', () => runBlast(true));
    $('blastCleanupDryRunBtn').addEventListener('click', cleanupDryRun);
    $('blastPauseBtn').addEventListener('click', () => {
      blastState.paused = !blastState.paused;
      $('blastPauseBtn').textContent = blastState.paused ? '▶ Lanjut' : '⏸️ Pause';
    });
    $('blastStopBtn').addEventListener('click', () => {
      blastState.stopRequested = true;
    });

    // TikTok Shop Scraper Controls
    let lastScrapedItems = [];

    function sendTikTokCommand(payload) {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'TIKTOK_TAB_COMMAND', payload }, (res) =>
          resolve(res || { ok: false, error: 'Tab TikTok Shop tidak ditemukan' }),
        );
      });
    }

    $('scrapeStartBtn').addEventListener('click', async () => {
      const targetCount = Math.max(1, Number($('scrapeTargetCount').value || 50));
      const manualCategory = ($('scrapeManualCategory')?.value || '').trim();
      $('scrapeStartBtn').disabled = true;
      $('scrapeStopBtn').disabled = false;
      $('scrapeStatusText').textContent = 'Menghubungi tab TikTok Shop...';
      $('scrapeStatusText').style.color = '#4f46e5';

      const res = await sendTikTokCommand({ action: 'START_SCRAPE', targetCount, manualCategory });
      if (!res.ok) {
        $('scrapeStartBtn').disabled = false;
        $('scrapeStopBtn').disabled = true;
        $('scrapeStatusText').textContent = res.error || 'Gagal memulai scraper';
        $('scrapeStatusText').style.color = '#e11d48';
      }
    });

    $('scrapeStopBtn').addEventListener('click', async () => {
      $('scrapeStopBtn').disabled = true;
      $('scrapeStatusText').textContent = 'Menghentikan & menyimpan...';
      await sendTikTokCommand({ action: 'STOP_SCRAPE' });
    });

    $('loadScrapedToBlastBtn').addEventListener('click', () => {
      const valid = lastScrapedItems
        .map((it) => ({
          brandName: it.brand || '',
          phone: normalizePhone(it.phone),
          category: it.category || '',
        }))
        .filter((it) => it.phone.length >= 8);

      if (valid.length === 0) {
        alert('Tidak ada nomor WhatsApp valid dari hasil scraping terakhir.');
        return;
      }

      excelRows = valid.map((v) => ({ brand: v.brandName, phone: v.phone }));
      renderMiniExcel();
      setQueue(valid);
      alert(`${valid.length} brand berhasil dimuat ke Antrean & Blast WA!`);
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === 'SCRAPE_PROGRESS' && msg.payload) {
        $('scrapeStatusText').textContent = msg.payload.status || 'Scraping...';
        $('scrapeStatusText').style.color = '#4f46e5';
      }
      if (msg?.type === 'SCRAPE_DONE' && msg.payload) {
        $('scrapeStartBtn').disabled = false;
        $('scrapeStopBtn').disabled = true;
        const items = msg.payload.items || [];
        lastScrapedItems = items;
        $('scrapeStatusText').textContent =
          `Selesai! ${msg.payload.inserted || 0} baru tersimpan (${msg.payload.skipped || 0} duplikat dilewati).`;
        $('scrapeStatusText').style.color = '#059669';
        $('loadScrapedToBlastBtn').disabled = items.filter((i) => i.phone).length === 0;
        $('scrapeResultLog').innerHTML =
          items.length === 0
            ? '<div class="empty-state">Tidak ada data baru.</div>'
            : items
                .map(
                  (it, i) =>
                    `<div>${i + 1}. <strong>${escapeHtml(it.brand)}</strong> (${escapeHtml(it.phone || it.email)})</div>`,
                )
                .join('');
      }
    });
  });

  // Listen for active chat switches in WhatsApp Web
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'CHAT_SYNCED') {
      renderActiveQueueItem();
    }
  });
})();
