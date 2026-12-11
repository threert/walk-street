// Milestone M8 — 3D Ray-Traced Occlusion & Early-Reflection Spatial Audio Engine (`scene/spatial-audio.ts`)
//
// Built on ThreeRT's native Rust Web Audio graph (`AudioContext`, `AudioBuffer`, `AudioBufferSourceNode`,
// `BiquadFilterNode`, `StereoPannerNode`, `GainNode`, `DynamicsCompressorNode` — zero `DelayNode` required;
// discrete 12-tap urban canyon & room early-reflection tails are synthesized directly into convolved wet
// `AudioBuffer` beds!):
//
//   1. Procedural Multi-Source Urban Soundscape:
//        (a) Rain patter on porous asphalt (`rain_asphalt`) vs resonant canvas awnings (`rain_awning`)
//        (b) Japanese *Piyo-Piyo* (`ピヨピヨ`) bird crosswalk chime synced to green pedestrian signal phase
//        (c) Passing wet-tire hydroplane hiss & taxi engine hum tracking nearest active street vehicle
//        (d) Lantern Alley warm izakaya chatter & Karplus-Strong plucked pentatonic shamisen ambience
//        (e) Elevated viaduct Shinkansen bullet-train rumble with real-time radial Doppler pitch shift
//   2. 3D Ray-Cast Acoustic Solver (runs in both live Web Audio and headless CLI / Node tests):
//        - Direct-Path Ray Occlusion modulates each source's `BiquadFilterNode` lowpass cutoff
//          (`16,000 Hz` clear line-of-sight -> `580 Hz` occluded behind buildings or inside a shop with a
//          closed sliding door, opening smoothly back above `13,500 Hz` when the sliding door opens!).
//        - 6-Direction Enclosure / Early-Reflection Reverb Solver casts lateral & vertical rays to classify
//          `Lantern Alley` (~5.8 m narrow canyon) vs `Aoyama-Koji` (12.2 m street) vs `Shop Interior` vs
//          `Open Air / Tokyo Bay` and dynamically scales wet early-reflection reverb gain & rain attenuation!

import type { V3 } from "./builder.ts";
import { evalIntersectionSignals } from "./crowd.ts";
import type { PhysicsGameplaySystem } from "./physics-gameplay.ts";
import type { RailwayTrainSystem } from "./railway.ts";
import type { TrafficSystem } from "./traffic.ts";

// Minimal structural Web Audio interfaces matching ThreeRT `engine/docs/WEB-AUDIO.md`
interface RtAudioParam {
  value: number;
  setValueAtTime?(value: number, startTime: number): RtAudioParam;
  linearRampToValueAtTime?(value: number, endTime: number): RtAudioParam;
}
interface RtAudioNode {
  connect(dest: RtAudioNode): RtAudioNode;
  disconnect?(): void;
}
interface RtGainNode extends RtAudioNode {
  gain: RtAudioParam;
}
interface RtBiquadFilterNode extends RtAudioNode {
  type: "lowpass" | "highpass" | "bandpass";
  frequency: RtAudioParam;
  Q: RtAudioParam;
}
interface RtStereoPannerNode extends RtAudioNode {
  pan: RtAudioParam;
}
interface RtAudioBuffer {
  readonly sampleRate: number;
  readonly length: number;
  getChannelData(channel: number): Float32Array;
}
interface RtAudioBufferSourceNode extends RtAudioNode {
  buffer: RtAudioBuffer | null;
  loop: boolean;
  playbackRate: RtAudioParam;
  start(when?: number): void;
  stop?(when?: number): void;
}
interface RtAudioContext {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: RtAudioNode;
  readonly state?: string;
  resume?(): Promise<void>;
  createBuffer(numOfChannels: number, length: number, sampleRate: number): RtAudioBuffer;
  createBufferSource(): RtAudioBufferSourceNode;
  createGain(): RtGainNode;
  createBiquadFilter(): RtBiquadFilterNode;
  createStereoPanner(): RtStereoPannerNode;
  createDynamicsCompressor(): RtAudioNode;
}

export type AcousticEnvironmentKind =
  | "lantern_alley"
  | "aoyama_canyon"
  | "shop_interior"
  | "open_air";

export interface SpatialSourceTelemetry {
  id: string;
  position: V3;
  distanceM: number;
  occluded: boolean;
  occlusionFactor: number; // 0 = clear LOS, 1 = solid wall / closed shop door
  lowpassCutoffHz: number;
  pan: number;
  dryGain: number;
  wetReverbGain: number;
  dopplerRate: number;
}

export interface AcousticTelemetry {
  webAudioMounted: boolean;
  environment: AcousticEnvironmentKind;
  insideShopId: string | null;
  insideShopDoorOpen: number;
  canyonWidthM: number;
  ceilingDistM: number;
  enclosureFactor: number;
  wetReverbRatio: number;
  outdoorRainGain: number;
  awningRainGain: number;
  piyoChimeActive: boolean;
  sources: Record<string, SpatialSourceTelemetry>;
}

interface ManagedSource {
  id: string;
  pos: V3;
  vel: V3;
  refDist: number;
  maxDist: number;
  baseGain: number;
  usesDoppler: boolean;
  occlusionFactor: number;
  cutoffHz: number;
  pan: number;
  dryGain: number;
  wetGain: number;
  dopplerRate: number;
  srcDry?: RtAudioBufferSourceNode;
  srcWet?: RtAudioBufferSourceNode;
  filter?: RtBiquadFilterNode;
  panner?: RtStereoPannerNode;
  gainDry?: RtGainNode;
  gainWet?: RtGainNode;
}

const CLEAR_CUTOFF_HZ = 16000;
const OCCLUDED_CUTOFF_HZ = 580;

// 12-tap prime-spaced early-reflection tap network (ms) for urban street canyons & rooms (no DelayNode needed!)
const EARLY_REFLECTION_TAPS_MS: readonly [delayMs: number, gain: number][] = [
  [17, 0.52],
  [29, 0.44],
  [43, 0.38],
  [61, 0.33],
  [83, 0.28],
  [109, 0.24],
  [137, 0.20],
  [173, 0.17],
  [211, 0.14],
  [257, 0.11],
  [307, 0.085],
  [367, 0.06],
];

function convolveCircularEarlyReflections(dry: Float32Array, sampleRate: number): Float32Array {
  const n = dry.length;
  const wet = new Float32Array(n);
  for (const [ms, tapGain] of EARLY_REFLECTION_TAPS_MS) {
    const delaySamples = Math.round((ms * 0.001) * sampleRate) % n;
    const sign = (delaySamples & 1) === 0 ? tapGain : -tapGain * 0.92;
    for (let i = 0; i < n; i++) {
      const srcIdx = (i - delaySamples + n) % n;
      wet[i] += dry[srcIdx] * sign;
    }
  }
  // Air-absorption 1-pole HF damping on wet early reflections (~3.4 kHz corner)
  let lp = 0;
  const alpha = Math.min(0.85, (2 * Math.PI * 3400) / sampleRate);
  for (let i = 0; i < n; i++) {
    lp += alpha * (wet[i] - lp);
    wet[i] = lp;
  }
  return wet;
}

function lcgNoise(state: { s: number }): number {
  state.s = (Math.imul(state.s, 1664525) + 1013904223) | 0;
  return ((state.s >>> 8) / 8388608) - 1.0;
}

function synthRainAsphaltBuffer(sr: number): Float32Array {
  const len = Math.floor(sr * 2.5);
  const out = new Float32Array(len);
  const st = { s: 0x13579bdf };
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < len; i++) {
    const w = lcgNoise(st);
    b0 = 0.992 * b0 + w * 0.065;
    b1 = 0.960 * b1 + w * 0.115;
    b2 = 0.650 * b2 + w * 0.280;
    // Sparse crisp droplet micro-splashes
    const drop = lcgNoise(st) > 0.9965 ? lcgNoise(st) * 0.55 : 0;
    out[i] = (w * 0.14 + b2 - b1 * 0.45 + b0 * 0.15 + drop) * 0.35;
  }
  return out;
}

function synthRainAwningBuffer(sr: number): Float32Array {
  const len = Math.floor(sr * 2.4);
  const out = new Float32Array(len);
  const st = { s: 0x2468ace1 };
  // Resonant damped canvas membrane drum-taps (240..540 Hz)
  const drops = 68;
  for (let d = 0; d < drops; d++) {
    const start = Math.floor(((lcgNoise(st) * 0.5 + 0.5) * 0.98) * len);
    const freq = 235 + (lcgNoise(st) * 0.5 + 0.5) * 290;
    const amp = 0.14 + (lcgNoise(st) * 0.5 + 0.5) * 0.18;
    const dur = Math.floor(sr * 0.045);
    for (let k = 0; k < dur; k++) {
      const t = k / sr;
      const env = Math.exp(-t * 95);
      const idx = (start + k) % len;
      out[idx] += Math.sin(2 * Math.PI * freq * t * (1 - t * 3.5)) * amp * env;
    }
  }
  return out;
}

function synthPiyoChimeBuffer(sr: number): Float32Array {
  // Authentic Japanese pedestrian signal "Piyo-Piyo" (ピヨピヨ): dual downward bird chirp every 1.2 s
  const len = Math.floor(sr * 1.2);
  const out = new Float32Array(len);
  const chirpStarts = [0.05, 0.21];
  for (const tStart of chirpStarts) {
    const s0 = Math.floor(tStart * sr);
    const dur = Math.floor(0.082 * sr);
    let phase = 0;
    for (let k = 0; k < dur && s0 + k < len; k++) {
      const u = k / dur;
      const freq = 2420 - 820 * Math.pow(u, 0.78); // 2420 Hz -> 1600 Hz sweep
      phase += (2 * Math.PI * freq) / sr;
      const env = Math.sin(Math.PI * Math.min(1, u / 0.14)) * Math.pow(1 - u, 0.65);
      out[s0 + k] += (Math.sin(phase) * 0.82 + Math.sin(phase * 2) * 0.18) * 0.34 * env;
    }
  }
  return out;
}

function synthVehicleWetTireBuffer(sr: number): Float32Array {
  const len = Math.floor(sr * 2.0);
  const out = new Float32Array(len);
  const st = { s: 0x51a9c3f7 };
  let hpPrev = 0;
  let lpPrev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // Smooth 4-cylinder taxi engine fundamental (86 Hz + 172 Hz) — exact integer cycles over 2.0 s
    const engine = Math.sin(2 * Math.PI * 86 * t) * 0.16 + Math.sin(2 * Math.PI * 172 * t + 0.4) * 0.09;
    // Wet-pavement hydroplane tire spray hiss (~2.5-6 kHz bandpass)
    const n = lcgNoise(st);
    const hp = n - hpPrev * 0.86;
    hpPrev = n;
    lpPrev += 0.48 * (hp - lpPrev);
    out[i] = (engine + lpPrev * 0.24) * 0.48;
  }
  return out;
}

function synthIzakayaShamisenBuffer(sr: number): Float32Array {
  // 4.0 s seamless Lantern Alley ambience: warm muffled izakaya murmur + Karplus-Strong pentatonic shamisen plucks
  const len = Math.floor(sr * 4.0);
  const out = new Float32Array(len);
  const st = { s: 0x77b319d5 };

  // Warm low-mid izakaya chatter formant bed
  let f1 = 0, f2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const mod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 1.5 * t) * Math.cos(2 * Math.PI * 0.75 * t);
    const n = lcgNoise(st);
    f1 += 0.085 * (n - f1);
    f2 += 0.032 * (f1 - f2);
    out[i] = (f1 - f2) * 0.32 * mod;
  }

  // Japanese In-sen pentatonic scale shamisen notes (D4, Eb4, G4, A4, C5, A4, G4, D4)
  const notesHz = [293.66, 311.13, 392.00, 440.00, 523.25, 440.00, 392.00, 293.66];
  for (let nIdx = 0; nIdx < notesHz.length; nIdx++) {
    const freq = notesHz[nIdx];
    const startSample = Math.floor((nIdx * 0.5 + 0.06) * sr);
    const period = Math.max(8, Math.round(sr / freq));
    const ring = new Float32Array(period);
    for (let k = 0; k < period; k++) {
      // Sharp plectrum (bachi) attack burst
      ring[k] = lcgNoise(st) * (1 - k / period * 0.35);
    }
    const pluckLen = Math.floor(0.44 * sr);
    let ptr = 0;
    for (let k = 0; k < pluckLen; k++) {
      const nextPtr = (ptr + 1) % period;
      const sample = ring[ptr];
      // Shamisen sawari buzz + string damping
      const buzz = Math.abs(sample) > 0.42 ? Math.sign(sample) * 0.035 : 0;
      ring[ptr] = (0.5 * (sample + ring[nextPtr]) + buzz) * 0.991;
      ptr = nextPtr;
      const dst = (startSample + k) % len;
      out[dst] += sample * 0.28;
    }
  }
  return out;
}

function synthViaductTrainBuffer(sr: number): Float32Array {
  const len = Math.floor(sr * 2.0);
  const out = new Float32Array(len);
  const st = { s: 0x9931e7a1 };
  let rumbleLp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const n = lcgNoise(st);
    rumbleLp += 0.045 * (n - rumbleLp);
    // Steel box-girder viaduct resonance (62 Hz + 124 Hz) + rhythmic bogie rail-joint pulse (4.5 Hz)
    const girder = Math.sin(2 * Math.PI * 62 * t) * 0.22 + Math.sin(2 * Math.PI * 124 * t) * 0.11;
    const bogieGate = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 4.0 * t), 6.0);
    const aero = n * 0.09 * (0.6 + 0.4 * bogieGate);
    out[i] = (rumbleLp * 0.65 + girder + aero) * 0.55;
  }
  return out;
}

export class SpatialAudioSystem {
  readonly webAudioMounted: boolean;
  private readonly ctx: RtAudioContext | null = null;
  private readonly rainAsphaltGain: RtGainNode | null = null;
  private readonly rainAsphaltFilter: RtBiquadFilterNode | null = null;
  private readonly rainAwningGain: RtGainNode | null = null;
  private readonly sources = new Map<string, ManagedSource>();

  private accumDt = 0;
  private environment: AcousticEnvironmentKind = "aoyama_canyon";
  private insideShopId: string | null = null;
  private insideShopDoorOpen = 0;
  private canyonWidthM = 12.2;
  private ceilingDistM = 120;
  private enclosureFactor = 0.34;
  private wetReverbRatio = 0.30;
  private outdoorRainGain = 0;
  private awningRainGain = 0;
  private piyoChimeActive = false;

  constructor() {
    // Register the 4 localized 3D point sound sources
    const defs: Omit<ManagedSource, "occlusionFactor" | "cutoffHz" | "pan" | "dryGain" | "wetGain" | "dopplerRate">[] = [
      {
        id: "piyo_crosswalk",
        pos: [0.0, 2.55, 2.5],
        vel: [0, 0, 0],
        refDist: 3.5,
        maxDist: 44,
        baseGain: 0.42,
        usesDoppler: false,
      },
      {
        id: "lantern_alley_izakaya",
        pos: [16.5, 1.85, 6.7],
        vel: [0, 0, 0],
        refDist: 4.0,
        maxDist: 52,
        baseGain: 0.55,
        usesDoppler: false,
      },
      {
        id: "wet_tire_taxi",
        pos: [-1.16, 0.65, -8.0],
        vel: [0, 0, 6.0],
        refDist: 3.8,
        maxDist: 56,
        baseGain: 0.48,
        usesDoppler: true,
      },
      {
        id: "viaduct_shinkansen",
        pos: [182.0, 14.5, 56.0],
        vel: [-13.0, 0, 20.0],
        refDist: 22.0,
        maxDist: 420,
        baseGain: 0.62,
        usesDoppler: true,
      },
    ];

    for (const d of defs) {
      this.sources.set(d.id, {
        ...d,
        occlusionFactor: 0,
        cutoffHz: CLEAR_CUTOFF_HZ,
        pan: 0,
        dryGain: 0,
        wetGain: 0,
        dopplerRate: 1.0,
      });
    }

    const AudioCtxCtor = (globalThis as unknown as { AudioContext?: new () => RtAudioContext }).AudioContext;
    if (typeof AudioCtxCtor === "function") {
      try {
        const ctx = new AudioCtxCtor();
        this.ctx = ctx;
        this.webAudioMounted = true;
        if (typeof ctx.resume === "function" && ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }

        const sr = Math.max(8000, Math.min(48000, ctx.sampleRate || 24000));
        const comp = ctx.createDynamicsCompressor();
        comp.connect(ctx.destination);

        const makeBuf = (samples: Float32Array): RtAudioBuffer => {
          const b = ctx.createBuffer(1, samples.length, sr);
          b.getChannelData(0).set(samples);
          return b;
        };

        // 1. Ambient Rain Beds (Asphalt vs Canvas Awning)
        const rainAsphSamples = synthRainAsphaltBuffer(sr);
        const rainAsphSrc = ctx.createBufferSource();
        rainAsphSrc.buffer = makeBuf(rainAsphSamples);
        rainAsphSrc.loop = true;
        const rainAsphFilter = ctx.createBiquadFilter();
        rainAsphFilter.type = "lowpass";
        rainAsphFilter.frequency.value = CLEAR_CUTOFF_HZ;
        const rainAsphGain = ctx.createGain();
        rainAsphGain.gain.value = 0;
        rainAsphSrc.connect(rainAsphFilter);
        rainAsphFilter.connect(rainAsphGain);
        rainAsphGain.connect(comp);
        rainAsphSrc.start(0);
        this.rainAsphaltFilter = rainAsphFilter;
        this.rainAsphaltGain = rainAsphGain;

        const rainAwnSamples = synthRainAwningBuffer(sr);
        const rainAwnSrc = ctx.createBufferSource();
        rainAwnSrc.buffer = makeBuf(rainAwnSamples);
        rainAwnSrc.loop = true;
        const rainAwnGain = ctx.createGain();
        rainAwnGain.gain.value = 0;
        rainAwnSrc.connect(rainAwnGain);
        rainAwnGain.connect(comp);
        rainAwnSrc.start(0);
        this.rainAwningGain = rainAwnGain;

        // 2. Spatialized Point Sources + Convolved Multi-Tap Early-Reflection Wet Buses
        const rawMap: Record<string, Float32Array> = {
          piyo_crosswalk: synthPiyoChimeBuffer(sr),
          lantern_alley_izakaya: synthIzakayaShamisenBuffer(sr),
          wet_tire_taxi: synthVehicleWetTireBuffer(sr),
          viaduct_shinkansen: synthViaductTrainBuffer(sr),
        };

        for (const [id, ms] of this.sources) {
          const dryData = rawMap[id];
          const wetData = convolveCircularEarlyReflections(dryData, sr);

          const filter = ctx.createBiquadFilter();
          filter.type = "lowpass";
          filter.frequency.value = CLEAR_CUTOFF_HZ;
          filter.Q.value = 0.707;

          const panner = ctx.createStereoPanner();
          panner.pan.value = 0;

          const gainDry = ctx.createGain();
          gainDry.gain.value = 0;
          const gainWet = ctx.createGain();
          gainWet.gain.value = 0;

          const srcDry = ctx.createBufferSource();
          srcDry.buffer = makeBuf(dryData);
          srcDry.loop = true;

          const srcWet = ctx.createBufferSource();
          srcWet.buffer = makeBuf(wetData);
          srcWet.loop = true;

          srcDry.connect(filter);
          filter.connect(gainDry);
          gainDry.connect(panner);

          srcWet.connect(gainWet);
          gainWet.connect(panner);

          panner.connect(comp);
          srcDry.start(0);
          srcWet.start(0);

          ms.srcDry = srcDry;
          ms.srcWet = srcWet;
          ms.filter = filter;
          ms.panner = panner;
          ms.gainDry = gainDry;
          ms.gainWet = gainWet;
        }
      } catch {
        this.webAudioMounted = false;
      }
    } else {
      this.webAudioMounted = false;
    }
  }

  /**
   * Runs the 3D ray-traced occlusion & 6-direction enclosure solver (20 Hz throttled during live frames,
   * or immediately when `forceImmediate = true` for deterministic step/test evaluation).
   */
  update(
    dt: number,
    simTimeSec: number,
    listenerPos: V3,
    listenerYaw: number,
    rainIntensity: number,
    physics: PhysicsGameplaySystem,
    traffic: TrafficSystem | null,
    trains: RailwayTrainSystem | null,
    forceImmediate = false,
  ) {
    this.accumDt += Math.max(0, dt);
    if (!forceImmediate && this.accumDt < 0.05) return;
    const stepDt = forceImmediate ? 1.0 : Math.min(1.0, this.accumDt * 9.0);
    this.accumDt = 0;

    // 1. Update dynamic source positions & velocities (nearest street vehicle + nearest viaduct bullet train)
    const sig = evalIntersectionSignals(simTimeSec);
    this.piyoChimeActive = sig.nsCrosswalkPedGreen;

    const taxiSrc = this.sources.get("wet_tire_taxi")!;
    let nearestVehSpeed = 0;
    if (traffic) {
      const snaps = traffic.getVehicleSnapshots();
      let bestD = Infinity;
      for (const v of snaps) {
        const d = Math.hypot(v.x - listenerPos[0], v.y - listenerPos[1], v.z - listenerPos[2]);
        if (d < bestD) {
          bestD = d;
          taxiSrc.pos = [v.x, v.y + 0.55, v.z];
          taxiSrc.vel = [Math.sin(v.yaw) * v.speed, 0, Math.cos(v.yaw) * v.speed];
          nearestVehSpeed = v.speed;
        }
      }
    }

    const trainSrc = this.sources.get("viaduct_shinkansen")!;
    if (trains && trains.trains.length > 0) {
      let bestD = Infinity;
      for (const tr of trains.trains) {
        const p = tr.group.position;
        const d = Math.hypot(p.x - listenerPos[0], p.y - listenerPos[1], p.z - listenerPos[2]);
        if (d < bestD) {
          bestD = d;
          trainSrc.pos = [p.x, p.y + 1.8, p.z];
          trainSrc.vel = [
            tr.dir[0] * tr.forwardSign * tr.speed,
            0,
            tr.dir[1] * tr.forwardSign * tr.speed,
          ];
        }
      }
    }

    // 2. 6-Direction Enclosure & Early-Reflection Reverb Solver
    this.solveEnclosure(listenerPos, rainIntensity, physics);

    // 3. Direct-Path Ray-Cast Occlusion, Stereo Azimuth Panning, Distance Attenuation & Doppler per Source
    const rightX = -Math.sin(listenerYaw);
    const rightZ = Math.cos(listenerYaw);

    for (const ms of this.sources.values()) {
      const dx = ms.pos[0] - listenerPos[0];
      const dy = ms.pos[1] - listenerPos[1];
      const dz = ms.pos[2] - listenerPos[2];
      const dist = Math.max(0.35, Math.hypot(dx, dy, dz));
      const invDist = 1 / dist;
      const dir: V3 = [dx * invDist, dy * invDist, dz * invDist];

      // Cast primary LOS ray from listener eye to source + secondary doorway-diffraction check
      const hit = physics.castRay(listenerPos, dir, dist - 0.18, true);
      let targetOcc = 0;
      if (hit !== null) {
        targetOcc = 1.0;
        // Check 1-bounce horizontal diffraction around open shop doorway or alley corner
        if (this.insideShopId !== null && this.insideShopDoorOpen > 0.65) {
          const shop = physics.doors.find((d) => d.shopId === this.insideShopId);
          if (shop) {
            const portal: V3 = [
              shop.xFront + shop.dir * 0.25,
              1.6,
              0.5 * (shop.doorZ0 + shop.doorZ1),
            ];
            const toP: V3 = [portal[0] - listenerPos[0], portal[1] - listenerPos[1], portal[2] - listenerPos[2]];
            const d1 = Math.hypot(toP[0], toP[1], toP[2]);
            const h1 = physics.castRay(listenerPos, toP, Math.max(0.05, d1 - 0.12), true);
            if (h1 === null) {
              const fromP: V3 = [ms.pos[0] - portal[0], ms.pos[1] - portal[1], ms.pos[2] - portal[2]];
              const d2 = Math.hypot(fromP[0], fromP[1], fromP[2]);
              const h2 = physics.castRay(portal, fromP, Math.max(0.05, d2 - 0.2), true);
              // Clear path out through open doorway = direct portal view (0.08), around corner = soft diffraction (0.38)
              targetOcc = h2 === null ? 0.06 : 0.38;
            }
          }
        }
      }

      if (forceImmediate) {
        ms.occlusionFactor = targetOcc;
      } else {
        ms.occlusionFactor += (targetOcc - ms.occlusionFactor) * stepDt;
      }

      // Exponential perceptual cutoff mapping: 16,000 Hz clear -> 580 Hz occluded
      const logClear = Math.log(CLEAR_CUTOFF_HZ);
      const logOcc = Math.log(OCCLUDED_CUTOFF_HZ);
      ms.cutoffHz = Math.exp(logClear + (logOcc - logClear) * ms.occlusionFactor);

      // Stereo azimuth pan (-1 left .. +1 right)
      const horizLen = Math.hypot(dx, dz);
      ms.pan = horizLen > 0.1 ? Math.max(-0.95, Math.min(0.95, (dx * rightX + dz * rightZ) / horizLen)) : 0;

      // Inverse-distance rolloff + source activity gating
      const roll = Math.min(1, ms.refDist / (ms.refDist + Math.max(0, dist - ms.refDist) * 0.85));
      const farCut = Math.max(0, 1 - Math.max(0, dist - ms.maxDist * 0.75) / (ms.maxDist * 0.25));
      let activity = 1.0;
      if (ms.id === "piyo_crosswalk") {
        activity = this.piyoChimeActive ? 1.0 : 0.0;
      } else if (ms.id === "wet_tire_taxi") {
        activity = (0.28 + 0.72 * Math.min(1, nearestVehSpeed / 7.5)) * (0.45 + 0.55 * Math.min(1, rainIntensity * 2.0));
      }

      const occGainAtten = 1.0 - 0.52 * ms.occlusionFactor;
      ms.dryGain = ms.baseGain * roll * farCut * activity * occGainAtten;
      ms.wetGain = ms.baseGain * roll * farCut * activity * this.wetReverbRatio * (0.65 + 0.35 * (1 - ms.occlusionFactor));

      // Radial Doppler shift: f_obs / f_src = c / (c - v_approach)
      if (ms.usesDoppler) {
        // v_away = dot(sourceVel, dirFromListenerToSource)
        const vAway = ms.vel[0] * dir[0] + ms.vel[1] * dir[1] + ms.vel[2] * dir[2];
        ms.dopplerRate = Math.max(0.82, Math.min(1.22, 343.0 / (343.0 + vAway)));
      } else {
        ms.dopplerRate = 1.0;
      }

      // Commit parameters to native Web Audio nodes when mounted
      if (this.ctx) {
        if (ms.filter) ms.filter.frequency.value = ms.cutoffHz;
        if (ms.panner) ms.panner.pan.value = ms.pan;
        if (ms.gainDry) ms.gainDry.gain.value = ms.dryGain;
        if (ms.gainWet) ms.gainWet.gain.value = ms.wetGain;
        if (ms.srcDry) ms.srcDry.playbackRate.value = ms.dopplerRate;
        if (ms.srcWet) ms.srcWet.playbackRate.value = ms.dopplerRate;
      }
    }

    if (this.ctx) {
      if (this.rainAsphaltGain) this.rainAsphaltGain.gain.value = this.outdoorRainGain;
      if (this.rainAwningGain) this.rainAwningGain.gain.value = this.awningRainGain;
      if (this.rainAsphaltFilter) {
        const rainCutoff =
          this.insideShopId !== null
            ? OCCLUDED_CUTOFF_HZ + (9500 - OCCLUDED_CUTOFF_HZ) * this.insideShopDoorOpen
            : CLEAR_CUTOFF_HZ;
        this.rainAsphaltFilter.frequency.value = rainCutoff;
      }
    }
  }

  private solveEnclosure(listenerPos: V3, rainIntensity: number, physics: PhysicsGameplaySystem) {
    const maxR = 90;
    const hitPX = physics.castRay(listenerPos, [1, 0, 0], maxR, true)?.distance ?? maxR;
    const hitNX = physics.castRay(listenerPos, [-1, 0, 0], maxR, true)?.distance ?? maxR;
    const hitPZ = physics.castRay(listenerPos, [0, 0, 1], maxR, true)?.distance ?? maxR;
    const hitNZ = physics.castRay(listenerPos, [0, 0, -1], maxR, true)?.distance ?? maxR;
    const hitPY = physics.castRay(listenerPos, [0, 1, 0], 30, true)?.distance ?? 30;

    const spanX = hitPX + hitNX;
    const spanZ = hitPZ + hitNZ;
    this.canyonWidthM = +Math.min(spanX, spanZ).toFixed(2);
    this.ceilingDistM = +hitPY.toFixed(2);

    const shop = physics.getContainingShop(listenerPos);
    this.insideShopId = shop?.shopId ?? null;
    this.insideShopDoorOpen = shop ? shop.openAmount : 0;

    const inLanternAlley =
      listenerPos[0] > 6.1 &&
      listenerPos[0] < 26.5 &&
      listenerPos[2] > 3.7 &&
      listenerPos[2] < 9.7 &&
      listenerPos[1] < 10.5;

    if (shop !== null) {
      this.environment = "shop_interior";
      this.enclosureFactor = 0.88 - 0.14 * shop.openAmount;
      this.wetReverbRatio = 0.44;
      // Outdoor rain is strongly muffled indoors, lifting slightly when sliding door glides open
      this.outdoorRainGain = rainIntensity * (0.05 + 0.18 * shop.openAmount);
      this.awningRainGain = rainIntensity * (0.04 + 0.12 * shop.openAmount);
    } else if (inLanternAlley || (this.canyonWidthM < 7.5 && listenerPos[1] < 11.0)) {
      // Narrow ~5.8 m Lantern Alley canyon: strong multi-tap early reflections!
      this.environment = "lantern_alley";
      this.enclosureFactor = 0.78;
      this.wetReverbRatio = 0.58;
      this.outdoorRainGain = rainIntensity * 0.52;
      this.awningRainGain = rainIntensity * 0.34;
    } else if (this.canyonWidthM < 22.0 && listenerPos[1] < 20.0) {
      // 12.2 m Aoyama-Koji shopping street canyon
      this.environment = "aoyama_canyon";
      this.enclosureFactor = 0.44;
      this.wetReverbRatio = 0.28;
      // Boost resonant canvas awning drum-taps when walking on sidewalks near storefront awnings (|x| in 4.3..6.1)
      const underAwning =
        Math.abs(listenerPos[0]) >= 4.2 &&
        Math.abs(listenerPos[0]) <= 6.15 &&
        Math.abs(listenerPos[2]) < 39.0 &&
        listenerPos[1] < 3.4;
      this.outdoorRainGain = rainIntensity * (underAwning ? 0.36 : 0.58);
      this.awningRainGain = rainIntensity * (underAwning ? 0.54 : 0.14);
    } else {
      // High aerial / rooftop / open Tokyo Bay waterfront: minimal canyon reflection
      this.environment = "open_air";
      this.enclosureFactor = 0.08;
      this.wetReverbRatio = 0.07;
      const altAtten = Math.max(0.08, 1 - Math.max(0, listenerPos[1] - 12) / 140);
      this.outdoorRainGain = rainIntensity * 0.45 * altAtten;
      this.awningRainGain = 0;
    }
  }

  getAcousticTelemetry(): AcousticTelemetry {
    const srcOut: Record<string, SpatialSourceTelemetry> = {};
    for (const [id, ms] of this.sources) {
      srcOut[id] = {
        id,
        position: [...ms.pos] as V3,
        distanceM: +Math.hypot(ms.pos[0], ms.pos[1], ms.pos[2]).toFixed(2),
        occluded: ms.occlusionFactor > 0.45,
        occlusionFactor: +ms.occlusionFactor.toFixed(3),
        lowpassCutoffHz: +ms.cutoffHz.toFixed(1),
        pan: +ms.pan.toFixed(3),
        dryGain: +ms.dryGain.toFixed(3),
        wetReverbGain: +ms.wetGain.toFixed(3),
        dopplerRate: +ms.dopplerRate.toFixed(4),
      };
    }
    return {
      webAudioMounted: this.webAudioMounted,
      environment: this.environment,
      insideShopId: this.insideShopId,
      insideShopDoorOpen: +this.insideShopDoorOpen.toFixed(3),
      canyonWidthM: this.canyonWidthM,
      ceilingDistM: this.ceilingDistM,
      enclosureFactor: +this.enclosureFactor.toFixed(3),
      wetReverbRatio: +this.wetReverbRatio.toFixed(3),
      outdoorRainGain: +this.outdoorRainGain.toFixed(3),
      awningRainGain: +this.awningRainGain.toFixed(3),
      piyoChimeActive: this.piyoChimeActive,
      sources: srcOut,
    };
  }

  formatSummary(): string {
    const t = this.getAcousticTelemetry();
    const iz = t.sources.lantern_alley_izakaya;
    const py = t.sources.piyo_crosswalk;
    return (
      `[Spatial Audio] env=${t.environment} (canyon=${t.canyonWidthM.toFixed(1)}m, wetReverb=${t.wetReverbRatio.toFixed(2)}) · ` +
      `crosswalkLPF=${py.lowpassCutoffHz.toFixed(0)}Hz · izakayaLPF=${iz.lowpassCutoffHz.toFixed(0)}Hz · ` +
      `piyoChime=${t.piyoChimeActive ? "ON" : "wait"}`
    );
  }
}
