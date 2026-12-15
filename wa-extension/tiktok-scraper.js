// CoreDesk Sales WA Extension - TikTok Shop Lead Scraper Content Script

(() => {
  let isScraping = false;
  let isStopped = false;
  let uiEnabled = true;

  chrome.storage.local.get(['extUiEnabled'], (data) => {
    uiEnabled = data.extUiEnabled !== false;
    if (!uiEnabled) document.getElementById('coredesk-tt-launcher')?.remove();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.extUiEnabled) {
      uiEnabled = changes.extUiEnabled.newValue !== false;
      if (!uiEnabled) {
        document.getElementById('coredesk-tt-launcher')?.remove();
      } else if (document.querySelector('[data-tid="m4b_cascader"], .arco-cascader, .rounded-4')) {
        ensureLauncherButton();
      }
    }
  });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function apiFetch(path, method = 'GET', body = null) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'API_FETCH', payload: { path, method, body } },
        (res) => resolve(res || { ok: false, error: 'Tidak ada respons' }),
      );
    });
  }

  function emitProgress(data) {
    chrome.runtime.sendMessage({ type: 'SCRAPE_PROGRESS', payload: data }).catch(() => {});
  }

  async function getCategory() {
    const cascader = document.querySelector('[data-tid="m4b_cascader"], .arco-cascader, [class*="cascader"]');
    if (cascader) {
      const valEl =
        cascader.querySelector('.arco-cascader-view-value, .arco-select-view-value, [class*="view-value"]') ||
        cascader;
      const rawVal = (valEl.innerText || valEl.textContent || '').trim();
      if (rawVal && rawVal.toLowerCase() !== 'category') {
        let fullText = '';
        const hoverTarget = cascader.querySelector('.arco-tooltip-open') || valEl || cascader;
        hoverTarget.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        hoverTarget.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await wait(350);

        const tooltips = Array.from(document.querySelectorAll('.arco-tooltip-content, .arco-tooltip, [role="tooltip"]'));
        for (const tip of tooltips) {
          const t = (tip.innerText || '').trim();
          if (t && (t.includes('/') || t.length > 3)) {
            fullText = t;
            break;
          }
        }

        hoverTarget.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
        document.querySelectorAll('.arco-tooltip').forEach((el) => el.style.setProperty('display', 'none', 'important'));

        if (!fullText) {
          const titleNode = cascader.querySelector('[title]');
          fullText = titleNode && titleNode.getAttribute('title') ? titleNode.getAttribute('title') : rawVal;
        }

        if (fullText) {
          const first = fullText.split('/')[0].split('>')[0].split('\n')[0].trim();
          if (first && first !== '...' && first.toLowerCase() !== 'category') {
            return first;
          }
        }
      }
    }

    // Fallback: look for any select/cascader filter chip that holds a known category value
    const candidates = Array.from(
      document.querySelectorAll('.arco-select-view-value, .arco-cascader-view-value, [data-tid*="category"]'),
    );
    for (const el of candidates) {
      const txt = (el.innerText || el.textContent || '').trim();
      if (
        txt &&
        txt.length > 2 &&
        !/^(category|price range|commission rate|stock|live promotions|products sold|total shop ads|product name|all)$/i.test(
          txt,
        )
      ) {
        return txt.split('/')[0].split('>')[0].split('\n')[0].trim();
      }
    }

    return null;
  }

  function createFloatingBox(category) {
    const existing = document.getElementById('coredesk-scraper-box');
    if (existing) existing.remove();

    const box = document.createElement('div');
    box.id = 'coredesk-scraper-box';
    box.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:9999999;background:#0f172a;color:#fff;padding:16px 22px;border-radius:14px;box-shadow:0 12px 30px rgba(0,0,0,0.5);font-family:system-ui,-apple-system,sans-serif;font-size:13px;max-width:340px;line-height:1.5;border:1px solid #334155;';
    box.innerHTML =
      `<b>🚀 CoreDesk Scraper</b>` +
      `<div style="font-size:12px;color:#38bdf8;margin-top:2px;font-weight:600;">📁 ${category}</div>` +
      `<div id="tnt-status" style="margin-top:6px;color:#94a3b8;">Menyiapkan...</div>`;
    document.body.appendChild(box);
    return box;
  }

  async function runScrape(targetCount = 50, manualCategory = '') {
    if (isScraping) return { ok: false, error: 'Scraping sedang berjalan.' };

    const selectedCategory = (manualCategory || '').trim() || (await getCategory());
    if (!selectedCategory) {
      const err = 'Kategori produk belum terdeteksi! Pilih filter Kategori di TikTok Shop atau isi kolom Kategori di Side Panel.';
      alert('⚠️ ' + err);
      return { ok: false, error: err };
    }

    isScraping = true;
    isStopped = false;
    const box = createFloatingBox(selectedCategory);
    const update = (msg, count = 0) => {
      const el = document.getElementById('tnt-status');
      if (el) el.innerText = msg;
      emitProgress({ status: msg, count, targetCount, category: selectedCategory });
    };

    try {
      update('📡 Sinkronisasi daftar brand dari CRM...');
      const syncRes = await apiFetch('/api/wa-extension/known-brands', 'GET');
      if (!syncRes.ok) {
        box.style.background = '#881337';
        box.innerHTML =
          `<b>❌ Gagal Sinkronisasi CRM</b><div style="font-size:12px;margin-top:6px;color:#fecdd3;">${syncRes.error || 'Periksa Token PIC di Side Panel.'}</div>`;
        setTimeout(() => box.remove(), 6000);
        return { ok: false, error: syncRes.error || 'Gagal sinkronisasi CRM' };
      }

      const knownBrands = new Set((syncRes.data?.brands || []).map((b) => String(b).toLowerCase().trim()));
      update(`✅ ${knownBrands.size} Brand tercatat! Memulai...`, 0);
      await wait(500);

      const stopBtn = document.createElement('button');
      stopBtn.innerText = '⏹️ Stop & Simpan Sekarang';
      stopBtn.style.cssText =
        'margin-top:8px;background:#334155;color:#f1f5f9;border:1px solid #475569;border-radius:6px;padding:6px 10px;font-size:11px;cursor:pointer;width:100%;font-weight:700;';
      stopBtn.onclick = () => {
        isStopped = true;
        stopBtn.innerText = '⏳ Menghentikan...';
      };
      box.appendChild(stopBtn);

      const items = [];
      let idleScrolls = 0;
      let checkedCount = 0;
      let skippedDupes = 0;

      while (items.length < targetCount && idleScrolls < 45 && !isStopped) {
        const allCards = Array.from(document.querySelectorAll('.rounded-4'));
        const pendingCards = allCards.filter((c) => !c.hasAttribute('data-tnt-scraped'));

        if (!pendingCards.length) {
          idleScrolls++;
          update(
            `[${items.length}/${targetCount}] Scroll memuat data... (cek ${checkedCount}, duplikat ${skippedDupes})`,
            items.length,
          );
          if (idleScrolls % 2 === 0) {
            window.scrollBy({ top: -500, behavior: 'smooth' });
            await wait(900);
          }
          window.scrollBy({ top: 2000, behavior: 'instant' });
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
          document.documentElement.scrollTop = document.documentElement.scrollHeight;
          document.body.scrollTop = document.body.scrollHeight;
          window.dispatchEvent(new Event('scroll', { bubbles: true }));

          const scrollables = Array.from(document.querySelectorAll('*')).filter((el) => {
            const ov = window.getComputedStyle(el).overflowY;
            return (ov === 'auto' || ov === 'scroll') && el.scrollHeight > el.clientHeight;
          });
          for (const el of scrollables) {
            if (idleScrolls % 2 === 0) el.scrollTop -= 500;
            el.scrollTop += 2000;
            if (idleScrolls >= 2) el.scrollTop = el.scrollHeight;
            el.dispatchEvent(new Event('scroll', { bubbles: true }));
          }
          await wait(1600);
          continue;
        }

        pendingCards.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const topDiff = window.scrollY + ra.top - (window.scrollY + rb.top);
          if (Math.abs(topDiff) > 60) return topDiff;
          return window.scrollX + ra.left - (window.scrollX + rb.left);
        });

        idleScrolls = 0;

        for (let i = 0; i < pendingCards.length && items.length < targetCount && !isStopped; i++) {
          const card = pendingCards[i];
          card.setAttribute('data-tnt-scraped', 'true');
          checkedCount++;

          const brandEl = card.querySelector('.bg-neutral-bg3 .arco-typography') || card.querySelector('.bg-neutral-bg3');
          let brand = '-';
          if (brandEl) {
            const titleNode = brandEl.getAttribute('title') ? brandEl : brandEl.querySelector('[title]');
            if (titleNode && titleNode.getAttribute('title')) {
              brand = titleNode.getAttribute('title').split('(')[0].trim();
            } else {
              brand = (brandEl.innerText || '').split('(')[0].trim();
            }

            if (brand.includes('...') || brand.includes('…')) {
              const hoverEl = brandEl.querySelector('.arco-typography') || brandEl;
              hoverEl.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
              hoverEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
              await wait(220);
              const tooltips = Array.from(document.querySelectorAll('.arco-tooltip-content, .arco-tooltip, [role="tooltip"]'));
              for (const tip of tooltips) {
                const tipTxt = (tip.innerText || '').split('(')[0].trim();
                if (tipTxt && !tipTxt.includes('...') && !tipTxt.includes('…') && tipTxt.length > 2) {
                  brand = tipTxt;
                  break;
                }
              }
              hoverEl.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
              document.querySelectorAll('.arco-tooltip').forEach((el) => el.style.setProperty('display', 'none', 'important'));
            }
          }

          if (brand && brand !== '-') {
            const bLower = brand.toLowerCase().trim();
            if (knownBrands.has(bLower) || items.some((it) => it.brand.toLowerCase().trim() === bLower)) {
              skippedDupes++;
              update(
                `[${items.length}/${targetCount}] Skip duplikat: ${brand} (cek ${checkedCount}, skip ${skippedDupes})`,
                items.length,
              );
              continue;
            }
          }

          card.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          await wait(180);

          let chatBtn = null;
          for (let waitLoad = 0; waitLoad < 6; waitLoad++) {
            const chatImg = card.querySelector('img[src*="data:image/svg+xml"], svg[class*="chat"], .arco-icon-message');
            if (chatImg) {
              const btn = chatImg.closest('button, div');
              if (btn && !(btn.innerText || '').includes('Select')) {
                chatBtn = btn;
                break;
              }
            }
            const selectBtn = Array.from(card.querySelectorAll('button, div')).find(
              (el) => (el.innerText || '').trim() === 'Select',
            );
            if (selectBtn && selectBtn.previousElementSibling) {
              chatBtn = selectBtn.previousElementSibling;
              break;
            }
            await wait(200);
          }

          if (!chatBtn) {
            card.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
            continue;
          }

          const titleEl = card.querySelector('.text-body-m-regular');
          const product = titleEl ? titleEl.innerText.trim() : '-';

          chatBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          chatBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          chatBtn.click();
          await wait(350);

          const allPopovers = document.querySelectorAll('.arco-popover-inner-content');
          const popover = allPopovers[allPopovers.length - 1];
          let phone = '';
          let email = '';

          if (popover) {
            let eye = popover.querySelector('svg[class*="eye"], .arco-icon-eye, .arco-icon-eye-invisible, .arco-icon-eye_invisible, [class*="eye"]');
            if (!eye) {
              const headerEl = Array.from(popover.querySelectorAll('div, p, span')).find((el) =>
                (el.innerText || '').includes('Contact'),
              );
              if (headerEl) eye = headerEl.querySelector('svg');
            }
            if (!eye) eye = popover.querySelector('svg');

            if (eye) {
              const eyeBtn = eye.closest('.arco-icon-hover, button, span, div') || eye;
              [eyeBtn, eye].forEach((el) => {
                try {
                  el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
                  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                  if (typeof el.click === 'function') el.click();
                } catch {}
              });

              for (let poll = 0; poll < 35; poll++) {
                await wait(50);
                const pTxt = popover.innerText;
                if (!pTxt.includes('*')) break;
                if (poll === 8) {
                  [eyeBtn, eye].forEach((el) => {
                    try {
                      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                      if (typeof el.click === 'function') el.click();
                    } catch {}
                  });
                }
              }
            }

            const txt = popover.innerText;
            if (!txt.includes('*')) {
              for (const line of txt.split('\n')) {
                const trimmed = line.trim();
                if (trimmed.includes('@')) {
                  const mMail = trimmed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
                  if (mMail) email = mMail[0];
                  continue;
                }
                if (trimmed.includes('+') || /^[A-Z]{2}\s*[\+\d]/i.test(trimmed) || trimmed.replace(/[^\d]/g, '').length >= 8) {
                  let clean = trimmed.includes('+')
                    ? trimmed.slice(trimmed.indexOf('+') + 1).replace(/[^\d]/g, '')
                    : trimmed.replace(/^[A-Z]{2}\s*/i, '').replace(/[^\d]/g, '');
                  if (clean.startsWith('08')) clean = '628' + clean.slice(2);
                  else if (clean.startsWith('6208')) clean = '628' + clean.slice(4);
                  if (clean.length >= 8) {
                    phone = clean;
                    break;
                  }
                }
              }
            }

            if (popover.closest('.arco-trigger')) {
              popover.closest('.arco-trigger').style.setProperty('display', 'none', 'important');
            }
          }

          chatBtn.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
          card.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

          if (brand && (phone || email)) {
            items.push({ brand, phone, email, product, category: selectedCategory });
            knownBrands.add(brand.toLowerCase().trim());
          }
          update(`[${items.length}/${targetCount}] ${brand} (${phone || email || 'skip'})`, items.length);
          await wait(60);
        }
      }

      document.querySelectorAll('.arco-trigger.arco-popover').forEach((el) => el.style.setProperty('display', 'none', 'important'));

      if (items.length === 0) {
        box.style.background = '#334155';
        box.innerHTML = '<b>⚠️ Tidak ada data baru</b><div style="font-size:12px;margin-top:4px;">Semua kartu yang terlihat sudah pernah ditarik sebelumnya.</div>';
        setTimeout(() => box.remove(), 4000);
        chrome.runtime.sendMessage({ type: 'SCRAPE_DONE', payload: { items: [], inserted: 0, skipped: 0 } }).catch(() => {});
        return { ok: true, items: [], inserted: 0, skipped: 0 };
      }

      update(`💾 Menyimpan ${items.length} leads langsung ke CRM...`, items.length);
      const saveRes = await apiFetch('/api/wa-extension/scrape-save', 'POST', { items });

      if (saveRes.ok) {
        box.style.background = '#065f46';
        box.innerHTML =
          `<b>✅ Sukses Tersimpan!</b>` +
          `<div style="margin-top:4px;font-size:12px;">${saveRes.data?.message || `${items.length} leads masuk ke Penampungan Leads CRM.`}</div>`;
        setTimeout(() => box.remove(), 6000);
        chrome.runtime.sendMessage({
          type: 'SCRAPE_DONE',
          payload: { items, inserted: saveRes.data?.inserted ?? items.length, skipped: saveRes.data?.skipped ?? 0 },
        }).catch(() => {});
        return { ok: true, items, inserted: saveRes.data?.inserted, skipped: saveRes.data?.skipped };
      } else {
        box.style.background = '#991b1b';
        box.innerHTML = `<b>❌ Gagal Simpan ke CRM</b><div style="margin-top:4px;font-size:12px;">${saveRes.error || 'Error'}</div>`;
        setTimeout(() => box.remove(), 6000);
        return { ok: false, error: saveRes.error };
      }
    } finally {
      isScraping = false;
    }
  }

  // Inject subtle floating quick-launch button on TikTok Shop pages
  function ensureLauncherButton() {
    if (!uiEnabled) return;
    if (document.getElementById('coredesk-tt-launcher')) return;
    const btn = document.createElement('button');
    btn.id = 'coredesk-tt-launcher';
    btn.innerText = '🚀 Scrape Leads ke CRM';
    btn.style.cssText =
      'position:fixed;bottom:20px;left:20px;z-index:999999;background:#4f46e5;color:#fff;border:none;border-radius:999px;padding:10px 16px;font-family:system-ui,-apple-system,sans-serif;font-size:12px;font-weight:800;cursor:pointer;box-shadow:0 8px 20px rgba(79,70,229,0.4);';
    btn.onclick = () => {
      if (isScraping) return;
      const targetStr = prompt('Berapa banyak leads yang ingin diambil?', '50');
      if (!targetStr) return;
      const count = parseInt(targetStr, 10);
      if (!isNaN(count) && count > 0) {
        runScrape(count);
      }
    };
    document.body.appendChild(btn);
  }

  setInterval(() => {
    if (document.querySelector('[data-tid="m4b_cascader"], .arco-cascader, .rounded-4')) {
      ensureLauncherButton();
    }
  }, 2000);

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return false;

    if (msg.action === 'START_SCRAPE') {
      if (isScraping) {
        sendResponse({ ok: false, error: 'Scraping sedang berjalan.' });
        return false;
      }
      sendResponse({ ok: true, started: true });
      void runScrape(Number(msg.targetCount || 50), msg.manualCategory || '');
      return false;
    }

    if (msg.action === 'STOP_SCRAPE') {
      isStopped = true;
      sendResponse({ ok: true });
      return false;
    }

    if (msg.action === 'GET_SCRAPE_STATUS') {
      sendResponse({ ok: true, isScraping });
      return false;
    }

    return false;
  });
})();
