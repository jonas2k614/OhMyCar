/**
 * CarLog PWA — Milestone 2: 完整 IndexedDB (Dexie.js) CRUD、油耗結算、防呆與雙軌提醒
 */

(function () {
  'use strict';

  const DB = window.CarLogDB;
  const ExportSync = window.CarLogExport;

  // =========================================================================
  // 1. 常數對照表
  // =========================================================================
  const EXPENSE_META = {
    toll: { label: '過路費', icon: '🛣️' },
    wash: { label: '洗車', icon: '🧼' },
    other: { label: '其他', icon: '📦' }
  };

  const COMMON_MAINT_ITEMS = [
    '機油',
    '機油芯',
    '放油塞墊片',
    '輪胎對調',
    '空氣濾網',
    '冷氣濾網',
    '煞車油',
    '綜合皮帶',
    '變速箱油',
    '水箱精',
    '火星塞',
    '前輪來令片',
    '後輪來令片',
    '電瓶',
    '輪胎',
    '雨刷',
    '定保工資'
  ];

  const MAINT_PACKAGES = {
    small: ['機油', '機油芯', '放油塞墊片', '輪胎對調'],
    medium: ['機油', '機油芯', '放油塞墊片', '輪胎對調', '空氣濾網', '冷氣濾網'],
    large: ['機油', '機油芯', '放油塞墊片', '輪胎對調', '空氣濾網', '冷氣濾網', '煞車油', '綜合皮帶']
  };

  const MAX_MAINT_PHOTOS = 3;
  const PHOTO_MAX_EDGE = 1280;
  const PHOTO_JPEG_QUALITY = 0.72;

  // =========================================================================
  // 2. 應用狀態
  // =========================================================================
  let appState = {
    settings: {},
    fuelRecords: [],
    maintRecords: [],
    expenseRecords: [],
    reminders: [],
    evaluatedReminders: [],
    stats: {},
    unifiedRecords: []
  };

  let currentTab = 'dashboard';
  let filterType = 'all';
  let filterYear = 'all';
  let timelineSearchQuery = '';
  let searchDebounceTimer = null;
  let toastTimer = null;

  // Milestone 6: 報告頁日期區間狀態（預設近一年）
  let reportPreset = '1y';
  let reportStartDate = '';
  let reportEndDate = '';

  // Chart.js 實例追蹤（每次重繪前必須 destroy）
  let fuelChartInstance = null;
  let monthlyChartInstance = null;

  // Modal 編輯狀態
  let editingFuelUuid = null;
  let editingMaintUuid = null;
  let editingExpenseUuid = null;
  let editingReminderUuid = null;

  let isUnitPriceManual = false;
  let isMaintTotalManual = false;
  let isAiParsing = false;
  let isSyncing = false;
  let isRemindersExpanded = false;
  let autoSyncTimer = null;
  let currentMaintPhotos = []; // [{ uuid, dataUrl, name, width, height, sizeKB, driveFileId }]

  // =========================================================================
  // 3. DOM 參照
  // =========================================================================
  const navItems = document.querySelectorAll('.bottom-nav .nav-item');
  const tabViews = document.querySelectorAll('.tab-view');
  const filterChips = document.querySelectorAll('[data-filter-type]');
  const yearSelect = document.getElementById('timelineYearSelect');
  const timelineSearchInput = document.getElementById('timelineSearchInput');
  const timelineSearchClear = document.getElementById('timelineSearchClear');

  const rangePresetBtns = document.querySelectorAll('[data-range-preset]');
  const reportStartDateInput = document.getElementById('reportStartDate');
  const reportEndDateInput = document.getElementById('reportEndDate');
  const themePickerGroup = document.getElementById('themePickerGroup');
  const metaThemeColor = document.getElementById('metaThemeColor');

  const fabToggleBtn = document.getElementById('fabToggleBtn');
  const fabMenu = document.getElementById('fabMenu');
  const fabBackdrop = document.getElementById('fabBackdrop');

  const fuelModal = document.getElementById('fuelModal');
  const maintModal = document.getElementById('maintModal');
  const expenseModal = document.getElementById('expenseModal');
  const reminderModal = document.getElementById('reminderModal');

  const fuelForm = document.getElementById('fuelForm');
  const maintForm = document.getElementById('maintForm');
  const expenseForm = document.getElementById('expenseForm');
  const reminderForm = document.getElementById('reminderForm');
  const settingsForm = document.getElementById('settingsForm');
  const toastEl = document.getElementById('toast');

  // 加油欄位與防呆
  const fuelDateInput = document.getElementById('fuelDate');
  const fuelOdometerInput = document.getElementById('fuelOdometer');
  const fuelTotalCostInput = document.getElementById('fuelTotalCost');
  const fuelLitersInput = document.getElementById('fuelLiters');
  const fuelUnitPriceInput = document.getElementById('fuelUnitPrice');
  const fuelOdometerHint = document.getElementById('fuelOdometerHint');
  const fuelOdoWarnBox = document.getElementById('fuelOdoWarnBox');
  const fuelOdoWarnText = document.getElementById('fuelOdoWarnText');
  const fuelBackfillConfirm = document.getElementById('fuelBackfillConfirm');
  const deleteFuelBtn = document.getElementById('deleteFuelBtn');

  // 保養欄位與防呆
  const maintDateInput = document.getElementById('maintDate');
  const maintOdometerInput = document.getElementById('maintOdometer');
  const maintOdometerHint = document.getElementById('maintOdometerHint');
  const maintOdoWarnBox = document.getElementById('maintOdoWarnBox');
  const maintOdoWarnText = document.getElementById('maintOdoWarnText');
  const maintBackfillConfirm = document.getElementById('maintBackfillConfirm');
  const maintPackageSection = document.getElementById('maintPackageSection');
  const maintItemsList = document.getElementById('maintItemsList');
  const maintItemsSubtotal = document.getElementById('maintItemsSubtotal');
  const maintTotalCostInput = document.getElementById('maintTotalCost');
  const maintPhotoInput = document.getElementById('maintPhotoInput');
  const maintPhotoGrid = document.getElementById('maintPhotoGrid');
  const maintPhotoCount = document.getElementById('maintPhotoCount');
  const maintNoteInput = document.getElementById('maintNote');
  const maintResetBox = document.getElementById('maintResetBox');
  const maintResetAutoHint = document.getElementById('maintResetAutoHint');
  const deleteMaintBtn = document.getElementById('deleteMaintBtn');
  const maintAiReviewBanner = document.getElementById('maintAiReviewBanner');
  const aiParseReceiptBtn = document.getElementById('aiParseReceiptBtn');
  const aiParseBtnTitle = document.getElementById('aiParseBtnTitle');
  const aiParseBtnSub = document.getElementById('aiParseBtnSub');

  // 其他開銷、提醒刪除鈕與 CX-5 範本控制
  const deleteExpenseBtn = document.getElementById('deleteExpenseBtn');
  const deleteReminderBtn = document.getElementById('deleteReminderBtn');
  const cx5EngineSelect = document.getElementById('cx5EngineSelect');
  const cx5ConditionSelect = document.getElementById('cx5ConditionSelect');
  const applyCx5PresetBtn = document.getElementById('applyCx5PresetBtn');

  // =========================================================================
  // 4. 工具函式
  // =========================================================================
  const formatNum = (num) => Number(num).toLocaleString('zh-TW');

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatFuelLabel(fuelType) {
    return fuelType === '柴油' ? '超級柴油' : `${fuelType} 無鉛`;
  }

  function formatDateSlash(isoStr) {
    return isoStr ? String(isoStr).replace(/-/g, '/') : '';
  }

  const WEEKDAY_ZH = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

  function formatDateBadgeParts(isoStr) {
    if (!isoStr || !/^\d{4}-\d{2}-\d{2}/.test(isoStr)) {
      return { md: '--/--', weekday: '' };
    }
    const [y, m, d] = isoStr.slice(0, 10).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const md = `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
    const weekday = Number.isNaN(dt.getTime()) ? '' : WEEKDAY_ZH[dt.getDay()];
    return { md, weekday };
  }

  function toLocalISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function applyTheme(theme, { persist = false } = {}) {
    const normalized = theme === 'light' ? 'light' : 'dark';
    if (normalized === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', normalized === 'light' ? '#00898b' : '#0b0f17');
    }

    try {
      localStorage.setItem('carlog_theme', normalized);
    } catch (_) {}

    if (themePickerGroup) {
      themePickerGroup.querySelectorAll('[data-theme-choice]').forEach((btn) => {
        const active = btn.dataset.themeChoice === normalized;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-checked', String(active));
      });
    }

    if (persist) {
      DB.saveSettings({ theme: normalized }).catch(() => {});
    }

    if (currentTab === 'charts') {
      renderCharts();
    }
  }

  function applyReportPreset(preset, { shouldRender = false } = {}) {
    reportPreset = preset;
    const today = new Date();
    const todayISO = toLocalISO(today);

    if (preset === '3m') {
      const start = new Date(today.getFullYear(), today.getMonth() - 3, today.getDate());
      reportStartDate = toLocalISO(start);
      reportEndDate = todayISO;
    } else if (preset === 'ytd') {
      reportStartDate = `${today.getFullYear()}-01-01`;
      reportEndDate = todayISO;
    } else if (preset === '1y') {
      const start = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
      reportStartDate = toLocalISO(start);
      reportEndDate = todayISO;
    } else if (preset === 'all') {
      reportStartDate = '';
      reportEndDate = '';
    }

    if (reportStartDateInput) reportStartDateInput.value = reportStartDate;
    if (reportEndDateInput) reportEndDateInput.value = reportEndDate;
    rangePresetBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.rangePreset === preset);
    });

    if (shouldRender && currentTab === 'charts') {
      renderCharts();
    }
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2800);
  }

  function formatMaintItemsSummary(items) {
    if (Array.isArray(items)) {
      return items.map((item) => item.name).filter(Boolean).join('、') || '未命名工項';
    }
    return items || '未命名工項';
  }

  // 加油三欄連動：輸入總金額與公升數自動換算單價
  function autoCalculateUnitPrice() {
    if (isUnitPriceManual) return;
    const total = parseFloat(fuelTotalCostInput.value);
    const liters = parseFloat(fuelLitersInput.value);
    if (Number.isFinite(total) && total > 0 && Number.isFinite(liters) && liters > 0) {
      fuelUnitPriceInput.value = (total / liters).toFixed(2);
    } else {
      fuelUnitPriceInput.value = '';
    }
  }

  // 動態里程防呆檢查（共用）
  function checkOdometerWarning({ dateStr, odoVal, excludeUuid, warnBox, warnText, confirmCheckbox }) {
    const { maxOdometer, latestDate } = DB.getMaxOdometerInfo(
      appState.fuelRecords,
      appState.maintRecords,
      appState.expenseRecords,
      excludeUuid
    );

    const odoNum = Number(odoVal);
    const isLowerThanMax = maxOdometer > 0 && Number.isFinite(odoNum) && odoNum > 0 && odoNum < maxOdometer;
    const isNotEarlierThanLatest = !latestDate || !dateStr || dateStr >= latestDate;

    if (isLowerThanMax && isNotEarlierThanLatest) {
      warnText.textContent = `⚠️ 輸入里程（${formatNum(odoNum)} km）低於目前最高里程（${formatNum(maxOdometer)} km）`;
      warnBox.hidden = false;
      return true;
    }

    warnBox.hidden = true;
    confirmCheckbox.checked = false;
    return false;
  }

  function updateOdometerHint(hintEl, excludeUuid = null) {
    const { maxOdometer } = DB.getMaxOdometerInfo(
      appState.fuelRecords,
      appState.maintRecords,
      appState.expenseRecords,
      excludeUuid
    );
    hintEl.innerHTML =
      maxOdometer > 0
        ? `上次最高里程：<strong class="tabular-nums">${formatNum(maxOdometer)} km</strong>`
        : `上次最高里程：<strong>尚無里程紀錄</strong>`;
  }

  // =========================================================================
  // 5. 保養動態工項列表、彈性計價與 Canvas 照片壓縮
  // =========================================================================
  function createWorkItemRow(item = { name: '機油', price: null }) {
    const isCommon = COMMON_MAINT_ITEMS.includes(item.name);
    const selectedVal = isCommon ? item.name : '__custom__';
    const customName = isCommon ? '' : item.name || '';
    const priceVal = item.price !== null && item.price !== undefined && item.price !== '' ? item.price : '';

    const row = document.createElement('div');
    row.className = 'work-item-row';

    const optionsHtml = COMMON_MAINT_ITEMS.map(
      (opt) => `<option value="${opt}" ${selectedVal === opt ? 'selected' : ''}>${opt}</option>`
    ).join('');

    row.innerHTML = `
      <div class="work-item-name-col">
        <select class="input work-item-select" aria-label="施工項目">
          ${optionsHtml}
          <option value="__custom__" ${selectedVal === '__custom__' ? 'selected' : ''}>其他（自訂）</option>
        </select>
        <input type="text" class="input work-item-custom" placeholder="輸入自訂工項名稱" value="${escapeHtml(customName)}" ${selectedVal === '__custom__' ? '' : 'hidden'} />
      </div>
      <input type="number" inputmode="decimal" step="1" min="0" class="input work-item-price tabular-nums" placeholder="單價 $" value="${priceVal}" aria-label="工項單價" />
      <button type="button" class="work-item-del" aria-label="刪除此工項">✕</button>
    `;

    const selectEl = row.querySelector('.work-item-select');
    const customEl = row.querySelector('.work-item-custom');
    const priceEl = row.querySelector('.work-item-price');
    const delEl = row.querySelector('.work-item-del');

    selectEl.addEventListener('change', () => {
      const isCustom = selectEl.value === '__custom__';
      customEl.hidden = !isCustom;
      if (isCustom) customEl.focus();
      if (!editingMaintUuid) syncAutoCheckedReminders();
    });

    customEl.addEventListener('input', () => {
      if (!editingMaintUuid) syncAutoCheckedReminders();
    });

    priceEl.addEventListener('input', syncMaintTotalFromItems);

    delEl.addEventListener('click', () => {
      row.remove();
      if (maintItemsList.children.length === 0) {
        maintItemsList.appendChild(createWorkItemRow({ name: '機油', price: null }));
      }
      syncMaintTotalFromItems();
      if (!editingMaintUuid) syncAutoCheckedReminders();
    });

    return row;
  }

  function setMaintWorkItems(items) {
    maintItemsList.innerHTML = '';
    const list = items && items.length > 0 ? items : [{ name: '機油', price: null }];
    list.forEach((item) => {
      maintItemsList.appendChild(createWorkItemRow(item));
    });
    syncMaintTotalFromItems();
  }

  function collectMaintWorkItems() {
    const rows = maintItemsList.querySelectorAll('.work-item-row');
    const items = [];
    rows.forEach((row) => {
      const selectVal = row.querySelector('.work-item-select').value;
      const customVal = row.querySelector('.work-item-custom').value.trim();
      const name = selectVal === '__custom__' ? customVal : selectVal;
      const priceRaw = row.querySelector('.work-item-price').value.trim();
      const price = priceRaw !== '' && Number.isFinite(Number(priceRaw)) ? Number(priceRaw) : null;
      if (name) {
        items.push({ name, price });
      }
    });
    return items;
  }

  function getReminderMatchKeywords(rem) {
    if (!rem) return [];
    if (Array.isArray(rem.linkedItems) && rem.linkedItems.length > 0) {
      return rem.linkedItems.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean);
    }
    const cleanTitle = String(rem.title || '')
      .replace(/（[^）]*）|\([^)]*\)/g, '')
      .replace(/^(更換|檢查|定期|保養)/g, '')
      .trim()
      .toLowerCase();
    return cleanTitle ? [cleanTitle] : [];
  }

  function updateMaintResetAutoHint(autoCount) {
    if (!maintResetAutoHint) return;
    maintResetAutoHint.textContent = autoCount > 0 ? `已依工項自動勾選 ${autoCount} 項` : '';
  }

  function syncAutoCheckedReminders({ resetTouched = false } = {}) {
    const typeVal = maintForm.querySelector('input[name="maintType"]:checked')?.value || 'periodic';
    const checkboxes = maintForm.querySelectorAll('input[name="resetReminders"]');

    if (typeVal !== 'periodic') {
      updateMaintResetAutoHint(0);
      return;
    }

    const itemNames = collectMaintWorkItems()
      .map((it) => String(it.name || '').trim().toLowerCase())
      .filter(Boolean);

    const reminderByUuid = new Map(appState.reminders.map((r) => [r.uuid, r]));
    let autoCount = 0;

    checkboxes.forEach((cb) => {
      if (resetTouched) {
        delete cb.dataset.userTouched;
      }
      if (cb.dataset.userTouched === 'true') return;

      const rem = reminderByUuid.get(cb.value);
      const keywords = getReminderMatchKeywords(rem);
      const matched =
        keywords.length > 0 &&
        itemNames.some((itemName) =>
          keywords.some((kw) => kw && (itemName.includes(kw) || kw.includes(itemName)))
        );

      cb.checked = matched;
      if (matched) autoCount += 1;
    });

    updateMaintResetAutoHint(autoCount);
  }

  function syncMaintTotalFromItems() {
    const priceInputs = maintItemsList.querySelectorAll('.work-item-price');
    let sum = 0;
    let hasAnyPrice = false;

    priceInputs.forEach((input) => {
      const raw = input.value.trim();
      if (raw !== '') {
        const val = parseFloat(raw);
        if (Number.isFinite(val) && val >= 0) {
          sum += val;
          hasAnyPrice = true;
        }
      }
    });

    if (hasAnyPrice) {
      maintItemsSubtotal.textContent = `工項小計 $${formatNum(sum)}`;
      if (!isMaintTotalManual) {
        maintTotalCostInput.value = sum;
      }
    } else {
      maintItemsSubtotal.textContent = '';
    }
  }

  function compressImageWithCanvas(file, maxEdge = PHOTO_MAX_EDGE, quality = PHOTO_JPEG_QUALITY) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();

      img.onload = () => {
        try {
          let { width, height } = img;
          const longest = Math.max(width, height);
          if (longest > maxEdge) {
            const scale = maxEdge / longest;
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const base64Length = dataUrl.length - (dataUrl.indexOf(',') + 1);
          const sizeKB = Math.max(1, Math.round((base64Length * 3) / 4 / 1024));
          const photoUuid = DB.generateUUID();

          URL.revokeObjectURL(objectUrl);
          resolve({
            uuid: photoUuid,
            dataUrl,
            name: (file.name || `${photoUuid}.jpg`).replace(/\.[^.]+$/, '') + '.jpg',
            width,
            height,
            sizeKB,
            driveFileId: null
          });
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('無法讀取圖片檔案'));
      };

      img.src = objectUrl;
    });
  }

  function renderMaintPhotos() {
    maintPhotoCount.textContent = `${currentMaintPhotos.length} / ${MAX_MAINT_PHOTOS} 張`;
    maintPhotoGrid.innerHTML = '';

    currentMaintPhotos.forEach((photo) => {
      const card = document.createElement('div');
      card.className = 'photo-thumb-card';
      const metaText = photo.width && photo.height ? `${photo.width}×${photo.height} · ${photo.sizeKB}KB` : `${photo.sizeKB || 0}KB`;
      card.innerHTML = `
        <img class="photo-thumb-img" src="${photo.dataUrl}" alt="${escapeHtml(photo.name || '工單縮圖')}" />
        <span class="photo-thumb-meta tabular-nums">${metaText}</span>
        <button type="button" class="photo-thumb-del" data-photo-uuid="${photo.uuid}" aria-label="移除照片">✕</button>
      `;
      maintPhotoGrid.appendChild(card);
    });

    if (currentMaintPhotos.length < MAX_MAINT_PHOTOS) {
      const addTile = document.createElement('button');
      addTile.type = 'button';
      addTile.className = 'photo-add-tile';
      addTile.innerHTML = `<span>📷</span><span>新增照片</span>`;
      addTile.addEventListener('click', () => maintPhotoInput.click());
      maintPhotoGrid.appendChild(addTile);
    }

    updateAiParseButtonState();
  }

  // =========================================================================
  // 5.5 Milestone 5：AI 工單辨識按鈕狀態與自動填表（嚴禁自動存檔）
  // =========================================================================
  function getAiParseBlockReason() {
    if (currentMaintPhotos.length === 0) {
      return '請先上傳工單或檢查表照片';
    }
    if (!navigator.onLine) {
      return '離線模式無法使用 AI 辨識';
    }
    const s = appState.settings || {};
    if (!s.gasUrl || !s.gasToken) {
      return '請先至設定完成 GAS 連線';
    }
    return null;
  }

  function updateAiParseButtonState() {
    if (!aiParseReceiptBtn) return;

    if (isAiParsing) {
      aiParseReceiptBtn.disabled = true;
      aiParseReceiptBtn.setAttribute('aria-disabled', 'true');
      aiParseReceiptBtn.classList.add('is-loading');
      aiParseBtnTitle.textContent = '⏳ AI 辨識中...';
      aiParseBtnSub.textContent = '正在判讀工單，請稍候';
      return;
    }

    aiParseReceiptBtn.disabled = false;
    aiParseReceiptBtn.classList.remove('is-loading');

    const blockReason = getAiParseBlockReason();
    if (blockReason) {
      aiParseReceiptBtn.setAttribute('aria-disabled', 'true');
      aiParseBtnTitle.textContent = '✨ AI 辨識工單';
      aiParseBtnSub.textContent = blockReason;
    } else {
      aiParseReceiptBtn.setAttribute('aria-disabled', 'false');
      aiParseBtnTitle.textContent = '✨ AI 辨識工單';
      aiParseBtnSub.textContent = `辨識 ${currentMaintPhotos.length} 張照片並填表`;
    }
  }

  function applyAiReceiptData(data) {
    if (!data || typeof data !== 'object') return;

    // 1. 日期（驗證 YYYY-MM-DD 才覆蓋）
    if (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date.trim())) {
      maintDateInput.value = data.date.trim();
    }

    // 2. 進廠里程（正數才填入，並即時觸發里程防呆檢查）
    const parsedOdo = Number(data.odometer);
    if (data.odometer !== null && data.odometer !== undefined && Number.isFinite(parsedOdo) && parsedOdo > 0) {
      maintOdometerInput.value = Math.round(parsedOdo);
      checkOdometerWarning({
        dateStr: maintDateInput.value,
        odoVal: maintOdometerInput.value,
        excludeUuid: editingMaintUuid,
        warnBox: maintOdoWarnBox,
        warnText: maintOdoWarnText,
        confirmCheckbox: maintBackfillConfirm
      });
    }

    // 3. 服務廠（有值才填入）
    if (typeof data.shop === 'string' && data.shop.trim()) {
      document.getElementById('maintShop').value = data.shop.trim();
    }

    // 4. 保養/維修類型（同步切換提醒重設區塊）
    if (data.type === 'periodic' || data.type === 'repair') {
      const isRepair = data.type === 'repair';
      const radio = maintForm.querySelector(`input[name="maintType"][value="${data.type}"]`);
      if (radio) radio.checked = true;
      maintResetBox.hidden = isRepair;
      if (!editingMaintUuid) {
        document.getElementById('maintModalTitle').textContent = isRepair ? '🛠️ 記故障維修' : '🔧 記定期保養';
      }
      if (isRepair && document.getElementById('maintCategory').value === '定期保養') {
        document.getElementById('maintCategory').value = '其他';
      } else if (!isRepair) {
        document.getElementById('maintCategory').value = '定期保養';
      }
    }

    // 5. 動態工項列（匹配下拉選項或自動切換自訂項目）
    const normalizedItems = Array.isArray(data.items)
      ? data.items
          .filter((it) => it && typeof it.name === 'string' && it.name.trim())
          .map((it) => ({
            name: it.name.trim(),
            price:
              it.price !== null && it.price !== undefined && it.price !== '' && Number.isFinite(Number(it.price))
                ? Number(it.price)
                : null
          }))
      : [];

    isMaintTotalManual = false;
    if (normalizedItems.length > 0) {
      maintPackageSection.querySelectorAll('.package-btn').forEach((b) => b.classList.remove('is-selected'));
      setMaintWorkItems(normalizedItems);
      syncAutoCheckedReminders({ resetTouched: true });
    }

    // 6. 實付總金額（優先採用 AI 辨識的實付總額以保留折扣，維持工項小計顯示）
    const parsedTotal = Number(data.totalCost);
    if (data.totalCost !== null && data.totalCost !== undefined && data.totalCost !== '' && Number.isFinite(parsedTotal) && parsedTotal >= 0) {
      maintTotalCostInput.value = parsedTotal;
      isMaintTotalManual = true;
    }

    // 7. 備註（原備註已有文字則換行附加，不洗掉原內容）
    if (typeof data.note === 'string' && data.note.trim()) {
      const incoming = data.note.trim();
      const existing = maintNoteInput.value.trim();
      if (!existing) {
        maintNoteInput.value = incoming;
      } else if (!existing.includes(incoming)) {
        maintNoteInput.value = `${existing}\n${incoming}`;
      }
    }

    // 8. 顯示核對提示條並捲動回頂部供目視確認（嚴禁自動存檔）
    if (maintAiReviewBanner) {
      maintAiReviewBanner.hidden = false;
    }
    const sheet = maintModal.querySelector('.modal-sheet');
    if (sheet) {
      sheet.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  // =========================================================================
  // 6. 分頁切換
  // =========================================================================
  function switchTab(tabName) {
    currentTab = tabName;
    tabViews.forEach((view) => {
      view.classList.toggle('is-active', view.dataset.tab === tabName);
    });

    navItems.forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    closeFabMenu();
    window.scrollTo({ top: 0, behavior: 'instant' });

    if (tabName === 'charts') {
      requestAnimationFrame(() => renderCharts());
    }
  }

  // =========================================================================
  // 7. 畫面渲染（全面讀取 IndexedDB）
  // =========================================================================
  function renderHeaderAndSettings() {
    const s = appState.settings;
    const fuelText = formatFuelLabel(s.defaultFuelType || '95');

    document.getElementById('headerVehicleName').textContent = s.vehicleName || '我的愛車';
    document.getElementById('headerVehiclePlate').textContent = s.plate ? `${s.plate} · ${fuelText}` : fuelText;

    // Header 資料庫與同步狀態
    const syncPill = document.getElementById('headerSyncStatus');
    const syncText = document.getElementById('headerSyncText');
    const hasCloudConfig = Boolean(s.gasUrl && s.gasToken);

    if (isSyncing) {
      syncPill.dataset.syncState = 'syncing';
      syncText.textContent = '🔄 同步中...';
    } else if (!hasCloudConfig) {
      syncPill.dataset.syncState = 'idle';
      syncText.textContent = '☁️ 未設定同步';
    } else if (!navigator.onLine) {
      syncPill.dataset.syncState = 'offline';
      syncText.textContent = s.pendingSync ? '📴 離線（待同步）' : '📴 離線就緒';
    } else if (s.pendingSync) {
      syncPill.dataset.syncState = 'pending';
      syncText.textContent = '☁️ 待同步';
    } else {
      syncPill.dataset.syncState = 'synced';
      syncText.textContent = '☁️ 已同步';
    }

    // 同步設定表單值
    document.getElementById('settingVehicleName').value = s.vehicleName || '';
    document.getElementById('settingPlate').value = s.plate || '';
    document.getElementById('settingDefaultFuel').value = s.defaultFuelType || '95';
    const tankInput = document.getElementById('settingTankCapacity');
    if (tankInput) tankInput.value = s.tankCapacity || '';
    document.getElementById('settingGasUrl').value = s.gasUrl || '';
    document.getElementById('settingGasToken').value = s.gasToken || '';
    if (cx5EngineSelect) cx5EngineSelect.value = s.cx5Engine === 'turbo' ? 'turbo' : 'na';
    if (cx5ConditionSelect) cx5ConditionSelect.value = s.cx5Condition === 'severe' ? 'severe' : 'normal';

    let syncTimeDisplay = '尚未同步';
    if (s.lastBackupAt) {
      const dt = new Date(s.lastBackupAt);
      syncTimeDisplay = Number.isNaN(dt.getTime()) ? s.lastBackupAt : dt.toLocaleString('zh-TW');
    }
    document.getElementById('lastSyncText').textContent = syncTimeDisplay;
    applyTheme(s.theme || 'dark', { persist: false });
  }

  // =========================================================================
  // 7.2 Milestone 4：多裝置雙向同步排程與狀態控制
  // =========================================================================
  async function runCloudSync({ silent = false } = {}) {
    if (isSyncing) return;

    const s = appState.settings || {};
    if (!s.gasUrl || !s.gasToken) {
      if (!silent) {
        showToast('請先於「設定」填寫 GAS Web App URL 與存取密鑰');
      }
      return;
    }

    if (!navigator.onLine) {
      if (!silent) {
        showToast('目前處於離線狀態，待恢復網路後將自動同步');
      }
      return;
    }

    isSyncing = true;
    const syncNowBtn = document.getElementById('syncNowBtn');
    if (syncNowBtn) {
      syncNowBtn.disabled = true;
      syncNowBtn.textContent = '⏳ 正在雙向同步...';
    }
    renderHeaderAndSettings();

    try {
      const res = await ExportSync.syncWithCloud({ silent });
      if (res.ok) {
        await refreshApp();
        if (!silent) {
          const photoMsg = res.uploadedPhotos > 0 ? `（含上傳 ${res.uploadedPhotos} 張照片）` : '';
          showToast(`☁️ 雙向同步完成${photoMsg}`);
        }
      } else if (!silent && !res.skipped) {
        showToast(res.error || '雙向同步失敗，請稍後再試');
      }
    } catch (err) {
      console.error('雙向同步發生未預期錯誤：', err);
      if (!silent) {
        showToast('雙向同步失敗，請稍後再試');
      }
    } finally {
      isSyncing = false;
      if (syncNowBtn) {
        syncNowBtn.disabled = false;
        syncNowBtn.textContent = '🔄 立即雙向同步';
      }
      renderHeaderAndSettings();
    }
  }

  function scheduleAutoSync() {
    clearTimeout(autoSyncTimer);
    const s = appState.settings || {};
    if (!navigator.onLine || !s.gasUrl || !s.gasToken) return;
    autoSyncTimer = setTimeout(() => {
      runCloudSync({ silent: true });
    }, 2500);
  }

  function renderRecordCard(record) {
    const { md, weekday } = formatDateBadgeParts(record.date);
    const dateColHtml = `
      <div class="record-date-col" aria-label="${escapeHtml(record.date || '')}">
        <div class="record-date-badge tabular-nums">
          <span class="record-date-md">${md}</span>
          ${weekday ? `<span class="record-date-week">${weekday}</span>` : ''}
        </div>
      </div>
    `;

    if (record.kind === 'fuel') {
      let effTag = `<span class="tag">油耗 --</span>`;
      if (record.efficiencyStatus === 'settled' && record.fuelEfficiency !== null) {
        effTag = `<span class="tag tag--efficiency tabular-nums">${record.fuelEfficiency.toFixed(2)} km/L</span>`;
      } else if (record.efficiencyStatus === 'pending') {
        effTag = `<span class="tag">待加滿結算</span>`;
      }

      return `
        <div class="timeline-row">
          ${dateColHtml}
          <button type="button" class="record-card" data-record-kind="fuel" data-record-uuid="${record.uuid}">
            <div class="record-icon record-icon--fuel" aria-hidden="true">⛽</div>
            <div class="record-body">
              <div class="record-row-top">
                <span class="record-title">${escapeHtml(formatFuelLabel(record.fuelType))} · ${Number(record.liters).toFixed(3)} L</span>
                <span class="record-cost tabular-nums">NT$ ${formatNum(record.totalCost)}</span>
              </div>
              <div class="record-meta tabular-nums">
                <span>${formatNum(record.odometer)} km</span>
                <span>$${Number(record.unitPrice).toFixed(2)}/L</span>
              </div>
              <div class="record-tags">
                ${effTag}
                ${record.isFullTank ? '<span class="tag">加滿</span>' : '<span class="tag">未加滿</span>'}
              </div>
            </div>
          </button>
        </div>
      `;
    }

    if (record.kind === 'maintenance') {
      const typeLabel = record.type === 'periodic' ? '定期保養' : '故障維修';
      const typeBadge =
        record.type === 'periodic'
          ? '<span class="tag tag--periodic">定期保養</span>'
          : '<span class="tag tag--repair">故障維修</span>';
      const categoryTag =
        record.category && record.category !== typeLabel
          ? `<span class="tag">${escapeHtml(record.category)}</span>`
          : '';
      const icon = record.type === 'periodic' ? '🔧' : '🛠️';
      const itemsText = escapeHtml(formatMaintItemsSummary(record.items));
      const photoTag =
        record.photos && record.photos.length > 0
          ? `<span class="tag">📷 ${record.photos.length} 張</span>`
          : '';

      return `
        <div class="timeline-row">
          ${dateColHtml}
          <button type="button" class="record-card" data-record-kind="maintenance" data-record-uuid="${record.uuid}">
            <div class="record-icon record-icon--maint" aria-hidden="true">${icon}</div>
            <div class="record-body">
              <div class="record-row-top">
                <span class="record-title">${itemsText}</span>
                <span class="record-cost tabular-nums">NT$ ${formatNum(record.totalCost)}</span>
              </div>
              <div class="record-meta tabular-nums">
                <span>${formatNum(record.odometer)} km</span>
                ${record.shop ? `<span>${escapeHtml(record.shop)}</span>` : ''}
              </div>
              <div class="record-tags">
                ${typeBadge}
                ${categoryTag}
                ${photoTag}
              </div>
            </div>
          </button>
        </div>
      `;
    }

    const meta = EXPENSE_META[record.category] || EXPENSE_META.other;
    return `
      <div class="timeline-row">
        ${dateColHtml}
        <button type="button" class="record-card" data-record-kind="expense" data-record-uuid="${record.uuid}">
          <div class="record-icon record-icon--expense" aria-hidden="true">${meta.icon}</div>
          <div class="record-body">
            <div class="record-row-top">
              <span class="record-title">${escapeHtml(record.note || meta.label)}</span>
              <span class="record-cost tabular-nums">NT$ ${formatNum(record.totalCost)}</span>
            </div>
            <div class="record-meta tabular-nums">
              ${record.odometer ? `<span>${formatNum(record.odometer)} km</span>` : '<span>未填里程</span>'}
            </div>
            <div class="record-tags">
              <span class="tag tag--expense">${meta.label}</span>
            </div>
          </div>
        </button>
      </div>
    `;
  }

  function renderDashboard() {
    const st = appState.stats;

    document.getElementById('kpiOdometer').innerHTML = `${formatNum(st.currentOdometer || 0)} <span class="kpi-unit">km</span>`;
    document.getElementById('kpiLastDate').textContent = st.lastRecordDate || '尚無紀錄';

    document.getElementById('kpiAvgFuel').innerHTML =
      st.recent5AvgFuel !== null && st.recent5AvgFuel !== undefined
        ? `${st.recent5AvgFuel.toFixed(2)} <span class="kpi-unit">km/L</span>`
        : `-- <span class="kpi-unit">km/L</span>`;

    document.getElementById('kpiCostPerKm').textContent =
      st.costPerKm !== null && st.costPerKm !== undefined
        ? `每公里約 NT$ ${st.costPerKm.toFixed(2)}`
        : '每公里成本 --';

    document.getElementById('kpiYearLabel').textContent = `${st.currentYear} 年度累計開銷`;
    document.getElementById('kpiYearTotal').textContent = `NT$ ${formatNum(st.yearTotalCost || 0)}`;
    document.getElementById('kpiYearFuel').textContent = `油資 $${formatNum(st.yearFuelCost || 0)}`;
    document.getElementById('kpiYearMaint').textContent = `保養 $${formatNum(st.yearMaintCost || 0)}`;
    document.getElementById('kpiYearExpense').textContent = `其他 $${formatNum(st.yearExpenseCost || 0)}`;

    // 保養雙軌進度條（依緊急度排序，長清單自動收合）
    const reminderContainer = document.getElementById('dashboardReminders');
    const allEvaluated = appState.evaluatedReminders;
    if (allEvaluated.length === 0) {
      reminderContainer.innerHTML = `<div class="empty-state">尚未啟用任何保養提醒，可至「設定」新增規則</div>`;
    } else {
      const urgentCount = allEvaluated.filter((r) => r.overallState !== 'ok').length;
      const defaultVisibleCount = Math.max(3, urgentCount);
      const hasCollapsed = allEvaluated.length > defaultVisibleCount;
      const visibleReminders =
        hasCollapsed && !isRemindersExpanded ? allEvaluated.slice(0, defaultVisibleCount) : allEvaluated;
      const hiddenCount = allEvaluated.length - defaultVisibleCount;

      const cardsHtml = visibleReminders
        .map((rem) => {
          const tracks = [];
          const cyclePrefix = rem.isFirstCycle ? '首次' : '';
          const actionBadge =
            rem.actionType === 'inspect'
              ? '<span class="action-pill action-pill--inspect">🔍 檢查</span>'
              : '<span class="action-pill action-pill--replace">🔧 更換</span>';

          if (rem.hasKm) {
            const kmText =
              rem.remainingKm <= 0
                ? `逾期 ${formatNum(Math.abs(rem.remainingKm))} km`
                : `剩餘 ${formatNum(rem.remainingKm)} km`;
            tracks.push(`
              <div class="track-row">
                <div class="track-meta tabular-nums">
                  <span>${cyclePrefix}里程週期（每 ${formatNum(rem.effectiveIntervalKm)} km）</span>
                  <strong>${kmText}</strong>
                </div>
                <div class="track-bar">
                  <div class="track-fill track-fill--${rem.kmState}" style="width: ${Math.max(4, rem.kmPercent)}%"></div>
                </div>
              </div>
            `);
          }

          if (rem.hasDays) {
            const dayText =
              rem.remainingDays <= 0
                ? `逾期 ${Math.abs(rem.remainingDays)} 天`
                : `剩餘 ${rem.remainingDays} 天`;
            tracks.push(`
              <div class="track-row">
                <div class="track-meta tabular-nums">
                  <span>${cyclePrefix}時間週期（每 ${formatNum(rem.effectiveIntervalDays)} 天）</span>
                  <strong>${dayText}</strong>
                </div>
                <div class="track-bar">
                  <div class="track-fill track-fill--${rem.daysState}" style="width: ${Math.max(4, rem.daysPercent)}%"></div>
                </div>
              </div>
            `);
          }

          if (tracks.length === 0) {
            tracks.push(`<div class="muted-text">未設定里程或天數週期</div>`);
          }

          const noteHtml = rem.note
            ? `<p class="reminder-note">${escapeHtml(rem.note)}</p>`
            : '';

          return `
            <article class="reminder-card reminder-card--${rem.overallState}">
              <div class="reminder-top">
                <div class="reminder-title-group">
                  <span class="reminder-name">${escapeHtml(rem.title)}</span>
                  ${actionBadge}
                </div>
                <span class="status-badge status-badge--${rem.overallState}">${rem.statusLabel}</span>
              </div>
              <div class="dual-tracks">
                ${tracks.join('')}
              </div>
              ${noteHtml}
            </article>
          `;
        })
        .join('');

      const toggleBtnHtml = hasCollapsed
        ? `<button type="button" class="reminder-expand-btn" id="toggleRemindersExpandBtn">${
            isRemindersExpanded
              ? `收合保養進度 ▲`
              : `展開其餘 ${hiddenCount} 項保養進度（共 ${allEvaluated.length} 項）▼`
          }</button>`
        : '';

      reminderContainer.innerHTML = cardsHtml + toggleBtnHtml;
    }

    // 最近 3 筆紀錄
    const recentContainer = document.getElementById('dashboardRecentList');
    if (appState.unifiedRecords.length === 0) {
      recentContainer.innerHTML = `<div class="empty-state">尚未有任何開銷或保養紀錄<br />點擊右下角「＋」開始記第一筆帳！</div>`;
    } else {
      recentContainer.innerHTML = appState.unifiedRecords.slice(0, 3).map(renderRecordCard).join('');
    }
  }

  function renderTimelineYears() {
    const years = Array.from(
      new Set(
        appState.unifiedRecords
          .map((r) => (r.date || '').slice(0, 4))
          .filter((y) => /^\d{4}$/.test(y))
      )
    ).sort((a, b) => b.localeCompare(a));

    if (filterYear !== 'all' && !years.includes(filterYear)) {
      filterYear = 'all';
    }

    yearSelect.innerHTML =
      `<option value="all">全部年份</option>` +
      years.map((y) => `<option value="${y}">${y} 年</option>`).join('');
    yearSelect.value = filterYear;
  }

  function formatMonthTitle(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return '未分類月份';
    const [y, m] = ym.split('-');
    return `${y} 年 ${Number(m)} 月`;
  }

  function renderTimeline() {
    renderTimelineYears();

    const q = timelineSearchQuery.trim();
    const filtered = appState.unifiedRecords.filter((rec) => {
      const matchType = filterType === 'all' || rec.kind === filterType;
      const matchYear = filterYear === 'all' || (rec.date || '').startsWith(filterYear);
      const matchQuery = DB.matchesTimelineSearch(rec, q);
      return matchType && matchYear && matchQuery;
    });

    const summaryEl = document.getElementById('timelineSummary');
    summaryEl.textContent = q
      ? `搜尋「${q}」共 ${filtered.length} 筆紀錄`
      : `共 ${filtered.length} 筆紀錄`;

    const listEl = document.getElementById('timelineRecordList');

    if (appState.unifiedRecords.length === 0) {
      listEl.innerHTML = `<div class="empty-state">目前尚無任何紀錄<br />點擊右下角「＋」新增第一筆加油、保養或日常開銷</div>`;
      return;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = q
        ? `<div class="empty-state">找不到符合「${escapeHtml(q)}」的紀錄</div>`
        : `<div class="empty-state">此篩選條件下尚無紀錄</div>`;
      return;
    }

    const isFiltered = filterType !== 'all' || q.length > 0;
    const monthGroups = DB.computeMonthlySummaries(
      filtered,
      appState.unifiedRecords,
      appState.fuelRecords,
      appState.stats.fuelCalc,
      { isFiltered }
    );

    listEl.innerHTML = monthGroups
      .map((grp) => {
        const splitPills = [];
        if (grp.fuelCost > 0) {
          splitPills.push(`<span class="pill-mini pill-mini--fuel">油資 $${formatNum(grp.fuelCost)}</span>`);
        }
        if (grp.maintCost > 0) {
          splitPills.push(`<span class="pill-mini pill-mini--maint">保養 $${formatNum(grp.maintCost)}</span>`);
        }
        if (grp.expenseCost > 0) {
          splitPills.push(`<span class="pill-mini pill-mini--expense">其他 $${formatNum(grp.expenseCost)}</span>`);
        }

        const distText = grp.monthDistance !== null ? `${formatNum(grp.monthDistance)} km` : '--';
        const effText = grp.avgFuelEff !== null ? `${grp.avgFuelEff.toFixed(2)} km/L` : '--';
        const cpkText = grp.costPerKm !== null ? `$${grp.costPerKm.toFixed(2)}/km` : '--';
        const countLabel = grp.isFiltered ? `篩選小計 · ${grp.count} 筆` : `${grp.count} 筆`;

        return `
          <div class="month-group">
            <article class="month-summary-card">
              <div class="month-summary-top">
                <h3 class="month-summary-title">${formatMonthTitle(grp.ym)}</h3>
                <span class="month-summary-count tabular-nums">${countLabel}</span>
              </div>
              <div class="month-summary-cost-row">
                <span class="month-summary-total tabular-nums">NT$ ${formatNum(grp.totalCost)}</span>
                <div class="kpi-split tabular-nums">${splitPills.join('')}</div>
              </div>
              <div class="month-summary-metrics tabular-nums">
                <div class="month-metric">
                  <span>當月行駛里程</span>
                  <strong>${distText}</strong>
                </div>
                <div class="month-metric">
                  <span>當月平均油耗</span>
                  <strong>${effText}</strong>
                </div>
                <div class="month-metric">
                  <span>當月每公里成本</span>
                  <strong>${cpkText}</strong>
                </div>
              </div>
            </article>
            <div class="month-stream">
              ${grp.records.map(renderRecordCard).join('')}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderSettingsRules() {
    const rulesEl = document.getElementById('settingsReminderRules');

    if (appState.reminders.length === 0) {
      rulesEl.innerHTML = `<div class="empty-state">尚未建立任何提醒規則，點擊右上角「+ 新增規則」或上方套用 CX-5 範本</div>`;
    } else {
      rulesEl.innerHTML = appState.reminders
        .map((rem) => {
          const isInspect = rem.actionType === 'inspect';
          const actionPill = isInspect
            ? '<span class="action-pill action-pill--inspect">🔍 檢查</span>'
            : '<span class="action-pill action-pill--replace">🔧 更換</span>';
          const kmPart = rem.intervalKm > 0 ? `每 ${formatNum(rem.intervalKm)} km` : '不限里程';
          const dayPart = rem.intervalDays > 0 ? `每 ${formatNum(rem.intervalDays)} 天` : '不限天數';
          const firstPart =
            (rem.firstIntervalKm || 0) > 0 || (rem.firstIntervalDays || 0) > 0
              ? ` · 首次 ${rem.firstIntervalKm > 0 ? `${formatNum(rem.firstIntervalKm)} km` : ''}${rem.firstIntervalKm > 0 && rem.firstIntervalDays > 0 ? ' / ' : ''}${rem.firstIntervalDays > 0 ? `${formatNum(rem.firstIntervalDays)} 天` : ''}`
              : '';
          const noteHtml = rem.note ? `<div class="rule-note">${escapeHtml(rem.note)}</div>` : '';
          const badge = rem.isActive
            ? '<span class="status-badge status-badge--ok">啟用中</span>'
            : '<span class="status-badge status-badge--inactive">已停用</span>';

          return `
            <button type="button" class="rule-item" data-reminder-uuid="${rem.uuid}">
              <div class="rule-body">
                <div class="rule-title-row">
                  <span class="rule-title">${escapeHtml(rem.title)}</span>
                  ${actionPill}
                </div>
                <div class="rule-sub tabular-nums">${kmPart} / ${dayPart}${firstPart} · 上次 ${formatNum(rem.lastDoneOdometer)} km (${rem.lastDoneDate})</div>
                ${noteHtml}
              </div>
              ${badge}
            </button>
          `;
        })
        .join('');
    }

    // 保養 Modal 內的「同步重設提醒」核取方塊（僅顯示啟用中規則）
    const activeReminders = appState.reminders.filter((r) => r.isActive);
    const checkboxEl = document.getElementById('maintReminderCheckboxes');
    if (activeReminders.length === 0) {
      checkboxEl.innerHTML = `<div class="muted-text">目前沒有啟用中的保養提醒規則</div>`;
    } else {
      checkboxEl.innerHTML = activeReminders
        .map((rem) => {
          const icon = rem.actionType === 'inspect' ? '🔍' : '🔧';
          return `
          <label class="checkbox-item">
            <input type="checkbox" name="resetReminders" value="${rem.uuid}" />
            <span>${icon} ${escapeHtml(rem.title)}</span>
          </label>
        `;
        })
        .join('');
    }
  }

  // =========================================================================
  // 7.5 報告頁：Bento KPI ＋ Chart.js 區間統計圖表（Milestone 6 升級）
  // =========================================================================
  function buildMonthKeysForRange(startISO, endISO, allRecords) {
    let startYm = startISO && startISO.length >= 7 ? startISO.slice(0, 7) : null;
    let endYm = endISO && endISO.length >= 7 ? endISO.slice(0, 7) : null;

    if (!startYm || !endYm) {
      const validYms = (allRecords || [])
        .map((r) => (r.date || '').slice(0, 7))
        .filter((ym) => /^\d{4}-\d{2}$/.test(ym))
        .sort();
      if (validYms.length === 0) return [];
      if (!startYm) startYm = validYms[0];
      if (!endYm) endYm = validYms[validYms.length - 1];
    }

    if (startYm > endYm) return [];

    const [sy, sm] = startYm.split('-').map(Number);
    const [ey, em] = endYm.split('-').map(Number);
    const keys = [];
    let y = sy;
    let m = sm;
    let guard = 0;

    while ((y < ey || (y === ey && m <= em)) && guard < 120) {
      keys.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      guard += 1;
    }
    return keys;
  }

  function renderReportBentoKPI(analytics) {
    const summaryEl = document.getElementById('reportRangeSummary');
    if (analytics.effectiveStart && analytics.effectiveEnd) {
      summaryEl.textContent = `共 ${analytics.count} 筆加油 · ${formatDateSlash(analytics.effectiveStart)} - ${formatDateSlash(analytics.effectiveEnd)}`;
    } else {
      summaryEl.textContent = `共 ${analytics.count} 筆加油 · 全部時間`;
    }

    // 1. 成本卡片（油資）
    document.getElementById('bentoFuelCost').textContent =
      analytics.totalCost !== null ? `NT$ ${formatNum(analytics.totalCost)}` : '--';
    document.getElementById('bentoDailyCost').textContent =
      analytics.avgDailyCost !== null ? `$${analytics.avgDailyCost.toFixed(1)}` : '--';
    document.getElementById('bentoCostPerKm').textContent =
      analytics.costPerKm !== null ? `$${analytics.costPerKm.toFixed(2)}/km` : '--';

    // 2. 加油量卡片（容積）
    document.getElementById('bentoTotalLiters').textContent =
      analytics.totalLiters !== null ? `${analytics.totalLiters.toFixed(2)} L` : '--';
    document.getElementById('bentoAvgLiters').textContent =
      analytics.avgLitersPerFill !== null ? `${analytics.avgLitersPerFill.toFixed(2)} L` : '--';
    document.getElementById('bentoDailyLiters').textContent =
      analytics.avgDailyLiters !== null ? `${analytics.avgDailyLiters.toFixed(2)} L` : '--';

    // 3. 平均油價卡片
    document.getElementById('bentoAvgPrice').textContent =
      analytics.weightedAvgPrice !== null ? `$${analytics.weightedAvgPrice.toFixed(2)}/L` : '--';
    document.getElementById('bentoMinPrice').textContent =
      analytics.minUnitPrice !== null ? `$${analytics.minUnitPrice.toFixed(2)}` : '--';
    document.getElementById('bentoMaxPrice').textContent =
      analytics.maxUnitPrice !== null ? `$${analytics.maxUnitPrice.toFixed(2)}` : '--';

    // 4. 燃油效率卡片
    document.getElementById('bentoAvgEff').textContent =
      analytics.weightedAvgEff !== null ? `${analytics.weightedAvgEff.toFixed(2)} km/L` : '--';
    document.getElementById('bentoMinEff').textContent =
      analytics.minEff !== null ? `${analytics.minEff.toFixed(2)} km/L` : '--';
    document.getElementById('bentoMaxEff').textContent =
      analytics.maxEff !== null ? `${analytics.maxEff.toFixed(2)} km/L` : '--';

    // 5. 加油習慣洞察寬卡
    document.getElementById('bentoFillInterval').textContent =
      analytics.avgFillIntervalKm !== null ? `${formatNum(analytics.avgFillIntervalKm)} km` : '--';
    document.getElementById('bentoFillFreq').textContent =
      analytics.avgFillFreqDays !== null ? `${analytics.avgFillFreqDays.toFixed(1)} 天` : '--';
    document.getElementById('bentoRangeLabel').textContent = analytics.isRangeEstimatedTank
      ? '預估滿箱續航（推估）'
      : '預估滿箱續航';
    document.getElementById('bentoEstRange').textContent =
      analytics.estimatedRangeKm !== null ? `${formatNum(analytics.estimatedRangeKm)} km` : '--';
    document.getElementById('bentoMonthlyCost').textContent =
      analytics.estMonthlyFuelCost !== null ? `NT$ ${formatNum(analytics.estMonthlyFuelCost)}` : '--';

    // 滿箱率進度條
    document.getElementById('bentoFullTankBar').style.width = `${analytics.fullTankRate}%`;
    document.getElementById('bentoFullTankText').textContent =
      `${analytics.count} 次加油中有 ${analytics.fullTankCount} 次為滿箱（${analytics.fullTankRate.toFixed(1)}%）— 油耗以滿箱至下次滿箱計算`;
  }

  function destroyCharts() {
    if (fuelChartInstance) {
      fuelChartInstance.destroy();
      fuelChartInstance = null;
    }
    if (monthlyChartInstance) {
      monthlyChartInstance.destroy();
      monthlyChartInstance = null;
    }
  }

  function renderCharts() {
    destroyCharts();

    const startDate = reportStartDate || null;
    const endDate = reportEndDate || null;

    const analytics = DB.computeFuelReportAnalytics(appState.fuelRecords, {
      startDate,
      endDate,
      tankCapacity: appState.settings.tankCapacity,
      precomputedFuelCalc: appState.stats.fuelCalc
    });
    renderReportBentoKPI(analytics);

    const fuelCanvas = document.getElementById('fuelTrendChart');
    const fuelEmpty = document.getElementById('fuelChartEmpty');
    const fuelAvgBadge = document.getElementById('chartFuelAvgBadge');

    const monthlyCanvas = document.getElementById('monthlyCostChart');
    const monthlyEmpty = document.getElementById('monthlyChartEmpty');

    if (typeof window.Chart === 'undefined') {
      fuelCanvas.hidden = true;
      fuelEmpty.hidden = false;
      fuelEmpty.textContent = 'Chart.js 尚未載入，請確認網路連線後重新整理';
      monthlyCanvas.hidden = true;
      monthlyEmpty.hidden = false;
      monthlyEmpty.textContent = 'Chart.js 尚未載入，請確認網路連線後重新整理';
      return;
    }

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const axisTickColor = isLight ? '#475569' : '#94a3b8';
    const gridColor = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.12)';
    const legendColor = isLight ? '#334155' : '#cbd5e1';
    const tooltipBg = isLight ? '#ffffff' : '#0f172a';
    const tooltipBorder = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.28)';
    const tooltipTitle = isLight ? '#0f172a' : '#f1f5f9';
    const tooltipBody = isLight ? '#334155' : '#e2e8f0';
    const linePrimary = isLight ? '#00898b' : '#38bdf8';
    const lineFill = isLight ? 'rgba(0, 137, 139, 0.12)' : 'rgba(56, 189, 248, 0.16)';
    const pointBg = isLight ? '#ffffff' : '#0b0f17';
    const barFuelColor = isLight ? '#f59200' : '#f59e0b';
    const barMaintColor = isLight ? '#795548' : '#a78bfa';
    const barExpenseColor = isLight ? '#0284c7' : '#38bdf8';

    // ---------- 圖表 1：區間油耗趨勢折線圖 ----------
    const segments = analytics.settledSegments || [];
    const rangeAvgEff = analytics.weightedAvgEff;

    fuelAvgBadge.textContent = rangeAvgEff !== null ? `平均 ${rangeAvgEff.toFixed(2)} km/L` : '平均 --';

    if (segments.length === 0) {
      fuelCanvas.hidden = true;
      fuelEmpty.hidden = false;
    } else {
      fuelCanvas.hidden = false;
      fuelEmpty.hidden = true;

      const fuelByUuid = new Map(appState.fuelRecords.map((r) => [r.uuid, r]));
      const pointsMeta = segments.map((seg) => {
        const rec = fuelByUuid.get(seg.uuid);
        return {
          date: seg.date || '',
          odometer: rec ? Number(rec.odometer) : 0,
          efficiency: seg.fuelEfficiency
        };
      });

      const labels = pointsMeta.map((p) => (p.date.length >= 10 ? p.date.slice(5) : p.date));
      const dataValues = pointsMeta.map((p) => p.efficiency);
      const avgSeries = pointsMeta.map(() => rangeAvgEff);

      fuelChartInstance = new window.Chart(fuelCanvas.getContext('2d'), {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: '區間油耗 (km/L)',
              data: dataValues,
              borderColor: linePrimary,
              backgroundColor: lineFill,
              borderWidth: 2.5,
              tension: 0.25,
              fill: true,
              pointRadius: 4,
              pointHoverRadius: 6,
              pointBackgroundColor: pointBg,
              pointBorderColor: linePrimary,
              pointBorderWidth: 2.5
            },
            {
              label: `區間平均 (${rangeAvgEff.toFixed(2)} km/L)`,
              data: avgSeries,
              borderColor: 'rgba(245, 146, 0, 0.88)',
              borderWidth: 1.5,
              borderDash: [6, 5],
              pointRadius: 0,
              pointHoverRadius: 0,
              fill: false
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              labels: { color: legendColor, boxWidth: 12, font: { size: 11 } }
            },
            tooltip: {
              backgroundColor: tooltipBg,
              borderColor: tooltipBorder,
              borderWidth: 1,
              titleColor: tooltipTitle,
              bodyColor: tooltipBody,
              padding: 10,
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex ?? 0;
                  const meta = pointsMeta[idx];
                  return meta ? `${meta.date}（${formatNum(meta.odometer)} km）` : '';
                },
                label: (ctx) => {
                  const val = Number(ctx.parsed.y);
                  return `${ctx.dataset.label}：${Number.isFinite(val) ? val.toFixed(2) : '--'} km/L`;
                }
              }
            }
          },
          scales: {
            x: {
              ticks: { color: axisTickColor, font: { size: 10.5 }, maxRotation: 0, autoSkip: true },
              grid: { color: gridColor }
            },
            y: {
              ticks: { color: axisTickColor, font: { size: 10.5 } },
              grid: { color: gridColor },
              suggestedMin: Math.max(0, Math.floor(Math.min(...dataValues) - 2)),
              suggestedMax: Math.ceil(Math.max(...dataValues) + 2)
            }
          }
        }
      });
    }

    // ---------- 圖表 2：區間月開銷堆疊長條圖 ----------
    const isInDateRange = (dateStr) => {
      if (!dateStr) return false;
      if (startDate && dateStr < startDate) return false;
      if (endDate && dateStr > endDate) return false;
      return true;
    };

    const inRangeFuel = appState.fuelRecords.filter((r) => isInDateRange(r.date));
    const inRangeMaint = appState.maintRecords.filter((r) => isInDateRange(r.date));
    const inRangeExpense = appState.expenseRecords.filter((r) => isInDateRange(r.date));

    const monthKeys = buildMonthKeysForRange(startDate, endDate, [
      ...inRangeFuel,
      ...inRangeMaint,
      ...inRangeExpense
    ]);

    const fuelMap = new Map(monthKeys.map((k) => [k, 0]));
    const maintMap = new Map(monthKeys.map((k) => [k, 0]));
    const expenseMap = new Map(monthKeys.map((k) => [k, 0]));

    inRangeFuel.forEach((r) => {
      const ym = (r.date || '').slice(0, 7);
      if (fuelMap.has(ym)) fuelMap.set(ym, fuelMap.get(ym) + (Number(r.totalCost) || 0));
    });
    inRangeMaint.forEach((r) => {
      const ym = (r.date || '').slice(0, 7);
      if (maintMap.has(ym)) maintMap.set(ym, maintMap.get(ym) + (Number(r.totalCost) || 0));
    });
    inRangeExpense.forEach((r) => {
      const ym = (r.date || '').slice(0, 7);
      if (expenseMap.has(ym)) expenseMap.set(ym, expenseMap.get(ym) + (Number(r.totalCost) || 0));
    });

    const fuelSeries = monthKeys.map((k) => fuelMap.get(k));
    const maintSeries = monthKeys.map((k) => maintMap.get(k));
    const expenseSeries = monthKeys.map((k) => expenseMap.get(k));

    const grandTotalRange =
      fuelSeries.reduce((a, b) => a + b, 0) +
      maintSeries.reduce((a, b) => a + b, 0) +
      expenseSeries.reduce((a, b) => a + b, 0);

    if (monthKeys.length === 0 || grandTotalRange <= 0) {
      monthlyCanvas.hidden = true;
      monthlyEmpty.hidden = false;
    } else {
      monthlyCanvas.hidden = false;
      monthlyEmpty.hidden = true;

      monthlyChartInstance = new window.Chart(monthlyCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: monthKeys,
          datasets: [
            {
              label: '油資',
              data: fuelSeries,
              backgroundColor: barFuelColor,
              borderRadius: 3
            },
            {
              label: '保養維修',
              data: maintSeries,
              backgroundColor: barMaintColor,
              borderRadius: 3
            },
            {
              label: '其他開銷（過路/洗車/其他）',
              data: expenseSeries,
              backgroundColor: barExpenseColor,
              borderRadius: 3
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              labels: { color: legendColor, boxWidth: 11, font: { size: 11 } }
            },
            tooltip: {
              backgroundColor: tooltipBg,
              borderColor: tooltipBorder,
              borderWidth: 1,
              titleColor: tooltipTitle,
              bodyColor: tooltipBody,
              padding: 10,
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}：NT$ ${formatNum(ctx.parsed.y || 0)}`,
                footer: (items) => {
                  const sum = items.reduce((s, item) => s + (item.parsed.y || 0), 0);
                  return `當月合計：NT$ ${formatNum(sum)}`;
                }
              }
            }
          },
          scales: {
            x: {
              stacked: true,
              ticks: {
                color: axisTickColor,
                font: { size: 10 },
                maxRotation: 45,
                minRotation: 0
              },
              grid: { display: false }
            },
            y: {
              stacked: true,
              beginAtZero: true,
              ticks: {
                color: axisTickColor,
                font: { size: 10.5 },
                callback: (value) => `$${formatNum(value)}`
              },
              grid: { color: gridColor }
            }
          }
        }
      });
    }
  }

  async function refreshApp() {
    appState = await DB.loadAllData();
    renderHeaderAndSettings();
    renderDashboard();
    renderTimeline();
    renderSettingsRules();
    if (currentTab === 'charts') {
      renderCharts();
    }
    updateAiParseButtonState();
  }

  // =========================================================================
  // 8. FAB 與 4 組 Modal 開關控制
  // =========================================================================
  function openFabMenu() {
    fabMenu.hidden = false;
    fabBackdrop.hidden = false;
    fabToggleBtn.classList.add('is-open');
    fabToggleBtn.setAttribute('aria-expanded', 'true');
  }

  function closeFabMenu() {
    fabMenu.hidden = true;
    fabBackdrop.hidden = true;
    fabToggleBtn.classList.remove('is-open');
    fabToggleBtn.setAttribute('aria-expanded', 'false');
  }

  function openModal(modalEl) {
    closeFabMenu();
    modalEl.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modalEl) {
    modalEl.hidden = true;
    document.body.style.overflow = '';
  }

  function openFuelModal(record = null) {
    editingFuelUuid = record ? record.uuid : null;
    document.getElementById('fuelModalTitle').textContent = record ? '⛽ 編輯加油紀錄' : '⛽ 記加油';
    fuelForm.reset();

    // M3：僅當既有單價與「總金額 / 公升數」差距 > 0.02 時才鎖定手動模式，否則編輯金額/公升仍自動重算
    if (record && Number(record.liters) > 0) {
      const expectedPrice = Number((Number(record.totalCost) / Number(record.liters)).toFixed(2));
      isUnitPriceManual = Math.abs(Number(record.unitPrice) - expectedPrice) > 0.02;
    } else {
      isUnitPriceManual = false;
    }

    updateOdometerHint(fuelOdometerHint, editingFuelUuid);
    fuelOdoWarnBox.hidden = true;
    fuelBackfillConfirm.checked = false;

    fuelDateInput.value = record ? record.date : DB.getTodayISO();
    fuelOdometerInput.value = record ? record.odometer : '';
    fuelTotalCostInput.value = record ? record.totalCost : '';
    fuelLitersInput.value = record ? record.liters : '';
    fuelUnitPriceInput.value = record ? Number(record.unitPrice).toFixed(2) : '';
    document.getElementById('fuelType').value = record ? record.fuelType : appState.settings.defaultFuelType || '95';
    document.getElementById('fuelIsFullTank').checked = record ? record.isFullTank : true;
    document.getElementById('fuelStation').value = record ? record.station || '' : '';
    document.getElementById('fuelNote').value = record ? record.note || '' : '';
    deleteFuelBtn.hidden = !record;

    openModal(fuelModal);
  }

  async function openMaintModal({ record = null, defaultType = 'periodic' } = {}) {
    editingMaintUuid = record ? record.uuid : null;
    const typeValue = record ? record.type : defaultType;
    const isRepair = typeValue === 'repair';

    document.getElementById('maintModalTitle').textContent = record
      ? isRepair
        ? '🛠️ 編輯維修紀錄'
        : '🔧 編輯保養紀錄'
      : isRepair
        ? '🛠️ 記故障維修'
        : '🔧 記定期保養';

    maintForm.reset();
    maintPackageSection.querySelectorAll('.package-btn').forEach((b) => b.classList.remove('is-selected'));
    isAiParsing = false;
    if (maintAiReviewBanner) maintAiReviewBanner.hidden = true;

    updateOdometerHint(maintOdometerHint, editingMaintUuid);
    maintOdoWarnBox.hidden = true;
    maintBackfillConfirm.checked = false;

    const typeRadio = maintForm.querySelector(`input[name="maintType"][value="${typeValue}"]`);
    if (typeRadio) typeRadio.checked = true;
    maintResetBox.hidden = isRepair;

    maintDateInput.value = record ? record.date : DB.getTodayISO();
    maintOdometerInput.value = record ? record.odometer : '';
    document.getElementById('maintCategory').value = record ? record.category : isRepair ? '煞車系統' : '定期保養';
    document.getElementById('maintShop').value = record ? record.shop || '' : '';
    maintNoteInput.value = record ? record.note || '' : '';
    deleteMaintBtn.hidden = !record;

    // M3：彈性計價與動態工項初始化（僅當工項有單價且加總 != 實付總金額時才鎖定手動總價）
    if (record && Array.isArray(record.items)) {
      let itemsSum = 0;
      let hasAnyPrice = false;
      record.items.forEach((it) => {
        if (it && it.price !== null && it.price !== undefined && it.price !== '' && Number.isFinite(Number(it.price))) {
          itemsSum += Number(it.price);
          hasAnyPrice = true;
        }
      });
      isMaintTotalManual = hasAnyPrice && Math.abs(itemsSum - Number(record.totalCost)) > 0.01;
      setMaintWorkItems(record.items);
      maintTotalCostInput.value = record.totalCost;
    } else {
      isMaintTotalManual = false;
      setMaintWorkItems([{ name: isRepair ? '前輪來令片' : '機油', price: null }]);
      maintTotalCostInput.value = '';
    }

    // 新增定期保養時依工項自動預勾選對應提醒；編輯歷史紀錄時預設全不勾選避免誤覆蓋
    maintForm.querySelectorAll('input[name="resetReminders"]').forEach((cb) => {
      cb.checked = false;
      delete cb.dataset.userTouched;
    });
    if (!record && !isRepair) {
      syncAutoCheckedReminders({ resetTouched: true });
    } else {
      updateMaintResetAutoHint(0);
    }

    // 編輯模式從 photos 表載入縮圖；若跨裝置缺少本地快取則背景延遲下載
    currentMaintPhotos = [];
    maintPhotoInput.value = '';
    if (record) {
      const dbPhotos = await DB.getPhotosByRecord(record.uuid);
      currentMaintPhotos = dbPhotos.map((p) => ({
        uuid: p.uuid,
        dataUrl: p.dataUrl,
        name: p.name,
        width: p.width || 0,
        height: p.height || 0,
        sizeKB: p.sizeKB || 0,
        driveFileId: p.driveFileId || null
      }));
    }
    renderMaintPhotos();

    openModal(maintModal);

    // 跨裝置照片 Lazy-Load（不阻塞 Modal 開啟，下載完成即時補上縮圖）
    if (record && Array.isArray(record.photos) && record.photos.length > 0) {
      const targetRecordUuid = record.uuid;
      const existingIds = new Set(currentMaintPhotos.map((p) => p.uuid));
      const missingCloudPhotos = record.photos.filter(
        (meta) => meta && meta.photoId && meta.driveFileId && !existingIds.has(meta.photoId)
      );

      if (missingCloudPhotos.length > 0) {
        (async () => {
          let added = false;
          for (const meta of missingCloudPhotos) {
            const cached = await ExportSync.ensureLocalPhoto(meta, targetRecordUuid);
            if (cached && cached.dataUrl && editingMaintUuid === targetRecordUuid && !maintModal.hidden) {
              if (!currentMaintPhotos.some((p) => p.uuid === cached.uuid)) {
                currentMaintPhotos.push({
                  uuid: cached.uuid,
                  dataUrl: cached.dataUrl,
                  name: cached.name,
                  width: cached.width || 0,
                  height: cached.height || 0,
                  sizeKB: cached.sizeKB || 0,
                  driveFileId: cached.driveFileId || null
                });
                added = true;
              }
            }
          }
          if (added && editingMaintUuid === targetRecordUuid && !maintModal.hidden) {
            renderMaintPhotos();
          }
        })();
      }
    }
  }

  function openExpenseModal({ record = null, defaultCategory = 'toll' } = {}) {
    editingExpenseUuid = record ? record.uuid : null;
    const cat = record ? record.category : defaultCategory;
    const meta = EXPENSE_META[cat] || EXPENSE_META.other;

    document.getElementById('expenseModalTitle').textContent = record
      ? `${meta.icon} 編輯${meta.label}紀錄`
      : `${meta.icon} 記${meta.label}`;

    expenseForm.reset();
    const catRadio = expenseForm.querySelector(`input[name="expenseCategory"][value="${cat}"]`);
    if (catRadio) catRadio.checked = true;

    document.getElementById('expenseDate').value = record ? record.date : DB.getTodayISO();
    document.getElementById('expenseTotalCost').value = record ? record.totalCost : '';
    document.getElementById('expenseNote').value = record ? record.note || '' : '';
    document.getElementById('expenseOdometer').value = record && record.odometer ? record.odometer : '';
    deleteExpenseBtn.hidden = !record;

    openModal(expenseModal);
  }

  function openReminderModal(reminder = null) {
    editingReminderUuid = reminder ? reminder.uuid : null;
    document.getElementById('reminderModalTitle').textContent = reminder ? '🔔 編輯保養提醒規則' : '🔔 新增保養提醒規則';
    reminderForm.reset();

    const actionType = reminder && reminder.actionType === 'inspect' ? 'inspect' : 'replace';
    const actionRadio = reminderForm.querySelector(`input[name="reminderActionType"][value="${actionType}"]`);
    if (actionRadio) actionRadio.checked = true;

    document.getElementById('reminderTitle').value = reminder ? reminder.title : '';
    document.getElementById('reminderIntervalKm').value = reminder ? reminder.intervalKm : 10000;
    document.getElementById('reminderIntervalDays').value = reminder ? reminder.intervalDays : 180;
    document.getElementById('reminderFirstIntervalKm').value = reminder && reminder.firstIntervalKm ? reminder.firstIntervalKm : '';
    document.getElementById('reminderFirstIntervalDays').value = reminder && reminder.firstIntervalDays ? reminder.firstIntervalDays : '';
    document.getElementById('reminderLastOdo').value = reminder
      ? reminder.lastDoneOdometer
      : appState.stats.currentOdometer || 0;
    document.getElementById('reminderLastDate').value = reminder ? reminder.lastDoneDate : DB.getTodayISO();
    document.getElementById('reminderLinkedItems').value =
      reminder && Array.isArray(reminder.linkedItems) ? reminder.linkedItems.join(', ') : '';
    document.getElementById('reminderNote').value = reminder ? reminder.note || '' : '';
    document.getElementById('reminderIsActive').checked = reminder ? reminder.isActive : true;
    deleteReminderBtn.hidden = !reminder;

    openModal(reminderModal);
  }

  // =========================================================================
  // 9. 事件綁定
  // =========================================================================
  function bindEvents() {
    // 底部 4 分頁切換
    navItems.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // 頁內跳轉
    document.querySelectorAll('[data-nav-target]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.navTarget));
    });

    // Header 同步狀態膠囊：已設定連線時直接觸發雙向同步，否則導向設定頁
    const headerSyncStatusBtn = document.getElementById('headerSyncStatus');
    if (headerSyncStatusBtn) {
      headerSyncStatusBtn.addEventListener('click', () => {
        const s = appState.settings || {};
        if (s.gasUrl && s.gasToken) {
          runCloudSync({ silent: false });
        } else {
          switchTab('settings');
        }
      });
    }

    // 設定頁「立即雙向同步」按鈕
    const syncNowBtn = document.getElementById('syncNowBtn');
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', () => runCloudSync({ silent: false }));
    }

    // 紀錄分頁篩選
    filterChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        filterType = chip.dataset.filterType;
        filterChips.forEach((c) => c.classList.toggle('is-active', c === chip));
        renderTimeline();
      });
    });

    yearSelect.addEventListener('change', (e) => {
      filterYear = e.target.value;
      renderTimeline();
    });

    // Milestone 6: 時間軸全域關鍵字搜尋（150ms Debounce + 一鍵清除）
    if (timelineSearchInput && timelineSearchClear) {
      timelineSearchInput.addEventListener('input', () => {
        const val = timelineSearchInput.value;
        timelineSearchClear.hidden = val.length === 0;
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          timelineSearchQuery = val;
          renderTimeline();
        }, 150);
      });

      timelineSearchClear.addEventListener('click', () => {
        clearTimeout(searchDebounceTimer);
        timelineSearchInput.value = '';
        timelineSearchClear.hidden = true;
        timelineSearchQuery = '';
        renderTimeline();
        timelineSearchInput.focus();
      });
    }

    // Milestone 6: 報告頁快捷區間膠囊與自訂起迄日期
    rangePresetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyReportPreset(btn.dataset.rangePreset, { shouldRender: true });
      });
    });

    const handleCustomDateChange = () => {
      reportPreset = 'custom';
      reportStartDate = reportStartDateInput.value || '';
      reportEndDate = reportEndDateInput.value || '';
      rangePresetBtns.forEach((btn) => btn.classList.remove('is-active'));
      if (currentTab === 'charts') {
        renderCharts();
      }
    };
    if (reportStartDateInput) reportStartDateInput.addEventListener('change', handleCustomDateChange);
    if (reportEndDateInput) reportEndDateInput.addEventListener('change', handleCustomDateChange);

    // 點擊紀錄卡片（總覽或時間軸）開啟編輯 Modal
    document.getElementById('appMain').addEventListener('click', (e) => {
      const card = e.target.closest('.record-card[data-record-uuid]');
      if (!card) return;
      const uuid = card.dataset.recordUuid;
      const kind = card.dataset.recordKind;

      if (kind === 'fuel') {
        const rec = appState.fuelRecords.find((r) => r.uuid === uuid);
        if (rec) openFuelModal(rec);
      } else if (kind === 'maintenance') {
        const rec = appState.maintRecords.find((r) => r.uuid === uuid);
        if (rec) openMaintModal({ record: rec });
      } else if (kind === 'expense') {
        const rec = appState.expenseRecords.find((r) => r.uuid === uuid);
        if (rec) openExpenseModal({ record: rec });
      }
    });

    // FAB 開關與 2×3 快捷宮格
    fabToggleBtn.addEventListener('click', () => {
      if (fabMenu.hidden) openFabMenu();
      else closeFabMenu();
    });

    fabBackdrop.addEventListener('click', closeFabMenu);

    fabMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-fab-action]');
      if (!item) return;
      switch (item.dataset.fabAction) {
        case 'fuel':
          openFuelModal();
          break;
        case 'toll':
          openExpenseModal({ defaultCategory: 'toll' });
          break;
        case 'periodic':
          openMaintModal({ defaultType: 'periodic' });
          break;
        case 'repair':
          openMaintModal({ defaultType: 'repair' });
          break;
        case 'wash':
          openExpenseModal({ defaultCategory: 'wash' });
          break;
        case 'other':
          openExpenseModal({ defaultCategory: 'other' });
          break;
        default:
          break;
      }
    });

    // 加油三欄自動換算單價
    fuelTotalCostInput.addEventListener('input', autoCalculateUnitPrice);
    fuelLitersInput.addEventListener('input', autoCalculateUnitPrice);
    fuelUnitPriceInput.addEventListener('input', () => {
      if (fuelUnitPriceInput.value.trim() === '') {
        isUnitPriceManual = false;
        autoCalculateUnitPrice();
      } else {
        isUnitPriceManual = true;
      }
    });

    // 加油里程防呆即時檢查
    const runFuelOdoCheck = () =>
      checkOdometerWarning({
        dateStr: fuelDateInput.value,
        odoVal: fuelOdometerInput.value,
        excludeUuid: editingFuelUuid,
        warnBox: fuelOdoWarnBox,
        warnText: fuelOdoWarnText,
        confirmCheckbox: fuelBackfillConfirm
      });
    fuelDateInput.addEventListener('change', runFuelOdoCheck);
    fuelOdometerInput.addEventListener('input', runFuelOdoCheck);

    // 保養里程防呆即時檢查
    const runMaintOdoCheck = () =>
      checkOdometerWarning({
        dateStr: maintDateInput.value,
        odoVal: maintOdometerInput.value,
        excludeUuid: editingMaintUuid,
        warnBox: maintOdoWarnBox,
        warnText: maintOdoWarnText,
        confirmCheckbox: maintBackfillConfirm
      });
    maintDateInput.addEventListener('change', runMaintOdoCheck);
    maintOdometerInput.addEventListener('input', runMaintOdoCheck);

    // 總覽頁保養進度條展開／收合
    const dashboardRemindersEl = document.getElementById('dashboardReminders');
    if (dashboardRemindersEl) {
      dashboardRemindersEl.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('#toggleRemindersExpandBtn');
        if (!toggleBtn) return;
        isRemindersExpanded = !isRemindersExpanded;
        renderDashboard();
      });
    }

    // 保養類型切換
    maintForm.querySelectorAll('input[name="maintType"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        const isRepair = e.target.value === 'repair';
        maintResetBox.hidden = isRepair;
        if (!editingMaintUuid) {
          document.getElementById('maintModalTitle').textContent = isRepair ? '🛠️ 記故障維修' : '🔧 記定期保養';
          if (!isRepair) {
            syncAutoCheckedReminders();
          } else {
            updateMaintResetAutoHint(0);
          }
        }
      });
    });

    // 手動勾選/取消保養提醒時標記為手動模式，避免被自動連動覆蓋
    const maintReminderCheckboxesEl = document.getElementById('maintReminderCheckboxes');
    if (maintReminderCheckboxesEl) {
      maintReminderCheckboxesEl.addEventListener('change', (e) => {
        if (e.target && e.target.name === 'resetReminders') {
          e.target.dataset.userTouched = 'true';
        }
      });
    }

    // 快捷保養套餐展開
    maintPackageSection.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-package]');
      if (!btn) return;
      const presetNames = MAINT_PACKAGES[btn.dataset.package];
      if (!presetNames) return;

      const periodicRadio = maintForm.querySelector('input[name="maintType"][value="periodic"]');
      if (periodicRadio) periodicRadio.checked = true;
      maintResetBox.hidden = false;
      if (!editingMaintUuid) {
        document.getElementById('maintModalTitle').textContent = '🔧 記定期保養';
      }
      document.getElementById('maintCategory').value = '定期保養';

      maintPackageSection.querySelectorAll('.package-btn').forEach((b) => b.classList.toggle('is-selected', b === btn));
      isMaintTotalManual = false;
      setMaintWorkItems(presetNames.map((name) => ({ name, price: null })));
      syncAutoCheckedReminders({ resetTouched: true });
      showToast(`已展開「${btn.querySelector('strong').textContent}」共 ${presetNames.length} 項工項`);
    });

    // 新增工項列
    document.getElementById('addMaintItemBtn').addEventListener('click', () => {
      maintItemsList.appendChild(createWorkItemRow({ name: '機油', price: null }));
      if (!editingMaintUuid) syncAutoCheckedReminders();
    });

    // 實付總金額手動微調
    maintTotalCostInput.addEventListener('input', () => {
      if (maintTotalCostInput.value.trim() === '') {
        isMaintTotalManual = false;
        syncMaintTotalFromItems();
      } else {
        isMaintTotalManual = true;
      }
    });

    // 照片選擇與 Canvas 壓縮
    maintPhotoInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;

      const remainingSlots = MAX_MAINT_PHOTOS - currentMaintPhotos.length;
      if (remainingSlots <= 0) {
        showToast(`最多僅可上傳 ${MAX_MAINT_PHOTOS} 張照片`);
        maintPhotoInput.value = '';
        return;
      }

      const toProcess = files.slice(0, remainingSlots);
      if (files.length > remainingSlots) {
        showToast(`已達 ${MAX_MAINT_PHOTOS} 張上限，僅處理前 ${remainingSlots} 張`);
      }

      for (const file of toProcess) {
        try {
          const compressed = await compressImageWithCanvas(file);
          currentMaintPhotos.push(compressed);
        } catch (_) {
          showToast(`圖片「${file.name}」壓縮失敗`);
        }
      }

      maintPhotoInput.value = '';
      renderMaintPhotos();
    });

    // 刪除縮圖
    maintPhotoGrid.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.photo-thumb-del[data-photo-uuid]');
      if (!delBtn) return;
      const targetUuid = delBtn.dataset.photoUuid;
      currentMaintPhotos = currentMaintPhotos.filter((p) => p.uuid !== targetUuid);
      renderMaintPhotos();
    });

    // Milestone 5：✨ AI 辨識工單按鈕點擊處理
    if (aiParseReceiptBtn) {
      aiParseReceiptBtn.addEventListener('click', async () => {
        if (isAiParsing) return;

        const blockReason = getAiParseBlockReason();
        if (blockReason) {
          showToast(blockReason);
          return;
        }

        isAiParsing = true;
        updateAiParseButtonState();

        try {
          const payloadImages = currentMaintPhotos.slice(0, MAX_MAINT_PHOTOS).map((p) => ({
            dataUrl: p.dataUrl,
            mimeType: 'image/jpeg'
          }));

          const result = await ExportSync.parseReceiptWithAI(payloadImages);
          if (!result.ok) {
            showToast(result.error || 'AI 辨識失敗，請稍後再試或改為手動輸入');
            return;
          }

          applyAiReceiptData(result.data);
          showToast('✨ AI 辨識完成，請核對欄位後再按儲存');
        } catch (err) {
          console.error('AI 工單辨識發生未預期錯誤：', err);
          showToast('AI 辨識失敗，請稍後再試或改為手動輸入');
        } finally {
          isAiParsing = false;
          updateAiParseButtonState();
        }
      });
    }

    // 監聽網路連線變化：更新 AI 狀態、Header 狀態，恢復連線且待同步時自動補傳
    window.addEventListener('online', () => {
      updateAiParseButtonState();
      renderHeaderAndSettings();
      const s = appState.settings || {};
      if (s.pendingSync && s.gasUrl && s.gasToken) {
        runCloudSync({ silent: true });
      }
    });
    window.addEventListener('offline', () => {
      updateAiParseButtonState();
      renderHeaderAndSettings();
    });

    // 健檢快選標籤
    document.getElementById('maintQuickTags').addEventListener('click', (e) => {
      const tagBtn = e.target.closest('[data-quick-note]');
      if (!tagBtn) return;
      const text = tagBtn.dataset.quickNote;
      const current = maintNoteInput.value.trim();
      if (current.includes(text)) {
        showToast(`備註已包含「${text}」`);
        return;
      }
      maintNoteInput.value = current ? `${current}、${text}` : text;
    });

    // 開銷分類標題動態切換
    expenseForm.querySelectorAll('input[name="expenseCategory"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        const meta = EXPENSE_META[e.target.value] || EXPENSE_META.other;
        if (!editingExpenseUuid) {
          document.getElementById('expenseModalTitle').textContent = `${meta.icon} 記${meta.label}`;
        }
      });
    });

    // 關閉 Modal
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.closeModal);
        if (target) closeModal(target);
      });
    });

    [fuelModal, maintModal, expenseModal, reminderModal].forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal(overlay);
      });
    });

    // ==================== 表單寫入 IndexedDB ====================
    // 1. 儲存加油紀錄
    fuelForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hasWarning = runFuelOdoCheck();
      if (hasWarning && !fuelBackfillConfirm.checked) {
        showToast('請先勾選「確認為補登歷史紀錄」或修正里程');
        return;
      }

      const payload = {
        uuid: editingFuelUuid,
        date: fuelDateInput.value,
        odometer: Number(fuelOdometerInput.value),
        totalCost: Number(fuelTotalCostInput.value),
        liters: Number(fuelLitersInput.value),
        unitPrice: Number(fuelUnitPriceInput.value),
        isFullTank: document.getElementById('fuelIsFullTank').checked,
        fuelType: document.getElementById('fuelType').value,
        station: document.getElementById('fuelStation').value,
        note: document.getElementById('fuelNote').value
      };

      await DB.saveFuelRecord(payload);
      closeModal(fuelModal);
      await refreshApp();
      scheduleAutoSync();
      showToast(editingFuelUuid ? '已更新加油紀錄' : '已儲存加油紀錄');
    });

    deleteFuelBtn.addEventListener('click', async () => {
      if (!editingFuelUuid) return;
      if (!window.confirm('確定要刪除此筆加油紀錄嗎？')) return;
      await DB.softDeleteFuelRecord(editingFuelUuid);
      closeModal(fuelModal);
      await refreshApp();
      scheduleAutoSync();
      showToast('已刪除加油紀錄');
    });

    // 2. 儲存保養/維修紀錄
    maintForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hasWarning = runMaintOdoCheck();
      if (hasWarning && !maintBackfillConfirm.checked) {
        showToast('請先勾選「確認為補登歷史紀錄」或修正里程');
        return;
      }

      const items = collectMaintWorkItems();
      if (items.length === 0) {
        showToast('請至少填寫一項施工工項');
        return;
      }

      const typeVal = maintForm.querySelector('input[name="maintType"]:checked')?.value || 'periodic';
      const resetUuids =
        typeVal === 'periodic'
          ? Array.from(maintForm.querySelectorAll('input[name="resetReminders"]:checked')).map((el) => el.value)
          : [];

      const payload = {
        uuid: editingMaintUuid,
        date: maintDateInput.value,
        odometer: Number(maintOdometerInput.value),
        type: typeVal,
        category: document.getElementById('maintCategory').value,
        items,
        totalCost: Number(maintTotalCostInput.value),
        shop: document.getElementById('maintShop').value,
        note: maintNoteInput.value
      };

      const savedRecord = await DB.saveMaintenanceRecord(payload, currentMaintPhotos, resetUuids);
      const resetRes = savedRecord._resetResult || { resetCount: resetUuids.length, skippedReminders: [] };
      closeModal(maintModal);
      await refreshApp();
      scheduleAutoSync();

      if (resetRes.skippedReminders.length > 0 && resetRes.resetCount > 0) {
        showToast(`已儲存紀錄（重設 ${resetRes.resetCount} 項，略過 ${resetRes.skippedReminders.length} 項較新進度）`);
      } else if (resetRes.skippedReminders.length > 0) {
        showToast(`已儲存紀錄（補登里程較舊，已保留 ${resetRes.skippedReminders.length} 項較新提醒進度）`);
      } else if (resetRes.resetCount > 0) {
        showToast(`已儲存紀錄並同步重設 ${resetRes.resetCount} 項保養提醒`);
      } else {
        showToast(editingMaintUuid ? '已更新保養/維修紀錄' : '已儲存保養/維修紀錄');
      }
    });

    deleteMaintBtn.addEventListener('click', async () => {
      if (!editingMaintUuid) return;
      if (!window.confirm('確定要刪除此筆保養/維修紀錄及關聯照片嗎？')) return;
      await DB.softDeleteMaintenanceRecord(editingMaintUuid);
      closeModal(maintModal);
      await refreshApp();
      scheduleAutoSync();
      showToast('已刪除保養/維修紀錄');
    });

    // 3. 儲存過路費 / 洗車 / 其他開銷
    expenseForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const category = expenseForm.querySelector('input[name="expenseCategory"]:checked')?.value || 'other';
      const payload = {
        uuid: editingExpenseUuid,
        date: document.getElementById('expenseDate').value,
        category,
        totalCost: Number(document.getElementById('expenseTotalCost').value),
        note: document.getElementById('expenseNote').value,
        odometer: document.getElementById('expenseOdometer').value
      };

      await DB.saveExpenseRecord(payload);
      closeModal(expenseModal);
      await refreshApp();
      scheduleAutoSync();
      showToast(editingExpenseUuid ? '已更新開銷紀錄' : '已儲存開銷紀錄');
    });

    deleteExpenseBtn.addEventListener('click', async () => {
      if (!editingExpenseUuid) return;
      if (!window.confirm('確定要刪除此筆開銷紀錄嗎？')) return;
      await DB.softDeleteExpenseRecord(editingExpenseUuid);
      closeModal(expenseModal);
      await refreshApp();
      scheduleAutoSync();
      showToast('已刪除開銷紀錄');
    });

    // 4. 保養提醒規則管理（新增 / 編輯 / 停用 / 刪除 / 套用 CX-5 範本）
    document.getElementById('addReminderRuleBtn').addEventListener('click', () => openReminderModal());

    if (applyCx5PresetBtn) {
      applyCx5PresetBtn.addEventListener('click', async () => {
        const engine = cx5EngineSelect ? cx5EngineSelect.value : 'na';
        const condition = cx5ConditionSelect ? cx5ConditionSelect.value : 'normal';
        const engineLabel = engine === 'turbo' ? '2.5T 渦輪' : '2.0 / 2.5 NA';
        const condLabel = condition === 'severe' ? '嚴苛（5千 km / 3個月）' : '一般（1萬 km / 6個月）';

        if (
          appState.reminders.length > 0 &&
          !window.confirm(
            `確定套用 Mazda CX-5「${engineLabel} · ${condLabel}」保養範本嗎？\n\n將會補齊缺少的原廠週期並更新既有對應項目的週期與備註，但會完整保留您的上次完成里程與日期。`
          )
        ) {
          return;
        }

        const res = await DB.applyCx5ReminderPreset({ engine, condition });
        await refreshApp();
        scheduleAutoSync();
        showToast(`已套用 CX-5 範本（新增 ${res.addedCount} 項、更新 ${res.updatedCount} 項）`);
      });
    }

    document.getElementById('settingsReminderRules').addEventListener('click', (e) => {
      const item = e.target.closest('.rule-item[data-reminder-uuid]');
      if (!item) return;
      const rem = appState.reminders.find((r) => r.uuid === item.dataset.reminderUuid);
      if (rem) openReminderModal(rem);
    });

    reminderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const actionType =
        reminderForm.querySelector('input[name="reminderActionType"]:checked')?.value || 'replace';
      const payload = {
        uuid: editingReminderUuid,
        title: document.getElementById('reminderTitle').value,
        actionType,
        intervalKm: Number(document.getElementById('reminderIntervalKm').value),
        intervalDays: Number(document.getElementById('reminderIntervalDays').value),
        firstIntervalKm: Number(document.getElementById('reminderFirstIntervalKm').value) || 0,
        firstIntervalDays: Number(document.getElementById('reminderFirstIntervalDays').value) || 0,
        linkedItems: document.getElementById('reminderLinkedItems').value,
        note: document.getElementById('reminderNote').value,
        lastDoneOdometer: Number(document.getElementById('reminderLastOdo').value),
        lastDoneDate: document.getElementById('reminderLastDate').value,
        isActive: document.getElementById('reminderIsActive').checked
      };

      await DB.saveReminder(payload);
      closeModal(reminderModal);
      await refreshApp();
      scheduleAutoSync();
      showToast(editingReminderUuid ? '已更新保養提醒規則' : '已新增保養提醒規則');
    });

    deleteReminderBtn.addEventListener('click', async () => {
      if (!editingReminderUuid) return;
      if (!window.confirm('確定要刪除此保養提醒規則嗎？')) return;
      await DB.softDeleteReminder(editingReminderUuid);
      closeModal(reminderModal);
      await refreshApp();
      scheduleAutoSync();
      showToast('已刪除保養提醒規則');
    });

    // 主題切換（深色 / Drivvo 風格淺色）
    if (themePickerGroup) {
      themePickerGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-theme-choice]');
        if (!btn) return;
        const chosen = btn.dataset.themeChoice;
        applyTheme(chosen, { persist: true });
        showToast(chosen === 'light' ? '已切換為淺色主題（Drivvo 風格）' : '已切換為深色主題');
      });
    }

    // 5. 儲存車輛與連線設定
    settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawTank = document.getElementById('settingTankCapacity')?.value.trim() || '';
      const tankVal = rawTank !== '' && Number(rawTank) > 0 ? Number(rawTank) : '';
      await DB.saveSettings({
        vehicleName: document.getElementById('settingVehicleName').value.trim() || '我的愛車',
        plate: document.getElementById('settingPlate').value.trim(),
        defaultFuelType: document.getElementById('settingDefaultFuel').value,
        tankCapacity: tankVal,
        gasUrl: document.getElementById('settingGasUrl').value.trim(),
        gasToken: document.getElementById('settingGasToken').value.trim()
      });
      await refreshApp();
      scheduleAutoSync();
      showToast('已儲存車輛與連線設定');
    });

    // 跨裝置配對碼（CARLOG: 前綴 + ping 連線驗證 + 立即雙向同步）
    const pairingInput = document.getElementById('pairingCodeInput');
    document.getElementById('copyPairingBtn').addEventListener('click', () => {
      const gasUrl = document.getElementById('settingGasUrl').value.trim();
      const gasToken = document.getElementById('settingGasToken').value.trim();
      if (!gasUrl || !gasToken) {
        showToast('請先於下方填寫 GAS URL 與存取密鑰再產生配對碼');
        return;
      }
      const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ gasUrl, gasToken }))));
      const code = `CARLOG:${encoded}`;
      pairingInput.value = code;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).catch(() => {});
      }
      showToast('已複製跨裝置配對碼（含 CARLOG: 前綴）');
    });

    document.getElementById('pastePairingBtn').addEventListener('click', async () => {
      let rawCode = pairingInput.value.trim();
      if (!rawCode && navigator.clipboard && navigator.clipboard.readText) {
        try {
          rawCode = (await navigator.clipboard.readText()).trim();
          pairingInput.value = rawCode;
        } catch (_) {}
      }
      if (!rawCode) {
        showToast('請先在輸入框貼上配對碼字串');
        return;
      }

      const stripped = rawCode.replace(/^CARLOG:/i, '').trim();
      let parsed = null;
      try {
        parsed = JSON.parse(decodeURIComponent(escape(atob(stripped))));
      } catch (_) {
        showToast('配對碼格式不正確，請確認是否完整複製');
        return;
      }

      const gasUrl = String(parsed.gasUrl || '').trim();
      const gasToken = String(parsed.gasToken || '').trim();
      if (!gasUrl || !gasToken) {
        showToast('配對碼缺少 GAS 網址或存取密鑰');
        return;
      }

      document.getElementById('settingGasUrl').value = gasUrl;
      document.getElementById('settingGasToken').value = gasToken;
      showToast('正在驗證 GAS 連線...');

      const pingRes = await ExportSync.pingGasConnection(gasUrl, gasToken);
      if (!pingRes.ok) {
        showToast(`連線驗證失敗：${pingRes.error}`);
        return;
      }

      await DB.saveSettings({ gasUrl, gasToken });
      await refreshApp();
      showToast('連線驗證成功，正在執行首次雙向同步...');
      await runCloudSync({ silent: false });
    });

    // 6. Milestone 3: SheetJS Excel 4 工作表匯出、範本下載與批次匯入
    const exportExcelBtn = document.getElementById('exportExcelBtn');
    const downloadTemplateBtn = document.getElementById('downloadTemplateBtn');
    const importExcelBtn = document.getElementById('importExcelBtn');
    const importExcelInput = document.getElementById('importExcelInput');

    if (exportExcelBtn) {
      exportExcelBtn.addEventListener('click', async () => {
        if (exportExcelBtn.disabled) return;
        const originalText = exportExcelBtn.textContent;
        exportExcelBtn.disabled = true;
        exportExcelBtn.textContent = '⏳ 正在產生並上傳 Excel...';

        try {
          const result = await ExportSync.exportToExcel();
          if (result.method === 'drive') {
            showToast(`☁️ 已存入 Google 雲端硬碟：CarLog_Backups/${result.filename}`);
          } else if (result.method === 'download_fallback') {
            showToast(`雲端上傳失敗（${result.error}），已改下載本機：${result.filename}`);
          } else if (result.method === 'download') {
            const hint = result.reason === 'offline' ? '離線模式' : '未設定 GAS';
            showToast(`${hint}，已下載本機報表：${result.filename}`);
          }
        } catch (err) {
          console.error('Excel 匯出失敗：', err);
          showToast(err.message || 'Excel 匯出失敗，請稍後再試');
        } finally {
          exportExcelBtn.disabled = false;
          exportExcelBtn.textContent = originalText;
        }
      });
    }

    if (downloadTemplateBtn) {
      downloadTemplateBtn.addEventListener('click', () => {
        try {
          const filename = ExportSync.downloadImportTemplate();
          showToast(`已下載匯入範本：${filename}`);
        } catch (err) {
          console.error('範本下載失敗：', err);
          showToast(err.message || '範本下載失敗');
        }
      });
    }

    if (importExcelBtn && importExcelInput) {
      importExcelBtn.addEventListener('click', () => {
        importExcelInput.value = '';
        importExcelInput.click();
      });

      importExcelInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        try {
          const parsed = await ExportSync.parseExcelFile(file);
          const totalValid = parsed.fuel.length + parsed.maintenance.length + parsed.expense.length;

          if (totalValid === 0) {
            showToast(`未偵測到有效紀錄（略過 ${parsed.skippedCount} 筆格式異常列）`);
            importExcelInput.value = '';
            return;
          }

          const msg = `偵測到 ${parsed.fuel.length} 筆加油、${parsed.maintenance.length} 筆保養維修、${parsed.expense.length} 筆其他開銷（略過 ${parsed.skippedCount} 筆格式異常列）。\n\n確定要匯入至本機資料庫嗎？`;
          if (!window.confirm(msg)) {
            importExcelInput.value = '';
            return;
          }

          const committed = await ExportSync.commitImportedRecords(parsed);
          await refreshApp();
          scheduleAutoSync();
          showToast(
            `匯入完成：加油 ${committed.fuelCount}、保養 ${committed.maintCount}、其他 ${committed.expenseCount} 筆`
          );
        } catch (err) {
          console.error('Excel 匯入失敗：', err);
          showToast(err.message || 'Excel 解析失敗，請確認檔案格式與範本欄位');
        } finally {
          importExcelInput.value = '';
        }
      });
    }

    // 7. Milestone 4：本機 JSON 匯出與雙模式（合併 / 覆蓋）匯入
    const exportJsonBtn = document.getElementById('exportJsonBtn');
    const importJsonBtn = document.getElementById('importJsonBtn');
    const importJsonInput = document.getElementById('importJsonInput');

    if (exportJsonBtn) {
      exportJsonBtn.addEventListener('click', async () => {
        try {
          const result = await ExportSync.exportToJson();
          showToast(`已匯出本機 JSON：${result.filename}`);
        } catch (err) {
          console.error('JSON 匯出失敗：', err);
          showToast(err.message || 'JSON 匯出失敗');
        }
      });
    }

    if (importJsonBtn && importJsonInput) {
      importJsonBtn.addEventListener('click', () => {
        importJsonInput.value = '';
        importJsonInput.click();
      });

      importJsonInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        try {
          const parsed = await ExportSync.parseJsonBackup(file);
          const mode = document.querySelector('input[name="jsonImportMode"]:checked')?.value || 'merge';
          const modeLabel = mode === 'overwrite' ? '完全覆蓋（清空現有紀錄）' : '合併匯入（保留較新紀錄）';
          const c = parsed.counts;

          const confirmMsg =
            `模式：${modeLabel}\n` +
            `偵測到：加油 ${c.fuel} 筆、保養維修 ${c.maintenance} 筆、其他開銷 ${c.expense} 筆、提醒規則 ${c.reminders} 條。\n\n` +
            `確定要執行匯入嗎？（將保留本機 GAS 連線設定）`;

          if (!window.confirm(confirmMsg)) {
            importJsonInput.value = '';
            return;
          }

          await ExportSync.commitJsonImport(parsed, mode);
          await refreshApp();
          scheduleAutoSync();
          showToast(`JSON 匯入完成（${mode === 'overwrite' ? '完全覆蓋' : '合併匯入'}）`);
        } catch (err) {
          console.error('JSON 匯入失敗：', err);
          showToast(err.message || 'JSON 解析失敗，請確認檔案格式');
        } finally {
          importJsonInput.value = '';
        }
      });
    }

    // M3 / M4 / M5 尚未實作的按鈕提示
    document.querySelectorAll('[data-mock-action]').forEach((btn) => {
      btn.addEventListener('click', () => showToast(btn.dataset.mockAction));
    });

    // ESC 鍵關閉 Modal 或 FAB
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!fuelModal.hidden) closeModal(fuelModal);
      else if (!maintModal.hidden) closeModal(maintModal);
      else if (!expenseModal.hidden) closeModal(expenseModal);
      else if (!reminderModal.hidden) closeModal(reminderModal);
      else if (!fabMenu.hidden) closeFabMenu();
    });
  }

  // =========================================================================
  // 10. PWA Service Worker 註冊與啟動
  // =========================================================================
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('Service Worker 註冊略過：', err);
        });
      });
    }
  }

  async function bootstrap() {
    applyReportPreset('1y', { shouldRender: false });
    bindEvents();
    registerServiceWorker();
    try {
      await DB.initDB();
      await refreshApp();
      // 啟動完成後若已設定連線且在線，靜默執行一次背景雙向同步
      const s = appState.settings || {};
      if (navigator.onLine && s.gasUrl && s.gasToken) {
        runCloudSync({ silent: true });
      }
    } catch (err) {
      console.error('CarLogDB 初始化失敗：', err);
      showToast('本機資料庫初始化失敗，請確認瀏覽器未停用 IndexedDB');
    }
  }

  bootstrap();
})();
