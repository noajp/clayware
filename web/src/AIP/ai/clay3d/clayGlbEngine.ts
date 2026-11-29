'use client';

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createStudioEnvironment } from './studioEnv';

export type ClayMood = 'idle' | 'wave' | 'thinking' | 'working' | 'cheer' | 'surprise';

const CLAY_GLB_URL = '/clay/clay.glb';

/**
 * Orientation calibration in radians if the exported .glb does not face +Z
 * by default (e.g. Math.PI / 2 or -Math.PI / 2 for some Tripo/Meshy exports).
 */
const MODEL_YAW_OFFSET = 0;

interface MoodMotionState {
  posX: number;
  posY: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scaleX: number;
  scaleY: number;
  moodTime: number;
  lastMood: ClayMood;
  // Interactive 360° drag-to-spin orbit state with momentum + gentle spring return
  dragging: boolean;
  dragYaw: number;
  dragPitch: number;
  dragVelYaw: number;
  lastReleaseAt: number;
  // One full turn about Y (cheer, twirl gesture), applied without damping; -1 when not turning
  spin: number;
  spinT: number;
  spinDur: number;
  spinDir: 1 | -1;
  /** The last idle gesture this portal has started reacting to. */
  gestureSeen: number;
}

type ClayGesture = 'wave' | 'look' | 'tilt' | 'hop' | 'twirl';

/** How often each idle gesture is picked (never the same one twice in a row). */
const GESTURE_WEIGHT: Record<ClayGesture, number> = { wave: 3, look: 3, tilt: 3, hop: 2, twirl: 1.5 };
/** Seconds each gesture lasts; the wave lasts as long as the model's clip. */
const GESTURE_SECONDS: Record<ClayGesture, number> = { wave: 1.4, look: 2.6, tilt: 2.2, hop: 0.9, twirl: 1.3 };
/** The gestures that leave Clay where she is: the only ones under reduced motion. */
const IN_PLACE_GESTURES: ReadonlySet<ClayGesture> = new Set(['wave', 'look', 'tilt']);
/** How much Clay moves on her own under reduced motion: gentler and in place, never still. */
const REDUCED_MOTION_SCALE = 0.6;

/** 0 → 1 in the first quarter, holds, 1 → 0 in the last quarter. */
function holdEnvelope(p: number): number {
  const rise = Math.min(1, p / 0.25);
  const fall = Math.min(1, (1 - p) / 0.25);
  const k = Math.max(0, Math.min(rise, fall));
  return k * k * (3 - 2 * k);
}

function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

interface GlbSubscriber {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  mood: ClayMood;
  framing: 'bust' | 'full';
  interactive: boolean;
  state: MoodMotionState;
}

function makeMotionState(): MoodMotionState {
  return {
    posX: 0,
    posY: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    scaleX: 1,
    scaleY: 1,
    moodTime: 0,
    lastMood: 'idle',
    dragging: false,
    dragYaw: 0,
    dragPitch: 0,
    dragVelYaw: 0,
    lastReleaseAt: 0,
    spin: 0,
    spinT: -1,
    spinDur: 1,
    spinDir: 1,
    gestureSeen: 0,
  };
}

function damp(cur: number, target: number, lambda: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

const CLIP_MATCHERS: Record<ClayMood, RegExp> = {
  idle: /idle|breath|float|rest|stand/i,
  wave: /wave|greet|hello|hi/i,
  cheer: /cheer|happy|jump|celebrat|joy|win/i,
  surprise: /surpris|shock|alert|gasp|startl/i,
  thinking: /think|turn|look|spin|curious/i,
  working: /dash|work|run|fly|zoom|fast|action/i,
};

const RENDER_SIZE = 360;

/**
 * Single-context shared WebGL engine for rendering `web/public/clay/clay.glb`
 * at 60fps across all live Clay portals (ModeRail + the Agent screen stage).
 *
 * Supports BOTH:
 * - Static PBR .glb models (from Tripo3D / Meshy / Rodin): auto-centered,
 *   auto-scaled, studio-lit, and brought to life with real-time cursor LookAt,
 *   levitation breathing, and expressive mood choreography.
 * - Rigged/animated .glb models: automatically drives embedded glTF clips via
 *   THREE.AnimationMixer with smooth 250ms crossfade, layered with cursor LookAt.
 */
class ClayGlbEngine {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private envMap: THREE.Texture | null = null;
  private pivot: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<ClayMood, THREE.AnimationAction>();
  private activeAction: THREE.AnimationAction | null = null;
  private mixerMood: ClayMood = 'idle';
  private gesture: { kind: ClayGesture; start: number; dur: number; side: 1 | -1; id: number } | null = null;
  private gestureSeq = 0;
  private lastGesture: ClayGesture | null = null;
  private nextGestureAt = 0;
  private greetNext = false;
  private subscribers = new Set<GlbSubscriber>();
  private rafId: number | null = null;
  private lastMs = 0;
  private pointerX = 0;
  private pointerY = 0;
  private pointerActiveAt = 0;
  private listenersAttached = false;
  private loadPromise: Promise<boolean> | null = null;
  private ready = false;
  private snapshotUrl: string | null = null;

  /** Loads and initializes the .glb once; returns false if the file is absent or WebGL fails. */
  ensureLoaded(): Promise<boolean> {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this.initAndLoad();
    return this.loadPromise;
  }

  private async initAndLoad(): Promise<boolean> {
    if (typeof window === 'undefined') return false;

    // Quick HEAD check so a missing .glb falls back cleanly without noisy loader errors
    try {
      const head = await fetch(CLAY_GLB_URL, { method: 'HEAD' });
      if (!head.ok) return false;
    } catch {
      return false;
    }

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.setSize(RENDER_SIZE, RENDER_SIZE, false);
      renderer.setPixelRatio(1);
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      const envMap = createStudioEnvironment(renderer);
      scene.environment = envMap;

      // Balanced studio 3-point rig for porcelain + gold + velvet PBR materials
      scene.add(new THREE.HemisphereLight(0xf8faff, 0x262a38, 0.78));

      const key = new THREE.DirectionalLight(0xfffaf2, 1.85);
      key.position.set(-2.4, 3.8, 4.2);
      scene.add(key);

      const fill = new THREE.DirectionalLight(0xe2ecff, 0.85);
      fill.position.set(3.2, 1.6, 2.8);
      scene.add(fill);

      const rim = new THREE.DirectionalLight(0xe6eeff, 1.3);
      rim.position.set(2.2, 2.6, -3.2);
      scene.add(rim);

      const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
      camera.position.set(0, 0.12, 3.85);
      camera.lookAt(0, 0.12, 0);

      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(CLAY_GLB_URL);
      const model = gltf.scene;

      // Auto-normalize the imported model to a predictable portrait height (1.65 units)
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const maxAxis = Math.max(size.y, size.x * 0.85, 0.001);
      const normScale = 1.65 / maxAxis;
      model.scale.multiplyScalar(normScale);
      model.position.set(
        -center.x * normScale,
        -center.y * normScale,
        -center.z * normScale,
      );
      model.rotation.y += MODEL_YAW_OFFSET;

      // Enhance PBR material responsiveness under our studio environment map
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
          obj.material.envMapIntensity = Math.max(obj.material.envMapIntensity, 1.05);
          obj.material.needsUpdate = true;
        }
      });

      const pivot = new THREE.Group();
      pivot.add(model);
      scene.add(pivot);

      // Wire embedded glTF skeletal animations if the .glb includes them
      if (gltf.animations && gltf.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(model);
        this.mixer = mixer;
        for (const [mood, regex] of Object.entries(CLIP_MATCHERS) as [ClayMood, RegExp][]) {
          const clip = gltf.animations.find((c) => regex.test(c.name));
          if (clip) this.actions.set(mood, mixer.clipAction(clip));
        }
        // If clips exist with generic names (e.g. "Animation"), map the first clip to idle
        if (!this.actions.has('idle') && gltf.animations[0]) {
          this.actions.set('idle', mixer.clipAction(gltf.animations[0]));
        }
        const idleAction = this.actions.get('idle');
        if (idleAction) {
          idleAction.play();
          this.activeAction = idleAction;
        }
      }

      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      this.envMap = envMap;
      this.pivot = pivot;
      this.ready = true;
      return true;
    } catch {
      return false;
    }
  }

  private attachListeners() {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;

    window.addEventListener(
      'pointermove',
      (e) => {
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        this.pointerX = (e.clientX / w) * 2 - 1;
        this.pointerY = (e.clientY / h) * 2 - 1;
        this.pointerActiveAt = performance.now();
      },
      { passive: true },
    );

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.subscribers.size > 0) {
        this.lastMs = performance.now();
        this.scheduleLoop();
      }
    });
  }

  private prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  subscribe(
    canvas: HTMLCanvasElement,
    opts: { mood: ClayMood; framing: 'bust' | 'full'; interactive: boolean },
  ): (() => void) | null {
    if (!this.ready) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    this.attachListeners();
    const sub: GlbSubscriber = {
      canvas,
      ctx,
      mood: opts.mood,
      framing: opts.framing,
      interactive: opts.interactive,
      state: makeMotionState(),
    };
    this.subscribers.add(sub);
    this.syncMixerAction(opts.mood);
    this.renderSubscriber(sub, performance.now() / 1000, 0.016);

    // The loop always runs. Reduced motion makes the motion Clay makes on her own gentler
    // and keeps her in place: no twirls or hops (see stepMotion and stepGesture).
    this.lastMs = performance.now();
    this.scheduleLoop();

    return () => {
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0 && this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
  }

  updateMood(canvas: HTMLCanvasElement, mood: ClayMood) {
    for (const sub of this.subscribers) {
      if (sub.canvas !== canvas) continue;
      sub.mood = mood;
      this.syncMixerAction(mood);
      return;
    }
  }

  /** Interactive 360° drag-to-spin controls (used on the Agent screen stage). */
  beginDrag(canvas: HTMLCanvasElement) {
    for (const sub of this.subscribers) {
      if (sub.canvas !== canvas) continue;
      sub.state.dragging = true;
      sub.state.dragVelYaw = 0;
      return;
    }
  }

  dragBy(canvas: HTMLCanvasElement, dx: number, dy: number) {
    for (const sub of this.subscribers) {
      if (sub.canvas !== canvas) continue;
      const dYaw = dx * 0.015;
      const dPitch = dy * 0.008;
      sub.state.dragYaw += dYaw;
      sub.state.dragPitch = Math.max(-0.55, Math.min(0.55, sub.state.dragPitch + dPitch));
      sub.state.dragVelYaw = dYaw * 50;
      return;
    }
  }

  endDrag(canvas: HTMLCanvasElement) {
    for (const sub of this.subscribers) {
      if (sub.canvas !== canvas) continue;
      sub.state.dragging = false;
      sub.state.lastReleaseAt = performance.now();
      return;
    }
  }

  private syncMixerAction(mood: ClayMood) {
    if (!this.mixer) return;
    this.mixerMood = mood;
    this.playAction(this.actions.get(mood) ?? this.actions.get('idle') ?? null);
  }

  /** Crossfades to a clip: looping for a mood, once for an idle gesture. */
  private playAction(next: THREE.AnimationAction | null, once = false) {
    if (!this.mixer || !next) return;
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = once;
    if (next === this.activeAction) {
      if (next.paused || !next.enabled) next.reset().play();
      return;
    }
    next.reset().play();
    if (this.activeAction) {
      this.activeAction.crossFadeTo(next, 0.3, true);
    }
    this.activeAction = next;
  }

  getSnapshot(): string | null {
    if (this.snapshotUrl) return this.snapshotUrl;
    if (!this.ready || !this.renderer || !this.scene || !this.camera || !this.pivot) return null;
    this.applyMotion(makeMotionState(), 'bust');
    this.renderer.render(this.scene, this.camera);
    try {
      this.snapshotUrl = this.renderer.domElement.toDataURL('image/png');
    } catch {
      return null;
    }
    return this.snapshotUrl;
  }

  private scheduleLoop() {
    if (this.rafId !== null || this.subscribers.size === 0) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const tick = (nowMs: number) => {
      this.rafId = null;
      if (this.subscribers.size === 0 || (typeof document !== 'undefined' && document.hidden)) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastMs) / 1000));
      this.lastMs = nowMs;
      const nowSec = nowMs / 1000;

      this.mixer?.update(dt);
      this.stepGesture(nowSec);
      for (const sub of this.subscribers) {
        this.renderSubscriber(sub, nowSec, dt);
      }
      this.scheduleLoop();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /**
   * Idle gestures for the full figure: while every portal is idle and one of them shows
   * Clay whole, she does something every several seconds (waves, looks around, tilts her
   * head, hops, twirls). Gestures are one clock for the engine, so every portal shows
   * the same character doing the same thing.
   */
  private stepGesture(nowSec: number) {
    const subs = [...this.subscribers];
    const hasFull = subs.some((s) => s.framing === 'full');
    const allIdle = subs.every((s) => s.mood === 'idle');
    if (!hasFull || !allIdle) {
      if (this.gesture) this.endGesture(nowSec);
      // Leaving the full figure re-arms the greeting; a busy Clay waits a moment once idle again
      this.nextGestureAt = hasFull ? Math.max(this.nextGestureAt, nowSec + 4) : 0;
      return;
    }
    if (this.nextGestureAt === 0) {
      this.nextGestureAt = nowSec + 1.6;
      this.greetNext = true;
      return;
    }
    if (this.gesture) {
      if (nowSec >= this.gesture.start + this.gesture.dur) this.endGesture(nowSec);
      return;
    }
    if (nowSec < this.nextGestureAt) return;

    const waveAction = this.actions.get('wave');
    let kind: ClayGesture;
    if (this.greetNext && waveAction) {
      kind = 'wave';
    } else {
      const reduce = this.prefersReducedMotion();
      const pool = (Object.entries(GESTURE_WEIGHT) as [ClayGesture, number][])
        .filter(([k]) => k !== this.lastGesture && (k !== 'wave' || waveAction) && (!reduce || IN_PLACE_GESTURES.has(k)));
      const total = pool.reduce((sum, [, w]) => sum + w, 0);
      let r = Math.random() * total;
      kind = pool[pool.length - 1][0];
      for (const [k, w] of pool) {
        r -= w;
        if (r <= 0) { kind = k; break; }
      }
    }
    this.greetNext = false;
    this.lastGesture = kind;
    let dur = GESTURE_SECONDS[kind];
    if (kind === 'wave' && waveAction) {
      dur = Math.max(0.8, waveAction.getClip().duration - 0.2);
      this.playAction(waveAction, true);
    }
    this.gesture = { kind, start: nowSec, dur, side: Math.random() < 0.5 ? -1 : 1, id: ++this.gestureSeq };
  }

  private endGesture(nowSec: number) {
    if (this.gesture?.kind === 'wave') {
      this.playAction(this.actions.get(this.mixerMood) ?? this.actions.get('idle') ?? null);
    }
    this.gesture = null;
    this.nextGestureAt = nowSec + 5 + Math.random() * 6;
  }

  private stepMotion(sub: GlbSubscriber, nowSec: number, dt: number) {
    const s = sub.state;
    const mood = sub.mood;
    const reduce = this.prefersReducedMotion();
    // How much Clay moves on her own: gentler under reduced motion, less in the small bust
    const amp = (reduce ? REDUCED_MOTION_SCALE : 1) * (sub.framing === 'full' ? 1 : 0.55);
    if (mood !== s.lastMood) {
      s.moodTime = 0;
      s.lastMood = mood;
      // A finished answer is celebrated with one twirl
      if (mood === 'cheer' && !reduce) this.startSpin(s, 0.95, 1);
    } else {
      s.moodTime += dt;
    }

    // Real-time cursor look-at relative to this canvas on screen
    let lookX = 0;
    let lookY = 0;
    const pointerRecent = performance.now() - this.pointerActiveAt < 4500;
    if (sub.interactive && pointerRecent && mood !== 'thinking' && mood !== 'working') {
      const rect = sub.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const cx = ((rect.left + rect.width * 0.5) / (window.innerWidth || 1)) * 2 - 1;
        const cy = ((rect.top + rect.height * 0.5) / (window.innerHeight || 1)) * 2 - 1;
        const dx = Math.max(-1, Math.min(1, (this.pointerX - cx) * 1.45));
        const dy = Math.max(-1, Math.min(1, (this.pointerY - cy) * 1.45));
        lookX = dx * 0.36;
        lookY = dy * 0.22;
      }
    }

    const t = nowSec;
    const mt = s.moodTime;

    // Floating and breathing: always on, so a waiting Clay is never a still picture
    const breath = Math.sin(t * 1.6 - 0.6);
    let posX = Math.sin(t * 0.7) * 0.022 * amp;
    let posY = Math.sin(t * 1.6) * 0.065 * amp;
    let rotX = lookY + Math.sin(t * 1.2) * 0.03 * amp;
    let rotY = lookX + Math.sin(t * 0.5) * 0.12 * amp;
    let rotZ = Math.sin(t * 1.05) * 0.04 * amp;
    let scaleX = 1 + breath * 0.014 * amp;
    let scaleY = 1 - breath * 0.014 * amp;

    // Whole-body motion layered over the model's own clip for each mood
    if (mood === 'idle') {
      const g = this.gesture;
      if (g && sub.framing === 'full') {
        const p = Math.min(1, Math.max(0, (t - g.start) / g.dur));
        const env = holdEnvelope(p) * (reduce ? REDUCED_MOTION_SCALE : 1);
        if (g.kind === 'look') {
          rotY += g.side * 0.62 * env;
          rotX += 0.05 * env;
          posX += g.side * 0.025 * env;
        } else if (g.kind === 'tilt') {
          rotZ += g.side * 0.24 * env;
          rotY += g.side * 0.14 * env;
          posY += 0.02 * env;
        } else if (g.kind === 'hop') {
          const air = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (p - 0.15) / 0.7))));
          const crouch = p < 0.15 ? Math.sin((p / 0.15) * Math.PI) : 0;
          posY += air * 0.13 - crouch * 0.02;
          scaleY += air * 0.04 - crouch * 0.06;
          scaleX += crouch * 0.045 - air * 0.02;
        } else if (g.kind === 'twirl') {
          if (s.gestureSeen !== g.id && !reduce) this.startSpin(s, g.dur, g.side);
          posY += Math.sin(Math.PI * p) * 0.07;
        } else if (g.kind === 'wave') {
          posY += 0.025 * env;
          rotZ -= 0.05 * env;
        }
        s.gestureSeen = g.id;
      }
    } else if (mood === 'wave') {
      posY += 0.025 * amp;
      rotY = lookX * 0.7 + Math.sin(mt * 2.4) * 0.1 * amp;
      rotZ += -0.05 * amp;
    } else if (mood === 'thinking') {
      // Pondering: drifts side to side, turning toward where she drifts, head tilted
      const ph = mt * 0.85;
      posX = Math.sin(ph) * 0.06 * amp;
      posY = (0.03 + Math.sin(mt * 1.7) * 0.045) * amp;
      rotX = (-0.06 + Math.sin(mt * 1.7) * 0.03) * amp;
      rotY = Math.sin(ph) * 0.45 * amp;
      rotZ = (0.07 + Math.sin(ph + 1.2) * 0.05) * amp;
    } else if (mood === 'working') {
      // Busy: shuttles left and right facing the way she goes, hopping in small steps
      const ph = mt * 2.3;
      posX = Math.sin(ph) * 0.08 * amp;
      posY = (0.025 + Math.abs(Math.sin(mt * 6.9)) * 0.05) * amp;
      rotX = 0.08 * amp;
      rotY = Math.cos(ph) * 0.55 * amp;
      rotZ = -Math.cos(ph) * 0.09 * amp;
    } else if (mood === 'cheer') {
      posY += 0.02 * amp;
      rotY = lookX * 0.5 + Math.sin(mt * 3.2) * 0.12 * amp;
    } else if (mood === 'surprise') {
      const pop = Math.exp(-mt * 3.6) * Math.sin(mt * 16);
      posY = (0.04 + pop * 0.06 + Math.sin(mt * 4.2) * 0.015) * amp;
      rotX = -0.1 * amp;
      rotY = lookX * 0.5 + Math.sin(mt * 2.8) * 0.1 * amp;
      scaleY = 1 + Math.abs(pop) * 0.04 * amp;
      scaleX = 1 - Math.abs(pop) * 0.025 * amp;
    }

    s.posX = damp(s.posX, posX, 10, dt);
    s.posY = damp(s.posY, posY, 10, dt);
    s.rotX = damp(s.rotX, rotX, 8, dt);
    s.rotY = damp(s.rotY, rotY, 8, dt);
    s.rotZ = damp(s.rotZ, rotZ, 9, dt);
    s.scaleX = damp(s.scaleX, scaleX, 11, dt);
    s.scaleY = damp(s.scaleY, scaleY, 11, dt);

    // A twirl runs to the end even if the mood changes midway (one turn reads as the same pose)
    if (s.spinT >= 0) {
      s.spinT += dt;
      const p = Math.min(1, s.spinT / s.spinDur);
      s.spin = p >= 1 || reduce ? 0 : s.spinDir * Math.PI * 2 * easeInOutCubic(p);
      if (p >= 1 || reduce) s.spinT = -1;
    }

    // Drag-to-spin momentum coast -> gentle return to front-facing after ~1.1s
    if (!s.dragging) {
      if (Math.abs(s.dragVelYaw) > 0.01) {
        s.dragYaw += s.dragVelYaw * dt;
        s.dragVelYaw *= Math.exp(-5.5 * dt);
      }
      if (performance.now() - s.lastReleaseAt > 1100) {
        // Wrap to nearest full 2π so Clay glides gently forward instead of unwinding
        const twoPi = Math.PI * 2;
        const wrapped = ((s.dragYaw % twoPi) + twoPi * 1.5) % twoPi - Math.PI;
        s.dragYaw = damp(wrapped, 0, 3.8, dt);
        s.dragPitch = damp(s.dragPitch, 0, 4.5, dt);
      }
    }
  }

  private startSpin(s: MoodMotionState, dur: number, dir: 1 | -1) {
    if (s.spinT >= 0) return;
    s.spinT = 0;
    s.spinDur = dur;
    s.spinDir = dir;
  }

  private applyMotion(s: MoodMotionState, framing: 'bust' | 'full') {
    if (!this.pivot || !this.camera) return;

    if (framing === 'bust') {
      // Upper body for the 36px rail: crown, face, both arms and the sceptre head
      this.camera.position.set(0, 0.30, 2.5);
      this.camera.lookAt(0, 0.27, 0);
    } else {
      // Full floating figure for the Agent screen, with headroom for hops, jumps and float
      this.camera.position.set(0, 0.1, 4.6);
      this.camera.lookAt(0, 0.08, 0);
    }

    this.pivot.position.set(s.posX, s.posY, 0);
    this.pivot.rotation.set(s.rotX + s.dragPitch, s.rotY + s.dragYaw + s.spin, s.rotZ);
    this.pivot.scale.set(s.scaleX, s.scaleY, 1);
  }

  private renderSubscriber(sub: GlbSubscriber, nowSec: number, dt: number) {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.stepMotion(sub, nowSec, dt);
    this.applyMotion(sub.state, sub.framing);
    this.renderer.render(this.scene, this.camera);

    const { canvas, ctx } = sub;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.renderer.domElement, 0, 0, canvas.width, canvas.height);
  }
}

export const clayGlbEngine = new ClayGlbEngine();
