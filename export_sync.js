/**
 * CarLog PWA — Milestone 3: SheetJS 4 工作表 Excel 匯出、標準範本下載與批次匯入
 * 透過全域 window.CarLogExport 暴露介面（零建置純前端，不使用 ES Module）
 */

(function (global) {
  'use strict';

  const DEFAULT_VEHICLE_ID = 'default';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const LOCAL_ONLY_SETTING_KEYS = ['gasUrl', 'gasToken', 'lastBackupAt', 'pendingSync', 'initialized'];
  const SYNC_TABLES = ['fuel_records', 'maintenance_records', 'expense_records', 'reminders'];

  const EXPENSE_TO_ZH = {
    toll: '過路費',
    wash: '洗車',
    other: '其他'
  };

  function getDB() {
    return global.CarLogDB;
  }

  function ensureXLSX() {
    if (typeof global.XLSX === 'undefined') {
      throw new Error('SheetJS 套件尚未載入，請確認網路連線或稍後再試');
    }
    return global.XLSX;
  }

  function getTodayStamp() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  // =========================================================================
  // 格式化與解析工具
  // =========================================================================
  function formatMaintItemsForExcel(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    return items
      .map((item) => {
        if (!item || !item.name) return '';
        const hasPrice = item.price !== null && item.price !== undefined && item.price !== '' && Number.isFinite(Number(item.price));
        return hasPrice ? `${item.name}($${Number(item.price)})` : item.name;
      })
      .filter(Boolean)
      .join('、');
  }

  function parseMaintItemsFromExcel(rawText) {
    const str = String(rawText || '').trim();
    if (!str) return [];

    return str
      .split(/[、,，]/)
      .map((token) => token.trim())
      .filter(Boolean)
      .map((token) => {
        const match = token.match(/^(.+?)\s*[\(（]\s*\$?\s*(\d+(?:\.\d+)?)\s*[\)）]$/);
        if (match) {
          return {
            name: match[1].trim(),
            price: Number(match[2])
          };
        }
        return {
          name: token,
          price: null
        };
      })
      .filter((item) => item.name);
  }

  function mapZhToExpenseCategory(raw) {
    const text = String(raw || '').trim().toLowerCase();
    if (text === 'toll' || text.includes('過路') || text.includes('etag') || text.includes('etc')) {
      return 'toll';
    }
    if (text === 'wash' || text.includes('洗車') || text.includes('美容')) {
      return 'wash';
    }
    return 'other';
  }

  function normalizeExcelDate(val) {
    if (val === null || val === undefined || val === '') return null;
    const XLSX = ensureXLSX();

    // 1. Excel 數字序號日期
    if (typeof val === 'number' && Number.isFinite(val)) {
      const parsed = XLSX.SSF && XLSX.SSF.parse_date_code ? XLSX.SSF.parse_date_code(val) : null;
      if (parsed && parsed.y && parsed.m && parsed.d) {
        const y = String(parsed.y).padStart(4, '0');
        const m = String(parsed.m).padStart(2, '0');
        const d = String(parsed.d).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
      return null;
    }

    // 2. Date 物件
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }

    // 3. 字串日期（支援 YYYY-MM-DD、YYYY/M/D、民國年 YYY/M/D）
    const str = String(val).trim();
    const isoMatch = str.match(/^(\d{2,4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (isoMatch) {
      let year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (year < 1911) {
        year += 1911;
      }
      if (year >= 1970 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    return null;
  }

  function parsePositiveNumber(val) {
    if (val === null || val === undefined || val === '') return null;
    const cleaned = String(val).replace(/[,$\sNT]/gi, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  function parseFullTankFlag(val) {
    if (val === null || val === undefined || val === '') return true;
    const s = String(val).trim().toLowerCase();
    if (['否', '未加滿', 'false', '0', 'no', 'n'].includes(s)) return false;
    return true;
  }

  function normalizeFuelType(val) {
    const s = String(val || '').trim();
    if (s.includes('92')) return '92';
    if (s.includes('98')) return '98';
    if (s.includes('柴')) return '柴油';
    return '95';
  }

  // =========================================================================
  // 1. 匯出 4 工作表 Excel (.xlsx) 並支援 Android Web Share API
  // =========================================================================
  async function exportToExcel() {
    const XLSX = ensureXLSX();
    const DB = getDB();

    const [fuelRecords, maintRecords, expenseRecords] = await Promise.all([
      DB.getActiveFuelRecords(),
      DB.getActiveMaintenanceRecords(),
      DB.getActiveExpenseRecords()
    ]);

    const fuelCalc = DB.calculateFuelEfficiency(fuelRecords);

    // 排序：日期倒序、里程倒序
    const sortDesc = (a, b) => {
      if (a.date !== b.date) return (b.date || '').localeCompare(a.date || '');
      return (Number(b.odometer) || 0) - (Number(a.odometer) || 0);
    };

    const sortedFuel = fuelRecords.slice().sort(sortDesc);
    const sortedMaint = maintRecords.slice().sort(sortDesc);
    const sortedExpense = expenseRecords.slice().sort(sortDesc);

    // 工作表 1：加油明細
    const fuelSheetData = [
      ['日期', '里程(km)', '油品', '總金額', '公升數', '單價', '是否加滿', '區間油耗(km/L)', '加油站', '備註'],
      ...sortedFuel.map((r) => {
        const effInfo = fuelCalc.efficiencyMap.get(r.uuid) || { fuelEfficiency: null, status: 'baseline' };
        const effDisplay =
          effInfo.status === 'settled' && effInfo.fuelEfficiency !== null
            ? effInfo.fuelEfficiency
            : effInfo.status === 'pending'
              ? '待加滿結算'
              : '--';
        return [
          r.date || '',
          Number(r.odometer) || 0,
          r.fuelType || '95',
          Number(r.totalCost) || 0,
          Number(r.liters) || 0,
          Number(r.unitPrice) || 0,
          r.isFullTank ? '是' : '否',
          effDisplay,
          r.station || '',
          r.note || ''
        ];
      })
    ];

    // 工作表 2：保養維修
    const maintSheetData = [
      ['日期', '里程(km)', '類型', '分類', '施工項目明細', '實付總金額', '服務廠', '備註'],
      ...sortedMaint.map((r) => [
        r.date || '',
        Number(r.odometer) || 0,
        r.type === 'repair' ? '故障維修' : '定期保養',
        r.category || '',
        formatMaintItemsForExcel(r.items),
        Number(r.totalCost) || 0,
        r.shop || '',
        r.note || ''
      ])
    ];

    // 工作表 3：其他開銷
    const expenseSheetData = [
      ['日期', '分類', '項目名稱', '金額', '里程(km)', '備註'],
      ...sortedExpense.map((r) => [
        r.date || '',
        EXPENSE_TO_ZH[r.category] || '其他',
        r.note || '',
        Number(r.totalCost) || 0,
        r.odometer ? Number(r.odometer) : '',
        ''
      ])
    ];

    // 工作表 4：年度統計
    const yearsSet = new Set();
    [...sortedFuel, ...sortedMaint, ...sortedExpense].forEach((r) => {
      const y = (r.date || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
    const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));

    const yearlyRows = years.map((year) => {
      const yFuel = sortedFuel.filter((r) => (r.date || '').startsWith(year));
      const yMaint = sortedMaint.filter((r) => (r.date || '').startsWith(year));
      const yExp = sortedExpense.filter((r) => (r.date || '').startsWith(year));

      const odos = [
        ...yFuel.map((r) => Number(r.odometer)),
        ...yMaint.map((r) => Number(r.odometer)),
        ...yExp.map((r) => Number(r.odometer))
      ].filter((v) => Number.isFinite(v) && v > 0);

      const distance = odos.length >= 2 ? Math.max(...odos) - Math.min(...odos) : 0;
      const fuelCost = yFuel.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const totalLiters = Number(yFuel.reduce((s, r) => s + (Number(r.liters) || 0), 0).toFixed(2));

      // 年度加權平均油耗：彙整該年度已結算區間
      const ySegments = fuelCalc.settledSegments.filter((seg) => (seg.date || '').startsWith(year));
      const segDist = ySegments.reduce((s, seg) => s + seg.distance, 0);
      const segLiters = ySegments.reduce((s, seg) => s + seg.liters, 0);
      const avgEff = segLiters > 0 ? Number((segDist / segLiters).toFixed(2)) : '--';

      const maintCost = yMaint.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const expCost = yExp.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const totalCost = fuelCost + maintCost + expCost;
      const costPerKm = distance > 0 ? Number((totalCost / distance).toFixed(2)) : '--';

      return [year, distance, fuelCost, totalLiters, avgEff, maintCost, expCost, totalCost, costPerKm];
    });

    const summarySheetData = [
      ['年份', '行駛里程(km)', '加油總金額', '總公升數', '年度平均油耗(km/L)', '保養維修總金額', '其他開銷總金額', '年度總開銷', '每公里成本(NT$/km)'],
      ...yearlyRows
    ];

    const wb = XLSX.utils.book_new();

    const wsFuel = XLSX.utils.aoa_to_sheet(fuelSheetData);
    wsFuel['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 10 }, { wch: 10 },
      { wch: 9 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 24 }
    ];
    XLSX.utils.book_append_sheet(wb, wsFuel, '加油明細');

    const wsMaint = XLSX.utils.aoa_to_sheet(maintSheetData);
    wsMaint['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 12 },
      { wch: 34 }, { wch: 12 }, { wch: 16 }, { wch: 24 }
    ];
    XLSX.utils.book_append_sheet(wb, wsMaint, '保養維修');

    const wsExp = XLSX.utils.aoa_to_sheet(expenseSheetData);
    wsExp['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 26 }, { wch: 10 }, { wch: 12 }, { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, wsExp, '其他開銷');

    const wsSummary = XLSX.utils.aoa_to_sheet(summarySheetData);
    wsSummary['!cols'] = [
      { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 11 },
      { wch: 18 }, { wch: 15 }, { wch: 15 }, { wch: 13 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, '年度統計');

    const filename = `CarLog_${getTodayStamp()}.xlsx`;
    const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

    // 優先透過 GAS 直傳至 Google 雲端硬碟 CarLog_Backups/
    const settings = await DB.getSettings();
    const gasUrl = String(settings.gasUrl || '').trim();
    const gasToken = String(settings.gasToken || '').trim();

    if (navigator.onLine && gasUrl && gasToken) {
      try {
        const bytes = new Uint8Array(arrayBuffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        const base64Data = btoa(binary);

        const res = await callGasApi(
          gasUrl,
          gasToken,
          'upload_excel',
          { fileName: filename, base64Data },
          30000
        );
        return {
          method: 'drive',
          filename: (res && res.fileName) || filename,
          fileUrl: (res && res.fileUrl) || ''
        };
      } catch (err) {
        // 雲端上傳失敗時自動降級本機下載，確保使用者仍能取得報表
        XLSX.writeFile(wb, filename);
        return {
          method: 'download_fallback',
          filename,
          error: (err && err.message) || '雲端上傳失敗'
        };
      }
    }

    // 未設定 GAS 或離線時，直接下載至本機
    XLSX.writeFile(wb, filename);
    return {
      method: 'download',
      filename,
      reason: !navigator.onLine ? 'offline' : 'no_gas'
    };
  }

  // =========================================================================
  // 2. 下載標準匯入範本（CarLog_Import_Template.xlsx）
  // =========================================================================
  function downloadImportTemplate() {
    const XLSX = ensureXLSX();
    const wb = XLSX.utils.book_new();

    const wsFuel = XLSX.utils.aoa_to_sheet([
      ['日期', '里程(km)', '油品', '總金額', '公升數', '單價', '是否加滿', '加油站', '備註'],
      ['2026-12-01', 10000, '95', 1085, 35.0, 31.0, '是', '中油直營站', '範例列（可直接修改或刪除）']
    ]);
    wsFuel['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 10 },
      { wch: 10 }, { wch: 9 }, { wch: 10 }, { wch: 16 }, { wch: 28 }
    ];
    XLSX.utils.book_append_sheet(wb, wsFuel, '加油明細');

    const wsMaint = XLSX.utils.aoa_to_sheet([
      ['日期', '里程(km)', '類型', '分類', '施工項目明細', '實付總金額', '服務廠', '備註'],
      ['2026-12-05', 10200, '定期保養', '定期保養', '機油($1600)、機油芯($350)、空氣濾網', 2450, '原廠服務廠', '範例列：單價可省略']
    ]);
    wsMaint['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 12 },
      { wch: 34 }, { wch: 12 }, { wch: 16 }, { wch: 26 }
    ];
    XLSX.utils.book_append_sheet(wb, wsMaint, '保養維修');

    const wsExp = XLSX.utils.aoa_to_sheet([
      ['日期', '分類', '項目名稱', '金額', '里程(km)', '備註'],
      ['2026-12-10', '過路費', 'eTag 國道儲值', 400, '', '範例列：分類可填 過路費/洗車/其他']
    ]);
    wsExp['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 24 }, { wch: 10 }, { wch: 12 }, { wch: 30 }
    ];
    XLSX.utils.book_append_sheet(wb, wsExp, '其他開銷');

    const filename = 'CarLog_Import_Template.xlsx';
    XLSX.writeFile(wb, filename);
    return filename;
  }

  // =========================================================================
  // 3. 解析並批次匯入 Excel / CSV（支援 .xlsx / .xls / .csv）
  // =========================================================================
  function getField(row, candidates) {
    for (const key of candidates) {
      if (Object.prototype.hasOwnProperty.call(row, key) && row[key] !== '' && row[key] !== undefined) {
        return row[key];
      }
    }
    return undefined;
  }

  function detectSheetKind(sheetName, rows) {
    const name = String(sheetName || '').trim();
    if (name.includes('加油')) return 'fuel';
    if (name.includes('保養') || name.includes('維修')) return 'maintenance';
    if (name.includes('其他') || name.includes('開銷')) return 'expense';
    if (name.includes('年度') || name.includes('統計')) return 'ignore';

    // CSV 或自訂工作表名：依欄位名稱自動判斷
    if (rows && rows.length > 0) {
      const keys = Object.keys(rows[0]).join(' ');
      if (keys.includes('公升') || keys.includes('油品')) return 'fuel';
      if (keys.includes('施工項目') || keys.includes('服務廠')) return 'maintenance';
      if (keys.includes('項目名稱') || keys.includes('分類')) return 'expense';
    }
    return 'ignore';
  }

  async function parseExcelFile(file) {
    const XLSX = ensureXLSX();
    const arrayBuffer = await file.arrayBuffer();
    const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });

    const fuelToImport = [];
    const maintToImport = [];
    const expenseToImport = [];
    let skippedCount = 0;

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
      if (!rows || rows.length === 0) continue;

      const kind = detectSheetKind(sheetName, rows);
      if (kind === 'ignore') continue;

      for (const row of rows) {
        // 忽略全空列
        const hasAnyValue = Object.values(row).some((v) => String(v || '').trim() !== '');
        if (!hasAnyValue) continue;

        if (kind === 'fuel') {
          const date = normalizeExcelDate(getField(row, ['日期', 'date']));
          const odometer = parsePositiveNumber(getField(row, ['里程(km)', '里程', '總里程', 'odometer']));
          const totalCost = parsePositiveNumber(getField(row, ['總金額', '金額', 'totalCost']));
          const liters = parsePositiveNumber(getField(row, ['公升數', '公升', 'liters']));
          let unitPrice = parsePositiveNumber(getField(row, ['單價', 'unitPrice']));

          if (!date || !odometer || odometer <= 0 || totalCost === null || totalCost < 0 || !liters || liters <= 0) {
            skippedCount += 1;
            continue;
          }

          if (unitPrice === null || unitPrice <= 0) {
            unitPrice = Number((totalCost / liters).toFixed(2));
          }

          fuelToImport.push({
            date,
            odometer: Number(odometer),
            fuelType: normalizeFuelType(getField(row, ['油品', 'fuelType'])),
            totalCost: Number(totalCost),
            liters: Number(Number(liters).toFixed(3)),
            unitPrice: Number(Number(unitPrice).toFixed(2)),
            isFullTank: parseFullTankFlag(getField(row, ['是否加滿', '加滿', 'isFullTank'])),
            station: String(getField(row, ['加油站', 'station']) || '').trim(),
            note: String(getField(row, ['備註', 'note']) || '').trim()
          });
        } else if (kind === 'maintenance') {
          const date = normalizeExcelDate(getField(row, ['日期', 'date']));
          const odometer = parsePositiveNumber(getField(row, ['里程(km)', '進廠里程', '里程', 'odometer']));
          const totalCost = parsePositiveNumber(getField(row, ['實付總金額', '總金額', '金額', 'totalCost']));
          const rawItems = getField(row, ['施工項目明細', '施工項目', '項目', 'items']);
          const items = parseMaintItemsFromExcel(rawItems);

          if (!date || !odometer || odometer <= 0 || totalCost === null || totalCost < 0 || items.length === 0) {
            skippedCount += 1;
            continue;
          }

          const rawType = String(getField(row, ['類型', 'type']) || '').trim().toLowerCase();
          const type = rawType.includes('維修') || rawType === 'repair' ? 'repair' : 'periodic';
          const category = String(getField(row, ['分類', 'category']) || (type === 'repair' ? '其他' : '定期保養')).trim();

          maintToImport.push({
            date,
            odometer: Number(odometer),
            type,
            category,
            items,
            totalCost: Number(totalCost),
            photos: [],
            shop: String(getField(row, ['服務廠', '車行', 'shop']) || '').trim(),
            note: String(getField(row, ['備註', 'note']) || '').trim()
          });
        } else if (kind === 'expense') {
          const date = normalizeExcelDate(getField(row, ['日期', 'date']));
          const totalCost = parsePositiveNumber(getField(row, ['金額', '總金額', 'totalCost']));
          const rawCat = getField(row, ['分類', 'category']);
          const itemTitle = String(getField(row, ['項目名稱', '項目', '項目與備註']) || '').trim();
          const extraNote = String(getField(row, ['備註', 'note']) || '').trim();
          const odoVal = parsePositiveNumber(getField(row, ['里程(km)', '里程', 'odometer']));

          if (!date || totalCost === null || totalCost < 0) {
            skippedCount += 1;
            continue;
          }

          const combinedNote =
            itemTitle && extraNote && itemTitle !== extraNote
              ? `${itemTitle}（${extraNote}）`
              : itemTitle || extraNote || EXPENSE_TO_ZH[mapZhToExpenseCategory(rawCat)];

          expenseToImport.push({
            date,
            category: mapZhToExpenseCategory(rawCat),
            totalCost: Number(totalCost),
            note: combinedNote,
            odometer: odoVal && odoVal > 0 ? Number(odoVal) : null
          });
        }
      }
    }

    return {
      fuel: fuelToImport,
      maintenance: maintToImport,
      expense: expenseToImport,
      skippedCount
    };
  }

  async function commitImportedRecords(parsed) {
    const DB = getDB();
    const now = Date.now();

    const fuelRows = parsed.fuel.map((r, idx) => ({
      ...r,
      uuid: DB.generateUUID(),
      vehicleId: DEFAULT_VEHICLE_ID,
      updatedAt: now + idx,
      isDeleted: false
    }));

    const maintRows = parsed.maintenance.map((r, idx) => ({
      ...r,
      uuid: DB.generateUUID(),
      vehicleId: DEFAULT_VEHICLE_ID,
      updatedAt: now + idx,
      isDeleted: false
    }));

    const expenseRows = parsed.expense.map((r, idx) => ({
      ...r,
      uuid: DB.generateUUID(),
      vehicleId: DEFAULT_VEHICLE_ID,
      updatedAt: now + idx,
      isDeleted: false
    }));

    await DB.db.transaction(
      'rw',
      DB.db.fuel_records,
      DB.db.maintenance_records,
      DB.db.expense_records,
      DB.db.settings,
      async () => {
        if (fuelRows.length > 0) await DB.db.fuel_records.bulkPut(fuelRows);
        if (maintRows.length > 0) await DB.db.maintenance_records.bulkPut(maintRows);
        if (expenseRows.length > 0) await DB.db.expense_records.bulkPut(expenseRows);
        await DB.db.settings.put({
          key: 'pendingSync',
          value: true,
          updatedAt: Date.now()
        });
      }
    );

    return {
      fuelCount: fuelRows.length,
      maintCount: maintRows.length,
      expenseCount: expenseRows.length
    };
  }

  // =========================================================================
  // 4. GAS API 呼叫與 Milestone 5：AI 工單辨識（parse_receipt）
  // =========================================================================
  async function callGasApi(gasUrl, gasToken, action, extraPayload = {}, timeoutMs = 20000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          token: gasToken,
          action,
          ...extraPayload
        }),
        signal: controller ? controller.signal : undefined
      });

      const rawText = await response.text();
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch (_) {
        throw {
          isGasError: true,
          httpCode: response.status,
          message: `GAS 回傳格式異常（HTTP ${response.status}），請確認 Web App 已正確部署`
        };
      }

      if (!response.ok || !parsed || parsed.status === 'error') {
        throw {
          isGasError: true,
          code: parsed && parsed.code ? parsed.code : '',
          httpCode: (parsed && parsed.httpCode) || response.status,
          message: (parsed && parsed.message) || `GAS 請求失敗（HTTP ${response.status}）`
        };
      }

      return parsed;
    } catch (err) {
      if (err && err.isGasError) {
        throw err;
      }
      if (err && err.name === 'AbortError') {
        throw {
          isGasError: true,
          code: 'TIMEOUT',
          message: `連線逾時（超過 ${Math.round(timeoutMs / 1000)} 秒），請稍後再試`
        };
      }
      throw {
        isGasError: true,
        code: 'NETWORK_ERROR',
        message: '網路連線中斷或無法存取 GAS 網址，請確認網路與網址設定'
      };
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  function mapAiErrorToChinese(err) {
    if (!err) return 'AI 辨識失敗，請稍後再試或改為手動輸入';
    const code = String(err.code || '');
    const httpCode = Number(err.httpCode || 0);
    const rawMsg = String(err.message || '');

    if (code === 'NO_API_KEY') {
      return 'GAS 尚未設定 GEMINI_API_KEY（請至 Apps Script 專案設定 → 指令碼屬性新增）';
    }
    if (rawMsg.toLowerCase().includes('unauthorized') || rawMsg.toLowerCase().includes('invalid token')) {
      return 'GAS 存取密鑰驗證失敗，請檢查「備份設定」中的 Token';
    }
    if (httpCode === 429) {
      return 'Gemini API 請求過於頻繁或免費額度已達上限（429），請稍後再試';
    }
    if (httpCode === 503) {
      return 'Gemini 辨識服務暫時繁忙（503），請稍後再試';
    }
    if (httpCode === 404) {
      return '找不到可用的 Gemini 視覺模型（404），請檢查 GAS 模型設定';
    }
    if (code === 'TIMEOUT') {
      return 'AI 辨識逾時（超過 45 秒），建議減少照片張數或改為手動填寫';
    }
    if (code === 'NETWORK_ERROR') {
      return '網路連線中斷，無法進行 AI 辨識（您仍可手動輸入並拍照存檔）';
    }
    return rawMsg || 'AI 辨識失敗，請稍後再試或改為手動輸入';
  }

  async function parseReceiptWithAI(images) {
    if (!navigator.onLine) {
      return { ok: false, code: 'OFFLINE', error: '離線模式無法使用 AI 辨識（您仍可手動填寫並拍照存檔）' };
    }

    const DB = getDB();
    const settings = await DB.getSettings();
    const gasUrl = String(settings.gasUrl || '').trim();
    const gasToken = String(settings.gasToken || '').trim();

    if (!gasUrl || !gasToken) {
      return { ok: false, code: 'NO_GAS_CONFIG', error: '請先至「備份設定」完成 GAS 網址與存取密鑰設定' };
    }

    const validImages = (Array.isArray(images) ? images : [])
      .filter((img) => img && img.dataUrl)
      .slice(0, 3)
      .map((img) => ({
        dataUrl: img.dataUrl,
        mimeType: img.mimeType || 'image/jpeg'
      }));

    if (validImages.length === 0) {
      return { ok: false, code: 'NO_IMAGES', error: '請先上傳工單或檢查表照片' };
    }

    try {
      const res = await callGasApi(gasUrl, gasToken, 'parse_receipt', { images: validImages }, 45000);
      if (!res || !res.data) {
        return { ok: false, code: 'EMPTY_DATA', error: 'AI 未回傳有效工單資料，請確認照片是否清晰' };
      }
      return {
        ok: true,
        model: res.model || '',
        data: res.data
      };
    } catch (err) {
      return {
        ok: false,
        code: err && err.code ? err.code : 'API_ERROR',
        httpCode: err && err.httpCode ? err.httpCode : 0,
        error: mapAiErrorToChinese(err)
      };
    }
  }

  // =========================================================================
  // 5. Milestone 4：多裝置雙向同步（sync）、照片分檔上傳/延遲載入與本機 JSON 備份還原
  // =========================================================================
  async function pingGasConnection(gasUrl, gasToken) {
    if (!navigator.onLine) {
      return { ok: false, error: '目前處於離線狀態，無法驗證 GAS 連線' };
    }
    const url = String(gasUrl || '').trim();
    const token = String(gasToken || '').trim();
    if (!url || !token) {
      return { ok: false, error: 'GAS 網址或存取密鑰不可為空' };
    }
    try {
      const res = await callGasApi(url, token, 'ping', {}, 15000);
      return { ok: true, timestamp: res.timestamp || new Date().toISOString() };
    } catch (err) {
      return { ok: false, error: (err && err.message) || '連線驗證失敗，請檢查網址與密鑰' };
    }
  }

  async function uploadPendingPhotos_(gasUrl, gasToken) {
    const DB = getDB();
    const allPhotos = await DB.db.photos.toArray();
    const pendingPhotos = allPhotos.filter((p) => p && !p.isDeleted && !p.driveFileId && p.dataUrl);
    if (pendingPhotos.length === 0) return 0;

    let uploadedCount = 0;

    for (const photo of pendingPhotos) {
      try {
        const parentRecord = photo.recordUuid
          ? await DB.db.maintenance_records.get(photo.recordUuid)
          : null;

        const res = await callGasApi(
          gasUrl,
          gasToken,
          'upload_photo',
          {
            photoId: photo.uuid,
            dataUrl: photo.dataUrl,
            date: parentRecord ? parentRecord.date : '',
            label: parentRecord ? parentRecord.category || '保養單據' : '保養單據',
            fileName: photo.name || `${photo.uuid}.jpg`
          },
          30000
        );

        if (res && res.driveFileId) {
          const now = Date.now();
          await DB.db.transaction('rw', DB.db.photos, DB.db.maintenance_records, async () => {
            await DB.db.photos.put({
              ...photo,
              driveFileId: res.driveFileId,
              name: res.fileName || photo.name,
              updatedAt: now
            });

            if (parentRecord && !parentRecord.isDeleted) {
              const idxList = Array.isArray(parentRecord.photos) ? parentRecord.photos.slice() : [];
              let found = false;
              const updatedList = idxList.map((entry) => {
                if (entry && entry.photoId === photo.uuid) {
                  found = true;
                  return {
                    ...entry,
                    driveFileId: res.driveFileId,
                    name: res.fileName || entry.name || photo.name
                  };
                }
                return entry;
              });
              if (!found) {
                updatedList.push({
                  photoId: photo.uuid,
                  driveFileId: res.driveFileId,
                  name: res.fileName || photo.name
                });
              }
              await DB.db.maintenance_records.put({
                ...parentRecord,
                photos: updatedList,
                updatedAt: now
              });
            }
          });
          uploadedCount += 1;
        }
      } catch (err) {
        console.warn('單張照片上傳略過，將於下次同步重試：', photo.uuid, err);
      }
    }

    return uploadedCount;
  }

  async function syncWithCloud({ silent = false } = {}) {
    if (!navigator.onLine) {
      return {
        ok: false,
        skipped: true,
        code: 'OFFLINE',
        error: '目前處於離線狀態，待恢復連線後將自動同步'
      };
    }

    const DB = getDB();
    const settings = await DB.getSettings();
    const gasUrl = String(settings.gasUrl || '').trim();
    const gasToken = String(settings.gasToken || '').trim();

    if (!gasUrl || !gasToken) {
      return {
        ok: false,
        skipped: silent,
        code: 'NO_GAS_CONFIG',
        error: '請先至「設定」填寫 GAS Web App URL 與存取密鑰'
      };
    }

    try {
      // 1. 先上傳未同步的本地照片至 CarLog_Backups/Photos/
      const uploadedPhotos = await uploadPendingPhotos_(gasUrl, gasToken);

      // 2. 收集本地 4 張表（含軟刪除紀錄）與非敏感設定
      const [allSettings, fuelRecords, maintRecords, expenseRecords, reminders] = await Promise.all([
        DB.db.settings.toArray(),
        DB.db.fuel_records.toArray(),
        DB.db.maintenance_records.toArray(),
        DB.db.expense_records.toArray(),
        DB.db.reminders.toArray()
      ]);

      const cloudSafeSettings = allSettings.filter(
        (item) => item && item.key && !LOCAL_ONLY_SETTING_KEYS.includes(item.key)
      );

      const payloadData = {
        settings: cloudSafeSettings,
        fuel_records: fuelRecords,
        maintenance_records: maintRecords,
        expense_records: expenseRecords,
        reminders
      };

      // 3. 呼叫 GAS 執行 Last-Write-Wins 雙向合併
      const res = await callGasApi(gasUrl, gasToken, 'sync', { data: payloadData }, 30000);
      const merged = (res && res.data) || {};
      const syncedTimestamp = (res && res.timestamp) || new Date().toISOString();
      const now = Date.now();

      // 4. 將合併結果寫回本地 IndexedDB（保留本機 GAS 連線設定不覆蓋）
      await DB.db.transaction(
        'rw',
        DB.db.settings,
        DB.db.fuel_records,
        DB.db.maintenance_records,
        DB.db.expense_records,
        DB.db.reminders,
        async () => {
          if (Array.isArray(merged.fuel_records) && merged.fuel_records.length > 0) {
            await DB.db.fuel_records.bulkPut(merged.fuel_records);
          }
          if (Array.isArray(merged.maintenance_records) && merged.maintenance_records.length > 0) {
            await DB.db.maintenance_records.bulkPut(merged.maintenance_records);
          }
          if (Array.isArray(merged.expense_records) && merged.expense_records.length > 0) {
            await DB.db.expense_records.bulkPut(merged.expense_records);
          }
          if (Array.isArray(merged.reminders) && merged.reminders.length > 0) {
            await DB.db.reminders.bulkPut(merged.reminders);
          }

          const safeMergedSettings = (Array.isArray(merged.settings) ? merged.settings : []).filter(
            (item) => item && item.key && !LOCAL_ONLY_SETTING_KEYS.includes(item.key)
          );
          if (safeMergedSettings.length > 0) {
            await DB.db.settings.bulkPut(safeMergedSettings);
          }

          await DB.db.settings.bulkPut([
            { key: 'pendingSync', value: false, updatedAt: now },
            { key: 'lastBackupAt', value: syncedTimestamp, updatedAt: now }
          ]);
        }
      );

      return {
        ok: true,
        timestamp: syncedTimestamp,
        uploadedPhotos
      };
    } catch (err) {
      return {
        ok: false,
        code: (err && err.code) || 'SYNC_ERROR',
        error: (err && err.message) || '雲端雙向同步失敗，請稍後再試'
      };
    }
  }

  async function ensureLocalPhoto(photoMeta, recordUuid) {
    if (!photoMeta || !photoMeta.photoId) return null;
    const DB = getDB();

    const existing = await DB.db.photos.get(photoMeta.photoId);
    if (existing && !existing.isDeleted && existing.dataUrl) {
      return existing;
    }

    if (!photoMeta.driveFileId || !navigator.onLine) {
      return null;
    }

    const settings = await DB.getSettings();
    const gasUrl = String(settings.gasUrl || '').trim();
    const gasToken = String(settings.gasToken || '').trim();
    if (!gasUrl || !gasToken) return null;

    try {
      const res = await callGasApi(
        gasUrl,
        gasToken,
        'get_photo',
        {
          photoId: photoMeta.photoId,
          driveFileId: photoMeta.driveFileId
        },
        25000
      );

      if (!res || !res.dataUrl) return null;

      const base64Len = res.dataUrl.length - (res.dataUrl.indexOf(',') + 1);
      const sizeKB = Math.max(1, Math.round((base64Len * 3) / 4 / 1024));

      const cachedPhoto = {
        uuid: photoMeta.photoId,
        recordUuid: recordUuid || '',
        dataUrl: res.dataUrl,
        name: res.fileName || photoMeta.name || `${photoMeta.photoId}.jpg`,
        width: 0,
        height: 0,
        sizeKB,
        driveFileId: photoMeta.driveFileId,
        updatedAt: Date.now(),
        isDeleted: false
      };

      await DB.db.photos.put(cachedPhoto);
      return cachedPhoto;
    } catch (err) {
      console.warn('跨裝置照片延遲下載失敗（已優雅降級）：', photoMeta.photoId, err);
      return null;
    }
  }

  async function exportToJson() {
    const DB = getDB();
    const [allSettings, fuelRecords, maintRecords, expenseRecords, reminders] = await Promise.all([
      DB.db.settings.toArray(),
      DB.db.fuel_records.toArray(),
      DB.db.maintenance_records.toArray(),
      DB.db.expense_records.toArray(),
      DB.db.reminders.toArray()
    ]);

    const safeSettings = allSettings.filter(
      (item) => item && item.key && !LOCAL_ONLY_SETTING_KEYS.includes(item.key)
    );

    const payload = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      settings: safeSettings,
      fuel_records: fuelRecords,
      maintenance_records: maintRecords,
      expense_records: expenseRecords,
      reminders
    };

    const filename = `CarLog_Export_${getTodayStamp()}.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return {
      filename,
      counts: {
        fuel: fuelRecords.filter((r) => !r.isDeleted).length,
        maintenance: maintRecords.filter((r) => !r.isDeleted).length,
        expense: expenseRecords.filter((r) => !r.isDeleted).length,
        reminders: reminders.filter((r) => !r.isDeleted).length
      }
    };
  }

  async function parseJsonBackup(file) {
    const text = await file.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {
      throw new Error('JSON 檔案格式無效，無法解析');
    }

    if (!json || typeof json !== 'object') {
      throw new Error('JSON 內容結構不正確');
    }

    const hasAnyTable = SYNC_TABLES.some((t) => Array.isArray(json[t]));
    if (!hasAnyTable) {
      throw new Error('此 JSON 檔不包含 CarLog 資料表（fuel_records / maintenance_records / expense_records / reminders）');
    }

    const cleanArray = (arr) => (Array.isArray(arr) ? arr.filter((item) => item && typeof item === 'object') : []);

    const fuel_records = cleanArray(json.fuel_records);
    const maintenance_records = cleanArray(json.maintenance_records);
    const expense_records = cleanArray(json.expense_records);
    const reminders = cleanArray(json.reminders);
    const settings = cleanArray(json.settings).filter(
      (item) => item && item.key && !LOCAL_ONLY_SETTING_KEYS.includes(item.key)
    );

    return {
      settings,
      fuel_records,
      maintenance_records,
      expense_records,
      reminders,
      counts: {
        fuel: fuel_records.filter((r) => !r.isDeleted).length,
        maintenance: maintenance_records.filter((r) => !r.isDeleted).length,
        expense: expense_records.filter((r) => !r.isDeleted).length,
        reminders: reminders.filter((r) => !r.isDeleted).length
      }
    };
  }

  async function commitJsonImport(parsed, mode = 'merge') {
    const DB = getDB();
    const now = Date.now();
    const isOverwrite = mode === 'overwrite';

    const ensureRecordMeta = (arr) =>
      arr.map((item) => ({
        ...item,
        uuid: item.uuid || DB.generateUUID(),
        vehicleId: item.vehicleId || DEFAULT_VEHICLE_ID,
        updatedAt: Number(item.updatedAt) || now,
        isDeleted: Boolean(item.isDeleted)
      }));

    const mergeLwwList = (existingList, incomingList) => {
      const map = new Map();
      existingList.forEach((item) => {
        if (item && item.uuid) map.set(item.uuid, item);
      });
      incomingList.forEach((item) => {
        if (!item || !item.uuid) return;
        const prev = map.get(item.uuid);
        if (!prev || (Number(item.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
          map.set(item.uuid, item);
        }
      });
      return Array.from(map.values());
    };

    const incomingFuel = ensureRecordMeta(parsed.fuel_records || []);
    const incomingMaint = ensureRecordMeta(parsed.maintenance_records || []);
    const incomingExp = ensureRecordMeta(parsed.expense_records || []);
    const incomingRem = ensureRecordMeta(parsed.reminders || []);
    const incomingSettings = (parsed.settings || []).filter(
      (item) => item && item.key && !LOCAL_ONLY_SETTING_KEYS.includes(item.key)
    );

    await DB.db.transaction(
      'rw',
      DB.db.settings,
      DB.db.fuel_records,
      DB.db.maintenance_records,
      DB.db.expense_records,
      DB.db.reminders,
      async () => {
        if (isOverwrite) {
          await Promise.all([
            DB.db.fuel_records.clear(),
            DB.db.maintenance_records.clear(),
            DB.db.expense_records.clear(),
            DB.db.reminders.clear()
          ]);
          if (incomingFuel.length > 0) await DB.db.fuel_records.bulkPut(incomingFuel);
          if (incomingMaint.length > 0) await DB.db.maintenance_records.bulkPut(incomingMaint);
          if (incomingExp.length > 0) await DB.db.expense_records.bulkPut(incomingExp);
          if (incomingRem.length > 0) await DB.db.reminders.bulkPut(incomingRem);
          if (incomingSettings.length > 0) await DB.db.settings.bulkPut(incomingSettings);
        } else {
          const [exFuel, exMaint, exExp, exRem, exSettings] = await Promise.all([
            DB.db.fuel_records.toArray(),
            DB.db.maintenance_records.toArray(),
            DB.db.expense_records.toArray(),
            DB.db.reminders.toArray(),
            DB.db.settings.toArray()
          ]);

          const mergedFuel = mergeLwwList(exFuel, incomingFuel);
          const mergedMaint = mergeLwwList(exMaint, incomingMaint);
          const mergedExp = mergeLwwList(exExp, incomingExp);
          const mergedRem = mergeLwwList(exRem, incomingRem);

          if (mergedFuel.length > 0) await DB.db.fuel_records.bulkPut(mergedFuel);
          if (mergedMaint.length > 0) await DB.db.maintenance_records.bulkPut(mergedMaint);
          if (mergedExp.length > 0) await DB.db.expense_records.bulkPut(mergedExp);
          if (mergedRem.length > 0) await DB.db.reminders.bulkPut(mergedRem);

          // 非敏感設定同樣採 LWW 合併
          const setMap = new Map();
          exSettings
            .filter((s) => s && s.key && !LOCAL_ONLY_SETTING_KEYS.includes(s.key))
            .forEach((s) => setMap.set(s.key, s));
          incomingSettings.forEach((s) => {
            const prev = setMap.get(s.key);
            if (!prev || (Number(s.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
              setMap.set(s.key, s);
            }
          });
          const mergedSettings = Array.from(setMap.values());
          if (mergedSettings.length > 0) await DB.db.settings.bulkPut(mergedSettings);
        }

        await DB.db.settings.put({
          key: 'pendingSync',
          value: true,
          updatedAt: Date.now()
        });
      }
    );

    return parsed.counts;
  }

  global.CarLogExport = {
    exportToExcel,
    downloadImportTemplate,
    parseExcelFile,
    commitImportedRecords,
    callGasApi,
    parseReceiptWithAI,
    pingGasConnection,
    syncWithCloud,
    ensureLocalPhoto,
    exportToJson,
    parseJsonBackup,
    commitJsonImport,
    // 供測試與除錯輔助
    _formatMaintItemsForExcel: formatMaintItemsForExcel,
    _parseMaintItemsFromExcel: parseMaintItemsFromExcel,
    _normalizeExcelDate: normalizeExcelDate,
    _mapAiErrorToChinese: mapAiErrorToChinese
  };
})(window);
