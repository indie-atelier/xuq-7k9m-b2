(() => {
  const TEST_PATH = "data/test-01.json";
  const PROGRAM_PATH = "data/program-30d.json";
  const TOOLBOX_PATH = "data/toolbox-b2.json";

  let testData = null;
  let programData = null;
  let toolboxData = null;
  let profile = null;
  let state = null;
  let activeDay = null;
  let activeDrill = null;
  let drillState = null;
  let activeExamSection = "co";
  let offlineState = { running: false, done: 0, total: 0, finished: false, error: null };
  const timers = {};

  function defaultState(data) {
    const coListens = {};
    for (const doc of data.sections.co.documents) {
      coListens[doc.id] = 0;
    }
    const peRubric = {};
    for (const r of data.sections.pe.rubric) peRubric[r.id] = 0;
    const poRubric = {};
    for (const r of data.sections.po.rubric) poRubric[r.id] = 0;

    return {
      co: { listens: coListens, answers: {}, submitted: false },
      ce: { answers: {}, justifications: {}, submitted: false },
      pe: { text: "", rubric: peRubric, savedAt: null },
      po: { notes: "", rubric: poRubric, savedAt: null },
    };
  }

  function loadState(data) {
    const base = defaultState(data);
    try {
      const parsed = profile?.tests?.[data.id];
      if (!parsed) return base;
      return {
        co: { ...base.co, ...(parsed.co || {}), listens: { ...base.co.listens, ...(parsed.co?.listens || {}) } },
        ce: { ...base.ce, ...(parsed.ce || {}) },
        pe: { ...base.pe, ...(parsed.pe || {}), rubric: { ...base.pe.rubric, ...(parsed.pe?.rubric || {}) } },
        po: { ...base.po, ...(parsed.po || {}), rubric: { ...base.po.rubric, ...(parsed.po?.rubric || {}) } },
      };
    } catch {
      return base;
    }
  }

  function saveProfileNow() {
    if (!profile) return;
    window.DelphieStorage.saveProfile(profile);
    updateBadges();
  }

  function saveState() {
    if (!testData || !state || !profile) return;
    profile.tests[testData.id] = state;
    saveProfileNow();
  }

  function addErrorsToBook(items) {
    if (!profile || !items.length) return;
    const existingIds = new Set(profile.errorBook.map((e) => e.id));
    for (const item of items) {
      if (!existingIds.has(item.id)) {
        profile.errorBook.push({
          ...item,
          addedAt: new Date().toISOString(),
          reviewedCount: 0,
        });
        existingIds.add(item.id);
      }
    }
    saveProfileNow();
  }

  function markDayCompleted(dayNum, meta = {}) {
    if (!profile || !dayNum) return;
    profile.program.completedDays[String(dayNum)] = {
      doneAt: new Date().toISOString(),
      ...meta,
    };
    saveProfileNow();
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function countWords(text) {
    const cleaned = text.trim();
    if (!cleaned) return 0;
    return cleaned.split(/\s+/).length;
  }

  function computeCoScore() {
    if (!state.co.submitted) return null;
    let score = 0;
    for (const doc of testData.sections.co.documents) {
      for (const q of doc.questions) {
        if (state.co.answers[q.id] === q.answer) score += q.points;
      }
    }
    return score;
  }

  function computeCeScore() {
    if (!state.ce.submitted) return null;
    let score = 0;
    for (const doc of testData.sections.ce.documents) {
      for (const q of doc.questions) {
        if (state.ce.answers[q.id] === q.answer) score += q.points;
      }
    }
    return score;
  }

  function computeRubricSum(rubricObj) {
    return Object.values(rubricObj).reduce((acc, v) => acc + Number(v || 0), 0);
  }

  function updateBadges() {
    const co = computeCoScore();
    const ce = computeCeScore();
    const pe = computeRubricSum(state.pe.rubric);
    const po = computeRubricSum(state.po.rubric);

    const total = (co ?? 0) + (ce ?? 0) + pe + po;
    const totalEl = document.getElementById("badge-total");
    if (totalEl) totalEl.textContent = `${total}/100`;

    const errBadge = document.getElementById("badge-errors");
    if (errBadge && profile) {
      errBadge.textContent = String(profile.errorBook.length);
    }

    const pill = document.getElementById("topbar-storage-pill");
    if (pill) {
      const st = window.DelphieStorage.getStatus();
      if (st.linked && st.fileName) {
        pill.textContent = `Fichier : ${st.fileName}`;
        pill.className = "pill ok";
      } else if (st.hasHandle) {
        pill.textContent = "Fichier à reconnecter";
        pill.className = "pill warn";
      } else {
        pill.textContent = "Local";
        pill.className = "pill";
      }
    }
  }

  function switchTab(tabName) {
    document.querySelectorAll(".tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.tab === tabName);
    });
    document.querySelectorAll(".panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tabName}`);
    });
    if (tabName === "home") renderHome();
    if (tabName === "drill") renderDrill();
    if (tabName === "toolbox") renderToolbox();
    if (tabName === "errors") renderErrors();
    if (tabName === "bilan") renderBilan();
    if (tabName === "options") renderOptions();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function skillLabel(skill) {
    const map = {
      exam: "Examen",
      co: "CO",
      ce: "CE",
      pe: "PE",
      po: "PO",
      review: "Erreurs",
      rest: "Léger",
    };
    return map[skill] || skill;
  }

  function renderStorageBarHtml() {
    const st = window.DelphieStorage.getStatus();
    let statusPill = `<span class="pill warn">Sauvegarde : navigateur local uniquement</span>`;
    if (st.linked && st.fileName) {
      statusPill = `<span class="pill ok">Fichier externe connecté : ${escapeHtml(st.fileName)}</span>`;
    } else if (st.hasHandle && st.fileName) {
      statusPill = `<span class="pill warn">Fichier mémorisé (${escapeHtml(st.fileName)}) — reconnexion requise</span>`;
    }

    return `
      <div class="card">
        <div class="storage-bar">
          <div>
            <strong>Sauvegarde des données (hors navigateur)</strong>
            <div style="margin-top:0.25rem;">${statusPill}</div>
            ${st.error ? `<p class="muted" style="color:var(--err);margin:0.35rem 0 0;">${escapeHtml(st.error)}</p>` : ""}
          </div>
          <div class="storage-actions">
            ${st.supportsFilePicker && st.hasHandle && !st.linked ? `<button id="reconnect-file-btn" class="btn btn-primary" type="button">Reconnecter</button>` : ""}
            ${st.supportsFilePicker ? `<button id="pick-save-file-btn" class="btn ${st.linked ? "" : "btn-primary"}" type="button">Choisir un nouveau fichier</button>` : ""}
            ${st.supportsFilePicker ? `<button id="open-save-file-btn" class="btn" type="button">Ouvrir un fichier</button>` : ""}
            <button id="export-json-btn" class="btn" type="button">Exporter JSON</button>
            <label class="btn" style="margin:0;">
              Importer JSON
              <input id="import-json-input" type="file" accept=".json,application/json" style="display:none;">
            </label>
          </div>
        </div>
        ${!st.supportsFilePicker ? `<p class="muted" style="margin:0.5rem 0 0;">Sur Safari / Firefox, utilisez <strong>Exporter JSON</strong> pour conserver une copie sur votre Mac (ou ouvrez Delphie dans Chrome/Edge pour la sauvegarde automatique sur disque).</p>` : ""}
      </div>
    `;
  }

  function bindStorageBarEvents(panel) {
    panel.querySelector("#reconnect-file-btn")?.addEventListener("click", async () => {
      const loaded = await window.DelphieStorage.reconnectExternalFile();
      if (loaded) {
        profile = loaded;
        state = loadState(testData);
        renderAllPanels();
      } else {
        renderHome();
      }
    });

    panel.querySelector("#pick-save-file-btn")?.addEventListener("click", async () => {
      try {
        await window.DelphieStorage.pickNewExternalFile(profile);
        renderHome();
      } catch (err) {
        if (err?.name !== "AbortError") alert(err.message);
      }
    });

    panel.querySelector("#open-save-file-btn")?.addEventListener("click", async () => {
      try {
        const loaded = await window.DelphieStorage.openExistingExternalFile();
        if (loaded) {
          profile = loaded;
          state = loadState(testData);
          renderAllPanels();
        }
      } catch (err) {
        if (err?.name !== "AbortError") alert(err.message);
      }
    });

    panel.querySelector("#export-json-btn")?.addEventListener("click", () => {
      window.DelphieStorage.exportJsonDownload(profile);
    });

    panel.querySelector("#import-json-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        profile = await window.DelphieStorage.importJsonFile(file);
        state = loadState(testData);
        renderAllPanels();
      } catch {
        alert("Fichier JSON invalide.");
      }
    });
  }

  async function launchDay(dayObj) {
    activeDay = dayObj;
    window.DelphieStorage.addLog(profile, "info", `Ouverture Jour ${dayObj.day}`, dayObj.title);
    saveProfileNow();

    if (dayObj.targetType === "test") {
      try {
        const resp = await fetch(`data/${dayObj.targetId}.json`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        testData = await resp.json();
        state = loadState(testData);
        activeDrill = {
          id: testData.id,
          day: dayObj.day,
          skill: "exam",
          title: testData.title,
        };
        activeExamSection = "co";
        updateBadges();
        switchTab("drill");
      } catch (err) {
        window.DelphieStorage.addLog(profile, "warn", `Examen ${dayObj.targetId} indisponible`, err?.message);
        saveProfileNow();
        activeDrill = {
          id: dayObj.targetId,
          day: dayObj.day,
          skill: "placeholder",
          title: dayObj.title,
          description: `${dayObj.description} (Fichier ${dayObj.targetId}.json à ajouter dans data/ pour ce jalon.)`,
        };
        switchTab("drill");
      }
      return;
    }

    if (dayObj.targetType === "review") {
      switchTab("errors");
      return;
    }

    if (dayObj.targetType === "rest") {
      activeDrill = {
        id: `rest-j${dayObj.day}`,
        day: dayObj.day,
        skill: "rest",
        title: dayObj.title,
        theme: dayObj.theme,
        description: dayObj.description,
      };
      switchTab("drill");
      return;
    }

    try {
      const resp = await fetch(`data/drills/${dayObj.targetId}.json`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      activeDrill = await resp.json();
      drillState = profile.drills[activeDrill.id] || { answers: {}, text: "", notes: "", submitted: false, listens: 0 };
    } catch (err) {
      window.DelphieStorage.addLog(profile, "warn", `Module ${dayObj.targetId} indisponible`, err?.message);
      saveProfileNow();
      activeDrill = {
        id: dayObj.targetId,
        day: dayObj.day,
        skill: "placeholder",
        title: dayObj.title,
        theme: dayObj.theme,
        description: `${dayObj.description} (Module quotidien ${dayObj.targetId}.json à générer prochainement.)`,
      };
    }
    switchTab("drill");
  }

  async function preloadAllOfflineAssets(onProgress) {
    offlineState = { running: true, done: 0, total: 0, finished: false, error: null };
    if (onProgress) onProgress();
    try {
      const urls = new Set([
        "./",
        "./index.html",
        "./style.css",
        "./storage.js",
        "./app.js",
        "./icon.svg",
        "./manifest.webmanifest",
        "./data/program-30d.json",
        "./data/toolbox-b2.json",
        "./data/test-01.json",
        "./data/test-02.json",
        "./data/test-03.json",
      ]);

      for (const doc of testData?.sections?.co?.documents || []) {
        if (doc.audioFile) urls.add(`./${doc.audioFile.replace(/^\.\//, "")}`);
      }

      for (const day of programData?.days || []) {
        if (day.targetType === "drill" && day.targetId) {
          const drillUrl = `./data/drills/${day.targetId}.json`;
          try {
            const r = await fetch(drillUrl);
            if (r.ok) {
              urls.add(drillUrl);
              const d = await r.json();
              if (d.audioFile) urls.add(`./${d.audioFile.replace(/^\.\//, "")}`);
            }
          } catch {
            // Optional future drill
          }
        }
      }

      const list = Array.from(urls);
      offlineState.total = list.length;
      if (onProgress) onProgress();

      const cache = "caches" in window ? await caches.open("delphie-v5") : null;
      for (const u of list) {
        const resp = await fetch(u, { cache: "reload" });
        if (resp.ok && cache) {
          await cache.put(u, resp.clone());
        }
        offlineState.done += 1;
        if (onProgress) onProgress();
      }

      offlineState.running = false;
      offlineState.finished = true;
      profile.settings.offlinePromptDismissed = true;
      window.DelphieStorage.addLog(profile, "info", "Téléchargement hors-ligne terminé", `${list.length} fichiers`);
      saveProfileNow();
      if (onProgress) onProgress();
    } catch (err) {
      offlineState.running = false;
      offlineState.error = err?.message || "Erreur lors du téléchargement hors-ligne.";
      window.DelphieStorage.addLog(profile, "error", "Échec préchargement hors-ligne", offlineState.error);
      saveProfileNow();
      if (onProgress) onProgress();
    }
  }

  function renderOfflineBannerHtml() {
    if (profile?.settings?.offlinePromptDismissed && !offlineState.running && !offlineState.finished) {
      return "";
    }
    if (offlineState.finished) {
      return `<div class="card"><p class="pill ok" style="margin:0;">Hors-ligne prêt : ${offlineState.done} / ${offlineState.total} fichiers mis en cache.</p></div>`;
    }
    return `
      <div class="card">
        <div class="storage-bar">
          <div>
            <strong>Mode hors-ligne recommandé (Mac / mobile)</strong>
            <p class="muted" style="margin:0.2rem 0 0;">Téléchargez tous les tests, exercices et audios maintenant pour travailler sans Internet (possible aussi plus tard dans Options).</p>
            ${offlineState.running ? `<p class="muted" style="margin:0.3rem 0 0;">Téléchargement : <strong>${offlineState.done} / ${offlineState.total}</strong> fichiers…</p>` : ""}
            ${offlineState.error ? `<p class="muted" style="color:var(--err);margin:0.3rem 0 0;">${escapeHtml(offlineState.error)}</p>` : ""}
          </div>
          <div class="storage-actions">
            <button id="home-preload-btn" class="btn btn-primary" type="button" ${offlineState.running ? "disabled" : ""}>
              ${offlineState.running ? "Téléchargement..." : "Télécharger pour le hors-ligne"}
            </button>
            <button id="home-dismiss-offline-btn" class="btn btn-ghost" type="button">Plus tard</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderHome() {
    const panel = document.getElementById("panel-home");
    const days = programData?.days || [];
    const completedMap = profile?.program?.completedDays || {};
    const doneCount = days.filter((d) => Boolean(completedMap[String(d.day)])).length;
    const pct = days.length ? Math.round((doneCount / days.length) * 100) : 0;
    const nextDay = days.find((d) => !completedMap[String(d.day)]) || days[0];

    let weeksHtml = "";
    for (let w = 1; w <= 4; w++) {
      const weekDays = days.filter((d) => d.week === w);
      weeksHtml += `
        <div class="card">
          <h3>Semaine ${w}</h3>
          <div class="week-grid">
            ${weekDays
              .map((d) => {
                const isDone = Boolean(completedMap[String(d.day)]);
                const isMilestone = d.skill === "exam";
                return `
                  <div class="day-card ${isDone ? "done" : ""} ${isMilestone ? "milestone" : ""}">
                    <div>
                      <div class="day-card-head">
                        <span class="day-num">Jour ${d.day} ${isDone ? "✓" : ""}</span>
                        <span class="skill-tag ${d.skill}">${skillLabel(d.skill)} · ${d.durationMinutes} min</span>
                      </div>
                      <p style="margin:0.45rem 0 0.2rem;font-weight:600;">${escapeHtml(d.title)}</p>
                      <p class="muted" style="margin:0;font-size:0.84rem;">${escapeHtml(d.theme)}</p>
                    </div>
                    <button class="btn ${isDone ? "" : "btn-primary"}" data-day="${d.day}" type="button" style="width:100%;">
                      ${isDone ? "Revoir" : "Commencer"}
                    </button>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `;
    }

    panel.innerHTML = `
      ${renderOfflineBannerHtml()}
      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;">
          <div>
            <h2 style="margin:0;">${escapeHtml(programData?.title || "Parcours DELF B2 — 30 jours")}</h2>
            <p class="muted" style="margin:0.25rem 0 0;">${escapeHtml(programData?.subtitle || "")}</p>
          </div>
          ${nextDay ? `<button id="start-next-day-btn" class="btn btn-primary" type="button">Lancer Jour ${nextDay.day} : ${escapeHtml(skillLabel(nextDay.skill))}</button>` : ""}
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
        <p class="muted" style="margin:0;"><strong>${doneCount} / ${days.length} jours</strong> validés (${pct}%) · Carnet d'erreurs : <strong>${profile?.errorBook?.length || 0}</strong> question(s) à revoir.</p>
      </div>
      ${weeksHtml}
    `;

    panel.querySelector("#home-preload-btn")?.addEventListener("click", () => {
      preloadAllOfflineAssets(() => {
        if (document.getElementById("panel-home")?.classList.contains("active")) renderHome();
        if (document.getElementById("panel-options")?.classList.contains("active")) renderOptions();
      });
    });

    panel.querySelector("#home-dismiss-offline-btn")?.addEventListener("click", () => {
      profile.settings.offlinePromptDismissed = true;
      saveProfileNow();
      renderHome();
    });

    panel.querySelector("#start-next-day-btn")?.addEventListener("click", () => {
      if (nextDay) launchDay(nextDay);
    });

    panel.querySelectorAll("[data-day]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = days.find((item) => item.day === Number(btn.dataset.day));
        if (d) launchDay(d);
      });
    });
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(s / 60)).padStart(2, "0");
    const r = String(s % 60).padStart(2, "0");
    return `${m}:${r}`;
  }

  function renderCo() {
    const panel = document.getElementById("exam-section-host");
    if (!panel) return;
    const section = testData.sections.co;
    const strict = profile?.settings?.strictMode !== false;
    const showTranscript = Boolean(profile?.settings?.showTranscriptDuring);
    let html = `<div class="card"><h2>${escapeHtml(section.title)} (${section.maxPoints} pts)</h2><p class="muted">${strict ? "Mode examen strict : écoutes limitées et lecture verrouillée." : "Mode entraînement libre : réécoute illimitée."}</p></div>`;

    for (const doc of section.documents) {
      const used = state.co.listens[doc.id] || 0;
      const remaining = strict ? Math.max(0, doc.maxListens - used) : 99;
      const hasAudio = Boolean(doc.audioFile);

      html += `
        <div class="card" data-co-doc="${escapeHtml(doc.id)}">
          <h3>${escapeHtml(doc.title)} <span class="pill">${doc.points} pts</span></h3>
          <div class="audio-box">
            <div class="audio-controls">
              <button class="btn btn-primary co-play-btn" type="button" ${remaining === 0 || !hasAudio ? "disabled" : ""}>
                ${remaining === 0 ? "Écoutes épuisées" : "Lancer l'écoute"}
              </button>
              <div class="progress-track"><div class="progress-fill"></div></div>
              <span class="co-time muted">00:00 / 00:00</span>
              <span class="pill ${remaining === 0 ? "err" : "ok"} co-quota">
                Écoutes restantes : ${remaining} / ${doc.maxListens}
              </span>
            </div>
            <p class="muted co-audio-msg" style="margin: 0.5rem 0 0;">
              ${hasAudio ? "Astuce examen : lisez les questions avant de lancer l'écoute." : "Audio non encore généré : lancez <code>python scripts/generate_audio.py</code> en local."}
            </p>
            ${hasAudio ? `<audio preload="metadata" src="${escapeHtml(doc.audioFile)}"></audio>` : ""}
          </div>
      `;

      for (const q of doc.questions) {
        const chosen = state.co.answers[q.id];
        html += `<div class="question"><div class="question-prompt">${escapeHtml(q.prompt)} <span class="muted">(${q.points} pts)</span></div><div class="options">`;
        q.options.forEach((opt, idx) => {
          const checked = chosen === idx ? "checked" : "";
          const disabled = state.co.submitted ? "disabled" : "";
          html += `
            <label class="option-label">
              <input type="radio" name="${escapeHtml(q.id)}" value="${idx}" ${checked} ${disabled}>
              <span>${escapeHtml(opt)}</span>
            </label>
          `;
        });
        html += `</div>`;
        if (state.co.submitted || showTranscript) {
          const isOk = chosen === q.answer;
          html += `
            <div class="feedback ${isOk ? "ok" : "err"}">
              <strong>${isOk ? "Correct" : "Incorrect"}</strong> — Réponse attendue : <em>${escapeHtml(q.options[q.answer])}</em>.<br>
              ${escapeHtml(q.explanation)}
            </div>
          `;
        }
        html += `</div>`;
      }

      if (state.co.submitted || showTranscript) {
        html += `<details class="transcript"><summary>Afficher la transcription</summary><div style="margin-top:0.5rem;">`;
        for (const seg of doc.segments) {
          html += `<p><strong>${seg.speaker === "M" ? "Homme" : "Femme"} :</strong> ${escapeHtml(seg.text)}</p>`;
        }
        html += `</div></details>`;
      }

      html += `</div>`;
    }

    const coScore = computeCoScore();
    html += `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem;">
        <div>
          ${state.co.submitted ? `<strong>Score CO : ${coScore} / ${section.maxPoints}</strong>` : "Vérifiez vos réponses avant de soumettre la CO."}
        </div>
        <button id="submit-co-btn" class="btn btn-primary" type="button" ${state.co.submitted ? "disabled" : ""}>
          ${state.co.submitted ? "CO corrigée" : "Corriger la CO"}
        </button>
      </div>
    `;

    panel.innerHTML = html;

    // Bind audio players with strict listen tracking
    panel.querySelectorAll("[data-co-doc]").forEach((card) => {
      const docId = card.dataset.coDoc;
      const doc = section.documents.find((d) => d.id === docId);
      const audio = card.querySelector("audio");
      const playBtn = card.querySelector(".co-play-btn");
      const fill = card.querySelector(".progress-fill");
      const timeEl = card.querySelector(".co-time");
      const msgEl = card.querySelector(".co-audio-msg");
      if (!audio || !playBtn) return;

      let playing = false;

      audio.addEventListener("loadedmetadata", () => {
        timeEl.textContent = `00:00 / ${formatTime(audio.duration)}`;
      });

      audio.addEventListener("error", () => {
        playBtn.disabled = true;
        msgEl.innerHTML = "Impossible de charger le MP3. Vérifiez que <code>python scripts/generate_audio.py</code> a bien été exécuté.";
      });

      audio.addEventListener("timeupdate", () => {
        if (!audio.duration) return;
        const pct = Math.min(100, (audio.currentTime / audio.duration) * 100);
        fill.style.width = `${pct}%`;
        timeEl.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
      });

      audio.addEventListener("ended", () => {
        playing = false;
        state.co.listens[docId] = (state.co.listens[docId] || 0) + 1;
        saveState();
        renderCo();
      });

      playBtn.addEventListener("click", () => {
        if (playing) return;
        const used = state.co.listens[docId] || 0;
        if (used >= doc.maxListens) return;
        playing = true;
        playBtn.disabled = true;
        playBtn.textContent = "Lecture en cours…";
        audio.currentTime = 0;
        audio.play().catch(() => {
          playing = false;
          playBtn.disabled = false;
          playBtn.textContent = "Lancer l'écoute";
        });
      });
    });

    // Bind QCM answers
    panel.querySelectorAll("input[type='radio']").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        state.co.answers[e.target.name] = Number(e.target.value);
        saveState();
      });
    });

    document.getElementById("submit-co-btn")?.addEventListener("click", () => {
      state.co.submitted = true;
      const wrong = [];
      for (const doc of testData.sections.co.documents) {
        for (const q of doc.questions) {
          if (state.co.answers[q.id] !== q.answer) {
            wrong.push({
              id: `${testData.id}:${q.id}`,
              sourceId: testData.id,
              sourceTitle: testData.title,
              skill: "co",
              prompt: q.prompt,
              options: q.options,
              answer: q.answer,
              explanation: q.explanation,
            });
          }
        }
      }
      addErrorsToBook(wrong);
      saveState();
      renderCo();
    });
  }

  function renderCe() {
    const panel = document.getElementById("exam-section-host");
    if (!panel) return;
    const section = testData.sections.ce;
    let html = `<div class="card"><h2>${escapeHtml(section.title)} (${section.maxPoints} pts)</h2><p class="muted">Lisez attentivement chaque texte puis répondez aux questions. Pour les Vrai/Faux, rédigez une justification tirée du texte avant de corriger.</p></div>`;

    for (const doc of section.documents) {
      html += `<div class="card"><h3>${escapeHtml(doc.title)} <span class="pill">${doc.points} pts</span></h3>`;
      if (doc.format === "match3" && Array.isArray(doc.speakers)) {
        if (doc.intro) html += `<p class="muted">${escapeHtml(doc.intro)}</p>`;
        html += `<div class="grid-2">${doc.speakers
          .map((sp) => `<div class="reading-text"><strong>${escapeHtml(sp.id)} — ${escapeHtml(sp.name)}</strong><p style="margin-top:0.35rem;">${escapeHtml(sp.text)}</p></div>`)
          .join("")}</div>`;
      } else if (Array.isArray(doc.paragraphs)) {
        html += `<div class="reading-text">${doc.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}</div>`;
      }

      for (const q of doc.questions) {
        const chosen = state.ce.answers[q.id];
        html += `<div class="question"><div class="question-prompt">${escapeHtml(q.prompt)} <span class="muted">(${q.points} pts)</span></div>`;

        if (q.type === "qcm") {
          html += `<div class="options">`;
          q.options.forEach((opt, idx) => {
            const checked = chosen === idx ? "checked" : "";
            const disabled = state.ce.submitted ? "disabled" : "";
            html += `
              <label class="option-label">
                <input type="radio" name="${escapeHtml(q.id)}" data-qtype="qcm" value="${idx}" ${checked} ${disabled}>
                <span>${escapeHtml(opt)}</span>
              </label>
            `;
          });
          html += `</div>`;
        } else if (q.type === "match3" && Array.isArray(doc.speakers)) {
          const disabled = state.ce.submitted ? "disabled" : "";
          html += `<div class="options" style="flex-direction:row;flex-wrap:wrap;gap:0.75rem;">`;
          doc.speakers.forEach((sp) => {
            const checked = chosen === sp.id ? "checked" : "";
            html += `
              <label class="option-label">
                <input type="radio" name="${escapeHtml(q.id)}" data-qtype="match3" value="${escapeHtml(sp.id)}" ${checked} ${disabled}>
                <span>${escapeHtml(sp.id)} — ${escapeHtml(sp.name)}</span>
              </label>
            `;
          });
          html += `</div>`;
        } else if (q.type === "tf_justify") {
          const disabled = state.ce.submitted ? "disabled" : "";
          html += `
            <div class="options" style="flex-direction:row;gap:0.75rem;margin-bottom:0.5rem;">
              <label class="option-label">
                <input type="radio" name="${escapeHtml(q.id)}" data-qtype="tf" value="true" ${chosen === true ? "checked" : ""} ${disabled}>
                <span>Vrai</span>
              </label>
              <label class="option-label">
                <input type="radio" name="${escapeHtml(q.id)}" data-qtype="tf" value="false" ${chosen === false ? "checked" : ""} ${disabled}>
                <span>Faux</span>
              </label>
            </div>
            <textarea data-justif="${escapeHtml(q.id)}" placeholder="Votre justification (citation ou reformulation du texte)..." ${disabled}>${escapeHtml(state.ce.justifications[q.id] || "")}</textarea>
          `;
        }

        if (state.ce.submitted) {
          const isOk = chosen === q.answer;
          let expectedLabel = "";
          if (q.type === "qcm") expectedLabel = q.options[q.answer];
          else if (q.type === "match3") {
            const sp = (doc.speakers || []).find((s) => s.id === q.answer);
            expectedLabel = sp ? `${sp.id} — ${sp.name}` : String(q.answer);
          } else {
            expectedLabel = q.answer ? "Vrai" : "Faux";
          }
          html += `
            <div class="feedback ${isOk ? "ok" : "err"}">
              <strong>${isOk ? "Correct" : "Incorrect"}</strong> — Réponse attendue : <em>${escapeHtml(expectedLabel)}</em>.<br>
              ${q.justificationModel ? `<strong>Justification modèle :</strong> ${escapeHtml(q.justificationModel)}<br>` : ""}
              ${escapeHtml(q.explanation)}
            </div>
          `;
        }

        html += `</div>`;
      }
      html += `</div>`;
    }

    const ceScore = computeCeScore();
    html += `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem;">
        <div>
          ${state.ce.submitted ? `<strong>Score CE : ${ceScore} / ${section.maxPoints}</strong>` : "Vérifiez vos réponses et justifications avant de soumettre."}
        </div>
        <button id="submit-ce-btn" class="btn btn-primary" type="button" ${state.ce.submitted ? "disabled" : ""}>
          ${state.ce.submitted ? "CE corrigée" : "Corriger la CE"}
        </button>
      </div>
    `;

    panel.innerHTML = html;

    panel.querySelectorAll("input[type='radio']").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const qtype = e.target.dataset.qtype;
        if (qtype === "tf") state.ce.answers[e.target.name] = e.target.value === "true";
        else if (qtype === "match3") state.ce.answers[e.target.name] = e.target.value;
        else state.ce.answers[e.target.name] = Number(e.target.value);
        saveState();
      });
    });

    panel.querySelectorAll("textarea[data-justif]").forEach((ta) => {
      ta.addEventListener("input", (e) => {
        state.ce.justifications[e.target.dataset.justif] = e.target.value;
        saveState();
      });
    });

    document.getElementById("submit-ce-btn")?.addEventListener("click", () => {
      state.ce.submitted = true;
      const wrong = [];
      for (const doc of testData.sections.ce.documents) {
        for (const q of doc.questions) {
          if (state.ce.answers[q.id] !== q.answer) {
            wrong.push({
              id: `${testData.id}:${q.id}`,
              sourceId: testData.id,
              sourceTitle: testData.title,
              skill: "ce",
              type: q.type,
              prompt: q.prompt,
              options: q.options || (q.type === "match3" ? (doc.speakers || []).map((s) => `${s.id} — ${s.name}`) : null),
              answer: q.type === "match3" ? (doc.speakers || []).findIndex((s) => s.id === q.answer) : q.answer,
              justificationModel: q.justificationModel || null,
              explanation: q.explanation,
            });
          }
        }
      }
      addErrorsToBook(wrong);
      saveState();
      renderCe();
    });
  }

  function setupTimer(id, initialMinutes, clockEl, startBtn, pauseBtn, resetBtn) {
    if (!timers[id]) {
      timers[id] = { remaining: initialMinutes * 60, interval: null };
    }
    const t = timers[id];
    const renderClock = () => {
      clockEl.textContent = formatTime(t.remaining);
      clockEl.style.color = t.remaining === 0 ? "var(--err)" : "";
    };
    renderClock();

    startBtn.addEventListener("click", () => {
      if (t.interval) return;
      t.interval = setInterval(() => {
        if (t.remaining > 0) {
          t.remaining -= 1;
          renderClock();
        } else {
          clearInterval(t.interval);
          t.interval = null;
        }
      }, 1000);
    });

    pauseBtn.addEventListener("click", () => {
      if (t.interval) {
        clearInterval(t.interval);
        t.interval = null;
      }
    });

    resetBtn.addEventListener("click", () => {
      if (t.interval) {
        clearInterval(t.interval);
        t.interval = null;
      }
      t.remaining = initialMinutes * 60;
      renderClock();
    });
  }

  function renderRubricHtml(rubric, valuesObj, prefix) {
    return rubric
      .map((r) => {
        const val = valuesObj[r.id] ?? 0;
        return `
          <div class="rubric-row">
            <label for="${prefix}-${r.id}">${escapeHtml(r.label)}</label>
            <div class="rubric-input">
              <input id="${prefix}-${r.id}" type="range" min="0" max="${r.max}" step="0.5" value="${val}" data-rubric="${escapeHtml(r.id)}">
              <strong style="min-width:52px;text-align:right;">${val} / ${r.max}</strong>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderPe() {
    const panel = document.getElementById("exam-section-host");
    if (!panel) return;
    const section = testData.sections.pe;
    const words = countWords(state.pe.text);
    const wordOk = words >= section.minWords;
    const peSum = computeRubricSum(state.pe.rubric);

    panel.innerHTML = `
      <div class="card">
        <h2>${escapeHtml(section.title)} (${section.maxPoints} pts)</h2>
        <div class="timer-bar">
          <div>
            <span class="muted">Minuteur épreuve (${section.durationMinutes} min)</span>
            <div class="timer-clock" id="pe-clock">60:00</div>
          </div>
          <div style="display:flex;gap:0.5rem;">
            <button id="pe-start" class="btn btn-primary" type="button">Démarrer</button>
            <button id="pe-pause" class="btn" type="button">Pause</button>
            <button id="pe-reset" class="btn btn-ghost" type="button">Réinitialiser</button>
          </div>
        </div>
        <div class="reading-text"><p>${escapeHtml(section.prompt)}</p></div>
        <ul>${section.tips.map((t) => `<li class="muted">${escapeHtml(t)}</li>`).join("")}</ul>
        <div style="display:flex;justify-content:space-between;align-items:center;margin:0.75rem 0 0.4rem;">
          <strong>Votre rédaction</strong>
          <span id="pe-word-badge" class="pill ${wordOk ? "ok" : "warn"}">${words} / ${section.minWords} mots minimum</span>
        </div>
        <textarea id="pe-essay" class="essay" placeholder="Rédigez votre texte argumenté ici...">${escapeHtml(state.pe.text)}</textarea>
        ${
          section.modelSample
            ? `<details class="transcript"><summary>Voir un corrigé-modèle (${countWords(section.modelSample)} mots) — à consulter après rédaction</summary><p style="margin:0.6rem 0 0;white-space:pre-line;">${escapeHtml(section.modelSample)}</p></details>`
            : ""
        }
      </div>
      <div class="card">
        <h3>Grille d'auto-évaluation PE <span class="pill" id="pe-sum-pill">${peSum} / ${section.maxPoints}</span></h3>
        ${renderRubricHtml(section.rubric, state.pe.rubric, "pe")}
      </div>
    `;

    setupTimer(
      "pe",
      section.durationMinutes,
      document.getElementById("pe-clock"),
      document.getElementById("pe-start"),
      document.getElementById("pe-pause"),
      document.getElementById("pe-reset")
    );

    const essayEl = document.getElementById("pe-essay");
    const badgeEl = document.getElementById("pe-word-badge");
    essayEl.addEventListener("input", () => {
      state.pe.text = essayEl.value;
      state.pe.savedAt = new Date().toISOString();
      const w = countWords(essayEl.value);
      badgeEl.textContent = `${w} / ${section.minWords} mots minimum`;
      badgeEl.className = `pill ${w >= section.minWords ? "ok" : "warn"}`;
      saveState();
    });

    panel.querySelectorAll("input[data-rubric]").forEach((rng) => {
      rng.addEventListener("input", (e) => {
        const id = e.target.dataset.rubric;
        state.pe.rubric[id] = Number(e.target.value);
        e.target.nextElementSibling.textContent = `${e.target.value} / ${e.target.max}`;
        document.getElementById("pe-sum-pill").textContent = `${computeRubricSum(state.pe.rubric)} / ${section.maxPoints}`;
        saveState();
      });
    });
  }

  function renderPo() {
    const panel = document.getElementById("exam-section-host");
    if (!panel) return;
    const section = testData.sections.po;
    const poSum = computeRubricSum(state.po.rubric);
    const topics = Array.isArray(section.topics) && section.topics.length
      ? section.topics
      : [{ id: "t1", title: section.topic, source: "", stimulus: section.stimulus, relances: section.relances || [] }];
    const selIdx = Math.min(topics.length - 1, Math.max(0, Number(state.po.selectedTopicIdx || 0)));
    const activeTopic = topics[selIdx];

    const topicPickerHtml = topics.length > 1
      ? `<div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.85rem;align-items:center;">
          <strong>Tirage au sort (choisissez 1 sujet parmi 2) :</strong>
          ${topics.map((t, idx) => `<button class="btn ${idx === selIdx ? "btn-primary" : ""}" data-po-topic="${idx}" type="button">Sujet ${idx + 1}</button>`).join("")}
        </div>`
      : "";

    panel.innerHTML = `
      <div class="card">
        <h2>${escapeHtml(section.title)} (${section.maxPoints} pts)</h2>
        <div class="grid-2">
          <div class="timer-bar">
            <div>
              <span class="muted">Préparation (${section.prepMinutes} min)</span>
              <div class="timer-clock" id="po-prep-clock">30:00</div>
            </div>
            <div style="display:flex;gap:0.4rem;">
              <button id="po-prep-start" class="btn btn-primary" type="button">Démarrer</button>
              <button id="po-prep-pause" class="btn" type="button">Pause</button>
              <button id="po-prep-reset" class="btn btn-ghost" type="button">Reset</button>
            </div>
          </div>
          <div class="timer-bar">
            <div>
              <span class="muted">Passage oral (${section.examMinutes} min)</span>
              <div class="timer-clock" id="po-exam-clock">20:00</div>
            </div>
            <div style="display:flex;gap:0.4rem;">
              <button id="po-exam-start" class="btn btn-primary" type="button">Démarrer</button>
              <button id="po-exam-pause" class="btn" type="button">Pause</button>
              <button id="po-exam-reset" class="btn btn-ghost" type="button">Reset</button>
            </div>
          </div>
        </div>
        ${topicPickerHtml}
        <h3>Sujet ${topics.length > 1 ? selIdx + 1 + " " : ""}: ${escapeHtml(activeTopic.title)}</h3>
        <div class="reading-text">
          ${activeTopic.source ? `<div class="muted" style="font-size:0.82rem;margin-bottom:0.4rem;">${escapeHtml(activeTopic.source)}</div>` : ""}
          <p>${escapeHtml(activeTopic.stimulus)}</p>
        </div>
        <ul>${section.instructions.map((i) => `<li class="muted">${escapeHtml(i)}</li>`).join("")}</ul>
        ${
          activeTopic.relances?.length
            ? `<details class="transcript"><summary>Questions de relance de l'examinateur (pour le débat après votre exposé)</summary><ul style="margin:0.5rem 0 0;">${activeTopic.relances.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul></details>`
            : ""
        }
        <p style="margin-top:0.85rem;"><strong>Brouillon / Plan de l'exposé</strong></p>
        <textarea id="po-notes" placeholder="Notez votre problématique, votre plan en deux parties et vos arguments clés...">${escapeHtml(state.po.notes)}</textarea>
      </div>
      <div class="card">
        <h3>Grille d'auto-évaluation PO <span class="pill" id="po-sum-pill">${poSum} / ${section.maxPoints}</span></h3>
        ${renderRubricHtml(section.rubric, state.po.rubric, "po")}
      </div>
    `;

    panel.querySelectorAll("[data-po-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.po.selectedTopicIdx = Number(btn.dataset.poTopic);
        saveState();
        renderPo();
      });
    });

    setupTimer(
      "po-prep",
      section.prepMinutes,
      document.getElementById("po-prep-clock"),
      document.getElementById("po-prep-start"),
      document.getElementById("po-prep-pause"),
      document.getElementById("po-prep-reset")
    );
    setupTimer(
      "po-exam",
      section.examMinutes,
      document.getElementById("po-exam-clock"),
      document.getElementById("po-exam-start"),
      document.getElementById("po-exam-pause"),
      document.getElementById("po-exam-reset")
    );

    const notesEl = document.getElementById("po-notes");
    notesEl.addEventListener("input", () => {
      state.po.notes = notesEl.value;
      state.po.savedAt = new Date().toISOString();
      saveState();
    });

    panel.querySelectorAll("input[data-rubric]").forEach((rng) => {
      rng.addEventListener("input", (e) => {
        const id = e.target.dataset.rubric;
        state.po.rubric[id] = Number(e.target.value);
        e.target.nextElementSibling.textContent = `${e.target.value} / ${e.target.max}`;
        document.getElementById("po-sum-pill").textContent = `${computeRubricSum(state.po.rubric)} / ${section.maxPoints}`;
        saveState();
      });
    });
  }

  function renderDrill() {
    const panel = document.getElementById("panel-drill");
    if (!activeDrill) {
      panel.innerHTML = `
        <div class="card">
          <h2>Atelier du jour</h2>
          <p class="muted">Sélectionnez un jour dans l'onglet <strong>Parcours 30j</strong> pour lancer un examen complet ou un entraînement quotidien ciblé.</p>
          <button class="btn btn-primary" id="drill-back-home" type="button">Aller au Parcours 30j</button>
        </div>
      `;
      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      return;
    }

    if (activeDrill.skill === "exam") {
      const co = computeCoScore();
      const ce = computeCeScore();
      const pe = computeRubricSum(state.pe.rubric);
      const po = computeRubricSum(state.po.rubric);

      panel.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;">
            <h2 style="margin:0;">Jour ${activeDrill.day} — ${escapeHtml(activeDrill.title)}</h2>
            <button class="btn" id="drill-back-home" type="button">← Parcours 30j</button>
          </div>
          <div class="exam-subnav">
            <button class="btn ${activeExamSection === "co" ? "active" : ""}" data-exam-sec="co" type="button">1. CO (${co === null ? "—" : co}/25)</button>
            <button class="btn ${activeExamSection === "ce" ? "active" : ""}" data-exam-sec="ce" type="button">2. CE (${ce === null ? "—" : ce}/25)</button>
            <button class="btn ${activeExamSection === "pe" ? "active" : ""}" data-exam-sec="pe" type="button">3. PE (${pe}/25)</button>
            <button class="btn ${activeExamSection === "po" ? "active" : ""}" data-exam-sec="po" type="button">4. PO (${po}/25)</button>
            <button class="btn" id="exam-goto-bilan" type="button">Voir le Bilan →</button>
          </div>
          <div id="exam-section-host"></div>
        </div>
      `;

      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      panel.querySelector("#exam-goto-bilan")?.addEventListener("click", () => switchTab("bilan"));
      panel.querySelectorAll("[data-exam-sec]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeExamSection = btn.dataset.examSec;
          renderDrill();
        });
      });

      if (activeExamSection === "co") renderCo();
      if (activeExamSection === "ce") renderCe();
      if (activeExamSection === "pe") renderPe();
      if (activeExamSection === "po") renderPo();
      return;
    }

    if (activeDrill.skill === "placeholder" || activeDrill.skill === "rest") {
      const isDone = Boolean(profile.program.completedDays[String(activeDrill.day)]);
      panel.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
            <h2 style="margin:0;">Jour ${activeDrill.day} — ${escapeHtml(activeDrill.title)}</h2>
            <button class="btn" id="drill-back-home" type="button">← Parcours 30j</button>
          </div>
          ${activeDrill.theme ? `<p class="muted">Thème : ${escapeHtml(activeDrill.theme)}</p>` : ""}
          <p>${escapeHtml(activeDrill.description)}</p>
          <button class="btn btn-primary" id="mark-day-done-btn" type="button">
            ${isDone ? "Jour déjà validé ✓" : "Marquer ce jour comme terminé"}
          </button>
        </div>
      `;
      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      panel.querySelector("#mark-day-done-btn")?.addEventListener("click", () => {
        markDayCompleted(activeDrill.day);
        renderDrill();
      });
      return;
    }

    if (activeDrill.skill === "co" || activeDrill.skill === "ce") {
      let score = 0;
      let maxScore = 0;
      for (const q of activeDrill.questions) {
        maxScore += q.points;
        if (drillState.submitted && drillState.answers[q.id] === q.answer) score += q.points;
      }

      const isMatch3 = activeDrill.format === "match3" && Array.isArray(activeDrill.speakers);
      const contentHtml =
        activeDrill.skill === "co"
          ? `
            <p class="muted">Écoutes utilisées : ${drillState.listens || 0} / ${activeDrill.maxListens}</p>
            ${
              activeDrill.audioFile
                ? `<audio controls src="${escapeHtml(activeDrill.audioFile)}"></audio>`
                : `<p class="muted">Audio non encore généré — utilisez la transcription ci-dessous pour vous entraîner.</p>`
            }
            <details class="transcript">
              <summary>Transcription (pour correction / entraînement)</summary>
              ${activeDrill.segments.map((s) => `<p><strong>${s.speaker === "F" ? "Femme" : "Homme"} :</strong> ${escapeHtml(s.text)}</p>`).join("")}
            </details>
          `
          : isMatch3
          ? `
            ${activeDrill.intro ? `<p class="muted">${escapeHtml(activeDrill.intro)}</p>` : ""}
            <div class="grid-2">
              ${activeDrill.speakers
                .map((sp) => `<div class="reading-text"><strong>${escapeHtml(sp.id)} — ${escapeHtml(sp.name)}</strong><p style="margin-top:0.35rem;">${escapeHtml(sp.text)}</p></div>`)
                .join("")}
            </div>
          `
          : `<div class="reading-text">${activeDrill.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}</div>`;

      const questionsHtml = activeDrill.questions
        .map((q, idx) => {
          const chosen = drillState.answers[q.id];
          let optionsHtml = "";
          if (isMatch3) {
            const disabled = drillState.submitted ? "disabled" : "";
            optionsHtml = `<div style="display:flex;flex-wrap:wrap;gap:0.75rem;">${activeDrill.speakers
              .map((sp) => `<label class="option-label"><input type="radio" name="drill-${q.id}" value="${escapeHtml(sp.id)}" ${chosen === sp.id ? "checked" : ""} ${disabled}> ${escapeHtml(sp.id)} — ${escapeHtml(sp.name)}</label>`)
              .join("")}</div>`;
          } else if (q.type === "tf") {
            const disabled = drillState.submitted ? "disabled" : "";
            optionsHtml = `
              <label class="option-label"><input type="radio" name="drill-${q.id}" value="true" ${chosen === true ? "checked" : ""} ${disabled}> Vrai</label>
              <label class="option-label"><input type="radio" name="drill-${q.id}" value="false" ${chosen === false ? "checked" : ""} ${disabled}> Faux</label>
            `;
          } else {
            optionsHtml = q.options
              .map((opt, optIdx) => {
                const checked = chosen === optIdx ? "checked" : "";
                const disabled = drillState.submitted ? "disabled" : "";
                return `<label class="option-label"><input type="radio" name="drill-${q.id}" value="${optIdx}" ${checked} ${disabled}> ${escapeHtml(opt)}</label>`;
              })
              .join("");
          }

          let feedbackHtml = "";
          if (drillState.submitted) {
            const ok = chosen === q.answer;
            let expectedLabel = "";
            if (isMatch3) {
              const sp = activeDrill.speakers.find((s) => s.id === q.answer);
              expectedLabel = sp ? `${sp.id} — ${sp.name}` : String(q.answer);
            } else {
              expectedLabel = q.type === "qcm" ? q.options[q.answer] : q.answer ? "Vrai" : "Faux";
            }
            feedbackHtml = `
              <div class="feedback ${ok ? "ok" : "err"}">
                <strong>${ok ? "Correct" : "Incorrect"}</strong> — Attendu : <em>${escapeHtml(expectedLabel)}</em><br>
                ${q.justificationModel ? `<strong>Justification modèle :</strong> ${escapeHtml(q.justificationModel)}<br>` : ""}
                ${escapeHtml(q.explanation)}
              </div>
            `;
          }

          return `
            <div class="question-block">
              <p class="question-title">${idx + 1}. ${escapeHtml(q.prompt)} <span class="muted">(${q.points} pts)</span></p>
              ${optionsHtml}
              ${feedbackHtml}
            </div>
          `;
        })
        .join("");

      panel.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
            <h2 style="margin:0;">Jour ${activeDrill.day} — ${escapeHtml(activeDrill.title)}</h2>
            <button class="btn" id="drill-back-home" type="button">← Parcours 30j</button>
          </div>
          ${contentHtml}
          <hr style="border:none;border-top:1px solid var(--border);margin:1rem 0;">
          ${questionsHtml}
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-top:1rem;">
            <div>
              ${drillState.submitted ? `<strong>Résultat immédiat : ${score} / ${maxScore}</strong>` : `<span class="muted">Correction immédiate après validation.</span>`}
            </div>
            <div style="display:flex;gap:0.5rem;">
              ${drillState.submitted ? `<button class="btn" id="drill-retry-btn" type="button">Refaire</button>` : ""}
              <button class="btn btn-primary" id="drill-submit-btn" type="button" ${drillState.submitted ? "disabled" : ""}>
                ${drillState.submitted ? "Corrigé ✓" : "Corriger maintenant"}
              </button>
            </div>
          </div>
        </div>
      `;

      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      panel.querySelectorAll("input[type='radio']").forEach((inp) => {
        inp.addEventListener("change", (e) => {
          const qid = e.target.name.replace("drill-", "");
          const q = activeDrill.questions.find((item) => item.id === qid);
          if (isMatch3) drillState.answers[qid] = e.target.value;
          else drillState.answers[qid] = q?.type === "tf" ? e.target.value === "true" : Number(e.target.value);
          profile.drills[activeDrill.id] = drillState;
          saveProfileNow();
        });
      });

      panel.querySelector("#drill-submit-btn")?.addEventListener("click", () => {
        drillState.submitted = true;
        const wrong = [];
        let finalScore = 0;
        for (const q of activeDrill.questions) {
          if (drillState.answers[q.id] === q.answer) {
            finalScore += q.points;
          } else {
            wrong.push({
              id: `${activeDrill.id}:${q.id}`,
              sourceId: activeDrill.id,
              sourceTitle: activeDrill.title,
              skill: activeDrill.skill,
              type: isMatch3 ? "qcm" : q.type,
              prompt: q.prompt,
              options: isMatch3 ? activeDrill.speakers.map((s) => `${s.id} — ${s.name}`) : (q.options || null),
              answer: isMatch3 ? activeDrill.speakers.findIndex((s) => s.id === q.answer) : q.answer,
              justificationModel: q.justificationModel || null,
              explanation: q.explanation,
            });
          }
        }
        profile.drills[activeDrill.id] = drillState;
        addErrorsToBook(wrong);
        markDayCompleted(activeDrill.day, { score: finalScore, maxPoints: maxScore });
        renderDrill();
      });

      panel.querySelector("#drill-retry-btn")?.addEventListener("click", () => {
        drillState = { answers: {}, submitted: false, listens: 0 };
        profile.drills[activeDrill.id] = drillState;
        saveProfileNow();
        renderDrill();
      });
      return;
    }

    if (activeDrill.skill === "pe") {
      const text = drillState.text || "";
      const words = countWords(text);
      const lower = text.toLowerCase();
      const foundConnectors = (activeDrill.targetConnectors || []).filter((c) => lower.includes(c.toLowerCase()));
      const isDone = Boolean(profile.program.completedDays[String(activeDrill.day)]);
      const metaPills = [
        activeDrill.genre ? `Genre : ${activeDrill.genre}` : null,
        activeDrill.sender ? `Émetteur : ${activeDrill.sender}` : null,
        activeDrill.recipient ? `Destinataire : ${activeDrill.recipient}` : null,
        activeDrill.register ? `Registre : ${activeDrill.register}` : null,
      ].filter(Boolean);

      panel.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
            <h2 style="margin:0;">Jour ${activeDrill.day} — ${escapeHtml(activeDrill.title)}</h2>
            <button class="btn" id="drill-back-home" type="button">← Parcours 30j</button>
          </div>
          ${metaPills.length ? `<div class="connector-chips">${metaPills.map((m) => `<span class="pill">${escapeHtml(m)}</span>`).join("")}</div>` : ""}
          <div class="reading-text"><p>${escapeHtml(activeDrill.prompt)}</p></div>
          <ul>${(activeDrill.tips || []).map((t) => `<li class="muted">${escapeHtml(t)}</li>`).join("")}</ul>
          <div style="display:flex;justify-content:space-between;align-items:center;margin:0.5rem 0;">
            <strong>Connecteurs détectés (${foundConnectors.length})</strong>
            <span id="drill-pe-words" class="pill ${words >= activeDrill.minWords ? "ok" : "warn"}">${words} / ${activeDrill.minWords} mots</span>
          </div>
          <div class="connector-chips" id="drill-connectors">
            ${(activeDrill.targetConnectors || [])
              .map((c) => `<span class="pill ${foundConnectors.includes(c) ? "ok" : ""}">${escapeHtml(c)}</span>`)
              .join("")}
          </div>
          <textarea id="drill-pe-text" class="essay" placeholder="Rédigez votre texte ici...">${escapeHtml(text)}</textarea>
          <details class="transcript">
            <summary>Voir le corrigé-modèle annoté</summary>
            <p style="margin:0.5rem 0 0;">${escapeHtml(activeDrill.modelSample || "")}</p>
          </details>
          <div style="margin-top:0.85rem;display:flex;justify-content:flex-end;">
            <button class="btn btn-primary" id="mark-day-done-btn" type="button">${isDone ? "Jour validé ✓" : "Valider l'atelier PE"}</button>
          </div>
        </div>
      `;

      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      panel.querySelector("#drill-pe-text")?.addEventListener("input", (e) => {
        drillState.text = e.target.value;
        profile.drills[activeDrill.id] = drillState;
        saveProfileNow();
        const w = countWords(drillState.text);
        const badge = panel.querySelector("#drill-pe-words");
        badge.textContent = `${w} / ${activeDrill.minWords} mots`;
        badge.className = `pill ${w >= activeDrill.minWords ? "ok" : "warn"}`;
        const lw = drillState.text.toLowerCase();
        panel.querySelector("#drill-connectors").innerHTML = (activeDrill.targetConnectors || [])
          .map((c) => `<span class="pill ${lw.includes(c.toLowerCase()) ? "ok" : ""}">${escapeHtml(c)}</span>`)
          .join("");
      });
      panel.querySelector("#mark-day-done-btn")?.addEventListener("click", () => {
        markDayCompleted(activeDrill.day, { words: countWords(drillState.text || "") });
        renderDrill();
      });
      return;
    }

    if (activeDrill.skill === "po") {
      const isDone = Boolean(profile.program.completedDays[String(activeDrill.day)]);
      const articleHtml = activeDrill.article
        ? `
          <div class="reading-text">
            <strong>${escapeHtml(activeDrill.article.title)}</strong>
            ${activeDrill.article.source ? `<div class="muted" style="font-size:0.82rem;margin-bottom:0.4rem;">${escapeHtml(activeDrill.article.source)}</div>` : ""}
            <p>${escapeHtml(activeDrill.article.text)}</p>
          </div>
        `
        : "";
      panel.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
            <h2 style="margin:0;">Jour ${activeDrill.day} — ${escapeHtml(activeDrill.title)}</h2>
            <button class="btn" id="drill-back-home" type="button">← Parcours 30j</button>
          </div>
          ${articleHtml}
          <p><strong>Consigne :</strong> ${escapeHtml(activeDrill.prompt)}</p>
          <h3>Pistes de plan</h3>
          <ul>${(activeDrill.tips || []).map((t) => `<li class="muted">${escapeHtml(t)}</li>`).join("")}</ul>
          <h3>Questions de relance (après votre exposé)</h3>
          <ul>${(activeDrill.relances || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
          <textarea id="drill-po-notes" class="essay" style="min-height:160px;" placeholder="Vos notes de plan (problématique, arguments, exemples)...">${escapeHtml(drillState.notes || "")}</textarea>
          <div style="margin-top:0.85rem;display:flex;justify-content:flex-end;">
            <button class="btn btn-primary" id="mark-day-done-btn" type="button">${isDone ? "Jour validé ✓" : "Valider l'atelier PO"}</button>
          </div>
        </div>
      `;
      panel.querySelector("#drill-back-home")?.addEventListener("click", () => switchTab("home"));
      panel.querySelector("#drill-po-notes")?.addEventListener("input", (e) => {
        drillState.notes = e.target.value;
        profile.drills[activeDrill.id] = drillState;
        saveProfileNow();
      });
      panel.querySelector("#mark-day-done-btn")?.addEventListener("click", () => {
        markDayCompleted(activeDrill.day);
        renderDrill();
      });
    }
  }

  let toolboxCategory = "all";
  let toolboxQuery = "";

  function renderToolbox() {
    const panel = document.getElementById("panel-toolbox");
    if (!panel) return;
    if (!toolboxData?.sections?.length) {
      panel.innerHTML = `<div class="card"><h2>Fiches B2</h2><p class="muted">Fiches en cours de chargement…</p></div>`;
      return;
    }

    const categories = toolboxData.categories || [{ id: "all", label: "Tout" }];
    const q = toolboxQuery.trim().toLowerCase();

    const filteredSections = toolboxData.sections.filter((sec) => {
      if (toolboxCategory !== "all" && sec.category !== toolboxCategory) return false;
      if (!q) return true;
      if (sec.title.toLowerCase().includes(q)) return true;
      return sec.groups.some(
        (g) =>
          g.label.toLowerCase().includes(q) ||
          g.items.some((it) => {
            if (it && typeof it === "object") {
              return (it.expr || "").toLowerCase().includes(q) || (it.example || "").toLowerCase().includes(q);
            }
            return String(it).toLowerCase().includes(q);
          })
      );
    });

    const sectionsHtml = filteredSections.length
      ? filteredSections
          .map(
            (sec) => `
              <div class="card">
                <h3>${escapeHtml(sec.title)}</h3>
                <div class="grid-2">
                  ${sec.groups
                    .map(
                      (g) => `
                        <div class="reading-text" style="margin-bottom:0;">
                          <strong>${escapeHtml(g.label)}</strong>
                          <ul style="margin:0.45rem 0 0;padding-left:1.2rem;">
                            ${g.items
                              .map((it) => {
                                if (it && typeof it === "object") {
                                  return `<li style="margin-bottom:0.5rem;"><strong>${escapeHtml(it.expr)}</strong><br><span class="muted"><em>${escapeHtml(it.example)}</em></span></li>`;
                                }
                                return `<li style="margin-bottom:0.35rem;">${escapeHtml(it)}</li>`;
                              })
                              .join("")}
                          </ul>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="card"><p class="muted">Aucune fiche ne correspond à « ${escapeHtml(toolboxQuery)} ».</p></div>`;

    panel.innerHTML = `
      <div class="card">
        <h2 style="margin:0;">${escapeHtml(toolboxData.title)}</h2>
        <p class="muted" style="margin:0.25rem 0 0.75rem;">${escapeHtml(toolboxData.subtitle || "")}</p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:0.4rem;">
            ${categories
              .map(
                (cat) => `
                  <button class="btn ${toolboxCategory === cat.id ? "btn-primary" : ""}" data-tb-cat="${escapeHtml(cat.id)}" type="button">
                    ${escapeHtml(cat.label)}
                  </button>
                `
              )
              .join("")}
          </div>
          <input id="toolbox-search" type="search" value="${escapeHtml(toolboxQuery)}" placeholder="Rechercher (ex. subjonctif, écologie, dont)..." style="padding:0.45rem 0.7rem;border:1px solid var(--border);border-radius:8px;min-width:240px;font-family:inherit;font-size:0.9rem;">
        </div>
      </div>
      ${sectionsHtml}
    `;

    panel.querySelectorAll("[data-tb-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        toolboxCategory = btn.dataset.tbCat;
        renderToolbox();
      });
    });

    const searchInput = panel.querySelector("#toolbox-search");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        const pos = e.target.selectionStart;
        toolboxQuery = e.target.value;
        renderToolbox();
        const next = document.getElementById("toolbox-search");
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }
  }

  function renderErrors() {
    const panel = document.getElementById("panel-errors");
    const items = profile?.errorBook || [];

    if (!items.length) {
      panel.innerHTML = `
        <div class="card">
          <h2>Carnet d'erreurs</h2>
          <p class="pill ok">Aucune erreur en attente !</p>
          <p class="muted">Dès que vous faites une erreur en CO ou en CE (examen blanc ou atelier quotidien), elle s'ajoute ici pour être rejouée lors des jours de consolidation (J6, J13, J25).</p>
        </div>
      `;
      return;
    }

    const cardsHtml = items
      .map((item, idx) => {
        let optionsHtml = "";
        if (item.type === "tf") {
          optionsHtml = `
            <label class="option-label"><input type="radio" name="err-${idx}" value="true"> Vrai</label>
            <label class="option-label"><input type="radio" name="err-${idx}" value="false"> Faux</label>
          `;
        } else if (Array.isArray(item.options)) {
          optionsHtml = item.options
            .map((opt, optIdx) => `<label class="option-label"><input type="radio" name="err-${idx}" value="${optIdx}"> ${escapeHtml(opt)}</label>`)
            .join("");
        }

        return `
          <div class="card" data-err-idx="${idx}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
              <span class="skill-tag">${escapeHtml(skillLabel(item.skill))} · ${escapeHtml(item.sourceTitle || item.sourceId)}</span>
              <button class="btn btn-ghost" data-remove-err="${idx}" type="button">Retirer</button>
            </div>
            <p class="question-title" style="margin-top:0.6rem;">${escapeHtml(item.prompt)}</p>
            ${optionsHtml}
            <div id="err-fb-${idx}"></div>
            <button class="btn btn-primary" data-check-err="${idx}" type="button" style="margin-top:0.5rem;">Vérifier</button>
          </div>
        `;
      })
      .join("");

    panel.innerHTML = `
      <div class="card">
        <h2>Carnet d'erreurs (${items.length})</h2>
        <p class="muted">Rejouez chaque question ci-dessous. Une bonne réponse vous permet de la retirer du carnet.</p>
      </div>
      ${cardsHtml}
    `;

    panel.querySelectorAll("[data-check-err]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.checkErr);
        const item = profile.errorBook[idx];
        const checked = panel.querySelector(`input[name="err-${idx}"]:checked`);
        const fb = panel.querySelector(`#err-fb-${idx}`);
        if (!checked) {
          fb.innerHTML = `<div class="feedback err">Choisissez une réponse d'abord.</div>`;
          return;
        }
        const val = item.type === "tf" ? checked.value === "true" : Number(checked.value);
        const ok = val === item.answer;
        if (ok) {
          fb.innerHTML = `<div class="feedback ok"><strong>Maîtrisé !</strong> ${escapeHtml(item.explanation || "")}</div>`;
          item.reviewedCount = (item.reviewedCount || 0) + 1;
          saveProfileNow();
        } else {
          fb.innerHTML = `<div class="feedback err"><strong>Pas encore.</strong> ${escapeHtml(item.explanation || "")}</div>`;
        }
      });
    });

    panel.querySelectorAll("[data-remove-err]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.removeErr);
        profile.errorBook.splice(idx, 1);
        saveProfileNow();
        renderErrors();
      });
    });
  }

  function renderBilan() {
    const panel = document.getElementById("panel-bilan");
    const co = computeCoScore();
    const ce = computeCeScore();
    const pe = computeRubricSum(state.pe.rubric);
    const po = computeRubricSum(state.po.rubric);

    const coVal = co ?? 0;
    const ceVal = ce ?? 0;
    const total = coVal + ceVal + pe + po;
    const allCompleted = co !== null && ce !== null;
    const minOk = coVal >= 5 && ceVal >= 5 && pe >= 5 && po >= 5;
    const passed = allCompleted && total >= 50 && minOk;

    let statusBadge = `<span class="pill warn">En cours (CO/CE non encore corrigées)</span>`;
    if (allCompleted) {
      statusBadge = passed
        ? `<span class="pill ok">Admis (seuil ≥ 50/100 et ≥ 5/25 par épreuve respecté)</span>`
        : `<span class="pill err">Non validé (il faut ≥ 50/100 et ≥ 5/25 par épreuve)</span>`;
    }

    const examDayMap = { "test-01": 1, "test-02": 15, "test-03": 27 };
    const currentExamDay = examDayMap[testData.id] || 1;
    const fmtMilestone = (dayNum) => {
      const entry = profile?.program?.completedDays?.[String(dayNum)];
      return entry && entry.score !== undefined ? `${entry.score} / 100` : "—";
    };
    const j1Done = fmtMilestone(1);
    const j15Done = fmtMilestone(15);
    const j27Done = fmtMilestone(27);

    panel.innerHTML = `
      <div class="card">
        <h2>Bilan DELF B2 — ${escapeHtml(testData.title)}</h2>
        <p>${statusBadge}</p>
        <p class="score-big">${total} / 100</p>
        <div class="grid-2">
          <div class="card"><h3>Compréhension de l'oral</h3><p class="score-big">${co === null ? "—" : co} / 25</p></div>
          <div class="card"><h3>Compréhension des écrits</h3><p class="score-big">${ce === null ? "—" : ce} / 25</p></div>
          <div class="card"><h3>Production écrite</h3><p class="score-big">${pe} / 25</p></div>
          <div class="card"><h3>Production orale</h3><p class="score-big">${po} / 25</p></div>
        </div>
        <div style="margin-top:1rem;">
          <button class="btn btn-primary" id="validate-exam-day-btn" type="button">
            ${profile?.program?.completedDays?.[String(currentExamDay)] ? `Jour ${currentExamDay} validé dans le parcours ✓ (mettre à jour)` : `Valider Jour ${currentExamDay} dans le Parcours 30j`}
          </button>
        </div>
      </div>
      <div class="card">
        <h3>Comparatif des 3 examens jalons (Avant / Mi-parcours / Final)</h3>
        <table class="compare-table">
          <thead>
            <tr><th>Jalon</th><th>Jour</th><th>Objectif</th><th>Score global</th></tr>
          </thead>
          <tbody>
            <tr><td>Examen Blanc #1</td><td>J1</td><td>Diagnostic « Avant »</td><td><strong>${escapeHtml(String(j1Done))}</strong></td></tr>
            <tr><td>Examen Blanc #2</td><td>J15</td><td>Bilan « Mi-parcours »</td><td><strong>${escapeHtml(String(j15Done))}</strong></td></tr>
            <tr><td>Examen Blanc #3</td><td>J27</td><td>Répétition générale</td><td><strong>${escapeHtml(String(j27Done))}</strong></td></tr>
          </tbody>
        </table>
      </div>
    `;

    panel.querySelector("#validate-exam-day-btn")?.addEventListener("click", () => {
      markDayCompleted(currentExamDay, { score: total });
      renderBilan();
    });
  }

  function renderOptions() {
    const panel = document.getElementById("panel-options");
    if (!panel) return;
    const settings = profile?.settings || {};
    const logs = (profile?.logs || []).slice().reverse();
    const logsText = logs.length
      ? logs.map((l) => `[${l.at}] [${l.level.toUpperCase()}] ${l.message}${l.details ? ` — ${l.details}` : ""}`).join("\n")
      : "Aucun événement enregistré pour l'instant.";

    panel.innerHTML = `
      ${renderStorageBarHtml()}

      <div class="card">
        <h3>Mode hors-ligne (téléchargement complet)</h3>
        <p class="muted">Téléchargez tous les JSON et fichiers audio disponibles pour utiliser Delphie sans connexion Internet.</p>
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
          <button id="opt-preload-btn" class="btn btn-primary" type="button" ${offlineState.running ? "disabled" : ""}>
            ${offlineState.running ? `Téléchargement (${offlineState.done}/${offlineState.total})...` : "Télécharger / Mettre à jour le cache hors-ligne"}
          </button>
          ${offlineState.finished ? `<span class="pill ok">${offlineState.done} / ${offlineState.total} fichiers prêts</span>` : ""}
          ${offlineState.error ? `<span class="pill err">${escapeHtml(offlineState.error)}</span>` : ""}
        </div>
      </div>

      <div class="card">
        <h3>Rapports & Exports</h3>
        <p class="muted">Exportez vos résultats et rédactions dans un format lisible (Markdown) pour les partager ou les imprimer.</p>
        <button id="opt-export-report-btn" class="btn" type="button">Exporter un bilan lisible (.md)</button>
      </div>

      <div class="card">
        <h3>Préférences d'entraînement</h3>
        <div class="toggle-row">
          <div>
            <strong>Mode strict Examen (CO)</strong>
            <div class="muted">Limiter les écoutes audio comme le jour J (désactiver pour réécouter librement).</div>
          </div>
          <input id="opt-strict-mode" type="checkbox" ${settings.strictMode !== false ? "checked" : ""}>
        </div>
        <div class="toggle-row">
          <div>
            <strong>Afficher les transcriptions avant correction</strong>
            <div class="muted">Utile en entraînement pour lire en même temps que l'audio.</div>
          </div>
          <input id="opt-show-transcript" type="checkbox" ${settings.showTranscriptDuring ? "checked" : ""}>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
          <h3 style="margin:0;">Logs de diagnostic (support)</h3>
          <div style="display:flex;gap:0.5rem;">
            <button id="opt-copy-logs-btn" class="btn" type="button">Copier</button>
            <button id="opt-download-logs-btn" class="btn" type="button">Télécharger logs (.json)</button>
          </div>
        </div>
        <p class="muted">En cas de problème (sauvegarde, audio, hors-ligne), envoyez ces logs pour diagnostic.</p>
        <pre class="log-box" id="opt-log-box">${escapeHtml(logsText)}</pre>
      </div>

      <div class="card danger-zone">
        <h3>Zone sensible (Réinitialisation)</h3>
        <p class="muted">Pensez à <strong>Exporter JSON</strong> ci-dessus avant d'effacer vos données.</p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
          <button id="opt-reset-test-btn" class="btn" type="button">Réinitialiser uniquement ${escapeHtml(testData.title)}</button>
          <button id="opt-reset-all-btn" class="btn" style="color:var(--err);border-color:#fca5a5;" type="button">Tout effacer (Parcours + Erreurs + Tests)</button>
        </div>
      </div>
    `;

    bindStorageBarEvents(panel);

    panel.querySelector("#opt-preload-btn")?.addEventListener("click", () => {
      preloadAllOfflineAssets(() => renderOptions());
    });

    panel.querySelector("#opt-export-report-btn")?.addEventListener("click", () => {
      window.DelphieStorage.exportTextReport(profile, programData, testData);
    });

    panel.querySelector("#opt-strict-mode")?.addEventListener("change", (e) => {
      profile.settings.strictMode = e.target.checked;
      window.DelphieStorage.addLog(profile, "info", "Préférence strictMode", e.target.checked);
      saveProfileNow();
    });

    panel.querySelector("#opt-show-transcript")?.addEventListener("change", (e) => {
      profile.settings.showTranscriptDuring = e.target.checked;
      window.DelphieStorage.addLog(profile, "info", "Préférence showTranscriptDuring", e.target.checked);
      saveProfileNow();
    });

    panel.querySelector("#opt-copy-logs-btn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(logsText);
        alert("Logs copiés dans le presse-papiers.");
      } catch {
        alert("Copie impossible — utilisez Télécharger logs (.json).");
      }
    });

    panel.querySelector("#opt-download-logs-btn")?.addEventListener("click", () => {
      window.DelphieStorage.exportLogsDownload(profile);
    });

    panel.querySelector("#opt-reset-test-btn")?.addEventListener("click", () => {
      if (!confirm(`Effacer uniquement vos réponses et écoutes pour "${testData.title}" ?`)) return;
      state = defaultState(testData);
      window.DelphieStorage.addLog(profile, "warn", "Réinitialisation du test actif", testData.id);
      saveState();
      renderAllPanels();
    });

    panel.querySelector("#opt-reset-all-btn")?.addEventListener("click", () => {
      if (!confirm("Attention : effacer TOUT le parcours 30 jours, le carnet d'erreurs et tous les tests ?")) return;
      profile = window.DelphieStorage.defaultProfile();
      state = defaultState(testData);
      saveProfileNow();
      renderAllPanels();
    });
  }

  function renderAllPanels() {
    renderHome();
    renderDrill();
    renderToolbox();
    renderErrors();
    renderBilan();
    renderOptions();
    updateBadges();
  }

  async function init() {
    window.addEventListener("error", (e) => {
      if (profile) {
        window.DelphieStorage.addLog(profile, "error", "Erreur JS", `${e.message} (${e.filename || ""}:${e.lineno || 0})`);
        saveProfileNow();
      }
    });

    window.addEventListener("unhandledrejection", (e) => {
      if (profile) {
        window.DelphieStorage.addLog(profile, "error", "Promesse rejetée", e.reason?.message || String(e.reason));
        saveProfileNow();
      }
    });

    document.addEventListener("error", (e) => {
      if (e.target && e.target.tagName === "AUDIO" && profile) {
        window.DelphieStorage.addLog(profile, "error", "Erreur lecture audio", e.target.getAttribute("src") || "audio");
        saveProfileNow();
      }
    }, true);

    const isLocalhost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if ("serviceWorker" in navigator) {
      if (isLocalhost) {
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((r) => r.unregister());
        }).catch(() => {});
        if ("caches" in window) {
          caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => {});
        }
      } else {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      }
    }

    profile = window.DelphieStorage.loadLocalProfile();
    const externalLoaded = await window.DelphieStorage.initExternalLink();
    if (externalLoaded) {
      profile = externalLoaded;
    }

    const [testResp, progResp, boxResp] = await Promise.all([
      fetch(TEST_PATH),
      fetch(PROGRAM_PATH),
      fetch(TOOLBOX_PATH),
    ]);
    if (!testResp.ok) throw new Error(`Impossible de charger ${TEST_PATH}`);
    testData = await testResp.json();
    programData = progResp.ok ? await progResp.json() : { days: [] };
    toolboxData = boxResp.ok ? await boxResp.json() : null;
    state = loadState(testData);
    window.DelphieStorage.addLog(profile, "info", "Démarrage Delphie", `${testData.id} (${programData.days?.length || 0} jours)`);

    document.getElementById("test-title").textContent = programData?.title || testData.title;

    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => switchTab(tab.dataset.tab));
    });

    window.DelphieStorage.onStatusChange(() => {
      updateBadges();
      if (document.getElementById("panel-options")?.classList.contains("active")) {
        renderOptions();
      }
    });

    renderAllPanels();
  }

  init().catch((err) => {
    document.getElementById("panel-home").innerHTML = `<div class="card"><p class="pill err">Erreur : ${escapeHtml(err.message)}</p></div>`;
  });
})();
