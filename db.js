/**
 * CarLog PWA — Milestone 2: Dexie.js 資料庫層、CRUD、軟刪除與核心演算法
 * 透過全域 window.CarLogDB 暴露介面（零建置純前端，不使用 ES Module）
 */

(function (global) {
  'use strict';

  const DEFAULT_VEHICLE_ID = 'default';

  const db = new Dexie('CarLogDB');

  db.version(1).stores({
    settings: 'key',
    fuel_records: '&uuid, vehicleId, date, odometer, updatedAt',
    maintenance_records: '&uuid, vehicleId, date, odometer, type, updatedAt',
    expense_records: '&uuid, vehicleId, date, category, updatedAt',
    reminders: '&uuid, vehicleId, title, updatedAt',
    photos: '&uuid, recordUuid, updatedAt'
  });

  // =========================================================================
  // 基礎工具
  // =========================================================================
  function generateUUID() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function diffDaysISO(fromISO, toISO) {
    if (!fromISO || !toISO) return 0;
    const [y1, m1, d1] = fromISO.split('-').map(Number);
    const [y2, m2, d2] = toISO.split('-').map(Number);
    const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
    const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
    return Math.floor((t2 - t1) / 86400000);
  }

  // =========================================================================
  // Settings 讀寫與首次啟動初始化
  // =========================================================================
  const DEFAULT_SETTINGS = {
    vehicleName: '我的愛車',
    plate: '',
    defaultFuelType: '95',
    tankCapacity: '',
    theme: 'dark',
    cx5Engine: 'na',
    cx5Condition: 'normal',
    gasUrl: '',
    gasToken: '',
    lastBackupAt: '',
    pendingSync: false
  };

  function buildCx5ReminderPresets({ engine = 'na', condition = 'normal', today = getTodayISO() } = {}) {
    const isSevere = condition === 'severe';
    const isTurbo = engine === 'turbo';

    return [
      {
        presetKey: 'engine_oil',
        title: '更換機油與機油濾芯',
        actionType: 'replace',
        intervalKm: isSevere ? 5000 : 10000,
        intervalDays: isSevere ? 90 : 180,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['機油', '機油芯', '機油濾芯'],
        note: isSevere
          ? '嚴苛條件（頻繁短途/市區塞車/多山路）：每 5,000 km 或 3 個月'
          : '基礎定保每 10,000 km 或 6 個月；嚴苛用車環境建議縮短為 5,000 km / 3 個月',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'tire_rotation',
        title: '輪胎對調與胎壓檢查',
        actionType: 'inspect',
        intervalKm: 10000,
        intervalDays: 0,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['輪胎對調', '輪胎'],
        note: '確保四輪磨耗均勻，胎紋低於 1.6 mm 須更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'engine_air_filter',
        title: '引擎空氣濾清器',
        actionType: 'replace',
        intervalKm: 20000,
        intervalDays: 0,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['空氣濾網', '引擎空氣濾清器', '空濾'],
        note: '建議每 20,000 ~ 40,000 km 更換；每次定保清潔檢查，視髒污提前更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'cabin_air_filter',
        title: '車室冷氣濾網',
        actionType: 'replace',
        intervalKm: 20000,
        intervalDays: 365,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['冷氣濾網', '車室冷氣濾網'],
        note: '每 20,000 km 或 1 年；視冷氣異味或風量狀況提前更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'brake_fluid',
        title: '煞車油',
        actionType: 'replace',
        intervalKm: 40000,
        intervalDays: 730,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['煞車油'],
        note: '台灣氣候潮濕易吸水變質，務必每 2 年檢測更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'drive_belt',
        title: '綜合皮帶（傳動皮帶）',
        actionType: 'inspect',
        intervalKm: 40000,
        intervalDays: 0,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['綜合皮帶', '傳動皮帶', '皮帶'],
        note: '每 40,000 ~ 60,000 km 定期檢查，發現龜裂、老化或異音時更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'spark_plugs',
        title: isTurbo ? '火星塞（2.5T 渦輪）' : '火星塞（2.0 / 2.5 NA）',
        actionType: 'replace',
        intervalKm: isTurbo ? 64000 : 120000,
        intervalDays: 0,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['火星塞'],
        note: isTurbo
          ? '渦輪車型點火負荷較高，建議每 64,000 km 更換'
          : '自然進氣車型建議每 120,000 km 更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'coolant_fl22',
        title: '引擎冷卻水（FL-22）',
        actionType: 'replace',
        intervalKm: 100000,
        intervalDays: 1825,
        firstIntervalKm: 200000,
        firstIntervalDays: 3650,
        linkedItems: ['水箱精', '冷卻水', 'FL-22'],
        note: '首次 200,000 km / 10 年，之後每 100,000 km 或 5 年更換一次',
        lastDoneOdometer: 0,
        lastDoneDate: today
      },
      {
        presetKey: 'atf_fz',
        title: '自排變速箱油（ATF-FZ）',
        actionType: 'replace',
        intervalKm: 60000,
        intervalDays: 0,
        firstIntervalKm: 0,
        firstIntervalDays: 0,
        linkedItems: ['變速箱油', 'ATF'],
        note: '手冊列為免定期更換；台灣用車環境建議每 60,000 ~ 80,000 km 預防性更換',
        lastDoneOdometer: 0,
        lastDoneDate: today
      }
    ];
  }

  async function setSetting(key, value) {
    await db.settings.put({
      key,
      value,
      updatedAt: Date.now()
    });
  }

  async function markPendingSync() {
    await setSetting('pendingSync', true);
  }

  async function getSettings() {
    const rows = await db.settings.toArray();
    const result = { ...DEFAULT_SETTINGS, initialized: false, updatedAt: 0 };
    rows.forEach((row) => {
      result[row.key] = row.value;
      if (row.updatedAt && row.updatedAt > result.updatedAt) {
        result.updatedAt = row.updatedAt;
      }
    });
    return result;
  }

  async function saveSettings(partial, { markSync = true } = {}) {
    const now = Date.now();
    const entries = Object.entries(partial).map(([key, value]) => ({
      key,
      value,
      updatedAt: now
    }));
    if (markSync) {
      entries.push({ key: 'pendingSync', value: true, updatedAt: now });
    }
    await db.settings.bulkPut(entries);
    return getSettings();
  }

  async function initDB() {
    const initRow = await db.settings.get('initialized');
    if (initRow && initRow.value === true) {
      return getSettings();
    }

    const now = Date.now();
    const today = getTodayISO();

    await db.transaction('rw', db.settings, db.reminders, async () => {
      const settingEntries = Object.entries({
        ...DEFAULT_SETTINGS,
        initialized: true
      }).map(([key, value]) => ({
        key,
        value,
        updatedAt: now
      }));
      await db.settings.bulkPut(settingEntries);

      // 首次初始化建立 Mazda CX-5 原廠保養提醒（預設 NA / 一般條件）；三張紀錄表保持空白
      const existingReminders = await db.reminders.count();
      if (existingReminders === 0) {
        const presets = buildCx5ReminderPresets({ engine: 'na', condition: 'normal', today });
        await db.reminders.bulkAdd(
          presets.map((p, idx) => ({
            uuid: generateUUID(),
            vehicleId: DEFAULT_VEHICLE_ID,
            presetKey: p.presetKey,
            title: p.title,
            actionType: p.actionType,
            intervalKm: p.intervalKm,
            intervalDays: p.intervalDays,
            firstIntervalKm: p.firstIntervalKm,
            firstIntervalDays: p.firstIntervalDays,
            linkedItems: p.linkedItems,
            note: p.note,
            lastDoneOdometer: p.lastDoneOdometer,
            lastDoneDate: p.lastDoneDate,
            isActive: true,
            updatedAt: now + idx,
            isDeleted: false
          }))
        );
      }
    });

    return getSettings();
  }

  // =========================================================================
  // 查詢函式（統一 .toArray() 後於 JS 過濾 !r.isDeleted）
  // =========================================================================
  async function getActiveFuelRecords() {
    const all = await db.fuel_records.toArray();
    return all.filter((r) => !r.isDeleted);
  }

  async function getActiveMaintenanceRecords() {
    const all = await db.maintenance_records.toArray();
    return all.filter((r) => !r.isDeleted);
  }

  async function getActiveExpenseRecords() {
    const all = await db.expense_records.toArray();
    return all.filter((r) => !r.isDeleted);
  }

  async function getActiveReminders() {
    const all = await db.reminders.toArray();
    return all
      .filter((r) => !r.isDeleted)
      .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  }

  async function getPhotosByRecord(recordUuid) {
    if (!recordUuid) return [];
    const list = await db.photos.where('recordUuid').equals(recordUuid).toArray();
    return list.filter((p) => !p.isDeleted);
  }

  // =========================================================================
  // CRUD：加油紀錄（fuel_records）
  // =========================================================================
  async function saveFuelRecord(payload) {
    const now = Date.now();
    const record = {
      uuid: payload.uuid || generateUUID(),
      vehicleId: payload.vehicleId || DEFAULT_VEHICLE_ID,
      date: payload.date,
      odometer: Number(payload.odometer),
      totalCost: Number(payload.totalCost),
      liters: Number(Number(payload.liters).toFixed(3)),
      unitPrice: Number(Number(payload.unitPrice).toFixed(2)),
      isFullTank: Boolean(payload.isFullTank),
      fuelType: payload.fuelType || '95',
      station: (payload.station || '').trim(),
      note: (payload.note || '').trim(),
      updatedAt: now,
      isDeleted: false
    };

    await db.transaction('rw', db.fuel_records, db.settings, async () => {
      await db.fuel_records.put(record);
      await markPendingSync();
    });

    return record;
  }

  async function softDeleteFuelRecord(uuid) {
    const existing = await db.fuel_records.get(uuid);
    if (!existing) return;
    await db.transaction('rw', db.fuel_records, db.settings, async () => {
      await db.fuel_records.put({
        ...existing,
        isDeleted: true,
        updatedAt: Date.now()
      });
      await markPendingSync();
    });
  }

  // =========================================================================
  // CRUD：保養與維修紀錄（maintenance_records + photos + reminders 重設）
  // =========================================================================
  async function saveMaintenanceRecord(payload, photoEntries = [], resetReminderUuids = []) {
    const now = Date.now();
    const recordUuid = payload.uuid || generateUUID();

    // 整理照片輕量索引（嚴禁於 maintenance_records 存入 dataUrl / Base64）
    const normalizedPhotos = photoEntries.map((p) => {
      const photoUuid = p.uuid || generateUUID();
      return {
        uuid: photoUuid,
        recordUuid,
        dataUrl: p.dataUrl,
        name: p.name || `${photoUuid}.jpg`,
        width: p.width || 0,
        height: p.height || 0,
        sizeKB: p.sizeKB || 0,
        driveFileId: p.driveFileId || null,
        updatedAt: now,
        isDeleted: false
      };
    });

    const photoIndexes = normalizedPhotos.map((p) => ({
      photoId: p.uuid,
      driveFileId: p.driveFileId,
      name: p.name
    }));

    const record = {
      uuid: recordUuid,
      vehicleId: payload.vehicleId || DEFAULT_VEHICLE_ID,
      date: payload.date,
      odometer: Number(payload.odometer),
      type: payload.type === 'repair' ? 'repair' : 'periodic',
      category: payload.category || '定期保養',
      items: Array.isArray(payload.items) ? payload.items : [],
      totalCost: Number(payload.totalCost),
      photos: photoIndexes,
      shop: (payload.shop || '').trim(),
      note: (payload.note || '').trim(),
      updatedAt: now,
      isDeleted: false
    };

    await db.transaction('rw', db.maintenance_records, db.photos, db.reminders, db.settings, async () => {
      await db.maintenance_records.put(record);

      // 同步處理 photos 表：軟刪除已移除的照片，寫入保留/新增的照片
      const existingPhotos = await db.photos.where('recordUuid').equals(recordUuid).toArray();
      const keptIds = new Set(normalizedPhotos.map((p) => p.uuid));

      for (const oldPhoto of existingPhotos) {
        if (!oldPhoto.isDeleted && !keptIds.has(oldPhoto.uuid)) {
          await db.photos.put({
            ...oldPhoto,
            isDeleted: true,
            updatedAt: now
          });
        }
      }

      if (normalizedPhotos.length > 0) {
        await db.photos.bulkPut(normalizedPhotos);
      }

      // 若勾選同步重設保養提醒，更新 lastDoneOdometer / lastDoneDate / updatedAt
      // 補登防呆：若該提醒已有更新的完成里程（lastDoneOdometer > record.odometer），則略過不覆蓋
      const resetResult = { resetCount: 0, skippedReminders: [] };
      if (record.type === 'periodic' && Array.isArray(resetReminderUuids) && resetReminderUuids.length > 0) {
        for (const remUuid of resetReminderUuids) {
          const rem = await db.reminders.get(remUuid);
          if (rem && !rem.isDeleted) {
            const prevOdo = Number(rem.lastDoneOdometer) || 0;
            if (prevOdo > 0 && record.odometer < prevOdo) {
              resetResult.skippedReminders.push(rem.title || '未命名提醒');
              continue;
            }
            await db.reminders.put({
              ...rem,
              lastDoneOdometer: record.odometer,
              lastDoneDate: record.date,
              updatedAt: now
            });
            resetResult.resetCount += 1;
          }
        }
      }

      await markPendingSync();
      record._resetResult = resetResult;
    });

    return record;
  }

  async function softDeleteMaintenanceRecord(uuid) {
    const existing = await db.maintenance_records.get(uuid);
    if (!existing) return;
    const now = Date.now();

    await db.transaction('rw', db.maintenance_records, db.photos, db.settings, async () => {
      await db.maintenance_records.put({
        ...existing,
        isDeleted: true,
        updatedAt: now
      });

      // 同步軟刪除關聯的 photos
      const linkedPhotos = await db.photos.where('recordUuid').equals(uuid).toArray();
      for (const photo of linkedPhotos) {
        if (!photo.isDeleted) {
          await db.photos.put({
            ...photo,
            isDeleted: true,
            updatedAt: now
          });
        }
      }

      await markPendingSync();
    });
  }

  // =========================================================================
  // CRUD：過路費 / 洗車 / 其他開銷（expense_records）
  // =========================================================================
  async function saveExpenseRecord(payload) {
    const now = Date.now();
    const rawOdo = payload.odometer;
    const odometer = rawOdo !== '' && rawOdo !== null && rawOdo !== undefined && Number(rawOdo) > 0
      ? Number(rawOdo)
      : null;

    const validCategories = ['toll', 'wash', 'other'];
    const category = validCategories.includes(payload.category) ? payload.category : 'other';

    const record = {
      uuid: payload.uuid || generateUUID(),
      vehicleId: payload.vehicleId || DEFAULT_VEHICLE_ID,
      date: payload.date,
      category,
      totalCost: Number(payload.totalCost),
      note: (payload.note || '').trim(),
      odometer,
      updatedAt: now,
      isDeleted: false
    };

    await db.transaction('rw', db.expense_records, db.settings, async () => {
      await db.expense_records.put(record);
      await markPendingSync();
    });

    return record;
  }

  async function softDeleteExpenseRecord(uuid) {
    const existing = await db.expense_records.get(uuid);
    if (!existing) return;
    await db.transaction('rw', db.expense_records, db.settings, async () => {
      await db.expense_records.put({
        ...existing,
        isDeleted: true,
        updatedAt: Date.now()
      });
      await markPendingSync();
    });
  }

  // =========================================================================
  // CRUD：保養提醒規則（reminders）
  // =========================================================================
  function normalizeLinkedItems(raw) {
    if (Array.isArray(raw)) {
      return raw.map((s) => String(s || '').trim()).filter(Boolean);
    }
    if (typeof raw === 'string') {
      return raw
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return [];
  }

  async function saveReminder(payload) {
    const now = Date.now();
    const existing = payload.uuid ? await db.reminders.get(payload.uuid) : null;
    const actionType = payload.actionType === 'inspect' ? 'inspect' : 'replace';

    const reminder = {
      uuid: payload.uuid || generateUUID(),
      vehicleId: payload.vehicleId || DEFAULT_VEHICLE_ID,
      presetKey: payload.presetKey !== undefined ? String(payload.presetKey || '') : (existing?.presetKey || ''),
      title: (payload.title || '').trim(),
      actionType,
      intervalKm: Math.max(0, Number(payload.intervalKm) || 0),
      intervalDays: Math.max(0, Number(payload.intervalDays) || 0),
      firstIntervalKm: Math.max(0, Number(payload.firstIntervalKm) || 0),
      firstIntervalDays: Math.max(0, Number(payload.firstIntervalDays) || 0),
      linkedItems: normalizeLinkedItems(payload.linkedItems),
      note: (payload.note || '').trim(),
      lastDoneOdometer: Math.max(0, Number(payload.lastDoneOdometer) || 0),
      lastDoneDate: payload.lastDoneDate || getTodayISO(),
      isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : true,
      updatedAt: now,
      isDeleted: false
    };

    await db.transaction('rw', db.reminders, db.settings, async () => {
      await db.reminders.put(reminder);
      await markPendingSync();
    });

    return reminder;
  }

  function matchLegacyReminderToPresetKey(rem) {
    if (!rem) return null;
    if (rem.presetKey) return rem.presetKey;
    const t = String(rem.title || '').toLowerCase();
    if (t.includes('機油')) return 'engine_oil';
    if (t.includes('輪胎對調') || t.includes('胎壓')) return 'tire_rotation';
    if (t.includes('冷氣濾網') || t.includes('車室')) return 'cabin_air_filter';
    if (t.includes('空氣濾') || t.includes('空濾')) return 'engine_air_filter';
    if (t.includes('煞車油')) return 'brake_fluid';
    if (t.includes('皮帶')) return 'drive_belt';
    if (t.includes('火星塞')) return 'spark_plugs';
    if (t.includes('冷卻水') || t.includes('水箱精') || t.includes('fl-22')) return 'coolant_fl22';
    if (t.includes('變速箱油') || t.includes('atf')) return 'atf_fz';
    return null;
  }

  async function applyCx5ReminderPreset({ engine = 'na', condition = 'normal' } = {}) {
    const now = Date.now();
    const today = getTodayISO();
    const presets = buildCx5ReminderPresets({ engine, condition, today });
    let addedCount = 0;
    let updatedCount = 0;

    await db.transaction('rw', db.reminders, db.settings, async () => {
      const existingAll = (await db.reminders.toArray()).filter((r) => !r.isDeleted);
      const existingByKey = new Map();
      existingAll.forEach((rem) => {
        const key = matchLegacyReminderToPresetKey(rem);
        if (key && !existingByKey.has(key)) {
          existingByKey.set(key, rem);
        }
      });

      const toPut = [];
      presets.forEach((p, idx) => {
        const matched = existingByKey.get(p.presetKey);
        if (matched) {
          toPut.push({
            ...matched,
            presetKey: p.presetKey,
            title: p.title,
            actionType: p.actionType,
            intervalKm: p.intervalKm,
            intervalDays: p.intervalDays,
            firstIntervalKm: p.firstIntervalKm,
            firstIntervalDays: p.firstIntervalDays,
            linkedItems: p.linkedItems,
            note: p.note,
            updatedAt: now + idx,
            isDeleted: false
          });
          updatedCount += 1;
        } else {
          toPut.push({
            uuid: generateUUID(),
            vehicleId: DEFAULT_VEHICLE_ID,
            presetKey: p.presetKey,
            title: p.title,
            actionType: p.actionType,
            intervalKm: p.intervalKm,
            intervalDays: p.intervalDays,
            firstIntervalKm: p.firstIntervalKm,
            firstIntervalDays: p.firstIntervalDays,
            linkedItems: p.linkedItems,
            note: p.note,
            lastDoneOdometer: 0,
            lastDoneDate: today,
            isActive: true,
            updatedAt: now + idx,
            isDeleted: false
          });
          addedCount += 1;
        }
      });

      if (toPut.length > 0) {
        await db.reminders.bulkPut(toPut);
      }

      await db.settings.bulkPut([
        { key: 'cx5Engine', value: engine === 'turbo' ? 'turbo' : 'na', updatedAt: now },
        { key: 'cx5Condition', value: condition === 'severe' ? 'severe' : 'normal', updatedAt: now },
        { key: 'pendingSync', value: true, updatedAt: now }
      ]);
    });

    return {
      addedCount,
      updatedCount,
      totalPresetCount: presets.length
    };
  }

  async function softDeleteReminder(uuid) {
    const existing = await db.reminders.get(uuid);
    if (!existing) return;
    await db.transaction('rw', db.reminders, db.settings, async () => {
      await db.reminders.put({
        ...existing,
        isDeleted: true,
        updatedAt: Date.now()
      });
      await markPendingSync();
    });
  }

  // =========================================================================
  // 核心演算法 1：真實區間油耗演算法（km/L）
  // 嚴格依 SPEC.md 4.1 實作：
  // 1. 排除已刪除，依 odometer 升冪（同里程依 date、updatedAt 升冪）
  // 2. lastFullOdometer === null -> 標記 null（顯示 --）；若加滿則建立基準點
  // 3. 之後每次累加 liters；未加滿標記待加滿結算；加滿時計算 distance / accumulatedLiters
  // =========================================================================
  function calculateFuelEfficiency(fuelRecords) {
    const sorted = fuelRecords
      .filter((r) => !r.isDeleted)
      .slice()
      .sort((a, b) => {
        if (a.odometer !== b.odometer) return a.odometer - b.odometer;
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (a.updatedAt || 0) - (b.updatedAt || 0);
      });

    let lastFullOdometer = null;
    let accumulatedLiters = 0;
    let totalSettledDistance = 0;
    let totalSettledLiters = 0;

    const settledSegments = [];
    const efficiencyMap = new Map();

    for (const r of sorted) {
      if (lastFullOdometer === null) {
        efficiencyMap.set(r.uuid, {
          fuelEfficiency: null,
          status: 'baseline' // 顯示 --
        });
        if (r.isFullTank === true) {
          lastFullOdometer = r.odometer;
          accumulatedLiters = 0;
        }
      } else {
        accumulatedLiters += Number(r.liters) || 0;

        if (r.isFullTank === false) {
          efficiencyMap.set(r.uuid, {
            fuelEfficiency: null,
            status: 'pending' // 顯示 待加滿結算
          });
        } else {
          const distance = r.odometer - lastFullOdometer;
          let eff = null;
          if (distance > 0 && accumulatedLiters > 0) {
            eff = Number((distance / accumulatedLiters).toFixed(2));
            totalSettledDistance += distance;
            totalSettledLiters += accumulatedLiters;
            settledSegments.push({
              uuid: r.uuid,
              date: r.date,
              distance,
              liters: accumulatedLiters,
              fuelEfficiency: eff
            });
          }
          efficiencyMap.set(r.uuid, {
            fuelEfficiency: eff,
            status: eff !== null ? 'settled' : 'invalid'
          });
          lastFullOdometer = r.odometer;
          accumulatedLiters = 0;
        }
      }
    }

    const overallAvg =
      totalSettledLiters > 0
        ? Number((totalSettledDistance / totalSettledLiters).toFixed(2))
        : null;

    const last5 = settledSegments.slice(-5);
    const last5Distance = last5.reduce((s, seg) => s + seg.distance, 0);
    const last5Liters = last5.reduce((s, seg) => s + seg.liters, 0);
    const recent5Avg =
      last5Liters > 0 ? Number((last5Distance / last5Liters).toFixed(2)) : null;

    return {
      efficiencyMap,
      settledSegments,
      overallAvg,
      recent5Avg
    };
  }

  // =========================================================================
  // 核心演算法 2：動態統計指標與最高里程
  // =========================================================================
  function getMaxOdometerInfo(fuelRecords, maintRecords, expenseRecords, excludeUuid = null) {
    let maxOdometer = 0;
    let latestDate = null;

    const consider = (rec) => {
      if (!rec || rec.isDeleted) return;
      if (excludeUuid && rec.uuid === excludeUuid) return;
      const odo = Number(rec.odometer);
      if (Number.isFinite(odo) && odo > 0) {
        if (odo > maxOdometer) {
          maxOdometer = odo;
        }
        if (rec.date && (!latestDate || rec.date > latestDate)) {
          latestDate = rec.date;
        }
      }
    };

    fuelRecords.forEach(consider);
    maintRecords.forEach(consider);
    expenseRecords.forEach(consider);

    return { maxOdometer, latestDate };
  }

  function computeDashboardStats(fuelRecords, maintRecords, expenseRecords) {
    const activeFuel = fuelRecords.filter((r) => !r.isDeleted);
    const activeMaint = maintRecords.filter((r) => !r.isDeleted);
    const activeExpense = expenseRecords.filter((r) => !r.isDeleted);

    const { maxOdometer } = getMaxOdometerInfo(activeFuel, activeMaint, activeExpense);

    // 最後一筆紀錄日期
    const allDates = [
      ...activeFuel.map((r) => r.date),
      ...activeMaint.map((r) => r.date),
      ...activeExpense.map((r) => r.date)
    ]
      .filter(Boolean)
      .sort();
    const lastRecordDate = allDates.length > 0 ? allDates[allDates.length - 1] : null;

    // 油耗計算
    const fuelStats = calculateFuelEfficiency(activeFuel);

    // 本年度開銷統計與每公里持有成本
    const currentYearStr = String(new Date().getFullYear());
    const yearFuel = activeFuel.filter((r) => (r.date || '').startsWith(currentYearStr));
    const yearMaint = activeMaint.filter((r) => (r.date || '').startsWith(currentYearStr));
    const yearExpense = activeExpense.filter((r) => (r.date || '').startsWith(currentYearStr));

    const yearFuelCost = yearFuel.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
    const yearMaintCost = yearMaint.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
    const yearExpenseCost = yearExpense.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
    const yearTotalCost = yearFuelCost + yearMaintCost + yearExpenseCost;

    // 期間每公里成本：優先取本年度里程區間，若本年度不足兩點則退回全期間
    const calcCostPerKm = (fList, mList, eList, totalCost) => {
      const odos = [
        ...fList.map((r) => Number(r.odometer)),
        ...mList.map((r) => Number(r.odometer)),
        ...eList.map((r) => Number(r.odometer))
      ].filter((v) => Number.isFinite(v) && v > 0);
      if (odos.length < 2) return null;
      const span = Math.max(...odos) - Math.min(...odos);
      if (span <= 0) return null;
      return Number((totalCost / span).toFixed(2));
    };

    let costPerKm = calcCostPerKm(yearFuel, yearMaint, yearExpense, yearTotalCost);
    if (costPerKm === null) {
      const allCost =
        activeFuel.reduce((s, r) => s + (Number(r.totalCost) || 0), 0) +
        activeMaint.reduce((s, r) => s + (Number(r.totalCost) || 0), 0) +
        activeExpense.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      costPerKm = calcCostPerKm(activeFuel, activeMaint, activeExpense, allCost);
    }

    return {
      currentOdometer: maxOdometer,
      lastRecordDate,
      overallAvgFuel: fuelStats.overallAvg,
      recent5AvgFuel: fuelStats.recent5Avg,
      efficiencyMap: fuelStats.efficiencyMap,
      fuelCalc: fuelStats,
      currentYear: currentYearStr,
      yearFuelCost,
      yearMaintCost,
      yearExpenseCost,
      yearTotalCost,
      costPerKm
    };
  }

  // =========================================================================
  // 核心演算法 3：雙軌保養提醒進度計算（支援首次週期、動態預警門檻、緊急度排序）
  // =========================================================================
  function evaluateReminders(reminders, currentOdometer, todayISO = getTodayISO()) {
    const stateRank = { danger: 0, warn: 1, ok: 2 };

    return reminders
      .filter((r) => !r.isDeleted && r.isActive)
      .map((rem) => {
        const lastOdo = Number(rem.lastDoneOdometer) || 0;
        const firstKm = Math.max(0, Number(rem.firstIntervalKm) || 0);
        const firstDays = Math.max(0, Number(rem.firstIntervalDays) || 0);
        const isFirstCycle = lastOdo === 0 && (firstKm > 0 || firstDays > 0);

        const effectiveIntervalKm = isFirstCycle && firstKm > 0 ? firstKm : Math.max(0, Number(rem.intervalKm) || 0);
        const effectiveIntervalDays = isFirstCycle && firstDays > 0 ? firstDays : Math.max(0, Number(rem.intervalDays) || 0);

        const hasKm = effectiveIntervalKm > 0;
        const hasDays = effectiveIntervalDays > 0;

        const usedKm = hasKm ? Math.max(0, currentOdometer - lastOdo) : 0;
        const remainingKm = hasKm ? lastOdo + effectiveIntervalKm - currentOdometer : null;
        const kmPercent = hasKm
          ? Math.max(0, Math.min(100, Math.round((usedKm / effectiveIntervalKm) * 100)))
          : null;

        const usedDays = hasDays ? Math.max(0, diffDaysISO(rem.lastDoneDate, todayISO)) : 0;
        const remainingDays = hasDays ? effectiveIntervalDays - usedDays : null;
        const daysPercent = hasDays
          ? Math.max(0, Math.min(100, Math.round((usedDays / effectiveIntervalDays) * 100)))
          : null;

        // 動態預警門檻：短週期維持 500 km / 14 天，長週期依比例提前提醒（上限 2,000 km / 30 天）
        const warnKmThreshold = hasKm
          ? Math.min(2000, Math.max(500, Math.round(effectiveIntervalKm * 0.1)))
          : 0;
        const warnDaysThreshold = hasDays
          ? Math.min(30, Math.max(14, Math.round(effectiveIntervalDays * 0.08)))
          : 0;

        const kmState = !hasKm
          ? 'ok'
          : remainingKm <= 0
            ? 'danger'
            : remainingKm <= warnKmThreshold
              ? 'warn'
              : 'ok';

        const daysState = !hasDays
          ? 'ok'
          : remainingDays <= 0
            ? 'danger'
            : remainingDays <= warnDaysThreshold
              ? 'warn'
              : 'ok';

        let overallState = 'ok';
        let statusLabel = '狀態良好';
        if (kmState === 'danger' || daysState === 'danger') {
          overallState = 'danger';
          statusLabel = '已逾期';
        } else if (kmState === 'warn' || daysState === 'warn') {
          overallState = 'warn';
          statusLabel = '即將到期';
        }

        const maxPercent = Math.max(kmPercent ?? -1, daysPercent ?? -1);

        return {
          ...rem,
          actionType: rem.actionType === 'inspect' ? 'inspect' : 'replace',
          note: rem.note || '',
          linkedItems: Array.isArray(rem.linkedItems) ? rem.linkedItems : [],
          isFirstCycle,
          effectiveIntervalKm,
          effectiveIntervalDays,
          warnKmThreshold,
          warnDaysThreshold,
          hasKm,
          hasDays,
          remainingKm,
          kmPercent,
          kmState,
          remainingDays,
          daysPercent,
          daysState,
          maxPercent,
          overallState,
          statusLabel
        };
      })
      .sort((a, b) => {
        const rankDiff = (stateRank[a.overallState] ?? 2) - (stateRank[b.overallState] ?? 2);
        if (rankDiff !== 0) return rankDiff;
        if (b.maxPercent !== a.maxPercent) return b.maxPercent - a.maxPercent;
        const remKmA = a.remainingKm !== null ? a.remainingKm : Number.POSITIVE_INFINITY;
        const remKmB = b.remainingKm !== null ? b.remainingKm : Number.POSITIVE_INFINITY;
        if (remKmA !== remKmB) return remKmA - remKmB;
        return (a.updatedAt || 0) - (b.updatedAt || 0);
      });
  }

  // =========================================================================
  // 整合讀取：一次取得所有畫面所需資料
  // =========================================================================
  async function loadAllData() {
    const [settings, fuelRecords, maintRecords, expenseRecords, reminders] = await Promise.all([
      getSettings(),
      getActiveFuelRecords(),
      getActiveMaintenanceRecords(),
      getActiveExpenseRecords(),
      getActiveReminders()
    ]);

    const stats = computeDashboardStats(fuelRecords, maintRecords, expenseRecords);
    const evaluatedReminders = evaluateReminders(reminders, stats.currentOdometer);

    // 合併時間軸紀錄並依日期與里程倒序排列
    const unifiedRecords = [
      ...fuelRecords.map((r) => {
        const effInfo = stats.efficiencyMap.get(r.uuid) || { fuelEfficiency: null, status: 'baseline' };
        return {
          ...r,
          kind: 'fuel',
          fuelEfficiency: effInfo.fuelEfficiency,
          efficiencyStatus: effInfo.status
        };
      }),
      ...maintRecords.map((r) => ({ ...r, kind: 'maintenance' })),
      ...expenseRecords.map((r) => ({ ...r, kind: 'expense' }))
    ].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      const odoA = Number(a.odometer) || 0;
      const odoB = Number(b.odometer) || 0;
      if (odoA !== odoB) return odoB - odoA;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    return {
      settings,
      fuelRecords,
      maintRecords,
      expenseRecords,
      reminders,
      evaluatedReminders,
      stats,
      unifiedRecords
    };
  }

  // =========================================================================
  // 核心演算法 4（Milestone 6）：報告頁區間加油習慣 Bento KPI 分析（唯讀）
  // =========================================================================
  function computeFuelReportAnalytics(fuelRecords, options = {}) {
    const startDate = options.startDate || null;
    const endDate = options.endDate || null;
    const tankCapacity = Number(options.tankCapacity);
    const hasTankCapacity = Number.isFinite(tankCapacity) && tankCapacity > 0;

    // 1. 先對全部未刪除加油紀錄執行既有區間油耗演算法，保留跨期加滿結算
    const activeFuel = (fuelRecords || [])
      .filter((r) => r && !r.isDeleted)
      .slice()
      .sort((a, b) => {
        if ((a.date || '') !== (b.date || '')) return (a.date || '').localeCompare(b.date || '');
        if ((Number(a.odometer) || 0) !== (Number(b.odometer) || 0)) {
          return (Number(a.odometer) || 0) - (Number(b.odometer) || 0);
        }
        return (a.updatedAt || 0) - (b.updatedAt || 0);
      });

    const fuelCalc = options.precomputedFuelCalc || calculateFuelEfficiency(activeFuel);

    // 2. 篩選落於 [startDate, endDate] 之紀錄
    const inRange = activeFuel.filter((r) => {
      if (!r.date) return false;
      if (startDate && r.date < startDate) return false;
      if (endDate && r.date > endDate) return false;
      return true;
    });

    const count = inRange.length;

    // 計算區間天數（含頭尾至少 1 天）
    const effectiveStart = startDate || (count > 0 ? inRange[0].date : null);
    const effectiveEnd = endDate || (count > 0 ? inRange[count - 1].date : null);
    const rangeDays =
      effectiveStart && effectiveEnd && effectiveEnd >= effectiveStart
        ? Math.max(1, diffDaysISO(effectiveStart, effectiveEnd) + 1)
        : null;

    // 3. 區間行駛里程與實際資料跨距天數（activeSpanDays）
    //    避免短期資料被預設「近一年 366 天」稀釋導致日均與月估油資嚴重低估
    let rangeDistance = null;
    let prevBeforeSingle = null;
    let activeSpanDays = null;

    if (count >= 2) {
      const odos = inRange.map((r) => Number(r.odometer)).filter((v) => Number.isFinite(v) && v > 0);
      if (odos.length >= 2) {
        const diff = Math.max(...odos) - Math.min(...odos);
        if (diff > 0) rangeDistance = diff;
      }
      activeSpanDays = Math.max(1, diffDaysISO(inRange[0].date, inRange[count - 1].date) + 1);
    } else if (count === 1) {
      const onlyRec = inRange[0];
      const idx = activeFuel.findIndex((r) => r.uuid === onlyRec.uuid);
      if (idx > 0) {
        prevBeforeSingle = activeFuel[idx - 1];
        const diff = (Number(onlyRec.odometer) || 0) - (Number(prevBeforeSingle.odometer) || 0);
        if (diff > 0) rangeDistance = diff;
        activeSpanDays = Math.max(1, diffDaysISO(prevBeforeSingle.date, onlyRec.date));
      }
    }

    // 4. 成本與容積（日均與月估一律使用 activeSpanDays）
    const totalCost = count > 0 ? inRange.reduce((s, r) => s + (Number(r.totalCost) || 0), 0) : null;
    const totalLitersRaw = count > 0 ? inRange.reduce((s, r) => s + (Number(r.liters) || 0), 0) : null;
    const totalLiters = totalLitersRaw !== null ? Number(totalLitersRaw.toFixed(2)) : null;

    const avgDailyCost =
      totalCost !== null && activeSpanDays !== null && activeSpanDays > 0
        ? Number((totalCost / activeSpanDays).toFixed(1))
        : null;
    const costPerKm =
      totalCost !== null && rangeDistance !== null && rangeDistance > 0
        ? Number((totalCost / rangeDistance).toFixed(2))
        : null;

    const avgLitersPerFill =
      totalLiters !== null && count > 0 ? Number((totalLiters / count).toFixed(2)) : null;
    const avgDailyLiters =
      totalLiters !== null && activeSpanDays !== null && activeSpanDays > 0
        ? Number((totalLiters / activeSpanDays).toFixed(2))
        : null;

    // 5. 油價（加權平均 + 最低/最高單價）
    const weightedAvgPrice =
      totalCost !== null && totalLiters !== null && totalLiters > 0
        ? Number((totalCost / totalLiters).toFixed(2))
        : null;
    const validPrices = inRange
      .map((r) => Number(r.unitPrice))
      .filter((v) => Number.isFinite(v) && v > 0);
    const minUnitPrice = validPrices.length > 0 ? Number(Math.min(...validPrices).toFixed(2)) : null;
    const maxUnitPrice = validPrices.length > 0 ? Number(Math.max(...validPrices).toFixed(2)) : null;

    // 6. 燃油效率（區間內已結算加滿區間之加權平均 + 最低/最高油耗）
    const rangeSettledSegments = fuelCalc.settledSegments.filter((seg) => {
      if (!seg.date) return false;
      if (startDate && seg.date < startDate) return false;
      if (endDate && seg.date > endDate) return false;
      return true;
    });

    const segDist = rangeSettledSegments.reduce((s, seg) => s + seg.distance, 0);
    const segLiters = rangeSettledSegments.reduce((s, seg) => s + seg.liters, 0);
    const weightedAvgEff = segLiters > 0 ? Number((segDist / segLiters).toFixed(2)) : null;
    const effVals = rangeSettledSegments.map((seg) => seg.fuelEfficiency);
    const minEff = effVals.length > 0 ? Number(Math.min(...effVals).toFixed(2)) : null;
    const maxEff = effVals.length > 0 ? Number(Math.max(...effVals).toFixed(2)) : null;

    // 7. 加油習慣洞察
    let intervalCount = 0;
    let spanDays = 0;
    if (count >= 2) {
      intervalCount = count - 1;
      spanDays = Math.max(0, diffDaysISO(inRange[0].date, inRange[count - 1].date));
    } else if (count === 1 && prevBeforeSingle) {
      intervalCount = 1;
      spanDays = Math.max(0, diffDaysISO(prevBeforeSingle.date, inRange[0].date));
    }

    const avgFillIntervalKm =
      rangeDistance !== null && rangeDistance > 0 && intervalCount > 0
        ? Math.round(rangeDistance / intervalCount)
        : null;
    const avgFillFreqDays =
      spanDays > 0 && intervalCount > 0 ? Number((spanDays / intervalCount).toFixed(1)) : null;

    const maxSingleLiters =
      count > 0
        ? Math.max(...inRange.map((r) => Number(r.liters) || 0).filter((v) => v > 0), 0)
        : 0;
    let estimatedRangeKm = null;
    let isRangeEstimatedTank = false;
    if (weightedAvgEff !== null && weightedAvgEff > 0) {
      if (hasTankCapacity) {
        estimatedRangeKm = Math.round(tankCapacity * weightedAvgEff);
        isRangeEstimatedTank = false;
      } else if (maxSingleLiters > 0) {
        estimatedRangeKm = Math.round(maxSingleLiters * weightedAvgEff);
        isRangeEstimatedTank = true;
      }
    }

    const estMonthlyFuelCost = avgDailyCost !== null ? Math.round(avgDailyCost * 30) : null;

    // 8. 滿箱率
    const fullTankCount = inRange.filter((r) => r.isFullTank === true).length;
    const fullTankRate = count > 0 ? Number(((fullTankCount / count) * 100).toFixed(1)) : 0;

    return {
      count,
      effectiveStart,
      effectiveEnd,
      rangeDays,
      activeSpanDays,
      rangeDistance,
      totalCost,
      avgDailyCost,
      costPerKm,
      totalLiters,
      avgLitersPerFill,
      avgDailyLiters,
      weightedAvgPrice,
      minUnitPrice,
      maxUnitPrice,
      weightedAvgEff,
      minEff,
      maxEff,
      avgFillIntervalKm,
      avgFillFreqDays,
      estimatedRangeKm,
      isRangeEstimatedTank,
      estMonthlyFuelCost,
      fullTankCount,
      fullTankRate,
      settledSegments: rangeSettledSegments
    };
  }

  // =========================================================================
  // 核心演算法 5（Milestone 6）：時間軸關鍵字搜尋與月份摘要計算（唯讀）
  // =========================================================================
  const EXPENSE_ZH_LABELS = {
    toll: '過路費',
    wash: '洗車',
    other: '其他'
  };

  function matchesTimelineSearch(record, rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return true;
    if (!record) return false;

    const haystacks = [record.date || '', record.note || ''];

    if (record.kind === 'fuel') {
      haystacks.push(record.station || '', record.fuelType || '');
    } else if (record.kind === 'maintenance') {
      haystacks.push(record.category || '', record.shop || '');
      if (Array.isArray(record.items)) {
        record.items.forEach((it) => {
          if (it && it.name) haystacks.push(it.name);
        });
      }
    } else if (record.kind === 'expense') {
      haystacks.push(
        record.title || '',
        record.category || '',
        EXPENSE_ZH_LABELS[record.category] || '其他'
      );
    }

    return haystacks.some((text) => String(text).toLowerCase().includes(q));
  }

  function computeMonthlySummaries(filteredRecords, allActiveUnifiedRecords, activeFuelRecords, precomputedFuelCalc = null, options = {}) {
    const isFiltered = Boolean(options && options.isFiltered);
    // 1. 建立依日期升冪排序的全域有效里程紀錄清單（供計算「該月之前最近一筆有里程紀錄」）
    const allOdoRecords = (allActiveUnifiedRecords || [])
      .filter((r) => r && !r.isDeleted && r.date && Number.isFinite(Number(r.odometer)) && Number(r.odometer) > 0)
      .map((r) => ({
        ym: r.date.slice(0, 7),
        date: r.date,
        odometer: Number(r.odometer),
        updatedAt: r.updatedAt || 0
      }))
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        if (a.odometer !== b.odometer) return a.odometer - b.odometer;
        return a.updatedAt - b.updatedAt;
      });

    // 2. 預先計算全部未刪除加油之結算區間（優先複用快取結果以提升效能）
    const fuelCalc = precomputedFuelCalc || calculateFuelEfficiency(activeFuelRecords || []);

    // 3. 依 YYYY-MM 分組已篩選紀錄（維持由新到舊）
    const groupMap = new Map();
    (filteredRecords || []).forEach((rec) => {
      const ym = rec && rec.date && rec.date.length >= 7 ? rec.date.slice(0, 7) : 'unknown';
      if (!groupMap.has(ym)) groupMap.set(ym, []);
      groupMap.get(ym).push(rec);
    });

    const sortedMonths = Array.from(groupMap.keys()).sort((a, b) => b.localeCompare(a));

    return sortedMonths.map((ym) => {
      const records = groupMap.get(ym);
      const fuelCost = records
        .filter((r) => r.kind === 'fuel')
        .reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const maintCost = records
        .filter((r) => r.kind === 'maintenance')
        .reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const expenseCost = records
        .filter((r) => r.kind === 'expense')
        .reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const totalCost = fuelCost + maintCost + expenseCost;

      // 當月行駛里程：取當月全部未刪除紀錄之最大里程，減去「該月之前最近一筆有里程紀錄」；若無前期則減當月最小里程
      const monthOdos = allOdoRecords.filter((o) => o.ym === ym).map((o) => o.odometer);
      const priorOdos = allOdoRecords.filter((o) => o.ym < ym);
      let monthDistance = null;
      if (monthOdos.length > 0) {
        const maxMonthOdo = Math.max(...monthOdos);
        if (priorOdos.length > 0) {
          const prevOdo = priorOdos[priorOdos.length - 1].odometer;
          const diff = maxMonthOdo - prevOdo;
          if (diff > 0) monthDistance = diff;
        } else if (monthOdos.length >= 2) {
          const diff = maxMonthOdo - Math.min(...monthOdos);
          if (diff > 0) monthDistance = diff;
        }
      }

      // 當月加權平均油耗（篩選狀態下若當月命中紀錄不含加油，則不顯示避免誤導）
      const hasFuelInMonth = records.some((r) => r.kind === 'fuel');
      const monthSegs = fuelCalc.settledSegments.filter((seg) => (seg.date || '').slice(0, 7) === ym);
      const mDist = monthSegs.reduce((s, seg) => s + seg.distance, 0);
      const mLiters = monthSegs.reduce((s, seg) => s + seg.liters, 0);
      const avgFuelEff =
        isFiltered && !hasFuelInMonth
          ? null
          : mLiters > 0
            ? Number((mDist / mLiters).toFixed(2))
            : null;

      // 當月每公里成本（篩選狀態下回傳 null，避免單一分類金額除以全月總里程造成誤讀）
      const costPerKm =
        isFiltered
          ? null
          : monthDistance !== null && monthDistance > 0 && totalCost > 0
            ? Number((totalCost / monthDistance).toFixed(2))
            : null;

      return {
        ym,
        records,
        count: records.length,
        isFiltered,
        fuelCost,
        maintCost,
        expenseCost,
        totalCost,
        monthDistance,
        avgFuelEff,
        costPerKm
      };
    });
  }

  global.CarLogDB = {
    db,
    generateUUID,
    getTodayISO,
    initDB,
    getSettings,
    saveSettings,
    getActiveFuelRecords,
    getActiveMaintenanceRecords,
    getActiveExpenseRecords,
    getActiveReminders,
    getPhotosByRecord,
    saveFuelRecord,
    softDeleteFuelRecord,
    saveMaintenanceRecord,
    softDeleteMaintenanceRecord,
    saveExpenseRecord,
    softDeleteExpenseRecord,
    saveReminder,
    softDeleteReminder,
    buildCx5ReminderPresets,
    applyCx5ReminderPreset,
    calculateFuelEfficiency,
    getMaxOdometerInfo,
    computeDashboardStats,
    evaluateReminders,
    computeFuelReportAnalytics,
    matchesTimelineSearch,
    computeMonthlySummaries,
    loadAllData
  };
})(window);
