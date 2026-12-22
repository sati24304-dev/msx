interface MmlEnvelope {
  shape: number;
  period: number;
}

interface MmlState {
  octave: number;
  defaultLen: number;
  tempo: number;
  volume: number;
  envEnabled: boolean;
  envShape: number;
  envPeriod: number;
  fmPatch: number;
  fmVolume: number; // 0..127 (@Vn)
}

interface MmlNote {
  freq: number;
  durationMs: number;
  gain: number;
  envelope?: MmlEnvelope;
  fmPatch?: number;
  fmModPeriod?: number;
}

interface FmPatch {
  carrierType: OscillatorType;
  modType: OscillatorType;
  modRatio: number;
  modIndex: number;
  modDecay: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

// YM2413 / MSX-MUSIC (OPLL) inspired 16 FM instrument presets (@0..@15)
const FM_PATCHES: FmPatch[] = [
  // @0: Original / Warm FM Synth
  { carrierType: 'sine', modType: 'sine', modRatio: 1.0, modIndex: 1.8, modDecay: 0.28, attack: 0.008, decay: 0.25, sustain: 0.65, release: 0.08 },
  // @1: Violin
  { carrierType: 'sine', modType: 'sine', modRatio: 1.0, modIndex: 2.4, modDecay: 0.45, attack: 0.035, decay: 0.2, sustain: 0.78, release: 0.1 },
  // @2: Guitar
  { carrierType: 'sine', modType: 'sine', modRatio: 2.0, modIndex: 2.6, modDecay: 0.16, attack: 0.004, decay: 0.28, sustain: 0.35, release: 0.08 },
  // @3: Piano
  { carrierType: 'sine', modType: 'sine', modRatio: 2.0, modIndex: 2.1, modDecay: 0.22, attack: 0.004, decay: 0.35, sustain: 0.42, release: 0.09 },
  // @4: Flute
  { carrierType: 'sine', modType: 'sine', modRatio: 1.0, modIndex: 0.7, modDecay: 0.35, attack: 0.025, decay: 0.15, sustain: 0.8, release: 0.08 },
  // @5: Clarinet
  { carrierType: 'sine', modType: 'sine', modRatio: 3.0, modIndex: 1.5, modDecay: 0.3, attack: 0.015, decay: 0.18, sustain: 0.75, release: 0.07 },
  // @6: Oboe
  { carrierType: 'sine', modType: 'sine', modRatio: 2.0, modIndex: 2.5, modDecay: 0.35, attack: 0.015, decay: 0.2, sustain: 0.72, release: 0.07 },
  // @7: Trumpet
  { carrierType: 'sine', modType: 'sine', modRatio: 1.0, modIndex: 3.2, modDecay: 0.22, attack: 0.012, decay: 0.18, sustain: 0.74, release: 0.06 },
  // @8: Organ
  { carrierType: 'sine', modType: 'sine', modRatio: 2.0, modIndex: 1.9, modDecay: 0.6, attack: 0.006, decay: 0.1, sustain: 0.88, release: 0.05 },
  // @9: Horn
  { carrierType: 'sine', modType: 'sine', modRatio: 0.5, modIndex: 2.1, modDecay: 0.3, attack: 0.022, decay: 0.22, sustain: 0.72, release: 0.09 },
  // @10: Synthesizer
  { carrierType: 'sine', modType: 'triangle', modRatio: 1.0, modIndex: 2.8, modDecay: 0.32, attack: 0.008, decay: 0.22, sustain: 0.7, release: 0.08 },
  // @11: Harpsichord
  { carrierType: 'sine', modType: 'sine', modRatio: 3.0, modIndex: 3.4, modDecay: 0.14, attack: 0.003, decay: 0.24, sustain: 0.32, release: 0.06 },
  // @12: Vibraphone
  { carrierType: 'sine', modType: 'sine', modRatio: 4.0, modIndex: 1.8, modDecay: 0.18, attack: 0.004, decay: 0.42, sustain: 0.38, release: 0.14 },
  // @13: Synth Bass (punchy warm FM bass)
  { carrierType: 'sine', modType: 'sine', modRatio: 1.0, modIndex: 3.0, modDecay: 0.13, attack: 0.004, decay: 0.22, sustain: 0.58, release: 0.06 },
  // @14: Bright FM Lead / Acoustic Bell-Lead (singing harmonic lead)
  { carrierType: 'sine', modType: 'sine', modRatio: 2.0, modIndex: 2.3, modDecay: 0.26, attack: 0.006, decay: 0.26, sustain: 0.64, release: 0.09 },
  // @15: Electric Guitar / Bright Strings
  { carrierType: 'sine', modType: 'sawtooth', modRatio: 1.0, modIndex: 2.4, modDecay: 0.24, attack: 0.005, decay: 0.22, sustain: 0.66, release: 0.07 },
];

function createDefaultMmlState(): MmlState {
  return {
    octave: 4,
    defaultLen: 4,
    tempo: 120,
    volume: 10,
    envEnabled: false,
    envShape: 0,
    envPeriod: 255,
    fmPatch: 14,
    fmVolume: 112,
  };
}

interface PsgChannel {
  osc: OscillatorNode;
  gain: GainNode;
}

interface OpllVoice {
  carrier: OscillatorNode;
  modulator: OscillatorNode;
  modGain: GainNode;
  envGain: GainNode;
  volGain: GainNode;
  modRatio: number;
  carrierMult: number;
  releaseSec: number;
}

// YM2413 (OPLL) frequency multiplier table for MULT register field (0..15)
const OPLL_MULT_TABLE = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];

// AY-3-8910 4-bit logarithmic DAC amplitude table (0..15) for PSG pseudo-PCM voice playback
const PSG_DAC_LEVELS = [
  0.0, 0.0137, 0.0205, 0.0291, 0.0423, 0.0618, 0.0847, 0.1369,
  0.1691, 0.2647, 0.3527, 0.4499, 0.5704, 0.6873, 0.8482, 1.0,
];

export class RetroAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgm: HTMLAudioElement | null = null;
  private soundEnabled = true;
  private bgmEnabled = false;
  private programRunning = false;
  private unlocked = false;
  private activeMmlToken = 0;
  private activeBeep: { osc: OscillatorNode; gain: GainNode } | null = null;
  private lastBeepMs = 0;
  private activeOneShotNodes = new Set<{ stopNow: () => void }>();

  // Non-blocking MML queue state (supports up to 3 PSG channels + 9 MSX-MUSIC FM channels)
  private mmlTimers = new Map<number, { fireAtMs: number; callback: () => void; token: number }>();
  private pausedMmlEntries: Array<{ remainingMs: number; callback: () => void; token: number }> = [];
  private pausedMmlQueueRemainingMs = 0;
  private programAudioPaused = false;
  private psgEnvPausedOffsetSec = 0;
  private mmlQueueEndMs = 0;
  private mmlChannelEndMs: number[] = [0, 0, 0];
  private fmChannelEndMs: number[] = Array(9).fill(0);
  private fmMusicEnabled = false;
  private mmlChannelState: MmlState[] = [
    createDefaultMmlState(),
    createDefaultMmlState(),
    createDefaultMmlState(),
  ];
  private fmChannelState: MmlState[] = Array.from({ length: 9 }, () => createDefaultMmlState());

  // AY-3-8910 PSG register emulation for SOUND reg, val & BIOS STRTMS/INTPLY
  private psgRegs = new Uint8Array(16);
  private psgChannels: PsgChannel[] = [];
  private psgNoiseFilter: BiquadFilterNode | null = null;
  private psgNoiseGain: GainNode | null = null;
  private psgEnvStartTimeSec = 0;

  // Z80 frame-synced PCM capture for AY-3-8910 4-bit DAC (R#8..R#10) & 8255 PPI Port C bit 7 (1-bit speaker)
  private pcmFrameActive = false;
  private pcmFrameBudget = 5000;
  private pcmEventsStep: number[] = [];
  private pcmEventsVal: number[] = [];
  private pcmLastDacLevel = 0;
  private pcmDcFilterX = 0;
  private pcmDcFilterY = 0;
  private pcmPlayCursorSec = 0;
  private pcmActiveTailFrames = 0;
  private pcmDeferredPsgUpdate = false;
  private ppiSpeakerBit = 0;
  private pcmSources = new Set<AudioBufferSourceNode>();

  // YM2413 / MSX-MUSIC (OPLL) register emulation for I/O ports &H7C (addr) / &H7D (data)
  private opllRegs = new Uint8Array(64);
  private opllVoices: (OpllVoice | null)[] = Array.from({ length: 9 }, () => null);
  private opllKeyOn: boolean[] = Array.from({ length: 9 }, () => false);
  private opllNoiseBuffer: AudioBuffer | null = null;

  constructor() {
    if (typeof Audio !== 'undefined') {
      const audio = new Audio('assets/audio/bgm_retro.mp3');
      audio.loop = true;
      audio.volume = 0.2;
      audio.muted = true;
      audio.preload = 'none';
      this.bgm = audio;
    }
    this.psgRegs[7] = 0xb8; // Default MSX mixer: tones A,B,C enabled, noise disabled
    this.psgRegs[11] = 0x0b;
    this.psgRegs[14] = 0xff; // Active-low joystick port A (all released)
    this.psgRegs[15] = 0x8f; // Default MSX PSG port B
  }

  private ensureMasterGain(): GainNode | null {
    if (!this.ctx) return null;
    if (!this.masterGain) {
      try {
        const master = this.ctx.createGain();
        const initialGain = this.soundEnabled ? 1 : 0;
        master.gain.setValueAtTime(initialGain, this.ctx.currentTime);
        master.gain.value = initialGain;
        master.connect(this.ctx.destination);
        this.masterGain = master;
      } catch {
        this.masterGain = null;
      }
    }
    return this.masterGain;
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.soundEnabled ? 1 : 0;
    try {
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(target, now);
      this.masterGain.gain.value = target;
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }

  public unlock(): void {
    const wasUnlocked = this.unlocked;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          this.ctx = new AudioCtx();
        } catch {
          this.ctx = null;
        }
      }
    }
    this.ensureMasterGain();
    this.syncMasterGain();
    if (this.ctx && this.soundEnabled && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
    this.syncBgmPlayback();
    if (!wasUnlocked && this.soundEnabled) {
      this.updatePsgOutput();
    }
  }

  public isSoundEnabled(): boolean {
    return this.soundEnabled;
  }

  public isMuted(): boolean {
    return !this.soundEnabled;
  }

  public isBgmEnabled(): boolean {
    return this.bgmEnabled;
  }

  public setProgramRunning(running: boolean): void {
    const next = Boolean(running);
    if (this.programRunning === next) return;
    this.programRunning = next;
    this.syncBgmPlayback();
  }

  public isMsxAudioActive(): boolean {
    if (this.isMmlPlaying() || this.mmlTimers.size > 0) return true;
    if (this.activeBeep !== null || this.activeOneShotNodes.size > 0) return true;
    for (let ch = 0; ch < 3; ch++) {
      if ((this.psgRegs[8 + ch] & 0x1f) !== 0) return true;
    }
    for (let ch = 0; ch < 9; ch++) {
      if (this.opllVoices[ch] !== null || this.opllKeyOn[ch]) return true;
    }
    return false;
  }

  private shouldPlayAppBgm(): boolean {
    return (
      this.bgmEnabled &&
      this.soundEnabled &&
      this.unlocked &&
      !this.programRunning &&
      !this.isMsxAudioActive()
    );
  }

  public setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = Boolean(enabled);
    this.syncMasterGain();
    this.syncBgmPlayback();

    if (!this.soundEnabled) {
      // Immediately silence all active transient sounds (BEEP, MML notes, UI SFX, PCM)
      this.stopBeep();
      this.stopPcmStreams();
      for (const node of Array.from(this.activeOneShotNodes)) {
        node.stopNow();
      }
      this.activeOneShotNodes.clear();
    } else {
      if (this.ctx && this.unlocked && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      if (!this.programAudioPaused) {
        this.updatePsgOutput();
      }
    }
  }

  public setMuted(muted: boolean): void {
    this.setSoundEnabled(!muted);
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = Boolean(enabled);
    this.syncBgmPlayback();
  }

  public toggleSound(): boolean {
    this.setSoundEnabled(!this.soundEnabled);
    return this.soundEnabled;
  }

  public toggleMute(): boolean {
    this.setSoundEnabled(!this.soundEnabled);
    return !this.soundEnabled;
  }

  public toggleBgm(): boolean {
    this.setBgmEnabled(!this.bgmEnabled);
    return this.bgmEnabled;
  }

  public getDebugState(): {
    soundEnabled: boolean;
    bgmEnabled: boolean;
    muted: boolean;
    programRunning: boolean;
    msxAudioActive: boolean;
    masterGain: number | null;
    bgmPaused: boolean;
    bgmMuted: boolean;
    activeOneShots: number;
    activeOpllVoices: number;
    psgCreated: boolean;
  } {
    return {
      soundEnabled: this.soundEnabled,
      bgmEnabled: this.bgmEnabled,
      muted: !this.soundEnabled,
      programRunning: this.programRunning,
      msxAudioActive: this.isMsxAudioActive(),
      masterGain: this.masterGain ? this.masterGain.gain.value : null,
      bgmPaused: this.bgm ? this.bgm.paused : true,
      bgmMuted: this.bgm ? this.bgm.muted : true,
      activeOneShots: this.activeOneShotNodes.size + (this.activeBeep ? 1 : 0),
      activeOpllVoices: this.opllVoices.filter((v) => v !== null).length,
      psgCreated: this.psgChannels.length > 0,
    };
  }

  private syncBgmPlayback(): void {
    if (!this.bgm) return;
    if (this.shouldPlayAppBgm()) {
      this.bgm.muted = false;
      const p = this.bgm.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!this.shouldPlayAppBgm() && this.bgm) {
            this.bgm.muted = true;
            try {
              this.bgm.pause();
            } catch {
              // Ignore
            }
          }
        }).catch(() => {});
      }
    } else {
      if (this.bgm.muted && this.bgm.paused) return;
      this.bgm.muted = true;
      try {
        this.bgm.pause();
      } catch {
        // Ignore
      }
    }
  }

  private buildPsgEnvelopeCurve(
    envelope: MmlEnvelope,
    peakGain: number,
    durationSec: number
  ): Float32Array<ArrayBuffer> {
    const samples = Math.min(512, Math.max(32, Math.ceil(durationSec * 240)));
    const curve = new Float32Array(samples);
    const shape = envelope.shape & 0x0f;
    const cont = (shape & 0x08) !== 0;
    const att = (shape & 0x04) !== 0;
    const alt = (shape & 0x02) !== 0;
    const hold = (shape & 0x01) !== 0;
    // AY-3-8910 MSX clock = 1.7897725 MHz -> 16-step envelope cycle = 256 * period / 1789772.5 sec
    const cycleSec = Math.max(0.008, (256 * Math.max(1, envelope.period)) / 1789772.5);

    for (let k = 0; k < samples; k++) {
      const t = (k / (samples - 1)) * durationSec;
      const cycleIdx = Math.floor(t / cycleSec);
      const phase = (t % cycleSec) / cycleSec;
      const rampUp = phase;
      const rampDown = 1 - phase;
      let amp: number;
      if (cycleIdx === 0) {
        amp = att ? rampUp : rampDown;
      } else if (!cont) {
        amp = 0;
      } else if (hold) {
        amp = (att ? 1 : 0) ^ (alt ? 1 : 0) ? 1 : 0;
      } else if (alt) {
        const rising = cycleIdx % 2 === 0 ? att : !att;
        amp = rising ? rampUp : rampDown;
      } else {
        amp = att ? rampUp : rampDown;
      }
      // Subtle PSG logarithmic DAC curve so short notes (e.g. L64 with S14) stay clearly audible
      const shaped = amp > 0 ? Math.pow(amp, 0.75) : 0;
      curve[k] = peakGain * shaped;
    }
    // Gentle tail fade on the final sample to avoid speaker click
    curve[samples - 1] = 0;
    return curve;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType = 'square',
    gainLevel = 0.08,
    delaySec = 0,
    envelope?: MmlEnvelope,
    trackForStop = false
  ): void {
    if (!this.ctx || !this.unlocked || !this.soundEnabled) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (!Number.isFinite(freq) || freq <= 0) return;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    if (!Number.isFinite(gainLevel) || (gainLevel <= 0 && !envelope)) return;
    if (!Number.isFinite(delaySec) || delaySec < 0) delaySec = 0;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      // Avoid queuing piles of oscillators while AudioContext is suspended
      if (this.activeOneShotNodes.size >= 4) return;
    }
    if (this.activeOneShotNodes.size >= 32) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + delaySec;
    const safeFreq = Math.min(16000, Math.max(20, freq));
    const safeDur = Math.min(10, Math.max(0.02, durationSec));
    const safeGain = Math.min(0.25, Math.max(0.0002, gainLevel));

    let osc: OscillatorNode | null = null;
    let gain: GainNode | null = null;
    try {
      osc = ctx.createOscillator();
      gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(safeFreq, now);

      if (envelope) {
        const curve = this.buildPsgEnvelopeCurve(envelope, Math.max(0.02, safeGain), safeDur);
        gain.gain.setValueCurveAtTime(curve, now, safeDur);
      } else {
        const attackEnd = now + Math.min(0.006, safeDur * 0.25);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(safeGain, attackEnd);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + safeDur);
      }

      osc.connect(gain);
      gain.connect(masterOut);

      const handle = {
        stopNow: () => {
          try {
            const t = ctx.currentTime;
            gain?.gain.cancelScheduledValues(t);
            gain?.gain.setValueAtTime(0, t);
            if (gain) gain.gain.value = 0;
          } catch {
            // Ignore
          }
          try {
            osc?.stop();
          } catch {
            // Ignore already-stopped oscillator
          }
          try {
            osc?.disconnect();
            gain?.disconnect();
          } catch {
            // Ignore
          }
          this.activeOneShotNodes.delete(handle);
        },
      };

      if (trackForStop) {
        this.activeOneShotNodes.add(handle);
      }

      osc.onended = () => {
        this.activeOneShotNodes.delete(handle);
        if (trackForStop) {
          this.syncBgmPlayback();
        }
        try {
          osc?.disconnect();
          gain?.disconnect();
        } catch {
          // Ignore
        }
      };

      osc.start(now);
      osc.stop(now + safeDur + 0.015);
    } catch {
      try {
        osc?.stop();
      } catch {
        // Ignore
      }
      try {
        osc?.disconnect();
        gain?.disconnect();
      } catch {
        // Ignore
      }
    }
  }

  /**
   * 2-operator FM synthesizer emulating MSX-MUSIC (YM2413 / OPLL) timbres (@0..@15).
   */
  private playFmTone(
    freq: number,
    durationSec: number,
    patchIdx: number,
    gainLevel: number,
    detuneCents = 0
  ): void {
    if (!this.ctx || !this.unlocked || !this.soundEnabled) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (!Number.isFinite(freq) || freq <= 0) return;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    if (!Number.isFinite(gainLevel) || gainLevel <= 0) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      if (this.activeOneShotNodes.size >= 4) return;
    }
    if (this.activeOneShotNodes.size >= 36) return;

    const ctx = this.ctx;
    const patch = FM_PATCHES[((Math.floor(patchIdx) % FM_PATCHES.length) + FM_PATCHES.length) % FM_PATCHES.length];
    const now = ctx.currentTime;
    const safeFreq = Math.min(16000, Math.max(20, freq));
    const safeDur = Math.min(10, Math.max(0.025, durationSec));
    const safeGain = Math.min(0.25, Math.max(0.0005, gainLevel));

    let carrier: OscillatorNode | null = null;
    let modulator: OscillatorNode | null = null;
    let modGain: GainNode | null = null;
    let ampGain: GainNode | null = null;
    try {
      carrier = ctx.createOscillator();
      modulator = ctx.createOscillator();
      modGain = ctx.createGain();
      ampGain = ctx.createGain();

      carrier.type = patch.carrierType;
      carrier.frequency.setValueAtTime(safeFreq, now);
      if (detuneCents !== 0) {
        carrier.detune.setValueAtTime(detuneCents, now);
      }

      modulator.type = patch.modType;
      modulator.frequency.setValueAtTime(safeFreq * patch.modRatio, now);
      if (detuneCents !== 0) {
        modulator.detune.setValueAtTime(detuneCents, now);
      }

      // Frequency modulation depth envelope (bright attack decaying into warm sustain)
      const peakModHz = Math.max(8, Math.min(4800, safeFreq * patch.modIndex));
      const sustainModHz = Math.max(8, peakModHz * 0.28);
      modGain.gain.setValueAtTime(peakModHz, now);
      modGain.gain.exponentialRampToValueAtTime(
        sustainModHz,
        now + Math.max(0.01, Math.min(safeDur, patch.modDecay))
      );

      // Amplitude ADSR envelope
      const attackEnd = now + Math.min(patch.attack, safeDur * 0.35);
      const decayEnd = attackEnd + Math.max(0.01, Math.min(patch.decay, safeDur * 0.55));
      const sustainLevel = Math.max(0.0005, safeGain * patch.sustain);
      const releaseDur = Math.min(patch.release, 0.14);

      ampGain.gain.setValueAtTime(0.0001, now);
      ampGain.gain.linearRampToValueAtTime(safeGain, attackEnd);
      ampGain.gain.exponentialRampToValueAtTime(sustainLevel, decayEnd);
      ampGain.gain.setValueAtTime(sustainLevel, Math.max(decayEnd, now + safeDur));
      ampGain.gain.exponentialRampToValueAtTime(0.0001, now + safeDur + releaseDur);

      modulator.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(ampGain);
      ampGain.connect(masterOut);

      const handle = {
        stopNow: () => {
          try {
            const t = ctx.currentTime;
            ampGain?.gain.cancelScheduledValues(t);
            ampGain?.gain.setValueAtTime(0, t);
            if (ampGain) ampGain.gain.value = 0;
          } catch {
            // Ignore
          }
          try {
            modulator?.stop();
            carrier?.stop();
          } catch {
            // Ignore
          }
          try {
            modulator?.disconnect();
            modGain?.disconnect();
            carrier?.disconnect();
            ampGain?.disconnect();
          } catch {
            // Ignore
          }
          this.activeOneShotNodes.delete(handle);
        },
      };
      this.activeOneShotNodes.add(handle);

      carrier.onended = () => {
        this.activeOneShotNodes.delete(handle);
        this.syncBgmPlayback();
        try {
          modulator?.disconnect();
          modGain?.disconnect();
          carrier?.disconnect();
          ampGain?.disconnect();
        } catch {
          // Ignore
        }
      };

      modulator.start(now);
      carrier.start(now);
      const stopTime = now + safeDur + releaseDur + 0.02;
      modulator.stop(stopTime);
      carrier.stop(stopTime);
    } catch {
      try {
        modulator?.stop();
        carrier?.stop();
      } catch {
        // Ignore
      }
      try {
        modulator?.disconnect();
        modGain?.disconnect();
        carrier?.disconnect();
        ampGain?.disconnect();
      } catch {
        // Ignore
      }
    }
  }

  public initFmMusic(_args?: number[]): void {
    this.fmMusicEnabled = true;
    for (let ch = 0; ch < 9; ch++) {
      this.fmChannelState[ch] = createDefaultMmlState();
    }
    this.syncBgmPlayback();
  }

  public isFmMusicEnabled(): boolean {
    return this.fmMusicEnabled;
  }

  public playClick(): void {
    this.playTone(880, 0.025, 'square', 0.04);
  }

  public stopBeep(): void {
    const active = this.activeBeep;
    this.activeBeep = null;
    if (!active) return;
    try {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        active.gain.gain.cancelScheduledValues(now);
        active.gain.gain.setValueAtTime(0, now);
      }
      active.gain.gain.value = 0;
    } catch {
      // Ignore
    }
    try {
      active.osc.stop();
    } catch {
      // Ignore already-stopped oscillator
    }
    try {
      active.osc.disconnect();
      active.gain.disconnect();
    } catch {
      // Ignore
    }
    this.syncBgmPlayback();
  }

  public playBeep(): void {
    // Real MSX BIOS BEEP uses PSG channel A and leaves channel A silenced afterwards,
    // which also stops lingering SOUND 7,7 / SOUND 8,15 effects on channel A.
    if ((this.psgRegs[8] & 0x1f) !== 0) {
      this.psgRegs[8] = 0;
      this.psgRegs[7] |= 0x08; // Disable noise on channel A
      this.updatePsgOutput();
    }
    if (!this.ctx || !this.unlocked || !this.soundEnabled) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Rate-limit tight BEEP loops (e.g. `10 BEEP: GOTO 10`) so oscillators never pile up
    if (nowMs - this.lastBeepMs < 60) {
      return;
    }
    this.lastBeepMs = nowMs;

    // Ensure at most one BEEP oscillator is active at any time
    this.stopBeep();

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const durationSec = 0.16;
    let osc: OscillatorNode | null = null;
    let gain: GainNode | null = null;
    try {
      osc = ctx.createOscillator();
      gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1200, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(gain);
      gain.connect(masterOut);

      const entry = { osc, gain };
      this.activeBeep = entry;
      this.syncBgmPlayback();
      osc.onended = () => {
        if (this.activeBeep === entry) {
          this.activeBeep = null;
          this.syncBgmPlayback();
        }
        try {
          osc?.disconnect();
          gain?.disconnect();
        } catch {
          // Ignore
        }
      };

      osc.start(now);
      osc.stop(now + durationSec + 0.015);
    } catch {
      this.activeBeep = null;
      try {
        osc?.stop();
      } catch {
        // Ignore
      }
      try {
        osc?.disconnect();
        gain?.disconnect();
      } catch {
        // Ignore
      }
    }
  }

  public playRunChime(): void {
    this.playTone(523.25, 0.07, 'square', 0.06, 0);
    this.playTone(659.25, 0.07, 'square', 0.06, 0.06);
    this.playTone(783.99, 0.11, 'square', 0.07, 0.12);
  }

  public playRenumChime(): void {
    this.playTone(587.33, 0.06, 'triangle', 0.08, 0);
    this.playTone(880.0, 0.1, 'triangle', 0.08, 0.055);
  }

  public playError(): void {
    this.playTone(185, 0.14, 'sawtooth', 0.09, 0);
    this.playTone(145, 0.22, 'sawtooth', 0.09, 0.12);
  }

  public stopAllProgramAudio(): void {
    this.programAudioPaused = false;
    this.psgEnvPausedOffsetSec = 0;
    this.stopMml();
    this.stopBeep();
    for (const node of Array.from(this.activeOneShotNodes)) {
      node.stopNow();
    }
    this.activeOneShotNodes.clear();
    this.silencePsg();
    this.silenceOpll();
    this.syncBgmPlayback();
  }

  public pauseProgramAudio(): void {
    if (this.programAudioPaused) return;
    this.programAudioPaused = true;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.pausedMmlEntries = [];
    for (const [id, entry] of this.mmlTimers.entries()) {
      if (typeof window !== 'undefined') window.clearTimeout(id);
      if (entry.token === this.activeMmlToken) {
        this.pausedMmlEntries.push({
          remainingMs: Math.max(0, entry.fireAtMs - nowMs),
          callback: entry.callback,
          token: entry.token,
        });
      }
    }
    this.mmlTimers.clear();
    this.pausedMmlQueueRemainingMs = Math.max(0, this.mmlQueueEndMs - nowMs);
    this.mmlQueueEndMs = 0;

    this.stopBeep();
    this.stopPcmStreams();
    for (const node of Array.from(this.activeOneShotNodes)) {
      node.stopNow();
    }
    this.activeOneShotNodes.clear();

    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.psgEnvPausedOffsetSec = Math.max(0, now - this.psgEnvStartTimeSec);
      for (const ch of this.psgChannels) {
        try {
          ch.gain.gain.cancelScheduledValues(now);
          ch.gain.gain.setValueAtTime(0, now);
          ch.gain.gain.value = 0;
        } catch {
          // Ignore
        }
      }
      if (this.psgNoiseGain) {
        try {
          this.psgNoiseGain.gain.cancelScheduledValues(now);
          this.psgNoiseGain.gain.setValueAtTime(0, now);
          this.psgNoiseGain.gain.value = 0;
        } catch {
          // Ignore
        }
      }
      for (let ch = 0; ch < 9; ch++) {
        const voice = this.opllVoices[ch];
        if (!voice) continue;
        try {
          voice.volGain.gain.cancelScheduledValues(now);
          voice.volGain.gain.setValueAtTime(0, now);
          voice.volGain.gain.value = 0;
        } catch {
          // Ignore
        }
      }
    }
  }

  public resumeProgramAudio(): void {
    if (!this.programAudioPaused) return;
    this.programAudioPaused = false;

    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.psgEnvStartTimeSec = now - this.psgEnvPausedOffsetSec;
      this.updatePsgOutput();
      for (let ch = 0; ch < 9; ch++) {
        const voice = this.opllVoices[ch];
        if (!voice) continue;
        const vol4 = this.opllRegs[0x30 + ch] & 0x0f;
        const gainVal = this.opllKeyOn[ch] ? this.computeOpllVolumeGain(vol4) : 0;
        try {
          voice.volGain.gain.cancelScheduledValues(now);
          voice.volGain.gain.setValueAtTime(gainVal, now);
        } catch {
          // Ignore
        }
      }
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pending = this.pausedMmlEntries;
    this.pausedMmlEntries = [];
    if (this.pausedMmlQueueRemainingMs > 0) {
      this.mmlQueueEndMs = nowMs + this.pausedMmlQueueRemainingMs;
    }
    this.pausedMmlQueueRemainingMs = 0;

    if (typeof window !== 'undefined') {
      for (const entry of pending) {
        if (entry.token !== this.activeMmlToken) continue;
        if (entry.remainingMs <= 0) {
          entry.callback();
        } else {
          const fireAtMs = nowMs + entry.remainingMs;
          const id = window.setTimeout(() => {
            this.mmlTimers.delete(id);
            if (this.activeMmlToken !== entry.token || this.programAudioPaused) return;
            entry.callback();
          }, entry.remainingMs);
          this.mmlTimers.set(id, { fireAtMs, callback: entry.callback, token: entry.token });
        }
      }
    }
  }

  public resetMmlState(): void {
    this.stopAllProgramAudio();
    this.fmMusicEnabled = false;
    for (let ch = 0; ch < 3; ch++) {
      this.mmlChannelState[ch] = createDefaultMmlState();
    }
    for (let ch = 0; ch < 9; ch++) {
      this.fmChannelState[ch] = createDefaultMmlState();
    }
  }

  public getMmlQueuedMs(): number {
    if (this.programAudioPaused) {
      return this.pausedMmlQueueRemainingMs;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(0, this.mmlQueueEndMs - now);
  }

  public isMmlPlaying(channel?: number): boolean {
    if (this.programAudioPaused) {
      return this.pausedMmlQueueRemainingMs > 0;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (channel !== undefined && channel >= 1 && channel <= 3) {
      return this.mmlChannelEndMs[channel - 1] > now;
    }
    return this.getMmlQueuedMs() > 0;
  }

  public stopMml(): void {
    this.activeMmlToken++;
    for (const id of this.mmlTimers.keys()) {
      if (typeof window !== 'undefined') window.clearTimeout(id);
    }
    this.mmlTimers.clear();
    this.pausedMmlEntries = [];
    this.pausedMmlQueueRemainingMs = 0;
    this.mmlQueueEndMs = 0;
    this.mmlChannelEndMs.fill(0);
    this.fmChannelEndMs.fill(0);
    this.syncBgmPlayback();
  }

  /**
   * Queues MSX BASIC PLAY MML channels asynchronously (non-blocking),
   * preserving tempo/octave/length/volume/envelope/FM-patch state across PLAY calls.
   * device = 1: PSG (up to 3 channels), device = 2: MSX-MUSIC FM (up to 9 channels).
   */
  public playMml(
    channels: string | string[],
    resolveVar?: (name: string) => string | number,
    device = 1
  ): void {
    const list = Array.isArray(channels) ? channels : [channels];
    const isFm = device === 2;
    const maxCh = isFm ? 9 : 3;
    const stateBank = isFm ? this.fmChannelState : this.mmlChannelState;
    const endBank = isFm ? this.fmChannelEndMs : this.mmlChannelEndMs;
    const token = this.activeMmlToken;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // Real MSX PLAY overwrites the PSG registers of the channels it plays,
    // so silence any lingering SOUND-driven tone/noise on those channels.
    if (!isFm) {
      let psgTouched = false;
      for (let ch = 0; ch < Math.min(3, list.length); ch++) {
        if (list[ch] && list[ch].trim()) {
          if ((this.psgRegs[8 + ch] & 0x1f) !== 0 || (this.psgRegs[7] & (1 << (3 + ch))) === 0) {
            this.psgRegs[8 + ch] = 0;
            this.psgRegs[7] |= 1 << (3 + ch);
            psgTouched = true;
          }
        }
      }
      if (psgTouched) {
        this.updatePsgOutput();
      }
    }

    const activeCount = Math.max(
      1,
      list.slice(0, maxCh).filter((m) => Boolean(m && m.trim())).length
    );
    const polyScale = isFm ? 1 / Math.sqrt(activeCount) : activeCount > 1 ? 0.65 : 1;

    // Synchronize start time across channels provided in the SAME PLAY call,
    // while allowing independent channels (e.g. PLAY "", "O5C") to start immediately.
    let sharedStartMs = now;
    for (let ch = 0; ch < Math.min(maxCh, list.length); ch++) {
      if (list[ch] && list[ch].trim()) {
        if (endBank[ch] > sharedStartMs) {
          sharedStartMs = endBank[ch];
        }
      }
    }

    let anyQueued = false;
    for (let ch = 0; ch < Math.min(maxCh, list.length); ch++) {
      const mml = list[ch];
      if (!mml) continue;
      const notes = this.parseMml(mml, stateBank[ch], resolveVar, 0, isFm);
      let offsetMs = 0;
      // Subtle chorus detune for multi-channel FM unison/doubling (e.g. PLAY #2,A$,B$,C$,A$,C$)
      const detuneCents = isFm && activeCount > 2 ? (ch - (activeCount - 1) / 2) * 1.4 : 0;

      for (const n of notes) {
        const delayMs = Math.max(0, sharedStartMs - now + offsetMs);
        offsetMs += n.durationMs;
        if (n.freq > 0 && (n.gain > 0 || n.envelope) && typeof window !== 'undefined') {
          const gateRatio = isFm ? 0.9 : 0.86;
          const toneDurSec = Math.max(0.03, (n.durationMs * gateRatio) / 1000);
          const toneGain = n.gain * polyScale;
          const env = n.envelope;
          const fmPatch = n.fmPatch ?? 14;
          const playNote = (): void => {
            if (isFm) {
              this.playFmTone(n.freq, toneDurSec, fmPatch, toneGain, detuneCents);
            } else {
              this.playTone(n.freq, toneDurSec, 'square', toneGain, 0, env, true);
            }
          };
          if (delayMs <= 0 && !this.programAudioPaused) {
            playNote();
          } else if (this.programAudioPaused) {
            this.pausedMmlEntries.push({ remainingMs: delayMs, callback: playNote, token });
          } else {
            const fireAtMs = now + delayMs;
            const id = window.setTimeout(() => {
              this.mmlTimers.delete(id);
              if (this.activeMmlToken !== token || this.programAudioPaused) return;
              playNote();
            }, delayMs);
            this.mmlTimers.set(id, { fireAtMs, callback: playNote, token });
          }
        }
      }
      if (offsetMs > 0) {
        const chEnd = sharedStartMs + Math.min(offsetMs, 120000);
        endBank[ch] = chEnd;
        if (chEnd > this.mmlQueueEndMs) {
          this.mmlQueueEndMs = chEnd;
        }
        anyQueued = true;
      }
    }

    if (anyQueued) {
      this.syncBgmPlayback();
    }
  }

  private ensurePsgChannels(): void {
    if (!this.ctx || !this.unlocked) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (this.psgChannels.length < 3) {
      try {
        for (let i = this.psgChannels.length; i < 3; i++) {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(440, this.ctx.currentTime);
          gain.gain.setValueAtTime(0, this.ctx.currentTime);
          osc.connect(gain);
          gain.connect(masterOut);
          osc.start();
          this.psgChannels.push({ osc, gain });
        }
      } catch {
        this.psgChannels = [];
      }
    }

    if (!this.psgNoiseGain) {
      try {
        const sampleRate = this.ctx.sampleRate || 44100;
        const bufLen = sampleRate * 2;
        const noiseBuf = this.ctx.createBuffer(1, bufLen, sampleRate);
        const data = noiseBuf.getChannelData(0);
        // LFSR-style 1-bit retro PSG noise texture
        let lfsr = 0x1ffff;
        for (let i = 0; i < bufLen; i++) {
          if ((i & 3) === 0) {
            const bit = (lfsr ^ (lfsr >> 3)) & 1;
            lfsr = (lfsr >> 1) | (bit << 16);
          }
          data[i] = (lfsr & 1) !== 0 ? 0.8 : -0.8;
        }
        const src = this.ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(3000, this.ctx.currentTime);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, this.ctx.currentTime);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(masterOut);
        src.start();

        this.psgNoiseFilter = filter;
        this.psgNoiseGain = gain;
      } catch {
        this.psgNoiseFilter = null;
        this.psgNoiseGain = null;
      }
    }
  }

  private computePsgEnvelopeLevel(nowSec: number): number {
    const shape = this.psgRegs[13] & 0x0f;
    const period = Math.max(1, this.psgRegs[11] | (this.psgRegs[12] << 8));
    const cont = (shape & 0x08) !== 0;
    const att = (shape & 0x04) !== 0;
    const alt = (shape & 0x02) !== 0;
    const hold = (shape & 0x01) !== 0;
    // AY-3-8910 MSX clock = 1.7897725 MHz -> 16-step envelope cycle = 256 * period / 1789772.5 sec
    const cycleSec = Math.max(0.008, (256 * period) / 1789772.5);
    const t = Math.max(0, nowSec - this.psgEnvStartTimeSec);
    const cycleIdx = Math.floor(t / cycleSec);
    const phase = (t % cycleSec) / cycleSec;

    let amp: number;
    if (cycleIdx === 0) {
      amp = att ? phase : 1 - phase;
    } else if (!cont) {
      amp = 0;
    } else if (hold) {
      amp = ((att ? 1 : 0) ^ (alt ? 1 : 0)) !== 0 ? 1 : 0;
    } else if (alt) {
      const rising = cycleIdx % 2 === 0 ? att : !att;
      amp = rising ? phase : 1 - phase;
    } else {
      amp = att ? phase : 1 - phase;
    }
    return amp > 0 ? Math.pow(amp, 0.75) * 15 : 0;
  }

  private updatePsgOutput(): void {
    if (!this.ctx || !this.unlocked || this.programAudioPaused) return;
    if (!this.soundEnabled && this.psgChannels.length === 0) return;
    if (this.soundEnabled && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    const mixer = this.psgRegs[7];
    // Avoid creating oscillators until at least one channel actually has sound or envelope enabled
    let anyActive = false;
    for (let ch = 0; ch < 3; ch++) {
      const volReg = this.psgRegs[8 + ch];
      if ((volReg & 0x1f) !== 0) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive && this.psgChannels.length === 0) return;

    this.ensurePsgChannels();
    if (this.psgChannels.length < 3) return;

    const now = this.ctx.currentTime;
    let envLevel: number | null = null;
    let noiseVolSum = 0;

    for (let ch = 0; ch < 3; ch++) {
      const low = this.psgRegs[ch * 2];
      const high = this.psgRegs[ch * 2 + 1] & 0x0f;
      const period = low | (high << 8);
      const volReg = this.psgRegs[8 + ch];
      const useEnv = (volReg & 0x10) !== 0;
      let vol: number;
      if (useEnv) {
        if (envLevel === null) envLevel = this.computePsgEnvelopeLevel(now);
        vol = envLevel;
      } else {
        vol = volReg & 0x0f;
      }
      const toneDisabled = (mixer & (1 << ch)) !== 0;
      const noiseDisabled = (mixer & (1 << (3 + ch))) !== 0;

      const psgCh = this.psgChannels[ch];
      if (period > 0 && vol > 0.01 && !toneDisabled) {
        const freq = Math.min(12000, Math.max(24, 111861 / period));
        psgCh.osc.frequency.setValueAtTime(freq, now);
        psgCh.gain.gain.cancelScheduledValues(now);
        psgCh.gain.gain.setValueAtTime((vol / 15) * 0.075, now);
      } else {
        psgCh.gain.gain.cancelScheduledValues(now);
        psgCh.gain.gain.setValueAtTime(0, now);
      }

      if (vol > 0.01 && !noiseDisabled) {
        noiseVolSum += vol;
      }
    }

    if (this.psgNoiseGain && this.psgNoiseFilter) {
      this.psgNoiseGain.gain.cancelScheduledValues(now);
      if (noiseVolSum > 0) {
        const noisePeriod = this.psgRegs[6] & 0x1f;
        const cutoff = Math.min(11000, Math.max(260, 9000 / Math.max(0.8, noisePeriod + 0.8)));
        this.psgNoiseFilter.frequency.setValueAtTime(cutoff, now);
        const normVol = Math.min(1, noiseVolSum / 30);
        this.psgNoiseGain.gain.setValueAtTime(normVol * 0.11, now);
      } else {
        this.psgNoiseGain.gain.setValueAtTime(0, now);
      }
    }
  }

  /**
   * Called at 60Hz VSync to update any PSG channels driven by the AY-3-8910 hardware envelope.
   */
  public tickPsgEnvelope(): void {
    if (!this.ctx || !this.unlocked) return;
    if (
      (this.psgRegs[8] & 0x10) !== 0 ||
      (this.psgRegs[9] & 0x10) !== 0 ||
      (this.psgRegs[10] & 0x10) !== 0
    ) {
      this.updatePsgOutput();
    }
  }

  private stopPcmStreams(): void {
    this.pcmActiveTailFrames = 0;
    this.pcmPlayCursorSec = 0;
    this.pcmDcFilterX = 0;
    this.pcmDcFilterY = 0;
    for (const src of Array.from(this.pcmSources)) {
      try {
        src.stop();
      } catch {
        // Ignore already-stopped source
      }
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    this.pcmSources.clear();
  }

  private computeCurrentPcmLevel(): number {
    const mixer = this.psgRegs[7];
    let psgSum = 0;
    for (let ch = 0; ch < 3; ch++) {
      const volReg = this.psgRegs[8 + ch];
      if ((volReg & 0x10) !== 0) continue; // Hardware envelope mode, not direct 4-bit DAC
      const toneOff = (mixer & (1 << ch)) !== 0;
      const noiseOff = (mixer & (1 << (3 + ch))) !== 0;
      const period = this.psgRegs[ch * 2] | ((this.psgRegs[ch * 2 + 1] & 0x0f) << 8);
      if ((toneOff && noiseOff) || period <= 1) {
        psgSum += PSG_DAC_LEVELS[volReg & 0x0f];
      }
    }
    return psgSum * 0.24 + (this.ppiSpeakerBit ? 0.24 : 0);
  }

  public beginZ80PcmFrame(stepBudget: number): void {
    this.pcmFrameActive = true;
    this.pcmFrameBudget = Math.max(1, stepBudget);
    this.pcmEventsStep.length = 0;
    this.pcmEventsVal.length = 0;
    this.pcmDeferredPsgUpdate = false;
  }

  public recordPpiSpeakerBit(bit: number, stepOffset?: number): void {
    const nextBit = bit ? 1 : 0;
    if (nextBit === this.ppiSpeakerBit) return;
    this.ppiSpeakerBit = nextBit;
    const level = this.computeCurrentPcmLevel();
    if (this.pcmFrameActive && stepOffset !== undefined) {
      this.pcmEventsStep.push(Math.max(0, stepOffset));
      this.pcmEventsVal.push(level);
    }
  }

  public endZ80PcmFrame(elapsedSteps: number): void {
    this.pcmFrameActive = false;
    if (this.pcmDeferredPsgUpdate) {
      this.pcmDeferredPsgUpdate = false;
      this.updatePsgOutput();
    }

    const count = this.pcmEventsStep.length;
    if (count >= 2) {
      this.pcmActiveTailFrames = 3;
    } else if (count === 0) {
      if (this.pcmActiveTailFrames === 0) {
        this.pcmLastDacLevel = this.computeCurrentPcmLevel();
        return;
      }
      this.pcmActiveTailFrames--;
    } else if (this.pcmActiveTailFrames === 0) {
      // Single transition (e.g. a single PPI key click or first DAC step): render 1 frame + 1 tail frame
      this.pcmActiveTailFrames = 1;
    }

    const startLevel = this.pcmLastDacLevel;
    const endLevel = count > 0 ? this.pcmEventsVal[count - 1] : this.computeCurrentPcmLevel();
    this.pcmLastDacLevel = endLevel;

    if (!this.ctx || !this.unlocked || !this.soundEnabled || this.programAudioPaused) {
      return;
    }
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return;
    }

    try {
      const sampleRate = this.ctx.sampleRate || 44100;
      const frameDurSec = 1 / 60;
      const numSamples = Math.max(64, Math.round(sampleRate * frameDurSec));
      const buf = this.ctx.createBuffer(1, numSamples, sampleRate);
      const out = buf.getChannelData(0);
      const spanSteps = Math.max(1, this.pcmFrameBudget, elapsedSteps);

      let evIdx = 0;
      let curLevel = startLevel;
      let dcX = this.pcmDcFilterX;
      let dcY = this.pcmDcFilterY;
      // 1-pole DC-blocking high-pass filter (~35Hz at 44.1kHz) to remove DC offset without losing voice clarity
      const hpR = 0.995;

      for (let i = 0; i < numSamples; i++) {
        const curStep = (i / numSamples) * spanSteps;
        while (evIdx < count && this.pcmEventsStep[evIdx] <= curStep) {
          curLevel = this.pcmEventsVal[evIdx];
          evIdx++;
        }
        const y = curLevel - dcX + hpR * dcY;
        dcX = curLevel;
        dcY = y;
        out[i] = y > 0.85 ? 0.85 : y < -0.85 ? -0.85 : y;
      }
      this.pcmDcFilterX = dcX;
      this.pcmDcFilterY = dcY;

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(masterOut);
      const now = this.ctx.currentTime;
      if (this.pcmPlayCursorSec < now + 0.004 || this.pcmPlayCursorSec > now + 0.16) {
        this.pcmPlayCursorSec = now + 0.012;
      }
      const startTime = this.pcmPlayCursorSec;
      this.pcmPlayCursorSec += numSamples / sampleRate;

      this.pcmSources.add(src);
      src.onended = () => {
        this.pcmSources.delete(src);
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
      };
      src.start(startTime);
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }

  /**
   * MSX BASIC SOUND reg, val (AY-3-8910 PSG register write)
   */
  public setPsgRegister(reg: number, val: number, stepOffset?: number): void {
    const r = Math.floor(reg) & 0x0f;
    const v = Math.floor(val) & 0xff;
    this.psgRegs[r] = v;
    if (r === 13 && this.ctx) {
      // Writing PSG R#13 immediately retriggers the hardware envelope
      this.psgEnvStartTimeSec = this.ctx.currentTime;
    }

    if (this.pcmFrameActive && stepOffset !== undefined && (r === 7 || (r >= 8 && r <= 10))) {
      const level = this.computeCurrentPcmLevel();
      const prevLevel =
        this.pcmEventsVal.length > 0
          ? this.pcmEventsVal[this.pcmEventsVal.length - 1]
          : this.pcmLastDacLevel;
      if (level !== prevLevel) {
        this.pcmEventsStep.push(Math.max(0, stepOffset));
        this.pcmEventsVal.push(level);
      }
      // During rapid PCM DAC bursts (>2 transitions in one frame), defer continuous oscillator updates to end-of-frame
      if (this.pcmEventsStep.length >= 2) {
        this.pcmDeferredPsgUpdate = true;
        return;
      }
    }

    this.updatePsgOutput();
    if (r >= 8 && r <= 10) {
      this.syncBgmPlayback();
    }
  }

  public getPsgRegister(reg: number): number {
    const r = Math.floor(reg) & 0x0f;
    return this.psgRegs[r];
  }

  public silencePsg(): void {
    this.psgRegs.fill(0);
    this.psgRegs[7] = 0xb8;
    this.psgRegs[11] = 0x0b;
    this.psgRegs[14] = 0xff;
    this.psgRegs[15] = 0x8f;
    this.psgEnvStartTimeSec = 0;
    this.ppiSpeakerBit = 0;
    this.pcmLastDacLevel = 0;
    this.stopPcmStreams();
    this.syncBgmPlayback();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const ch of this.psgChannels) {
      try {
        ch.gain.gain.cancelScheduledValues(now);
        ch.gain.gain.setValueAtTime(0, now);
        ch.gain.gain.value = 0;
      } catch {
        // Ignore
      }
    }
    if (this.psgNoiseGain) {
      try {
        this.psgNoiseGain.gain.cancelScheduledValues(now);
        this.psgNoiseGain.gain.setValueAtTime(0, now);
        this.psgNoiseGain.gain.value = 0;
      } catch {
        // Ignore
      }
    }
  }

  // ---------- YM2413 / MSX-MUSIC (OPLL) Register Emulation (&H7C / &H7D) ----------

  private getOpllCustomPatch(): FmPatch & { carrierMult: number } {
    let anyNonZero = false;
    for (let i = 0; i < 8; i++) {
      if (this.opllRegs[i] !== 0) {
        anyNonZero = true;
        break;
      }
    }
    if (!anyNonZero) {
      return { ...FM_PATCHES[0], carrierMult: 1.0 };
    }
    const modMult = OPLL_MULT_TABLE[this.opllRegs[0] & 0x0f];
    const carMult = OPLL_MULT_TABLE[this.opllRegs[1] & 0x0f];
    const tl = this.opllRegs[2] & 0x3f;
    const modHalfWave = (this.opllRegs[3] & 0x08) !== 0;
    const carHalfWave = (this.opllRegs[3] & 0x10) !== 0;
    const modDr = this.opllRegs[4] & 0x0f;
    const carAr = (this.opllRegs[5] >> 4) & 0x0f;
    const carDr = this.opllRegs[5] & 0x0f;
    const carSl = (this.opllRegs[7] >> 4) & 0x0f;
    const carRr = this.opllRegs[7] & 0x0f;

    const modRatio = modMult / Math.max(0.5, carMult);
    const modIndex = Math.max(0.05, ((63 - tl) / 63) * 4.5);
    const attack = carAr === 0 ? 0.45 : Math.max(0.003, 0.35 * Math.pow(0.72, carAr));
    const decay = carDr === 0 ? 1.4 : Math.max(0.03, 1.2 * Math.pow(0.78, carDr));
    const sustain = Math.max(0.02, Math.pow(10, (-carSl * 3) / 20));
    const release = carRr === 0 ? 0.5 : Math.max(0.025, 0.6 * Math.pow(0.78, carRr));
    const modDecay = modDr === 0 ? 1.0 : Math.max(0.03, 0.9 * Math.pow(0.78, modDr));

    return {
      carrierType: carHalfWave ? 'triangle' : 'sine',
      modType: modHalfWave ? 'triangle' : 'sine',
      modRatio,
      modIndex,
      modDecay,
      attack,
      decay,
      sustain,
      release,
      carrierMult: carMult,
    };
  }

  private getOpllPatch(inst: number): FmPatch & { carrierMult: number } {
    const idx = inst & 0x0f;
    if (idx === 0) {
      return this.getOpllCustomPatch();
    }
    return { ...FM_PATCHES[idx], carrierMult: 1.0 };
  }

  private computeOpllFreq(ch: number): number {
    const fnum = this.opllRegs[0x10 + ch] | ((this.opllRegs[0x20 + ch] & 0x01) << 8);
    const block = (this.opllRegs[0x20 + ch] >> 1) & 0x07;
    if (fnum <= 0) return 0;
    // YM2413 (3.579545 MHz / 72 = 49716 Hz): freq = (fnum * 49716) / (1 << (19 - block))
    return (fnum * 49716) / (1 << (19 - block));
  }

  private computeOpllVolumeGain(vol4: number): number {
    const v = vol4 & 0x0f;
    if (v >= 15) return 0;
    // YM2413 attenuation: 3 dB per step (0 = max, 15 = mute)
    return 0.11 * Math.pow(10, (-v * 3) / 20);
  }

  private stopOpllVoice(ch: number, releaseSec: number): void {
    const voice = this.opllVoices[ch];
    if (!voice) return;
    this.opllVoices[ch] = null;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const rel = Math.max(0.012, Math.min(1.0, releaseSec));
    try {
      voice.envGain.gain.cancelScheduledValues(now);
      const cur = Math.max(0.0001, voice.envGain.gain.value);
      voice.envGain.gain.setValueAtTime(cur, now);
      voice.envGain.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      const stopTime = now + rel + 0.015;
      voice.carrier.stop(stopTime);
      voice.modulator.stop(stopTime);
    } catch {
      // Ignore already-stopped oscillators
    }
  }

  private startOpllVoice(ch: number): void {
    if (!this.ctx || !this.unlocked || this.programAudioPaused) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    if (this.soundEnabled && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    // Fade out any previous voice on this channel to avoid clicks
    if (this.opllVoices[ch]) {
      this.stopOpllVoice(ch, 0.015);
    }

    const freq = this.computeOpllFreq(ch);
    if (freq <= 0) return;

    const instVol = this.opllRegs[0x30 + ch];
    const inst = (instVol >> 4) & 0x0f;
    const vol4 = instVol & 0x0f;
    const patch = this.getOpllPatch(inst);
    const volGainVal = this.computeOpllVolumeGain(vol4);

    const now = this.ctx.currentTime;
    const carrierFreq = Math.min(16000, Math.max(16, freq * patch.carrierMult));
    const modFreq = Math.min(20000, Math.max(8, carrierFreq * patch.modRatio));

    try {
      const carrier = this.ctx.createOscillator();
      const modulator = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      const envGain = this.ctx.createGain();
      const volGain = this.ctx.createGain();

      carrier.type = patch.carrierType;
      carrier.frequency.setValueAtTime(carrierFreq, now);

      modulator.type = patch.modType;
      modulator.frequency.setValueAtTime(modFreq, now);

      // FM modulation index envelope
      const peakModHz = Math.min(4800, carrierFreq * patch.modIndex);
      const sustainModHz = Math.max(8, peakModHz * 0.28);
      modGain.gain.setValueAtTime(peakModHz, now);
      modGain.gain.exponentialRampToValueAtTime(sustainModHz, now + Math.max(0.02, patch.modDecay));

      // Normalized ADSR amplitude envelope (0..1), scaled independently by volGain
      const attackEnd = now + Math.max(0.003, patch.attack);
      const decayEnd = attackEnd + Math.max(0.02, patch.decay);
      const sustainLevel = Math.max(0.001, patch.sustain);
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(1.0, attackEnd);
      envGain.gain.exponentialRampToValueAtTime(sustainLevel, decayEnd);

      volGain.gain.setValueAtTime(volGainVal, now);

      modulator.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(envGain);
      envGain.connect(volGain);
      volGain.connect(masterOut);

      modulator.start(now);
      carrier.start(now);

      this.opllVoices[ch] = {
        carrier,
        modulator,
        modGain,
        envGain,
        volGain,
        modRatio: patch.modRatio,
        carrierMult: patch.carrierMult,
        releaseSec: patch.release,
      };
    } catch {
      this.opllVoices[ch] = null;
    }
  }

  private updateOpllChannelPitch(ch: number): void {
    const voice = this.opllVoices[ch];
    if (!voice || !this.ctx) return;
    const freq = this.computeOpllFreq(ch);
    if (freq <= 0) return;
    const now = this.ctx.currentTime;
    const carrierFreq = Math.min(16000, Math.max(16, freq * voice.carrierMult));
    const modFreq = Math.min(20000, Math.max(8, carrierFreq * voice.modRatio));
    voice.carrier.frequency.setValueAtTime(carrierFreq, now);
    voice.modulator.frequency.setValueAtTime(modFreq, now);
  }

  private updateOpllChannelVolume(ch: number): void {
    const voice = this.opllVoices[ch];
    if (!voice || !this.ctx || this.programAudioPaused) return;
    const vol4 = this.opllRegs[0x30 + ch] & 0x0f;
    const gainVal = this.computeOpllVolumeGain(vol4);
    const now = this.ctx.currentTime;
    voice.volGain.gain.setTargetAtTime(gainVal, now, 0.005);
  }

  private ensureOpllNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (this.opllNoiseBuffer) return this.opllNoiseBuffer;
    try {
      const sampleRate = this.ctx.sampleRate || 44100;
      const len = Math.floor(sampleRate * 0.5);
      const buf = this.ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let lfsr = 0x7ffff;
      for (let i = 0; i < len; i++) {
        const bit = ((lfsr >> 0) ^ (lfsr >> 1) ^ (lfsr >> 5)) & 1;
        lfsr = (lfsr >> 1) | (bit << 18);
        data[i] = (lfsr & 1) !== 0 ? 0.85 : -0.85;
      }
      this.opllNoiseBuffer = buf;
      return buf;
    } catch {
      return null;
    }
  }

  private triggerOpllRhythm(
    instrument: 'bd' | 'sd' | 'tom' | 'tcy' | 'hh',
    vol4: number
  ): void {
    if (!this.ctx || !this.unlocked || !this.soundEnabled || this.programAudioPaused) return;
    const masterOut = this.ensureMasterGain();
    if (!masterOut) return;
    const gainLevel = this.computeOpllVolumeGain(vol4) * 1.25;
    if (gainLevel <= 0) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;

    try {
      if (instrument === 'bd') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(46, now + 0.085);
        gain.gain.setValueAtTime(gainLevel, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
        osc.connect(gain);
        gain.connect(masterOut);
        osc.start(now);
        osc.stop(now + 0.21);
      } else if (instrument === 'tom') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(215, now);
        osc.frequency.exponentialRampToValueAtTime(112, now + 0.09);
        gain.gain.setValueAtTime(gainLevel * 0.9, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
        osc.connect(gain);
        gain.connect(masterOut);
        osc.start(now);
        osc.stop(now + 0.18);
      } else if (instrument === 'sd') {
        const noiseBuf = this.ensureOpllNoiseBuffer();
        if (noiseBuf) {
          const src = this.ctx.createBufferSource();
          src.buffer = noiseBuf;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(1800, now);
          filter.Q.setValueAtTime(0.9, now);
          const gain = this.ctx.createGain();
          gain.gain.setValueAtTime(gainLevel * 0.95, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
          src.connect(filter);
          filter.connect(gain);
          gain.connect(masterOut);
          src.start(now);
          src.stop(now + 0.14);
        }
        const body = this.ctx.createOscillator();
        const bodyGain = this.ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(195, now);
        body.frequency.exponentialRampToValueAtTime(120, now + 0.06);
        bodyGain.gain.setValueAtTime(gainLevel * 0.55, now);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
        body.connect(bodyGain);
        bodyGain.connect(masterOut);
        body.start(now);
        body.stop(now + 0.1);
      } else if (instrument === 'hh') {
        const noiseBuf = this.ensureOpllNoiseBuffer();
        if (noiseBuf) {
          const src = this.ctx.createBufferSource();
          src.buffer = noiseBuf;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'highpass';
          filter.frequency.setValueAtTime(7500, now);
          const gain = this.ctx.createGain();
          gain.gain.setValueAtTime(gainLevel * 0.65, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
          src.connect(filter);
          filter.connect(gain);
          gain.connect(masterOut);
          src.start(now);
          src.stop(now + 0.06);
        }
      } else if (instrument === 'tcy') {
        const noiseBuf = this.ensureOpllNoiseBuffer();
        if (noiseBuf) {
          const src = this.ctx.createBufferSource();
          src.buffer = noiseBuf;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'highpass';
          filter.frequency.setValueAtTime(5800, now);
          const gain = this.ctx.createGain();
          gain.gain.setValueAtTime(gainLevel * 0.72, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
          src.connect(filter);
          filter.connect(gain);
          gain.connect(masterOut);
          src.start(now);
          src.stop(now + 0.3);
        }
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Write a YM2413 (OPLL / MSX-MUSIC) register via I/O ports &H7C (address) / &H7D (data).
   */
  public setOpllRegister(reg: number, val: number): void {
    const r = Math.floor(reg) & 0x3f;
    const v = Math.floor(val) & 0xff;
    const prev = this.opllRegs[r];
    this.opllRegs[r] = v;

    // 0x00..0x07: Custom instrument parameters (used when inst == 0)
    if (r <= 0x07) {
      return;
    }

    // 0x0E: Rhythm control (bit 5 = Rhythm Mode, bits 4..0 = BD, SD, TOM, TCY, HH)
    if (r === 0x0e) {
      const rhythmMode = (v & 0x20) !== 0;
      if (rhythmMode) {
        if ((prev & 0x20) === 0) {
          // Entering rhythm mode silences melody channels 6..8
          for (let ch = 6; ch < 9; ch++) {
            this.opllKeyOn[ch] = false;
            this.stopOpllVoice(ch, 0.02);
          }
        }
        const rising = v & ~prev;
        if (rising & 0x10) this.triggerOpllRhythm('bd', this.opllRegs[0x36] & 0x0f);
        if (rising & 0x08) this.triggerOpllRhythm('sd', this.opllRegs[0x37] & 0x0f);
        if (rising & 0x04) this.triggerOpllRhythm('tom', (this.opllRegs[0x38] >> 4) & 0x0f);
        if (rising & 0x02) this.triggerOpllRhythm('tcy', this.opllRegs[0x38] & 0x0f);
        if (rising & 0x01) this.triggerOpllRhythm('hh', (this.opllRegs[0x37] >> 4) & 0x0f);
        if (rising & 0x1f) this.syncBgmPlayback();
      }
      return;
    }

    // 0x10..0x18: F-Number LSB (channels 0..8)
    if (r >= 0x10 && r <= 0x18) {
      const ch = r - 0x10;
      if (this.opllVoices[ch]) {
        this.updateOpllChannelPitch(ch);
      }
      return;
    }

    // 0x20..0x28: Bit 5=Sustain, Bit 4=Key-On, Bits 3..1=Block, Bit 0=F-Num MSB
    if (r >= 0x20 && r <= 0x28) {
      const ch = r - 0x20;
      const rhythmMode = (this.opllRegs[0x0e] & 0x20) !== 0;
      if (rhythmMode && ch >= 6) {
        return;
      }
      const keyOn = (v & 0x10) !== 0;
      const prevKeyOn = this.opllKeyOn[ch];
      this.opllKeyOn[ch] = keyOn;

      if (keyOn && !prevKeyOn) {
        this.startOpllVoice(ch);
      } else if (!keyOn && prevKeyOn) {
        const sustain = (v & 0x20) !== 0;
        const voice = this.opllVoices[ch];
        const rel = sustain
          ? Math.max(0.42, voice?.releaseSec ?? 0.42)
          : voice?.releaseSec ?? 0.08;
        this.stopOpllVoice(ch, rel);
      } else if (keyOn && prevKeyOn) {
        if (this.opllVoices[ch]) {
          this.updateOpllChannelPitch(ch);
        } else {
          this.startOpllVoice(ch);
        }
      }
      this.syncBgmPlayback();
      return;
    }

    // 0x30..0x38: Bits 7..4=Instrument (0=custom, 1..15=preset), Bits 3..0=Volume (0=max, 15=mute)
    if (r >= 0x30 && r <= 0x38) {
      const ch = r - 0x30;
      if (this.opllVoices[ch]) {
        this.updateOpllChannelVolume(ch);
      }
    }
  }

  public getOpllRegister(reg: number): number {
    return this.opllRegs[Math.floor(reg) & 0x3f];
  }

  public silenceOpll(): void {
    for (let ch = 0; ch < 9; ch++) {
      this.opllKeyOn[ch] = false;
      this.stopOpllVoice(ch, 0.015);
    }
    this.opllRegs.fill(0);
    this.syncBgmPlayback();
  }

  private parseMml(
    raw: string,
    state: MmlState,
    resolveVar?: (name: string) => string | number,
    depth = 0,
    isFm = false
  ): MmlNote[] {
    if (depth > 8) return [];
    const s = raw.toUpperCase();
    let i = 0;

    const semitones: Record<string, number> = {
      C: 0,
      D: 2,
      E: 4,
      F: 5,
      G: 7,
      A: 9,
      B: 11,
    };

    const result: MmlNote[] = [];
    let tieNext = false;

    const readNum = (): number | null => {
      if (i < s.length && s[i] === '=') {
        i++;
        while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
        let varName = '';
        let parenDepth = 0;
        while (i < s.length && s[i] !== ';') {
          const c = s[i];
          if (c === '(') {
            parenDepth++;
            varName += s[i++];
          } else if (c === ')') {
            if (parenDepth === 0) break;
            parenDepth--;
            varName += s[i++];
          } else if (parenDepth > 0 || /[A-Za-z0-9_$%!#]/.test(c)) {
            varName += s[i++];
          } else {
            break;
          }
        }
        while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
        if (i < s.length && s[i] === ';') i++;
        if (!varName) return null;
        const v = resolveVar ? resolveVar(varName.trim()) : 0;
        const num = typeof v === 'number' ? v : Number(v);
        return Number.isFinite(num) ? Math.round(num) : null;
      }

      let numStr = '';
      while (i < s.length && s[i] >= '0' && s[i] <= '9') {
        numStr += s[i++];
      }
      return numStr.length > 0 ? parseInt(numStr, 10) : null;
    };

    const applyDots = (baseMs: number): number => {
      let total = baseMs;
      let add = baseMs * 0.5;
      while (i < s.length && s[i] === '.') {
        total += add;
        add *= 0.5;
        i++;
      }
      return total;
    };

    const makeNote = (freq: number, durationMs: number): MmlNote => {
      if (isFm) {
        const gain = state.fmVolume > 0 ? (state.fmVolume / 127) * 0.14 : 0;
        return {
          freq,
          durationMs,
          gain,
          fmPatch: state.fmPatch,
          fmModPeriod: state.envPeriod,
        };
      }
      if (state.envEnabled) {
        return {
          freq,
          durationMs,
          gain: 0.095,
          envelope: { shape: state.envShape, period: state.envPeriod },
        };
      }
      const gain = state.volume > 0 ? (state.volume / 15) * 0.1 : 0;
      return { freq, durationMs, gain };
    };

    const pushNote = (note: MmlNote): void => {
      if (tieNext && result.length > 0) {
        const prev = result[result.length - 1];
        if (prev.freq > 0 && Math.abs(prev.freq - note.freq) < 0.01) {
          prev.durationMs += note.durationMs;
          tieNext = false;
          return;
        }
      }
      tieNext = false;
      result.push(note);
    };

    while (i < s.length) {
      const ch = s[i++];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === ';') continue;

      if (ch === '&') {
        tieNext = true;
      } else if (ch === '@') {
        // MSX-MUSIC FM commands: @n (patch 0..15), @Vn (volume 0..127), @Qn/@Dn/@Sn/@Rn etc.
        if (i < s.length && s[i] === 'V') {
          i++;
          const n = readNum();
          if (n !== null) {
            state.fmVolume = Math.max(0, Math.min(127, n));
            state.volume = Math.max(0, Math.min(15, Math.round((state.fmVolume / 127) * 15)));
            state.envEnabled = false;
          }
        } else if (i < s.length && s[i] >= 'A' && s[i] <= 'Z') {
          // Consume other @<letter><num> FM extensions safely (e.g. @Q, @D, @S, @R)
          i++;
          readNum();
        } else {
          const n = readNum();
          if (n !== null) {
            state.fmPatch = Math.max(0, Math.min(15, n));
          }
        }
      } else if (ch === 'O') {
        const n = readNum();
        if (n !== null) state.octave = Math.max(1, Math.min(8, n));
      } else if (ch === '>') {
        state.octave = Math.min(8, state.octave + 1);
      } else if (ch === '<') {
        state.octave = Math.max(1, state.octave - 1);
      } else if (ch === 'L') {
        const n = readNum();
        if (n !== null && n >= 1 && n <= 64) state.defaultLen = n;
      } else if (ch === 'T') {
        const n = readNum();
        if (n !== null) state.tempo = Math.max(32, Math.min(255, n));
      } else if (ch === 'V') {
        const n = readNum();
        if (n !== null) {
          if (n >= 16) {
            state.envEnabled = true;
          } else {
            state.volume = Math.max(0, Math.min(15, n));
            state.fmVolume = Math.round((state.volume / 15) * 127);
            state.envEnabled = false;
          }
        }
      } else if (ch === 'S') {
        // PSG hardware envelope shape (0..15) enables hardware envelope mode (overrides V)
        const n = readNum();
        if (n !== null) {
          state.envShape = Math.max(0, Math.min(15, n));
          state.envEnabled = true;
        }
      } else if (ch === 'M') {
        // PSG hardware envelope period / MSX-MUSIC envelope period (1..65535)
        const n = readNum();
        if (n !== null) {
          state.envPeriod = Math.max(1, Math.min(65535, n));
        }
      } else if (ch === 'X') {
        // Execute MML substring stored in a string variable (e.g. XA$;)
        let varName = '';
        while (i < s.length && s[i] !== ';') varName += s[i++];
        if (i < s.length && s[i] === ';') i++;
        if (resolveVar && varName.trim()) {
          const sub = String(resolveVar(varName.trim()) ?? '');
          if (sub) {
            result.push(...this.parseMml(sub, state, resolveVar, depth + 1, isFm));
          }
        }
      } else if (ch === 'N') {
        // Direct note number N0..N96 (0 = rest, 1..96 = O1 C .. O8 B)
        const n = readNum();
        if (n !== null) {
          const noteNum = Math.max(0, Math.min(96, n));
          const wholeMs = (60000 / state.tempo) * 4;
          const durationMs = applyDots(wholeMs / Math.max(1, state.defaultLen));
          // N1 = O1 C (MIDI 24), N37 = O4 C (MIDI 60), N46 = O4 A (MIDI 69 = 440Hz), N96 = O8 B (MIDI 119)
          const freq = noteNum > 0 ? 440 * Math.pow(2, (noteNum + 23 - 69) / 12) : 0;
          pushNote(makeNote(freq, durationMs));
        }
      } else if (ch === 'R' || ch in semitones) {
        let semi = ch === 'R' ? -999 : semitones[ch];
        if (ch !== 'R' && i < s.length && (s[i] === '#' || s[i] === '+')) {
          semi += 1;
          i++;
        } else if (ch !== 'R' && i < s.length && s[i] === '-') {
          semi -= 1;
          i++;
        }
        const lenNum = readNum() ?? state.defaultLen;
        const wholeMs = (60000 / state.tempo) * 4;
        const durationMs = applyDots(wholeMs / Math.max(1, Math.min(64, lenNum)));

        let freq = 0;
        if (ch !== 'R') {
          const midi = (state.octave + 1) * 12 + semi;
          freq = 440 * Math.pow(2, (midi - 69) / 12);
        }
        pushNote(makeNote(freq, durationMs));
      }
    }

    return result;
  }
}
