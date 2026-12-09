/**
 * Deep Cut — Sports Reverse-Popularity Trivia PWA
 * Broadcast Shot Tracer reveal engine + Synthesized "Stadium Pulse" Web Audio
 * 100% client-side, 60fps GPU-accelerated, relative GitHub Pages paths
 */

(function () {
  "use strict";

  const CLASSIC_ROUNDS = 7;
  const ROUND_SECONDS = 25;
  const GRACE_MS = 1100;
  const BOOTH_REVIEW_MS = 300;
  const TIMER_CIRCUMFERENCE = 2 * Math.PI * 20; // r=20 -> 125.6637
  const STORAGE_STATS_KEY = "deep_cut_stats_v1";
  const STORAGE_SOUND_KEY = "deep_cut_sound_v1";

  const TIERS = window.DEEP_CUT_TIERS || [];
  const QUESTIONS = window.DEEP_CUT_QUESTIONS || [];
  const TIER_BY_POINTS = Object.fromEntries(TIERS.map((t) => [t.points, t]));

  const REDUCED_MOTION =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // =========================================================================
  // Exact Cubic-Bezier Deceleration Solver
  // Blasts through first ~80% in ~0.4s, stretches final 20% over ~1.0s
  // =========================================================================
  function cubicBezierY(t, x1, y1, x2, y2) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;

    const sampleX = (u) =>
      ((3 * (1 - u) * (1 - u) * u * x1) + (3 * (1 - u) * u * u * x2) + (u * u * u));
    const sampleDX = (u) =>
      (3 * (1 - u) * (1 - u) * x1) +
      (6 * (1 - u) * u * (x2 - x1)) +
      (3 * u * u * (1 - x2));
    const sampleY = (u) =>
      ((3 * (1 - u) * (1 - u) * u * y1) + (3 * (1 - u) * u * u * y2) + (u * u * u));

    // Newton-Raphson with binary-search fallback for guaranteed convergence
    let u = t;
    for (let i = 0; i < 6; i++) {
      const err = sampleX(u) - t;
      if (Math.abs(err) < 1e-5) break;
      const d = sampleDX(u);
      if (Math.abs(d) < 1e-6) break;
      u = Math.max(0, Math.min(1, u - err / d));
    }

    if (Math.abs(sampleX(u) - t) > 1e-4) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) * 0.5;
        if (sampleX(mid) < t) lo = mid;
        else hi = mid;
      }
      u = (lo + hi) * 0.5;
    }

    return sampleY(u);
  }

  // =========================================================================
  // Synthesized "Stadium Pulse" Web Audio Engine (iOS Safari Safe)
  // Layered low-pass filtered crowd noise + rhythmic sub-bass stomps + chimes
  // =========================================================================
  const SoundEngine = {
    ctx: null,
    masterGain: null,
    compressor: null,
    noiseBuffer: null,
    enabled: true,

    // Active continuous nodes for smooth cleanup/fade-out
    countdownBed: null,
    countdownBeatTimer: null,
    countdownActive: false,
    tracerNodes: null,
    tracerBeatTimers: [],

    initPreference() {
      try {
        const saved = localStorage.getItem(STORAGE_SOUND_KEY);
        this.enabled = saved === null ? true : saved === "true";
      } catch (_) {
        this.enabled = true;
      }
      this.syncButtons();
    },

    /**
     * Must be called synchronously inside a direct click/touchstart handler
     * to reliably unlock AudioContext on iOS Safari.
     */
    unlockSync() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      if (!this.ctx) {
        this.ctx = new AudioCtx();

        // DynamicsCompressor prevents clipping across layered crowd + sub-bass + chimes
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-14, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(6, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(
          this.enabled ? 0.9 : 0.0001,
          this.ctx.currentTime
        );

        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this._createPinkNoiseBuffer(3.0);
      }

      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }

      // iOS Safari hardware unlock: play a 1-sample silent buffer synchronously
      try {
        const silentBuf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch (_) {}

      return true;
    },

    _createPinkNoiseBuffer(seconds) {
      const sampleRate = this.ctx.sampleRate || 44100;
      const length = Math.floor(sampleRate * seconds);
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      const out = buffer.getChannelData(0);

      // Paul Kellet pink-noise approximation for warm, realistic stadium crowd roar
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
      return buffer;
    },

    toggle() {
      this.unlockSync();
      this.enabled = !this.enabled;
      try {
        localStorage.setItem(STORAGE_SOUND_KEY, String(this.enabled));
      } catch (_) {}
      this.syncButtons();

      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(
          Math.max(0.0001, this.masterGain.gain.value),
          now
        );
        this.masterGain.gain.exponentialRampToValueAtTime(
          this.enabled ? 0.9 : 0.0001,
          now + 0.04
        );
      }

      if (!this.enabled) {
        this.stopCountdownPulse();
        this.stopTracerClimb();
      } else {
        this.playTone(587.33, 0.08, "triangle", 0.08);
      }
    },

    syncButtons() {
      document.querySelectorAll(".btn-sound-toggle").forEach((btn) => {
        btn.classList.toggle("is-muted", !this.enabled);
        btn.setAttribute("aria-pressed", String(this.enabled));
      });
    },

    _canPlay() {
      if (!this.enabled) return false;
      if (!this.ctx) this.unlockSync();
      return Boolean(this.ctx && this.compressor);
    },

    playTone(freq, duration, type = "sine", gainPeak = 0.1, delay = 0) {
      if (!this._canPlay()) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(this.compressor);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    },

    /**
     * Synthesized stadium stomp / sub-bass heartbeat thud
     */
    playStomp(delay = 0, intensity = 0.22, startFreq = 72) {
      if (!this._canPlay()) return;
      const now = this.ctx.currentTime + delay;

      // Sub-bass kick/heartbeat drop
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(intensity, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

      osc.connect(gain);
      gain.connect(this.compressor);
      osc.start(now);
      osc.stop(now + 0.24);

      // Soft low-passed percussive crowd-stomp transient
      if (this.noiseBuffer) {
        const nSrc = this.ctx.createBufferSource();
        nSrc.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(220, now);
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(intensity * 0.45, now + 0.01);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

        nSrc.connect(filter);
        filter.connect(nGain);
        nGain.connect(this.compressor);
        nSrc.start(now, Math.random() * 1.5, 0.16);
      }
    },

    tap() {
      this.playTone(460, 0.045, "triangle", 0.055);
    },

    lockClick() {
      this.playTone(320, 0.05, "triangle", 0.08, 0);
      this.playTone(640, 0.07, "sine", 0.07, 0.03);
    },

    reject() {
      this.playTone(185, 0.09, "sawtooth", 0.06, 0);
      this.playTone(145, 0.13, "sawtooth", 0.06, 0.085);
    },

    /**
     * 1. Game Start ("Tunnel Walk") — 1.5s rising bass-and-crowd swell
     * Called synchronously right on Play Classic / Play Endless tap.
     */
    playTunnelWalk() {
      if (!this._canPlay()) return;
      const now = this.ctx.currentTime;
      const dur = 1.5;

      // Rising low-pass filtered stadium crowd swell
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.Q.setValueAtTime(1.1, now);
        filter.frequency.setValueAtTime(170, now);
        filter.frequency.exponentialRampToValueAtTime(980, now + dur * 0.82);
        filter.frequency.exponentialRampToValueAtTime(360, now + dur);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.28, now + dur * 0.72);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.compressor);
        src.start(now);
        src.stop(now + dur + 0.04);
      }

      // Rising sub-bass stadium drone
      const bass = this.ctx.createOscillator();
      const bassGain = this.ctx.createGain();
      bass.type = "triangle";
      bass.frequency.setValueAtTime(48, now);
      bass.frequency.exponentialRampToValueAtTime(84, now + dur * 0.85);

      bassGain.gain.setValueAtTime(0.0001, now);
      bassGain.gain.exponentialRampToValueAtTime(0.18, now + dur * 0.7);
      bassGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      bass.connect(bassGain);
      bassGain.connect(this.compressor);
      bass.start(now);
      bass.stop(now + dur + 0.04);

      // Rhythmic tunnel-walk heartbeat stomps
      this.playStomp(0.02, 0.22, 66);
      this.playStomp(0.44, 0.24, 70);
      this.playStomp(0.84, 0.26, 75);
      this.playStomp(1.18, 0.29, 82);

      // Subtle stadium spotlight chime at kickoff
      this.playTone(392, 0.26, "triangle", 0.06, 1.18);
      this.playTone(523.25, 0.34, "sine", 0.07, 1.24);
    },

    /**
     * 2. Final 5-Second Countdown Stadium Pulse
     * First 20s stay quiet; fades in at 5s and subtly speeds up until Lock In or buzzer.
     */
    startCountdownPulse(remainingSec) {
      if (!this._canPlay() || this.countdownActive) return;
      this.countdownActive = true;
      const now = this.ctx.currentTime;

      // Low filtered stadium tension bed
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(210, now);
        filter.frequency.exponentialRampToValueAtTime(560, now + Math.max(0.5, remainingSec));

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.16, now + 0.45);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.compressor);
        src.start(now);

        this.countdownBed = { src, gain };
      }

      const scheduleNextBeat = (rem) => {
        if (!this.countdownActive || !this._canPlay()) return;
        const urgency = Math.max(0, Math.min(1, (5 - rem) / 5));
        this.playStomp(0, 0.16 + urgency * 0.12, 64 + urgency * 18);
        this.playTone(580 + urgency * 280, 0.04, "sine", 0.04 + urgency * 0.03);

        // Speeds up smoothly from 520ms at 5s down to ~210ms near 0s
        const intervalMs = Math.round(520 - urgency * 310);
        this.countdownBeatTimer = setTimeout(() => {
          const currentRem = Math.max(0, (state.roundDeadline - performance.now()) / 1000);
          if (state.phase === "playing" && currentRem > 0.05) {
            scheduleNextBeat(currentRem);
          }
        }, intervalMs);
      };

      scheduleNextBeat(remainingSec);
    },

    stopCountdownPulse() {
      this.countdownActive = false;
      if (this.countdownBeatTimer) {
        clearTimeout(this.countdownBeatTimer);
        this.countdownBeatTimer = null;
      }
      if (this.countdownBed && this.ctx) {
        const { src, gain } = this.countdownBed;
        this.countdownBed = null;
        try {
          const now = this.ctx.currentTime;
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
          src.stop(now + 0.06);
        } catch (_) {}
      }
    },

    /**
     * 3. Shot Tracer Climb Pulse — rising stadium pulse synced to trajectory arc
     */
    startTracerClimb(durationSec, points) {
      this.stopTracerClimb();
      if (!this._canPlay() || points <= 0) return;

      const now = this.ctx.currentTime;
      const nodes = [];

      // Rising filtered stadium crowd bed
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.Q.setValueAtTime(1.4, now);
        filter.frequency.setValueAtTime(220, now);
        filter.frequency.exponentialRampToValueAtTime(
          520 + points * 12,
          now + durationSec
        );

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(
          0.16 + (points / 100) * 0.14,
          now + durationSec * 0.88
        );

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.compressor);
        src.start(now);
        nodes.push({ src, gain });
      }

      // Rising harmonic tension sweep (Statcast radar hum)
      const osc = this.ctx.createOscillator();
      const oscFilter = this.ctx.createBiquadFilter();
      const oscGain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(190 + points * 2.5, now + durationSec);

      oscFilter.type = "lowpass";
      oscFilter.frequency.setValueAtTime(420, now);
      oscFilter.frequency.exponentialRampToValueAtTime(1400, now + durationSec);

      oscGain.gain.setValueAtTime(0.0001, now);
      oscGain.gain.exponentialRampToValueAtTime(0.085, now + durationSec * 0.75);

      osc.connect(oscFilter);
      oscFilter.connect(oscGain);
      oscGain.connect(this.compressor);
      osc.start(now);
      nodes.push({ src: osc, gain: oscGain });

      this.tracerNodes = nodes;

      // Subtle accelerating heartbeat stomps synced across the climb
      const beatOffsets =
        durationSec >= 1.25
          ? [0.05, 0.32, 0.58, 0.82, 1.04, 1.22]
          : [0.05, 0.34, 0.62];
      beatOffsets.forEach((sec, idx) => {
        if (sec < durationSec - 0.12) {
          const tid = setTimeout(() => {
            this.playStomp(0, 0.15 + idx * 0.02, 62 + idx * 5);
          }, sec * 1000);
          this.tracerBeatTimers.push(tid);
        }
      });
    },

    stopTracerClimb() {
      this.tracerBeatTimers.forEach((id) => clearTimeout(id));
      this.tracerBeatTimers = [];

      if (this.tracerNodes && this.ctx) {
        const active = this.tracerNodes;
        this.tracerNodes = null;
        const now = this.ctx.currentTime;
        active.forEach(({ src, gain }) => {
          try {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
            src.stop(now + 0.05);
          } catch (_) {}
        });
      }
    },

    /**
     * Synthesized stadium crowd roar swell for Masterclass (80) & Legacy Game (100)
     */
    _playStadiumRoar(durationSec, peakGain, maxCutoff) {
      if (!this._canPlay() || !this.noiseBuffer) return;
      const now = this.ctx.currentTime;

      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.setValueAtTime(0.85, now);
      lp.frequency.setValueAtTime(480, now);
      lp.frequency.exponentialRampToValueAtTime(maxCutoff, now + 0.24);
      lp.frequency.exponentialRampToValueAtTime(340, now + durationSec);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.14);
      gain.gain.setValueAtTime(peakGain, now + durationSec * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      src.connect(lp);
      lp.connect(gain);
      gain.connect(this.compressor);
      src.start(now, Math.random());
      src.stop(now + durationSec + 0.05);
    },

    /**
     * 4. Tier Landing Chime & Payoff Swell
     */
    playTierLanding(points) {
      this.stopTracerClimb();
      if (!this._canPlay()) return;

      if (points === 0) {
        // Arena buzzer / whistle
        this.playTone(164.81, 0.28, "sawtooth", 0.075, 0);
        this.playTone(155.56, 0.32, "sawtooth", 0.065, 0.02);
        return;
      }

      if (points <= 20) {
        // Routine Outing / Solid Shift — crisp broadcast snap
        this.playTone(440, 0.12, "triangle", 0.09, 0);
        this.playTone(554.37, 0.2, "triangle", 0.09, 0.07);
      } else if (points === 40) {
        // Hot Hand — bright 3-note snap
        this.playTone(440, 0.12, "triangle", 0.09, 0);
        this.playTone(554.37, 0.14, "triangle", 0.09, 0.065);
        this.playTone(659.25, 0.24, "sine", 0.1, 0.13);
      } else if (points === 60) {
        // Statement Game — resonant triad + brief cheer pop
        this.playStomp(0, 0.2, 74);
        this.playTone(523.25, 0.15, "triangle", 0.1, 0);
        this.playTone(659.25, 0.18, "triangle", 0.1, 0.07);
        this.playTone(783.99, 0.3, "sine", 0.11, 0.14);
        this._playStadiumRoar(0.75, 0.18, 1200);
      } else if (points === 80) {
        // Masterclass — uplifting 4-note stadium chord + fuller stadium roar
        this.playStomp(0, 0.28, 78);
        this.playTone(523.25, 0.16, "triangle", 0.11, 0);
        this.playTone(659.25, 0.18, "triangle", 0.11, 0.07);
        this.playTone(783.99, 0.22, "triangle", 0.11, 0.14);
        this.playTone(987.77, 0.38, "sine", 0.12, 0.21);
        this._playStadiumRoar(1.35, 0.3, 1700);
      } else {
        // 100 pts: Legacy Game — championship stadium roar + deep boom + gold fanfare
        this.playStomp(0, 0.36, 86);
        this.playStomp(0.16, 0.24, 68);
        this.playTone(523.25, 0.16, "triangle", 0.12, 0);
        this.playTone(659.25, 0.16, "triangle", 0.12, 0.065);
        this.playTone(783.99, 0.2, "triangle", 0.12, 0.13);
        this.playTone(1046.5, 0.44, "triangle", 0.14, 0.2);
        this.playTone(1318.5, 0.5, "sine", 0.1, 0.28);
        this._playStadiumRoar(1.9, 0.42, 2300);
      }
    }
  };

  // =========================================================================
  // Lightweight 60fps Gold Sparks / Confetti Canvas (Legacy Game 100-pt)
  // =========================================================================
  let confettiRafId = null;

  function launchLegacyConfetti() {
    if (REDUCED_MOTION) return;
    const canvas = els.confettiCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (confettiRafId) {
      cancelAnimationFrame(confettiRafId);
      confettiRafId = null;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ["#FDE047", "#FBBF24", "#F59E0B", "#FEF3C7", "#34D399"];
    const originX = w * 0.5;
    const originY = Math.min(260, h * 0.32);

    const particles = [];
    for (let i = 0; i < 46; i++) {
      const angle = -Math.PI * 0.92 + Math.random() * Math.PI * 0.84;
      const speed = 3.2 + Math.random() * 6.8;
      particles.push({
        x: originX + (Math.random() - 0.5) * 30,
        y: originY + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.4,
        size: 3.5 + Math.random() * 4.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.24,
        color: colors[i % colors.length],
        life: 1,
        decay: 0.012 + Math.random() * 0.01
      });
    }

    const render = () => {
      ctx.clearRect(0, 0, w, h);
      let alive = 0;

      for (const p of particles) {
        if (p.life <= 0) continue;
        alive++;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16; // gravity
        p.vx *= 0.985;
        p.rot += p.vrot;
        p.life -= p.decay;

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.32, p.size, p.size * 0.64);
        ctx.restore();
      }

      if (alive > 0) {
        confettiRafId = requestAnimationFrame(render);
      } else {
        ctx.clearRect(0, 0, w, h);
        confettiRafId = null;
      }
    };

    confettiRafId = requestAnimationFrame(render);
  }

  function clearConfetti() {
    if (confettiRafId) {
      cancelAnimationFrame(confettiRafId);
      confettiRafId = null;
    }
    if (els.confettiCanvas) {
      const ctx = els.confettiCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, els.confettiCanvas.width, els.confettiCanvas.height);
    }
  }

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
      hofCuts: 0 // tracks 100-pt Legacy Games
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
  // Smart Fuzzy Answer Matcher + Deterministic Rarity %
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

  function computeAnswerRarityPct(questionId, answer) {
    const tier = TIER_BY_POINTS[answer.tier];
    if (!tier) return 50.0;
    const key = `${questionId}:${answer.name}`;
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const frac = (hash >>> 0) / 4294967295;
    const val = tier.rarityMin + frac * (tier.rarityMax - tier.rarityMin);
    return Math.round(val * 10) / 10;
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

  const questionIndexCache = new Map();

  function getQuestionIndex(question) {
    if (questionIndexCache.has(question.id)) {
      return questionIndexCache.get(question.id);
    }

    const exactMap = new Map();
    const candidates = [];
    const lastNameCounts = new Map();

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

    if (index.exactMap.has(norm)) {
      const hit = index.exactMap.get(norm);
      return { status: "matched", answer: hit.answer, matchType: hit.matchType };
    }
    if (index.exactMap.has(comp)) {
      const hit = index.exactMap.get(comp);
      return { status: "matched", answer: hit.answer, matchType: hit.matchType };
    }

    if (index.ambiguousLastNames.has(norm)) {
      return {
        status: "ambiguous",
        candidates: index.ambiguousLastNames.get(norm)
      };
    }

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
  // Deck Shuffling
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
  // Shot Tracer Geometry per Rarity Tier
  // =========================================================================
  const TRACER_PROFILES = {
    0:   { d: "M 24 146 Q 48 146 66 146",   duration: 0,    midColor: "#F43F5E", tipColor: "#FDA4AF", arcNote: "No launch · Incomplete play" },
    10:  { d: "M 24 146 Q 82 118 142 126",  duration: 1150, midColor: "#64748B", tipColor: "#CBD5E1", arcNote: "Low liner · Routine Outing" },
    20:  { d: "M 24 146 Q 108 94 184 106",  duration: 1220, midColor: "#0EA5E9", tipColor: "#7DD3FC", arcNote: "Clean drive · Solid Shift" },
    40:  { d: "M 24 146 Q 134 66 226 84",   duration: 1300, midColor: "#10B981", tipColor: "#86EFAC", arcNote: "High gapper · Hot Hand" },
    60:  { d: "M 24 146 Q 160 38 266 62",   duration: 1400, midColor: "#EAB308", tipColor: "#FEF08A", arcNote: "Deep shot · Statement Game" },
    80:  { d: "M 24 146 Q 182 14 290 40",   duration: 1450, midColor: "#F97316", tipColor: "#FED7AA", arcNote: "Upper-deck bomb · Masterclass" },
    100: { d: "M 24 146 Q 194 -4 314 20",   duration: 1500, midColor: "#F59E0B", tipColor: "#FEF08A", arcNote: "Towering moonshot · Legacy Game" }
  };

  // =========================================================================
  // Game State
  // =========================================================================
  const state = {
    mode: "classic",
    deck: [],
    roundIndex: 0,
    score: 0,
    yards: 0,
    runStreak: 0,
    history: [],
    phase: "home", // "home" | "grace" | "playing" | "booth" | "reveal" | "summary"
    graceTimerId: null,
    boothTimerId: null,
    rafId: null,
    tracerRafId: null,
    roundDeadline: 0,
    revealTimeouts: []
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
    // FX overlays
    boothDimOverlay: $("booth-dim-overlay"),
    edgeFlagFlash: $("edge-flag-flash"),
    legacyFlash: $("legacy-flash"),
    confettiCanvas: $("confetti-canvas"),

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
    promptCard: $("prompt-card"),
    stageReveal: $("stage-reveal"),
    revealCard: $("reveal-card"),
    promptLeague: $("prompt-league"),
    promptText: $("prompt-text"),
    gracePill: $("grace-pill"),
    cumulativeFill: $("cumulative-fill"),
    cumulativePin: $("cumulative-pin"),
    cumulativeCap: $("cumulative-cap"),

    // Input dock & Booth Review
    inputDock: $("input-dock"),
    boothReviewPill: $("booth-review-pill"),
    boothReviewAnswer: $("booth-review-answer"),
    feedbackBanner: $("feedback-banner"),
    answerForm: $("answer-form"),
    answerInput: $("answer-input"),
    btnLockIn: $("btn-lock-in"),
    btnPassRound: $("btn-pass-round"),
    timerRingWrap: $("timer-ring-wrap"),
    timerRingFg: $("timer-ring-fg"),
    timerSeconds: $("timer-seconds"),
    timerBarFill: $("timer-bar-fill"),

    // Shot Tracer Reveal
    tracerLiveDot: $("tracer-live-dot"),
    tracerStatusLabel: $("tracer-status-label"),
    tracerGhostPath: $("tracer-ghost-path"),
    tracerGlowPath: $("tracer-glow-path"),
    tracerCorePath: $("tracer-core-path"),
    tracerGradMid: $("tracer-grad-mid"),
    tracerGradTip: $("tracer-grad-tip"),
    ballHaloColor: $("ball-halo-color"),
    tracerProjectile: $("tracer-projectile"),
    tracerArcNote: $("tracer-arc-note"),
    revealTierBadge: $("reveal-tier-badge"),
    revealPoints: $("reveal-points"),
    revealRarity: $("reveal-rarity"),
    revealYards: $("reveal-yards"),
    revealAnswerLabel: $("reveal-answer-label"),
    revealAnswerName: $("reveal-answer-name"),
    revealMatchNote: $("reveal-match-note"),
    revealFlavor: $("reveal-flavor"),
    deepCutsBox: $("deep-cuts-box"),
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
    sumStatLegacy: $("sum-stat-legacy"),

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
    modalStatLegacy: $("modal-stat-legacy"),
    toast: $("toast")
  };

  // =========================================================================
  // UI & FX Helpers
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

  function triggerShake(el) {
    if (!el) return;
    el.classList.remove("is-card-shake");
    void el.offsetWidth;
    el.classList.add("is-card-shake");
  }

  function triggerRedFlagFlash() {
    els.edgeFlagFlash.classList.remove("is-flashing");
    void els.edgeFlagFlash.offsetWidth;
    els.edgeFlagFlash.classList.add("is-flashing");
  }

  function triggerLegacyFlash() {
    if (REDUCED_MOTION) return;
    els.legacyFlash.classList.remove("is-flashing");
    void els.legacyFlash.offsetWidth;
    els.legacyFlash.classList.add("is-flashing");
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
    els.modalStatLegacy.textContent = formatNumber(careerStats.hofCuts);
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
    if (score >= 600) return "Legacy Icon";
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
    if (avg >= 65) return "Masterclass Almanac";
    if (avg >= 45) return "Statement Regular";
    if (avg >= 25) return "Solid Starter";
    return "Practice Squad";
  }

  function clearAllRoundTimers() {
    if (state.graceTimerId) {
      clearTimeout(state.graceTimerId);
      state.graceTimerId = null;
    }
    if (state.boothTimerId) {
      clearTimeout(state.boothTimerId);
      state.boothTimerId = null;
    }
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (state.tracerRafId) {
      cancelAnimationFrame(state.tracerRafId);
      state.tracerRafId = null;
    }
    state.revealTimeouts.forEach((id) => clearTimeout(id));
    state.revealTimeouts = [];
    SoundEngine.stopCountdownPulse();
    SoundEngine.stopTracerClimb();
    els.boothDimOverlay.classList.remove("is-active");
    els.inputDock.classList.remove("is-booth-review");
    els.boothReviewPill.classList.add("is-hidden");
    clearConfetti();
  }

  // =========================================================================
  // Core Game Loop
  // =========================================================================
  function startGame(mode) {
    // Synchronously unlock iOS Safari AudioContext & fire 1.5s Tunnel Walk swell
    SoundEngine.unlockSync();
    clearAllRoundTimers();
    SoundEngine.playTunnelWalk();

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
    const maxYards =
      state.mode === "classic"
        ? CLASSIC_ROUNDS * 1000
        : Math.max(5000, Math.ceil((yards + 1000) / 1000) * 1000);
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

    els.stageReveal.classList.remove("is-active", "payoff-low", "payoff-mid", "payoff-legacy");
    els.stagePrompt.classList.add("is-active");
    els.inputDock.classList.remove("is-hidden", "is-booth-review");
    els.boothReviewPill.classList.add("is-hidden");

    setTimerVisual(ROUND_SECONDS);
    state.phase = "grace";

    els.gracePill.textContent = "Read prompt…";
    els.gracePill.classList.remove("is-hidden");

    setTimeout(() => {
      if (state.phase === "grace" || state.phase === "playing") {
        els.answerInput.focus();
      }
    }, 60);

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

    const tick = (now) => {
      if (state.phase !== "playing") return;
      const remaining = (state.roundDeadline - now) / 1000;

      if (remaining <= 0) {
        setTimerVisual(0);
        SoundEngine.stopCountdownPulse();
        finishRoundImmediate(null, "timeout", els.answerInput.value.trim());
        return;
      }

      setTimerVisual(remaining);

      // Keep first 20s quiet; fade in rhythmic Stadium Pulse at 5s remaining
      if (remaining <= 5.0 && !SoundEngine.countdownActive) {
        SoundEngine.startCountdownPulse(remaining);
      }

      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }

  function handleLockIn(event) {
    event.preventDefault();
    SoundEngine.unlockSync();
    if (state.phase !== "playing" && state.phase !== "grace") return;

    const raw = els.answerInput.value.trim();
    if (!raw) return;

    if (state.phase === "grace") {
      beginCountdown();
    }

    const question = getCurrentQuestion();
    const result = matchAnswer(raw, question);

    if (result.status === "matched") {
      startBoothReviewBeat(result, raw);
      return;
    }

    // Wrong guess feedback: horizontal shake + red flag edge flash + stay in round
    SoundEngine.reject();
    triggerShake(els.promptCard);
    triggerRedFlagFlash();

    if (result.status === "ambiguous") {
      const names = result.candidates.slice(0, 2).map((c) => c.name).join(" or ");
      showFeedback(`Be more specific — did you mean ${names}?`, false);
    } else {
      showFeedback(`"${raw}" wasn't found. Edit and try again!`, true);
    }
    els.answerInput.focus();
    els.answerInput.select();
  }

  /**
   * The "Booth Review" Beat (300ms):
   * Collapses input box into a sleek broadcast pill and dims background before Shot Tracer.
   */
  function startBoothReviewBeat(matchResult, rawInput) {
    if (state.graceTimerId) {
      clearTimeout(state.graceTimerId);
      state.graceTimerId = null;
    }
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    SoundEngine.stopCountdownPulse();
    SoundEngine.lockClick();

    state.phase = "booth";
    hideFeedback();
    els.answerInput.blur();

    els.boothReviewAnswer.textContent = rawInput;
    els.inputDock.classList.add("is-booth-review");
    els.boothReviewPill.classList.remove("is-hidden");
    els.boothDimOverlay.classList.add("is-active");

    const delay = REDUCED_MOTION ? 80 : BOOTH_REVIEW_MS;
    state.boothTimerId = setTimeout(() => {
      state.boothTimerId = null;
      els.boothDimOverlay.classList.remove("is-active");
      els.inputDock.classList.remove("is-booth-review");
      els.boothReviewPill.classList.add("is-hidden");
      finishRoundWithShotTracer(matchResult, rawInput);
    }, delay);
  }

  function pickThreeLegacyExamples(question, userAnswerName) {
    const all100 = question.answers.filter((a) => a.tier === 100);
    const others = all100.filter((a) => a.name !== userAnswerName);
    const pool = others.length >= 3 ? shuffle(others) : shuffle(all100);
    return pool.slice(0, 3);
  }

  function prepareRevealStage(question, matched, matchResult, reason, rawInput) {
    const points = matched ? matched.tier : 0;
    const yards = points * 10;
    const tierInfo = matched ? TIER_BY_POINTS[points] : null;
    const rarityPct = matched ? computeAnswerRarityPct(question.id, matched) : null;

    const prevScore = state.score;
    const prevYards = state.yards;
    state.score += points;
    state.yards += yards;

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
      rarityPct,
      reason
    });

    // Switch stage cleanly
    els.inputDock.classList.add("is-hidden");
    els.stagePrompt.classList.remove("is-active");
    els.stageReveal.classList.remove("payoff-low", "payoff-mid", "payoff-legacy");
    els.stageReveal.classList.add("is-active");

    const activeColor = tierInfo ? tierInfo.color : "#F43F5E";
    els.stageReveal.style.setProperty("--tier-active-color", activeColor);

    // Reset badge & staggered reveal items
    els.revealTierBadge.classList.remove("is-snap-low", "is-pop-mid", "is-legacy-pulse");
    els.deepCutsBox.classList.remove("is-revealed");
    els.btnNextRound.classList.remove("is-revealed");

    // Populate 3 example Legacy Game (100-pt) answers (initially hidden for staggered slide-up)
    const examples = pickThreeLegacyExamples(question, matched ? matched.name : null);
    els.revealExamples.innerHTML = "";
    for (const ex of examples) {
      const li = document.createElement("li");
      li.textContent = ex.name;
      els.revealExamples.appendChild(li);
    }

    const isFinalClassic =
      state.mode === "classic" && state.roundIndex + 1 >= CLASSIC_ROUNDS;
    els.btnNextRoundLabel.textContent = isFinalClassic ? "See Final Score" : "Next Play";

    return { points, yards, tierInfo, rarityPct, prevScore, prevYards };
  }

  /**
   * Immediate Reveal for Time Out / Pass (no Shot Tracer climb delay)
   */
  function finishRoundImmediate(matchResult, reason, rawInput) {
    clearAllRoundTimers();
    state.phase = "reveal";
    const question = getCurrentQuestion();
    const { prevScore, prevYards } = prepareRevealStage(
      question,
      null,
      matchResult,
      reason,
      rawInput
    );

    // Red flag edge flash + horizontal card shake + arena buzzer
    triggerRedFlagFlash();
    triggerShake(els.revealCard);
    SoundEngine.playTierLanding(0);

    // Configure Shot Tracer in dead/missed state
    const profile = TRACER_PROFILES[0];
    els.tracerLiveDot.classList.add("is-missed");
    els.tracerStatusLabel.textContent = reason === "pass" ? "PLAY PASSED" : "SHOT CLOCK EXPIRED";
    els.tracerGradMid.setAttribute("stop-color", profile.midColor);
    els.tracerGradTip.setAttribute("stop-color", profile.tipColor);
    els.ballHaloColor.setAttribute("stop-color", profile.midColor);
    els.tracerGhostPath.setAttribute("d", profile.d);
    els.tracerGlowPath.setAttribute("d", profile.d);
    els.tracerCorePath.setAttribute("d", profile.d);

    const len = els.tracerCorePath.getTotalLength();
    els.tracerCorePath.style.strokeDasharray = String(len);
    els.tracerCorePath.style.strokeDashoffset = "0";
    els.tracerGlowPath.style.strokeDasharray = String(len);
    els.tracerGlowPath.style.strokeDashoffset = "0";
    els.tracerProjectile.style.opacity = "0";

    document.querySelectorAll(".tracer-tier-line, .tracer-tier-labels text").forEach((node) => {
      node.classList.remove("is-crossed", "is-reached");
    });

    els.revealPoints.textContent = "+0";
    els.revealRarity.textContent = "—";
    els.revealYards.textContent = "+0 yds";
    els.tracerArcNote.textContent = profile.arcNote;

    els.revealTierBadge.textContent = reason === "pass" ? "Play Passed" : "Clock Expired";
    els.revealAnswerLabel.textContent = "Result";
    els.revealAnswerName.textContent = rawInput ? `No match ("${rawInput}")` : "Incomplete";
    els.revealMatchNote.classList.add("is-hidden");
    els.revealFlavor.textContent = "Turnover on downs. Shake it off for the next snap.";

    renderHudPips();
    updateCumulativeMeter(state.yards);
    animateCounter(els.hudScore, prevScore, state.score, 200);
    animateCounter(els.hudYards, prevYards, state.yards, 200);

    staggerRevealExamplesAndNext(120);
  }

  /**
   * Broadcast Shot Tracer Post-Submit Reveal for Valid Answers
   */
  function finishRoundWithShotTracer(matchResult, rawInput) {
    clearAllRoundTimers();
    state.phase = "reveal";

    const question = getCurrentQuestion();
    const matched = matchResult.answer;
    const { points, yards, tierInfo, rarityPct, prevScore, prevYards } = prepareRevealStage(
      question,
      matched,
      matchResult,
      "matched",
      rawInput
    );

    const profile = TRACER_PROFILES[points] || TRACER_PROFILES[10];

    // Configure SVG arc paths & gradient colors
    els.tracerLiveDot.classList.remove("is-missed");
    els.tracerStatusLabel.textContent = "SHOT TRACER · LIVE";
    els.tracerGradMid.setAttribute("stop-color", profile.midColor);
    els.tracerGradTip.setAttribute("stop-color", profile.tipColor);
    els.ballHaloColor.setAttribute("stop-color", tierInfo.color);

    els.tracerGhostPath.setAttribute("d", profile.d);
    els.tracerGlowPath.setAttribute("d", profile.d);
    els.tracerCorePath.setAttribute("d", profile.d);

    const pathLen = els.tracerCorePath.getTotalLength();
    els.tracerCorePath.style.strokeDasharray = String(pathLen);
    els.tracerCorePath.style.strokeDashoffset = String(pathLen);
    els.tracerGlowPath.style.strokeDasharray = String(pathLen);
    els.tracerGlowPath.style.strokeDashoffset = String(pathLen);
    els.tracerProjectile.style.opacity = "1";

    // Reset altitude tier markers
    const tierLines = Array.from(document.querySelectorAll(".tracer-tier-line"));
    const tierTexts = Array.from(document.querySelectorAll(".tracer-tier-labels text"));
    tierLines.forEach((n) => n.classList.remove("is-crossed", "is-reached"));
    tierTexts.forEach((n) => n.classList.remove("is-crossed", "is-reached"));

    // Pre-landing telemetry state
    els.revealTierBadge.textContent = "Tracking Shot…";
    els.revealPoints.textContent = "+0";
    els.revealRarity.textContent = "85.0%";
    els.revealYards.textContent = "+0 yds";
    els.tracerArcNote.textContent = "Climbing through tiers…";

    els.revealAnswerLabel.textContent = "Locked In";
    els.revealAnswerName.textContent = matched.name;
    els.revealFlavor.textContent = "";

    if (
      matchResult.matchType !== "exact" &&
      normalizeText(rawInput) !== normalizeText(matched.name)
    ) {
      els.revealMatchNote.textContent =
        matchResult.matchType === "fuzzy"
          ? `Smart match from "${rawInput}"`
          : `Alias "${rawInput}"`;
      els.revealMatchNote.classList.remove("is-hidden");
    } else {
      els.revealMatchNote.classList.add("is-hidden");
    }

    const durationMs = REDUCED_MOTION ? 120 : profile.duration;
    const startRarity = 85.0;

    // Launch synced rising Stadium Pulse climb audio
    SoundEngine.startTracerClimb(durationMs / 1000, points);

    const startTime = performance.now();

    const frame = (now) => {
      if (state.phase !== "reveal") return;
      const rawT = Math.min(1, (now - startTime) / durationMs);

      // Exact cubic-bezier deceleration: hits 80.0% at ~0.4s, stretches final 20% over ~1.0s
      const eased = REDUCED_MOTION ? rawT : cubicBezierY(rawT, 0.14, 0.8, 0.28, 0.99);

      // Update SVG arc stroke & leading orb via pure GPU transform
      const offset = pathLen * (1 - eased);
      els.tracerCorePath.style.strokeDashoffset = String(offset);
      els.tracerGlowPath.style.strokeDashoffset = String(offset);

      const pt = els.tracerCorePath.getPointAtLength(pathLen * eased);
      els.tracerProjectile.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0)`;

      // Sync rolling score & rarity % odometers
      const livePts = Math.round(points * eased);
      const liveYds = Math.round(yards * eased);
      const liveRarity = startRarity + (rarityPct - startRarity) * eased;

      els.revealPoints.textContent = `+${livePts}`;
      els.revealYards.textContent = `+${formatNumber(liveYds)} yds`;
      els.revealRarity.textContent = `${liveRarity.toFixed(1)}%`;

      // Highlight tier altitude lines as the arc crosses them
      tierLines.forEach((line) => {
        const tVal = Number(line.dataset.tier);
        if (livePts >= tVal && tVal <= points) {
          line.classList.add(tVal === points && rawT >= 0.99 ? "is-reached" : "is-crossed");
        }
      });
      tierTexts.forEach((txt) => {
        const tVal = Number(txt.dataset.tier);
        if (livePts >= tVal && tVal <= points) {
          txt.classList.add(tVal === points && rawT >= 0.99 ? "is-reached" : "is-crossed");
        }
      });

      if (rawT < 1) {
        state.tracerRafId = requestAnimationFrame(frame);
        return;
      }

      // ---- LANDING PAYOFF ----
      state.tracerRafId = null;
      els.revealPoints.textContent = `+${points}`;
      els.revealYards.textContent = `+${formatNumber(yards)} yds`;
      els.revealRarity.textContent = `${rarityPct.toFixed(1)}%`;
      els.tracerStatusLabel.textContent = "SHOT LANDED";
      els.tracerArcNote.textContent = profile.arcNote;
      els.revealTierBadge.textContent = tierInfo.label;
      els.revealFlavor.textContent = tierInfo.flavor;

      // Mark reached tier line crisply
      const finalLine = document.querySelector(`.tracer-tier-line[data-tier="${points}"]`);
      const finalTxt = document.querySelector(`.tracer-tier-labels text[data-tier="${points}"]`);
      if (finalLine) finalLine.classList.add("is-reached");
      if (finalTxt) finalTxt.classList.add("is-reached");

      // Tier-specific visual + audio payoff
      SoundEngine.playTierLanding(points);

      if (points <= 40) {
        els.stageReveal.classList.add("payoff-low");
        els.revealTierBadge.classList.add("is-snap-low");
      } else if (points <= 80) {
        els.stageReveal.classList.add("payoff-mid");
        els.revealTierBadge.classList.add("is-pop-mid");
      } else {
        els.stageReveal.classList.add("payoff-legacy");
        els.revealTierBadge.classList.add("is-legacy-pulse");
        triggerLegacyFlash();
        launchLegacyConfetti();
      }

      // Update top scoreboard HUD, pips, and cumulative drive meter
      renderHudPips();
      updateCumulativeMeter(state.yards);
      animateCounter(els.hudScore, prevScore, state.score, 420);
      animateCounter(els.hudYards, prevYards, state.yards, 460);

      // Staggered reveal: 3 Example Legacy Game Answers (100ms apart) -> Next Play button
      staggerRevealExamplesAndNext(180);
    };

    state.tracerRafId = requestAnimationFrame(frame);
  }

  function staggerRevealExamplesAndNext(baseDelayMs) {
    const boxDelay = REDUCED_MOTION ? 0 : baseDelayMs;
    const stepMs = REDUCED_MOTION ? 0 : 100;

    const tBox = setTimeout(() => {
      if (state.phase !== "reveal") return;
      els.deepCutsBox.classList.add("is-revealed");
    }, boxDelay);
    state.revealTimeouts.push(tBox);

    const items = Array.from(els.revealExamples.querySelectorAll("li"));
    items.forEach((li, idx) => {
      const tid = setTimeout(() => {
        if (state.phase !== "reveal") return;
        li.classList.add("is-revealed");
      }, boxDelay + 70 + idx * stepMs);
      state.revealTimeouts.push(tid);
    });

    const nextDelay = boxDelay + 70 + items.length * stepMs + (REDUCED_MOTION ? 0 : 110);
    const tNext = setTimeout(() => {
      if (state.phase !== "reveal") return;
      els.btnNextRound.classList.add("is-revealed");
      els.btnNextRound.focus({ preventScroll: true });
    }, nextDelay);
    state.revealTimeouts.push(tNext);
  }

  function handleNextRound() {
    SoundEngine.unlockSync();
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
      els.btnSwitchMode.textContent = "Play Endless";
    } else {
      els.summaryModeTag.textContent = `Endless · ${roundsPlayed} Round${roundsPlayed === 1 ? "" : "s"}`;
      els.summaryRank.textContent = getEndlessRank(state.score, roundsPlayed);
      els.summaryScore.textContent = formatNumber(state.score);
      els.summaryMax.textContent = "pts";
      els.summaryYardsLine.textContent = `${formatNumber(state.yards)} total yards gained`;
      els.btnPlayAgain.textContent = "Play Endless Again";
      els.btnSwitchMode.textContent = "Play Classic";
    }

    els.summaryHitsLine.textContent = `${hits} of ${roundsPlayed} completed`;
    els.sumStatBest.textContent = formatNumber(careerStats.bestClassicScore);
    els.sumStatStreak.textContent = formatNumber(careerStats.bestStreak);
    els.sumStatLegacy.textContent = formatNumber(careerStats.hofCuts);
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
        ? `${item.matchedAnswer.name}${item.rarityPct != null ? ` · ${item.rarityPct.toFixed(1)}%` : ""}`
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
      `⬜Routine 🟦Solid 🟩Hot 🟨Statement 🟧Masterclass 🏆Legacy`
    ].join("\n");
  }

  async function copyShareResult() {
    SoundEngine.unlockSync();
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
    SoundEngine.unlockSync();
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
    // Play buttons synchronously unlock iOS Safari AudioContext & launch Tunnel Walk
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
      SoundEngine.unlockSync();
      finishRoundImmediate(null, "pass", "");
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

    document.querySelectorAll(".btn-sound-toggle").forEach((btn) => {
      btn.addEventListener("click", () => SoundEngine.toggle());
    });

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
        if (
          els.btnNextRound.classList.contains("is-revealed") &&
          document.activeElement !== els.btnNextRound
        ) {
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
  // Service Worker Registration
  // =========================================================================
  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  function init() {
    SoundEngine.initPreference();
    refreshStatsUI();
    bindEvents();
    registerServiceWorker();
  }

  init();
})();
