/**
 * Deep Cut — Sports Reverse-Popularity Trivia PWA
 * Vanilla JS game engine (zero build step, relative GitHub Pages paths)
 */

(function () {
  "use strict";

  const CLASSIC_ROUNDS = 7;
  const ROUND_SECONDS = 25;
  const GRACE_MS = 1200;
  const TIMER_CIRCUMFERENCE = 2 * Math.PI * 20; // r=20 -> 125.6637
  const STORAGE_STATS_KEY = "deep_cut_stats_v1";
  const STORAGE_SOUND_KEY = "deep_cut_sound_v1";

  const TIERS = window.DEEP_CUT_TIERS || [];
  const QUESTIONS = window.DEEP_CUT_QUESTIONS || [];
  const TIER_BY_POINTS = Object.fromEntries(TIERS.map((t) => [t.points, t]));

  // =========================================================================
  // Web Audio API Sound Engine (unlocked on first user tap/gesture)
  // =========================================================================
  const SoundEngine = {
    ctx: null,
    enabled: true,

    initPreference() {
      try {
        const saved = localStorage.getItem(STORAGE_SOUND_KEY);
        this.enabled = saved === null ? true : saved === "true";
      } catch (_) {
        this.enabled = true;
      }
      this.syncButtons();
    },

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    },

    toggle() {
      this.unlock();
      this.enabled = !this.enabled;
      try {
        localStorage.setItem(STORAGE_SOUND_KEY, String(this.enabled));
      } catch (_) {}
      this.syncButtons();
      if (this.enabled) {
        this.playTone(587.33, 0.08, "triangle", 0.09);
      }
    },

    syncButtons() {
      document.querySelectorAll(".btn-sound-toggle").forEach((btn) => {
        btn.classList.toggle("is-muted", !this.enabled);
        btn.setAttribute("aria-pressed", String(this.enabled));
      });
    },

    playTone(freq, duration, type = "sine", gainPeak = 0.1, delay = 0) {
      if (!this.enabled) return;
      this.unlock();
      if (!this.ctx) return;

      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    tap() {
      this.playTone(440, 0.045, "triangle", 0.055);
    },

    tick(urgent) {
      this.playTone(urgent ? 880 : 620, 0.045, "sine", urgent ? 0.07 : 0.04);
    },

    reject() {
      this.playTone(195, 0.09, "sawtooth", 0.055, 0);
      this.playTone(155, 0.12, "sawtooth", 0.055, 0.08);
    },

    yardStep(index) {
      const notes = [330, 392, 440, 523.25, 587.33, 659.25];
      const freq = notes[Math.min(index, notes.length - 1)];
      this.playTone(freq, 0.09, "triangle", 0.07);
    },

    tierFanfare(points) {
      if (points === 0) {
        this.playTone(233.08, 0.18, "sawtooth", 0.06, 0);
        this.playTone(174.61, 0.28, "sawtooth", 0.06, 0.14);
        return;
      }
      if (points <= 20) {
        this.playTone(440, 0.14, "triangle", 0.09, 0);
        this.playTone(554.37, 0.2, "triangle", 0.09, 0.09);
      } else if (points <= 60) {
        this.playTone(440, 0.14, "triangle", 0.09, 0);
        this.playTone(554.37, 0.16, "triangle", 0.09, 0.08);
        this.playTone(659.25, 0.24, "triangle", 0.1, 0.16);
      } else if (points === 80) {
        this.playTone(523.25, 0.14, "triangle", 0.1, 0);
        this.playTone(659.25, 0.16, "triangle", 0.1, 0.08);
        this.playTone(783.99, 0.18, "triangle", 0.1, 0.16);
        this.playTone(987.77, 0.28, "sine", 0.11, 0.24);
      } else {
        // 100-pt Hall of Fame Deep Cut stadium fanfare
        this.playTone(523.25, 0.14, "triangle", 0.11, 0);
        this.playTone(659.25, 0.14, "triangle", 0.11, 0.07);
        this.playTone(783.99, 0.16, "triangle", 0.11, 0.14);
        this.playTone(1046.5, 0.38, "triangle", 0.13, 0.22);
        this.playTone(1318.5, 0.42, "sine", 0.09, 0.30);
      }
    }
  };

  // Unlock audio on first interaction anywhere
  ["pointerdown", "touchstart", "keydown"].forEach((evt) => {
    window.addEventListener(
      evt,
      () => {
        SoundEngine.unlock();
      },
      { once: true, passive: true }
    );
  });

  // =========================================================================
  // LocalStorage Career Stats
  // =========================================================================
  function defaultStats() {
    return {
      gamesPlayed: 0,
      classicGames: 0,
      classicTotalScore: 0,
      bestClassicScore: 0,
      bestClassicYards: 0,
      bestEndlessScore: 0,
      bestEndlessRounds: 0,
      currentStreak: 0,
      bestStreak: 0,
      hofCuts: 0
    };
  }

  function loadStats() {
    try {
      const raw = localStorage.getItem(STORAGE_STATS_KEY);
      if (!raw) return defaultStats();
      return Object.assign(defaultStats(), JSON.parse(raw));
    } catch (_) {
      return defaultStats();
    }
  }

  function saveStats(stats) {
    try {
      localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(stats));
    } catch (_) {}
  }

  let careerStats = loadStats();

  // =========================================================================
  // Smart Fuzzy Answer Matcher
  // =========================================================================
  function normalizeText(raw) {
    return String(raw || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['’`.]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(the|university of|univ of)\b/g, " ")
      .replace(/\b(jr|sr|ii|iii|iv)\b$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function compactText(norm) {
    return norm.replace(/\s+/g, "");
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const alen = a.length;
    const blen = b.length;
    if (alen === 0) return blen;
    if (blen === 0) return alen;
    if (Math.abs(alen - blen) > 3) return Math.abs(alen - blen);

    let prev = new Array(blen + 1);
    let curr = new Array(blen + 1);
    for (let j = 0; j <= blen; j++) prev[j] = j;

    for (let i = 1; i <= alen; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= blen; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[blen];
  }

  function allowedEditDistance(len) {
    if (len <= 3) return 0;
    if (len <= 7) return 1;
    if (len <= 12) return 2;
    return 3;
  }

  // Build search index per question lazily and cache it
  const questionIndexCache = new Map();

  function getQuestionIndex(question) {
    if (questionIndexCache.has(question.id)) {
      return questionIndexCache.get(question.id);
    }

    const exactMap = new Map(); // norm -> { answer, matchType }
    const candidates = []; // { norm, compact, answer, matchType, priority }
    const lastNameCounts = new Map();

    // First pass: count last names on person questions to avoid ambiguous last-name guesses
    if (question.type === "person") {
      for (const ans of question.answers) {
        const cleanName = normalizeText(ans.name);
        const parts = cleanName.split(" ");
        if (parts.length >= 2) {
          const last = parts[parts.length - 1];
          if (last.length >= 4) {
            if (!lastNameCounts.has(last)) lastNameCounts.set(last, []);
            lastNameCounts.get(last).push(ans);
          }
        }
      }
    }

    const registerKey = (rawKey, answer, matchType, priority) => {
      const norm = normalizeText(rawKey);
      if (!norm) return;
      const comp = compactText(norm);
      if (!exactMap.has(norm)) {
        exactMap.set(norm, { answer, matchType });
      }
      if (comp !== norm && !exactMap.has(comp)) {
        exactMap.set(comp, { answer, matchType });
      }
      candidates.push({ norm, compact: comp, answer, matchType, priority });
    };

    for (const ans of question.answers) {
      registerKey(ans.name, ans, "exact", 1);

      // Also support "Last, First" inversion for person names
      if (question.type === "person") {
        const parts = normalizeText(ans.name).split(" ");
        if (parts.length === 2) {
          registerKey(`${parts[1]} ${parts[0]}`, ans, "alias", 2);
        }
      }

      if (Array.isArray(ans.aliases)) {
        for (const alias of ans.aliases) {
          registerKey(alias, ans, "alias", 2);
        }
      }
    }

    const ambiguousLastNames = new Map();
    if (question.type === "person") {
      for (const [last, answers] of lastNameCounts.entries()) {
        if (answers.length === 1) {
          if (!exactMap.has(last)) {
            registerKey(last, answers[0], "alias", 3);
          }
        } else if (!exactMap.has(last)) {
          ambiguousLastNames.set(last, answers);
        }
      }
    }

    const index = { exactMap, candidates, ambiguousLastNames };
    questionIndexCache.set(question.id, index);
    return index;
  }

  function matchAnswer(rawInput, question) {
    const norm = normalizeText(rawInput);
    if (!norm || norm.length < 2) {
      return { status: "miss" };
    }

    const comp = compactText(norm);
    const index = getQuestionIndex(question);

    // 1. Exact canonical / alias / unambiguous last-name hit
    if (index.exactMap.has(norm)) {
      const hit = index.exactMap.get(norm);
      return { status: "matched", answer: hit.answer, matchType: hit.matchType };
    }
    if (index.exactMap.has(comp)) {
      const hit = index.exactMap.get(comp);
      return { status: "matched", answer: hit.answer, matchType: hit.matchType };
    }

    // 2. Ambiguous last name check (e.g., "Manning" -> Peyton or Eli)
    if (index.ambiguousLastNames.has(norm)) {
      return {
        status: "ambiguous",
        candidates: index.ambiguousLastNames.get(norm)
      };
    }

    // 3. Fuzzy Levenshtein matching (ignore short 2-3 char inputs to avoid false positives)
    if (norm.length >= 4) {
      let best = null;
      for (const cand of index.candidates) {
        if (cand.norm.length < 4) continue;
        const maxDist = allowedEditDistance(Math.max(norm.length, cand.norm.length));
        if (maxDist === 0) continue;

        const dNorm = levenshtein(norm, cand.norm);
        const dComp = levenshtein(comp, cand.compact);
        const dist = Math.min(dNorm, dComp);

        if (dist <= maxDist) {
          // Guard against short-word accidental swaps
          const minLen = Math.min(norm.length, cand.norm.length);
          if (minLen <= 4 && dist > 1) continue;
          const score = dist * 10 + cand.priority;
          if (!best || score < best.score) {
            best = { score, dist, answer: cand.answer };
          }
        }
      }

      if (best) {
        return {
          status: "matched",
          answer: best.answer,
          matchType: "fuzzy"
        };
      }
    }

    return { status: "miss" };
  }

  // =========================================================================
  // Deck Shuffling (ensures balanced sports variety in Classic 7-round runs)
  // =========================================================================
  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function buildClassicDeck() {
    const byLeague = new Map();
    for (const q of QUESTIONS) {
      if (!byLeague.has(q.league)) byLeague.set(q.league, []);
      byLeague.get(q.league).push(q);
    }

    const chosen = [];
    const leftovers = [];
    for (const list of byLeague.values()) {
      const s = shuffle(list);
      chosen.push(s[0]);
      leftovers.push(...s.slice(1));
    }

    const extraNeeded = CLASSIC_ROUNDS - chosen.length;
    if (extraNeeded > 0) {
      chosen.push(...shuffle(leftovers).slice(0, extraNeeded));
    }
    return shuffle(chosen).slice(0, CLASSIC_ROUNDS);
  }

  function buildEndlessDeck() {
    return shuffle(QUESTIONS);
  }

  // =========================================================================
  // Game State
  // =========================================================================
  const state = {
    mode: "classic", // "classic" | "endless"
    deck: [],
    roundIndex: 0,
    score: 0,
    yards: 0,
    runStreak: 0,
    history: [], // { question, rawInput, matchedAnswer, matchType, points, yards, reason }
    phase: "home", // "home" | "grace" | "playing" | "reveal" | "summary"
    graceTimerId: null,
    rafId: null,
    roundDeadline: 0,
    lastTickSec: ROUND_SECONDS,
    fieldAnimTimeouts: []
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  const views = {
    home: $("view-home"),
    game: $("view-game"),
    summary: $("view-summary")
  };

  const els = {
    // Home
    homeBestScore: $("home-best-score"),
    homeBestStreak: $("home-best-streak"),
    homeGamesPlayed: $("home-games-played"),
    btnStartClassic: $("btn-start-classic"),
    btnStartEndless: $("btn-start-endless"),

    // Game HUD
    hudYards: $("hud-yards"),
    hudScore: $("hud-score"),
    hudPips: $("hud-pips"),
    hudRoundText: $("hud-round-text"),
    hudStreakPill: $("hud-streak-pill"),
    btnQuitGame: $("btn-quit-game"),
    btnEndEndless: $("btn-end-endless"),

    // Stages
    stagePrompt: $("stage-prompt"),
    stageReveal: $("stage-reveal"),
    promptLeague: $("prompt-league"),
    promptText: $("prompt-text"),
    gracePill: $("grace-pill"),
    cumulativeFill: $("cumulative-fill"),
    cumulativePin: $("cumulative-pin"),
    cumulativeCap: $("cumulative-cap"),

    // Input dock
    inputDock: $("input-dock"),
    feedbackBanner: $("feedback-banner"),
    answerForm: $("answer-form"),
    answerInput: $("answer-input"),
    btnLockIn: $("btn-lock-in"),
    btnPassRound: $("btn-pass-round"),
    timerRingWrap: $("timer-ring-wrap"),
    timerRingFg: $("timer-ring-fg"),
    timerSeconds: $("timer-seconds"),
    timerBarFill: $("timer-bar-fill"),

    // Reveal
    fieldTrail: $("field-trail"),
    fieldBall: $("field-ball"),
    revealTierBadge: $("reveal-tier-badge"),
    revealPoints: $("reveal-points"),
    revealYards: $("reveal-yards"),
    revealAnswerLabel: $("reveal-answer-label"),
    revealAnswerName: $("reveal-answer-name"),
    revealMatchNote: $("reveal-match-note"),
    revealFlavor: $("reveal-flavor"),
    revealExamples: $("reveal-examples"),
    btnNextRound: $("btn-next-round"),
    btnNextRoundLabel: $("btn-next-round-label"),

    // Summary
    summaryModeTag: $("summary-mode-tag"),
    summaryRank: $("summary-rank"),
    summaryScore: $("summary-score"),
    summaryMax: $("summary-max"),
    summaryYardsLine: $("summary-yards-line"),
    summaryHitsLine: $("summary-hits-line"),
    summaryDriveChart: $("summary-drive-chart"),
    summaryRecapList: $("summary-recap-list"),
    btnShareResult: $("btn-share-result"),
    btnShareLabel: $("btn-share-label"),
    btnPlayAgain: $("btn-play-again"),
    btnSwitchMode: $("btn-switch-mode"),
    btnSummaryHome: $("btn-summary-home"),
    sumStatBest: $("sum-stat-best"),
    sumStatStreak: $("sum-stat-streak"),
    sumStatHof: $("sum-stat-hof"),

    // Modals & Toast
    modalRules: $("modal-rules"),
    modalStats: $("modal-stats"),
    btnOpenRules: $("btn-open-rules"),
    btnOpenStats: $("btn-open-stats"),
    btnResetStats: $("btn-reset-stats"),
    modalStatPlayed: $("modal-stat-played"),
    modalStatClassicBest: $("modal-stat-classic-best"),
    modalStatClassicAvg: $("modal-stat-classic-avg"),
    modalStatEndlessBest: $("modal-stat-endless-best"),
    modalStatStreak: $("modal-stat-streak"),
    modalStatHof: $("modal-stat-hof"),
    toast: $("toast")
  };

  // =========================================================================
  // UI Helpers
  // =========================================================================
  function formatNumber(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function showView(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle("is-active", key === name);
    });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("is-hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add("is-hidden");
    }, 2200);
  }

  function refreshStatsUI() {
    els.homeBestScore.textContent = formatNumber(careerStats.bestClassicScore);
    els.homeBestStreak.textContent = formatNumber(careerStats.bestStreak);
    els.homeGamesPlayed.textContent = formatNumber(careerStats.gamesPlayed);

    const avgClassic =
      careerStats.classicGames > 0
        ? Math.round(careerStats.classicTotalScore / careerStats.classicGames)
        : 0;

    els.modalStatPlayed.textContent = formatNumber(careerStats.gamesPlayed);
    els.modalStatClassicBest.textContent = formatNumber(careerStats.bestClassicScore);
    els.modalStatClassicAvg.textContent = formatNumber(avgClassic);
    els.modalStatEndlessBest.textContent = formatNumber(careerStats.bestEndlessScore);
    els.modalStatStreak.textContent = formatNumber(careerStats.bestStreak);
    els.modalStatHof.textContent = formatNumber(careerStats.hofCuts);
  }

  function animateCounter(el, fromVal, toVal, durationMs, suffix = "") {
    if (fromVal === toVal) {
      el.textContent = formatNumber(toVal) + suffix;
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(fromVal + (toVal - fromVal) * eased);
      el.textContent = formatNumber(current) + suffix;
      if (t < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  function getClassicRank(score) {
    if (score >= 600) return "First-Ballot Hall of Famer";
    if (score >= 500) return "League MVP";
    if (score >= 390) return "All-Pro";
    if (score >= 270) return "All-Star";
    if (score >= 150) return "Starter";
    return "Rookie";
  }

  function getEndlessRank(score, rounds) {
    if (rounds === 0) return "Benchwarmer";
    const avg = score / rounds;
    if (avg >= 80 && rounds >= 5) return "Immortal Deep Cutter";
    if (avg >= 65) return "All-Pro Almanac";
    if (avg >= 45) return "Film Room Regular";
    if (avg >= 25) return "Solid Starter";
    return "Practice Squad";
  }

  function clearAllRoundTimers() {
    if (state.graceTimerId) {
      clearTimeout(state.graceTimerId);
      state.graceTimerId = null;
    }
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    state.fieldAnimTimeouts.forEach((id) => clearTimeout(id));
    state.fieldAnimTimeouts = [];
  }

  // =========================================================================
  // Core Game Loop
  // =========================================================================
  function startGame(mode) {
    SoundEngine.tap();
    clearAllRoundTimers();

    state.mode = mode;
    state.deck = mode === "classic" ? buildClassicDeck() : buildEndlessDeck();
    state.roundIndex = 0;
    state.score = 0;
    state.yards = 0;
    state.runStreak = 0;
    state.history = [];

    els.hudYards.textContent = "0";
    els.hudScore.textContent = "0";
    els.cumulativeCap.textContent = mode === "classic" ? "7k" : "∞";
    updateCumulativeMeter(0);

    renderHudPips();
    showView("game");
    startRound();
  }

  function getCurrentQuestion() {
    if (state.mode === "endless" && state.roundIndex >= state.deck.length) {
      // Seamless reshuffle for ultra-long endless drives
      state.deck = state.deck.concat(buildEndlessDeck());
    }
    return state.deck[state.roundIndex];
  }

  function renderHudPips() {
    if (state.mode === "classic") {
      els.hudPips.classList.remove("is-hidden");
      els.hudStreakPill.classList.add("is-hidden");
      els.btnEndEndless.classList.add("is-hidden");
      els.hudPips.innerHTML = "";
      for (let i = 0; i < CLASSIC_ROUNDS; i++) {
        const pip = document.createElement("span");
        pip.className = "round-pip";
        const past = state.history[i];
        if (past) {
          if (past.points > 0 && TIER_BY_POINTS[past.points]) {
            pip.style.background = TIER_BY_POINTS[past.points].color;
            pip.style.borderColor = TIER_BY_POINTS[past.points].color;
          } else {
            pip.classList.add("is-missed");
          }
        } else if (i === state.roundIndex) {
          pip.classList.add("is-current");
        }
        els.hudPips.appendChild(pip);
      }
      els.hudRoundText.textContent = `Round ${Math.min(state.roundIndex + 1, CLASSIC_ROUNDS)} of ${CLASSIC_ROUNDS}`;
    } else {
      els.hudPips.classList.add("is-hidden");
      els.hudStreakPill.classList.remove("is-hidden");
      els.hudStreakPill.textContent = `Streak ${state.runStreak}`;
      els.hudRoundText.textContent = `Round ${state.roundIndex + 1}`;
      els.btnEndEndless.classList.toggle("is-hidden", state.history.length === 0);
    }
  }

  function updateCumulativeMeter(yards) {
    const maxYards = state.mode === "classic" ? CLASSIC_ROUNDS * 1000 : Math.max(5000, Math.ceil((yards + 1000) / 1000) * 1000);
    const pct = Math.min(100, Math.max(0, (yards / maxYards) * 100));
    els.cumulativeFill.style.height = `${pct}%`;
    els.cumulativePin.style.bottom = `${pct}%`;
    if (state.mode === "endless") {
      els.cumulativeCap.textContent = `${Math.round(maxYards / 1000)}k`;
    }
  }

  function setTimerVisual(remainingSeconds) {
    const clamped = Math.max(0, Math.min(ROUND_SECONDS, remainingSeconds));
    const ratio = clamped / ROUND_SECONDS;
    const offset = TIMER_CIRCUMFERENCE * (1 - ratio);
    const whole = Math.ceil(clamped);

    els.timerRingFg.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
    els.timerRingFg.style.strokeDashoffset = String(offset);
    els.timerSeconds.textContent = String(whole);
    els.timerBarFill.style.transform = `scaleX(${ratio})`;

    const isUrgent = clamped <= 5;
    const isWarn = !isUrgent && clamped <= 10;

    els.timerRingWrap.classList.toggle("is-urgent", isUrgent);
    els.timerRingWrap.classList.toggle("is-warn", isWarn);
    els.timerBarFill.classList.toggle("is-urgent", isUrgent);
    els.timerBarFill.classList.toggle("is-warn", isWarn);
  }

  function hideFeedback() {
    els.feedbackBanner.classList.add("is-hidden");
    els.feedbackBanner.classList.remove("is-error");
    els.feedbackBanner.textContent = "";
  }

  function showFeedback(message, isError = true) {
    els.feedbackBanner.textContent = message;
    els.feedbackBanner.classList.toggle("is-error", isError);
    els.feedbackBanner.classList.remove("is-hidden");
    // Re-trigger subtle shake animation
    els.feedbackBanner.style.animation = "none";
    void els.feedbackBanner.offsetWidth;
    els.feedbackBanner.style.animation = "";
  }

  function startRound() {
    clearAllRoundTimers();
    const question = getCurrentQuestion();

    renderHudPips();
    hideFeedback();

    els.promptLeague.textContent = question.league;
    els.promptText.textContent = question.prompt;
    els.answerInput.value = "";
    els.btnLockIn.disabled = true;

    els.stageReveal.classList.remove("is-active");
    els.stagePrompt.classList.add("is-active");
    els.inputDock.classList.remove("is-hidden");

    setTimerVisual(ROUND_SECONDS);
    state.lastTickSec = ROUND_SECONDS;
    state.phase = "grace";

    els.gracePill.textContent = "Read prompt…";
    els.gracePill.classList.remove("is-hidden");

    // Focus input cleanly so players can begin typing immediately
    setTimeout(() => {
      if (state.phase === "grace" || state.phase === "playing") {
        els.answerInput.focus();
      }
    }, 60);

    // Brief reading grace period (skips immediately if player starts typing)
    state.graceTimerId = setTimeout(() => {
      beginCountdown();
    }, GRACE_MS);
  }

  function beginCountdown() {
    if (state.phase !== "grace") return;
    if (state.graceTimerId) {
      clearTimeout(state.graceTimerId);
      state.graceTimerId = null;
    }

    state.phase = "playing";
    els.gracePill.classList.add("is-hidden");
    state.roundDeadline = performance.now() + ROUND_SECONDS * 1000;
    state.lastTickSec = ROUND_SECONDS;

    const tick = (now) => {
      if (state.phase !== "playing") return;
      const remaining = (state.roundDeadline - now) / 1000;

      if (remaining <= 0) {
        setTimerVisual(0);
        finishRound(null, "timeout", els.answerInput.value.trim());
        return;
      }

      setTimerVisual(remaining);

      const wholeSec = Math.ceil(remaining);
      if (wholeSec < state.lastTickSec) {
        state.lastTickSec = wholeSec;
        if (wholeSec <= 5 && wholeSec >= 1) {
          SoundEngine.tick(true);
        }
      }

      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }

  function handleLockIn(event) {
    event.preventDefault();
    if (state.phase !== "playing" && state.phase !== "grace") return;

    const raw = els.answerInput.value.trim();
    if (!raw) return;

    if (state.phase === "grace") {
      beginCountdown();
    }

    const question = getCurrentQuestion();
    const result = matchAnswer(raw, question);

    if (result.status === "matched") {
      finishRound(result, "matched", raw);
      return;
    }

    SoundEngine.reject();
    if (result.status === "ambiguous") {
      const names = result.candidates.slice(0, 2).map((c) => c.name).join(" or ");
      showFeedback(`Be more specific — did you mean ${names}?`, false);
    } else {
      showFeedback(`"${raw}" wasn't found. Edit and try again!`, true);
    }
    els.answerInput.focus();
    els.answerInput.select();
  }

  function pickThree100PointExamples(question, userAnswerName) {
    const all100 = question.answers.filter((a) => a.tier === 100);
    const others = all100.filter((a) => a.name !== userAnswerName);
    const pool = others.length >= 3 ? shuffle(others) : shuffle(all100);
    return pool.slice(0, 3);
  }

  function finishRound(matchResult, reason, rawInput) {
    clearAllRoundTimers();
    state.phase = "reveal";

    const question = getCurrentQuestion();
    const matched = matchResult && matchResult.status === "matched" ? matchResult.answer : null;
    const points = matched ? matched.tier : 0;
    const yards = points * 10;
    const tierInfo = matched ? TIER_BY_POINTS[points] : null;

    const prevScore = state.score;
    const prevYards = state.yards;
    state.score += points;
    state.yards += yards;

    // Streak & career HOF counter
    if (matched) {
      state.runStreak += 1;
      careerStats.currentStreak += 1;
      if (careerStats.currentStreak > careerStats.bestStreak) {
        careerStats.bestStreak = careerStats.currentStreak;
      }
      if (points === 100) {
        careerStats.hofCuts += 1;
      }
    } else {
      state.runStreak = 0;
      careerStats.currentStreak = 0;
    }
    saveStats(careerStats);

    state.history.push({
      question,
      rawInput: rawInput || "",
      matchedAnswer: matched,
      matchType: matchResult ? matchResult.matchType : null,
      points,
      yards,
      reason
    });

    // Update UI to Reveal Stage
    els.inputDock.classList.add("is-hidden");
    els.stagePrompt.classList.remove("is-active");
    els.stageReveal.classList.add("is-active");
    els.answerInput.blur();

    // Theme color for this play's tier
    const activeColor = tierInfo ? tierInfo.color : "#F43F5E";
    els.stageReveal.style.setProperty("--tier-active-color", activeColor);

    if (matched && tierInfo) {
      els.revealTierBadge.textContent = tierInfo.label;
      els.revealPoints.textContent = `+${points} pts`;
      els.revealYards.textContent = `+${formatNumber(yards)} yds`;
      els.revealAnswerLabel.textContent = "Locked In";
      els.revealAnswerName.textContent = matched.name;
      els.revealFlavor.textContent = tierInfo.flavor;

      if (
        matchResult.matchType !== "exact" &&
        normalizeText(rawInput) !== normalizeText(matched.name)
      ) {
        els.revealMatchNote.textContent =
          matchResult.matchType === "fuzzy"
            ? `Smart match from "${rawInput}"`
            : `Accepted alias "${rawInput}"`;
        els.revealMatchNote.classList.remove("is-hidden");
      } else {
        els.revealMatchNote.classList.add("is-hidden");
      }
    } else {
      els.revealTierBadge.textContent = reason === "pass" ? "Play Passed" : "Clock Expired";
      els.revealPoints.textContent = "+0 pts";
      els.revealYards.textContent = "+0 yds";
      els.revealAnswerLabel.textContent = "Result";
      els.revealAnswerName.textContent = rawInput ? `No match ("${rawInput}")` : "Incomplete";
      els.revealMatchNote.classList.add("is-hidden");
      els.revealFlavor.textContent = "Turnover on downs. Shake it off for the next snap.";
    }

    // Render 3 example 100-point Hall of Fame Deep Cuts
    const examples = pickThree100PointExamples(question, matched ? matched.name : null);
    els.revealExamples.innerHTML = "";
    for (const ex of examples) {
      const li = document.createElement("li");
      li.textContent = ex.name;
      els.revealExamples.appendChild(li);
    }

    // Button label for next step
    const isFinalClassic =
      state.mode === "classic" && state.roundIndex + 1 >= CLASSIC_ROUNDS;
    els.btnNextRoundLabel.textContent = isFinalClassic ? "See Final Score" : "Next Play";

    // Update pips & cumulative meter
    renderHudPips();
    updateCumulativeMeter(state.yards);
    animateCounter(els.hudScore, prevScore, state.score, 680);
    animateCounter(els.hudYards, prevYards, state.yards, 760);

    // Trigger vertical stadium field drive animation
    animateFieldDrive(points);

    // Focus next button for smooth keyboard play
    setTimeout(() => {
      if (state.phase === "reveal") {
        els.btnNextRound.focus({ preventScroll: true });
      }
    }, 280);
  }

  function animateFieldDrive(points) {
    const zoneLines = Array.from(document.querySelectorAll(".field-zone-line"));
    zoneLines.forEach((line) => {
      line.classList.remove("is-crossed", "is-reached");
    });

    // Reset ball & trail instantly to LOS
    els.fieldTrail.style.transition = "none";
    els.fieldBall.style.transition = "none";
    els.fieldTrail.style.height = "0%";
    els.fieldBall.style.bottom = "18px";
    void els.fieldTrail.offsetHeight;

    // Re-enable smooth CSS transitions
    els.fieldTrail.style.transition = "";
    els.fieldBall.style.transition = "";

    const targetHeightPct = points * 0.82; // matches field-zone-line calc(18px + pos * 0.82)

    const tStart = setTimeout(() => {
      els.fieldTrail.style.height = `${targetHeightPct}%`;
      els.fieldBall.style.bottom = `calc(18px + ${targetHeightPct}%)`;
    }, 45);
    state.fieldAnimTimeouts.push(tStart);

    if (points === 0) {
      const tMiss = setTimeout(() => SoundEngine.tierFanfare(0), 120);
      state.fieldAnimTimeouts.push(tMiss);
      return;
    }

    const crossedTiers = TIERS.filter((t) => t.points <= points);
    crossedTiers.forEach((tier, idx) => {
      const delay = 110 + idx * 105;
      const tid = setTimeout(() => {
        const line = document.querySelector(`.field-zone-line[data-tier="${tier.points}"]`);
        if (line) {
          line.classList.add(tier.points === points ? "is-reached" : "is-crossed");
        }
        SoundEngine.yardStep(idx);
      }, delay);
      state.fieldAnimTimeouts.push(tid);
    });

    const fanfareDelay = 160 + crossedTiers.length * 105;
    const tFanfare = setTimeout(() => {
      SoundEngine.tierFanfare(points);
    }, fanfareDelay);
    state.fieldAnimTimeouts.push(tFanfare);
  }

  function handleNextRound() {
    SoundEngine.tap();
    if (state.mode === "classic" && state.roundIndex + 1 >= CLASSIC_ROUNDS) {
      showSummary();
      return;
    }
    state.roundIndex += 1;
    startRound();
  }

  // =========================================================================
  // End-of-Game Summary & Share Result
  // =========================================================================
  function showSummary() {
    clearAllRoundTimers();
    state.phase = "summary";

    // Persist game completion stats
    const roundsPlayed = state.history.length;
    if (roundsPlayed > 0) {
      careerStats.gamesPlayed += 1;
      if (state.mode === "classic") {
        careerStats.classicGames += 1;
        careerStats.classicTotalScore += state.score;
        if (state.score > careerStats.bestClassicScore) {
          careerStats.bestClassicScore = state.score;
          careerStats.bestClassicYards = state.yards;
        }
      } else {
        if (state.score > careerStats.bestEndlessScore) {
          careerStats.bestEndlessScore = state.score;
        }
        if (roundsPlayed > careerStats.bestEndlessRounds) {
          careerStats.bestEndlessRounds = roundsPlayed;
        }
      }
      saveStats(careerStats);
    }

    refreshStatsUI();

    const hits = state.history.filter((h) => h.points > 0).length;
    if (state.mode === "classic") {
      els.summaryModeTag.textContent = "Classic · 7 Rounds";
      els.summaryRank.textContent = getClassicRank(state.score);
      els.summaryScore.textContent = formatNumber(state.score);
      els.summaryMax.textContent = `/ ${CLASSIC_ROUNDS * 100} pts`;
      els.summaryYardsLine.textContent = `${formatNumber(state.yards)} / ${formatNumber(CLASSIC_ROUNDS * 1000)} yards gained`;
      els.btnPlayAgain.textContent = "Play Classic Again";
      els.btnSwitchMode.textContent = "Endless Mode";
    } else {
      els.summaryModeTag.textContent = `Endless · ${roundsPlayed} Round${roundsPlayed === 1 ? "" : "s"}`;
      els.summaryRank.textContent = getEndlessRank(state.score, roundsPlayed);
      els.summaryScore.textContent = formatNumber(state.score);
      els.summaryMax.textContent = "pts";
      els.summaryYardsLine.textContent = `${formatNumber(state.yards)} total yards gained`;
      els.btnPlayAgain.textContent = "New Endless Drive";
      els.btnSwitchMode.textContent = "Classic Mode";
    }

    els.summaryHitsLine.textContent = `${hits} of ${roundsPlayed} completed`;
    els.sumStatBest.textContent = formatNumber(careerStats.bestClassicScore);
    els.sumStatStreak.textContent = formatNumber(careerStats.bestStreak);
    els.sumStatHof.textContent = formatNumber(careerStats.hofCuts);
    els.btnShareLabel.textContent = "Share Result";

    renderDriveChart();
    renderRecapList();
    showView("summary");
  }

  function renderDriveChart() {
    els.summaryDriveChart.innerHTML = "";
    state.history.forEach((item, idx) => {
      const col = document.createElement("div");
      col.className = "chart-col";

      const ptsEl = document.createElement("span");
      ptsEl.className = "chart-pts";
      ptsEl.textContent = String(item.points);

      const wrap = document.createElement("div");
      wrap.className = "chart-bar-wrap";

      const bar = document.createElement("div");
      bar.className = "chart-bar";
      const tier = TIER_BY_POINTS[item.points];
      bar.style.background = tier ? tier.color : "rgba(244, 63, 94, 0.45)";
      bar.style.height = item.points > 0 ? `${Math.max(12, item.points)}%` : "5%";

      const numEl = document.createElement("span");
      numEl.className = "chart-num";
      numEl.textContent = `R${idx + 1}`;

      wrap.appendChild(bar);
      col.appendChild(ptsEl);
      col.appendChild(wrap);
      col.appendChild(numEl);
      els.summaryDriveChart.appendChild(col);
    });
  }

  function renderRecapList() {
    els.summaryRecapList.innerHTML = "";
    const tierOrderDesc = [100, 80, 60, 40, 20, 10];

    state.history.forEach((item, idx) => {
      const tier = TIER_BY_POINTS[item.points];
      const card = document.createElement("div");
      card.className = "recap-item";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "recap-trigger";
      trigger.setAttribute("aria-expanded", "false");

      const left = document.createElement("div");
      const promptLine = document.createElement("div");
      promptLine.className = "recap-prompt-line";
      const leagueSpan = document.createElement("span");
      leagueSpan.className = "recap-league-inline";
      leagueSpan.textContent = `${item.question.league} · R${idx + 1}`;
      promptLine.appendChild(leagueSpan);
      promptLine.appendChild(document.createTextNode(item.question.prompt));

      const pickLine = document.createElement("div");
      pickLine.className = "recap-pick" + (item.matchedAnswer ? "" : " is-missed");
      pickLine.textContent = item.matchedAnswer
        ? item.matchedAnswer.name
        : item.reason === "pass"
        ? "Passed"
        : "Clock expired";

      left.appendChild(promptLine);
      left.appendChild(pickLine);

      const right = document.createElement("div");
      right.className = "recap-right";
      const pts = document.createElement("span");
      pts.className = "recap-pts";
      pts.style.color = tier ? tier.color : "#F43F5E";
      pts.textContent = `+${item.points}`;

      const tag = document.createElement("span");
      tag.className = "recap-tier-tag";
      tag.textContent = tier ? tier.shortLabel : "0 yds";

      right.appendChild(pts);
      right.appendChild(tag);

      trigger.appendChild(left);
      trigger.appendChild(right);

      // Expandable drawer with all accepted answers grouped by tier
      const drawer = document.createElement("div");
      drawer.className = "recap-drawer";

      for (const tPts of tierOrderDesc) {
        const answersInTier = item.question.answers.filter((a) => a.tier === tPts);
        if (!answersInTier.length) continue;
        const tMeta = TIER_BY_POINTS[tPts];

        const group = document.createElement("div");
        group.className = "recap-tier-group";

        const title = document.createElement("div");
        title.className = "recap-tier-group-title";
        title.style.color = tMeta.color;
        title.textContent = `${tMeta.emoji} ${tMeta.label} (${tPts} pts)`;

        const chips = document.createElement("div");
        chips.className = "recap-chips";
        for (const ans of answersInTier) {
          const chip = document.createElement("span");
          chip.className = "recap-chip";
          if (item.matchedAnswer && item.matchedAnswer.name === ans.name) {
            chip.classList.add("is-user-pick");
          }
          chip.textContent = ans.name;
          chips.appendChild(chip);
        }

        group.appendChild(title);
        group.appendChild(chips);
        drawer.appendChild(group);
      }

      trigger.addEventListener("click", () => {
        SoundEngine.tap();
        const open = card.classList.toggle("is-open");
        trigger.setAttribute("aria-expanded", String(open));
      });

      card.appendChild(trigger);
      card.appendChild(drawer);
      els.summaryRecapList.appendChild(card);
    });
  }

  function buildShareText() {
    const emojiRow = state.history
      .map((item) => {
        const t = TIER_BY_POINTS[item.points];
        return t ? t.emoji : "⬛";
      })
      .join("");

    // Wrap emoji grid neatly into rows of 7 for Endless runs
    const emojiChars = Array.from(emojiRow);
    const gridLines = [];
    for (let i = 0; i < emojiChars.length; i += 7) {
      gridLines.push(emojiChars.slice(i, i + 7).join(""));
    }

    const rounds = state.history.length;
    const isClassic = state.mode === "classic";
    const title = isClassic
      ? "Deep Cut — Classic"
      : `Deep Cut — Endless (${rounds} rounds)`;
    const scoreLine = isClassic
      ? `${state.score}/700 pts · ${formatNumber(state.yards)}/7,000 yds`
      : `${state.score} pts · ${formatNumber(state.yards)} yds`;
    const rank = isClassic
      ? getClassicRank(state.score)
      : getEndlessRank(state.score, rounds);

    return [
      `🏟️ ${title}`,
      scoreLine,
      gridLines.join("\n"),
      `Rank: ${rank}`,
      `⬜10 🟦20 🟩40 🟨60 🟧80 🏆100`
    ].join("\n");
  }

  async function copyShareResult() {
    SoundEngine.tap();
    const text = buildShareText();
    let copied = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch (_) {}
    }

    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } catch (_) {}
      document.body.removeChild(ta);
    }

    if (copied) {
      els.btnShareLabel.textContent = "Copied to Clipboard!";
      showToast("Result grid copied to clipboard");
      setTimeout(() => {
        els.btnShareLabel.textContent = "Share Result";
      }, 2200);
    } else {
      showToast("Could not copy automatically");
    }
  }

  // =========================================================================
  // Modals
  // =========================================================================
  function openModal(modalEl) {
    SoundEngine.tap();
    refreshStatsUI();
    modalEl.classList.remove("is-hidden");
  }

  function closeModals() {
    els.modalRules.classList.add("is-hidden");
    els.modalStats.classList.add("is-hidden");
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  function bindEvents() {
    els.btnStartClassic.addEventListener("click", () => startGame("classic"));
    els.btnStartEndless.addEventListener("click", () => startGame("endless"));

    els.btnQuitGame.addEventListener("click", () => {
      SoundEngine.tap();
      clearAllRoundTimers();
      state.phase = "home";
      refreshStatsUI();
      showView("home");
    });

    els.btnEndEndless.addEventListener("click", () => {
      SoundEngine.tap();
      showSummary();
    });

    els.answerInput.addEventListener("input", () => {
      const hasText = els.answerInput.value.trim().length > 0;
      els.btnLockIn.disabled = !hasText;
      hideFeedback();
      if (state.phase === "grace" && hasText) {
        beginCountdown();
      }
    });

    els.answerForm.addEventListener("submit", handleLockIn);

    els.btnPassRound.addEventListener("click", () => {
      if (state.phase !== "playing" && state.phase !== "grace") return;
      SoundEngine.tap();
      finishRound(null, "pass", "");
    });

    els.btnNextRound.addEventListener("click", handleNextRound);
    els.btnShareResult.addEventListener("click", copyShareResult);

    els.btnPlayAgain.addEventListener("click", () => startGame(state.mode));
    els.btnSwitchMode.addEventListener("click", () =>
      startGame(state.mode === "classic" ? "endless" : "classic")
    );
    els.btnSummaryHome.addEventListener("click", () => {
      SoundEngine.tap();
      state.phase = "home";
      refreshStatsUI();
      showView("home");
    });

    // Sound toggle buttons
    document.querySelectorAll(".btn-sound-toggle").forEach((btn) => {
      btn.addEventListener("click", () => SoundEngine.toggle());
    });

    // Modals
    els.btnOpenRules.addEventListener("click", () => openModal(els.modalRules));
    els.btnOpenStats.addEventListener("click", () => openModal(els.modalStats));

    document.querySelectorAll(".btn-close-modal").forEach((btn) => {
      btn.addEventListener("click", () => {
        SoundEngine.tap();
        closeModals();
      });
    });

    [els.modalRules, els.modalStats].forEach((overlay) => {
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeModals();
      });
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModals();
      } else if (e.key === "Enter" && state.phase === "reveal") {
        if (document.activeElement !== els.btnNextRound) {
          e.preventDefault();
          handleNextRound();
        }
      }
    });

    let resetArmed = false;
    let resetTimeout = null;
    els.btnResetStats.addEventListener("click", () => {
      if (!resetArmed) {
        resetArmed = true;
        els.btnResetStats.textContent = "Tap again to confirm reset";
        clearTimeout(resetTimeout);
        resetTimeout = setTimeout(() => {
          resetArmed = false;
          els.btnResetStats.textContent = "Reset local stats";
        }, 3500);
        return;
      }
      resetArmed = false;
      clearTimeout(resetTimeout);
      els.btnResetStats.textContent = "Reset local stats";
      careerStats = defaultStats();
      saveStats(careerStats);
      refreshStatsUI();
      showToast("Career stats cleared");
    });
  }

  // =========================================================================
  // Service Worker Registration (relative path for GitHub Pages)
  // =========================================================================
  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================
  function init() {
    SoundEngine.initPreference();
    refreshStatsUI();
    bindEvents();
    registerServiceWorker();
  }

  init();
})();
