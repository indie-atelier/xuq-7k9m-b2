(() => {
  const PROFILE_KEY = "delphie_profile_v1";
  const LEGACY_TEST_PREFIX = "delphie_v1_";
  const IDB_NAME = "delphie_handles_db";
  const IDB_STORE = "handles";
  const HANDLE_KEY = "external_profile_file";

  let fileHandle = null;
  let externalFileName = null;
  let externalLinked = false;
  let externalError = null;
  let listeners = [];

  const MAX_LOGS = 100;

  function defaultProfile() {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      settings: {
        strictMode: true,
        showTranscriptDuring: false,
        offlinePromptDismissed: false,
      },
      program: {
        startedAt: new Date().toISOString(),
        completedDays: {},
      },
      tests: {},
      drills: {},
      errorBook: [],
      logs: [],
    };
  }

  function notify() {
    const status = getStatus();
    for (const fn of listeners) {
      try {
        fn(status);
      } catch {
        // Ignore listener errors
      }
    }
  }

  function supportsFilePicker() {
    return (
      typeof window.showSaveFilePicker === "function" &&
      typeof window.showOpenFilePicker === "function"
    );
  }

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandleToIdb(handle) {
    try {
      const db = await openHandleDb();
      if (!db) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(handle, HANDLE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore IndexedDB errors
    }
  }

  async function loadHandleFromIdb() {
    try {
      const db = await openHandleDb();
      if (!db) return null;
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(HANDLE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function clearHandleFromIdb() {
    try {
      const db = await openHandleDb();
      if (!db) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(HANDLE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  function normalizeProfile(raw) {
    const base = defaultProfile();
    if (!raw || typeof raw !== "object") return base;
    return {
      version: 1,
      updatedAt: raw.updatedAt || base.updatedAt,
      settings: {
        ...base.settings,
        ...(raw.settings || {}),
      },
      program: {
        startedAt: raw.program?.startedAt || base.program.startedAt,
        completedDays: { ...(raw.program?.completedDays || {}) },
      },
      tests: { ...(raw.tests || {}) },
      drills: { ...(raw.drills || {}) },
      errorBook: Array.isArray(raw.errorBook) ? raw.errorBook : [],
      logs: Array.isArray(raw.logs) ? raw.logs.slice(-MAX_LOGS) : [],
    };
  }

  function migrateLegacyTests(profile) {
    let changed = false;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LEGACY_TEST_PREFIX)) {
          const testId = k.slice(LEGACY_TEST_PREFIX.length);
          if (!profile.tests[testId]) {
            const parsed = JSON.parse(localStorage.getItem(k) || "null");
            if (parsed) {
              profile.tests[testId] = parsed;
              changed = true;
            }
          }
        }
      }
    } catch {
      // Ignore migration errors
    }
    if (changed) {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    }
    return profile;
  }

  function loadLocalProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      const profile = raw ? normalizeProfile(JSON.parse(raw)) : defaultProfile();
      return migrateLegacyTests(profile);
    } catch {
      return defaultProfile();
    }
  }

  async function writeExternalFile(profile) {
    if (!fileHandle) return false;
    try {
      const perm = await fileHandle.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        externalLinked = false;
        externalError = "Permission requise pour écrire dans le fichier externe.";
        addLog(profile, "warn", "Sauvegarde externe refusée", externalError);
        notify();
        return false;
      }
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(profile, null, 2));
      await writable.close();
      externalLinked = true;
      externalError = null;
      notify();
      return true;
    } catch (err) {
      externalLinked = false;
      externalError = err?.message || "Erreur d'écriture externe.";
      addLog(profile, "error", "Échec sauvegarde externe", externalError);
      notify();
      return false;
    }
  }

  async function saveProfile(profile) {
    const normalized = normalizeProfile(profile);
    normalized.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(normalized));
    } catch (err) {
      addLog(normalized, "error", "Échec sauvegarde localStorage", err?.message || "Quota dépassé");
    }
    if (fileHandle) {
      await writeExternalFile(normalized);
    }
    return normalized;
  }

  async function initExternalLink() {
    if (!supportsFilePicker()) return null;
    const saved = await loadHandleFromIdb();
    if (!saved) return null;
    fileHandle = saved;
    externalFileName = saved.name || "delphie-suivi.json";
    try {
      const perm = await fileHandle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        const file = await fileHandle.getFile();
        const text = await file.text();
        externalLinked = true;
        externalError = null;
        if (text.trim()) {
          const parsed = normalizeProfile(JSON.parse(text));
          localStorage.setItem(PROFILE_KEY, JSON.stringify(parsed));
          notify();
          return parsed;
        }
      } else {
        externalLinked = false;
      }
    } catch {
      externalLinked = false;
    }
    notify();
    return null;
  }

  async function reconnectExternalFile() {
    if (!fileHandle) return null;
    const perm = await fileHandle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      externalError = "Accès au fichier refusé.";
      notify();
      return null;
    }
    const file = await fileHandle.getFile();
    const text = await file.text();
    externalLinked = true;
    externalError = null;
    if (text.trim()) {
      const externalProfile = normalizeProfile(JSON.parse(text));
      localStorage.setItem(PROFILE_KEY, JSON.stringify(externalProfile));
      notify();
      return externalProfile;
    }
    const current = loadLocalProfile();
    await writeExternalFile(current);
    notify();
    return current;
  }

  async function pickNewExternalFile(currentProfile) {
    if (!supportsFilePicker()) {
      throw new Error("Ce navigateur ne supporte pas l'écriture directe sur disque.");
    }
    const handle = await window.showSaveFilePicker({
      suggestedName: "delphie-suivi.json",
      types: [
        {
          description: "Fichier de suivi Delphie (JSON)",
          accept: { "application/json": [".json"] },
        },
      ],
    });
    fileHandle = handle;
    externalFileName = handle.name;
    externalLinked = true;
    externalError = null;
    await saveHandleToIdb(handle);
    await writeExternalFile(normalizeProfile(currentProfile));
    notify();
    return getStatus();
  }

  async function openExistingExternalFile() {
    if (!supportsFilePicker()) {
      throw new Error("Ce navigateur ne supporte pas la lecture directe sur disque.");
    }
    const [handle] = await window.showOpenFilePicker({
      types: [
        {
          description: "Fichier de suivi Delphie (JSON)",
          accept: { "application/json": [".json"] },
        },
      ],
      multiple: false,
    });
    fileHandle = handle;
    externalFileName = handle.name;
    await saveHandleToIdb(handle);
    const perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      externalLinked = false;
      notify();
      return null;
    }
    const file = await handle.getFile();
    const text = await file.text();
    const loaded = normalizeProfile(JSON.parse(text));
    localStorage.setItem(PROFILE_KEY, JSON.stringify(loaded));
    externalLinked = true;
    externalError = null;
    notify();
    return loaded;
  }

  async function unlinkExternalFile() {
    fileHandle = null;
    externalFileName = null;
    externalLinked = false;
    externalError = null;
    await clearHandleFromIdb();
    notify();
  }

  function exportJsonDownload(profile) {
    const data = JSON.stringify(normalizeProfile(profile), null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateTag = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `delphie-suivi-${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function importJsonFile(file) {
    const text = await file.text();
    const parsed = normalizeProfile(JSON.parse(text));
    localStorage.setItem(PROFILE_KEY, JSON.stringify(parsed));
    if (fileHandle && externalLinked) {
      await writeExternalFile(parsed);
    }
    return parsed;
  }

  function addLog(profile, level, message, details = null) {
    if (!profile) return;
    if (!Array.isArray(profile.logs)) profile.logs = [];
    profile.logs.push({
      at: new Date().toISOString(),
      level,
      message,
      details: details ? String(details) : null,
    });
    if (profile.logs.length > MAX_LOGS) {
      profile.logs = profile.logs.slice(-MAX_LOGS);
    }
  }

  function exportTextReport(profile, programData, testData) {
    const lines = [
      `# Bilan Delphie DELF B2`,
      `Date d'export : ${new Date().toLocaleString("fr-FR")}`,
      ``,
      `## Progression Parcours 30 jours`,
    ];
    const completed = profile?.program?.completedDays || {};
    const totalDays = programData?.days?.length || 30;
    const doneCount = Object.keys(completed).length;
    lines.push(`Jours validés : ${doneCount} / ${totalDays}`);
    for (const [day, info] of Object.entries(completed)) {
      const scorePart = info.score !== undefined ? ` — Score : ${info.score}` : "";
      lines.push(`- Jour ${day} (${info.doneAt?.slice(0, 10) || ""})${scorePart}`);
    }

    if (testData && profile?.tests?.[testData.id]) {
      const t = profile.tests[testData.id];
      lines.push(``, `## ${testData.title}`);
      if (t.pe?.text) {
        lines.push(``, `### Production écrite`, t.pe.text);
      }
      if (t.po?.notes) {
        lines.push(``, `### Notes Production orale`, t.po.notes);
      }
    }

    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `delphie-bilan-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportLogsDownload(profile) {
    const payload = {
      exportedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      storageStatus: getStatus(),
      logs: profile?.logs || [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `delphie-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function getStatus() {
    return {
      supportsFilePicker: supportsFilePicker(),
      hasHandle: Boolean(fileHandle),
      linked: externalLinked,
      fileName: externalFileName,
      error: externalError,
    };
  }

  function onStatusChange(fn) {
    listeners.push(fn);
    return () => {
      listeners = listeners.filter((f) => f !== fn);
    };
  }

  window.DelphieStorage = {
    defaultProfile,
    loadLocalProfile,
    saveProfile,
    initExternalLink,
    reconnectExternalFile,
    pickNewExternalFile,
    openExistingExternalFile,
    unlinkExternalFile,
    exportJsonDownload,
    importJsonFile,
    addLog,
    exportTextReport,
    exportLogsDownload,
    getStatus,
    onStatusChange,
  };
})();
