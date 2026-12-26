import { useEffect, useRef } from "react";

export type CoreState = "idle" | "listening" | "thinking" | "speaking" | "error";

const TAU = Math.PI * 2;
const MINT = [110, 255, 214];
const VIOLET = [150, 100, 255];
const RED = [255, 90, 120];
let introPlayed = false;

function rng(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Three target shapes per particle: 0 = orb, 1 = spiral galaxy, 2 = brain (side view). */
function build(n: number) {
  const r = rng(7);
  const g = () => (r() + r() + r() - 1.5) / 1.5;
  const shapes = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3)];
  const k = new Float32Array(n);
  const sz = new Float32Array(n);
  const put = (s: number, i: number, x: number, y: number, z: number) => {
    const shape = shapes[s]!;
    shape[i * 3] = x;
    shape[i * 3 + 1] = y;
    shape[i * 3 + 2] = z;
  };
  const dir = () => {
    const z = r() * 2 - 1;
    const a = r() * TAU;
    const s = Math.sqrt(1 - z * z);
    return [s * Math.cos(a), z, s * Math.sin(a)];
  };
  for (let i = 0; i < n; i++) {
    const d = dir();
    const orbR = i % 6 === 0 ? 0.46 * Math.cbrt(r()) : 0.5 + g() * 0.012;
    put(0, i, d[0]! * orbR, d[1]! * orbR, d[2]! * orbR);

    let gr: number, th: number, gy: number;
    if (r() < 0.2) {
      gr = Math.abs(g()) * 0.2;
      th = r() * TAU;
      gy = g() * 0.1;
    } else {
      gr = 0.12 + 0.88 * Math.pow(r(), 0.75);
      th = Math.floor(r() * 3) * (TAU / 3) + gr * 5.4 + g() * 0.3 * (1.15 - gr);
      gy = g() * 0.045 * (1.2 - gr);
    }
    put(1, i, gr * Math.cos(th), gy, gr * Math.sin(th));

    const u = r();
    const b = dir();
    let x: number, y: number, z: number;
    if (u < 0.68) {
      const f = 1 + (0.07 * (Math.sin(b[0]! * 11 + b[2]! * 3) + Math.sin(b[1]! * 13 - b[0]! * 4) + Math.sin(b[2]! * 10 + b[1]! * 5))) / 3;
      x = b[0]! * 0.95 * f;
      y = 0.08 + b[1]! * 0.68 * f;
      z = b[2]! * 0.74 * f;
      if (y < -0.28) y = -0.28 + (y + 0.28) * 0.3;
      z += Math.sign(z) * 0.035;
    } else if (u < 0.8) {
      x = 0.18 + b[0]! * 0.5;
      y = -0.36 + b[1]! * 0.26;
      z = (r() < 0.5 ? -1 : 1) * 0.42 + b[2]! * 0.28;
    } else if (u < 0.94) {
      x = -0.62 + b[0]! * 0.36;
      y = -0.5 + b[1]! * 0.24;
      z = b[2]! * 0.5;
    } else {
      const a = r() * TAU;
      x = -0.1 + Math.cos(a) * 0.09;
      y = -0.62 - r() * 0.3;
      z = Math.sin(a) * 0.09;
    }
    put(2, i, x * 0.9, (y + 0.08) * 0.9, z * 0.9);
    k[i] = 10 + r() * 28;
    sz[i] = r();
  }
  return { shapes, k, sz };
}

function makeSprites() {
  return Array.from({ length: 17 }, (_, b) => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const col = b === 16 ? RED : MINT.map((m, j) => Math.round(m + (VIOLET[j]! - m) * (b / 15)));
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.18, `rgba(${col},0.85)`);
    g.addColorStop(0.5, `rgba(${col},0.18)`);
    g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return c;
  });
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const wrapPi = (a: number) => a - TAU * Math.round(a / TAU);

/**
 * The living core. Idle: a breathing orb. Listening: the orb blows open into a spiral galaxy.
 * Processing: it gathers into a brain with signals travelling through it. Speaking: the orb ripples.
 * It tilts toward the pointer, parts around it, and sends out a shockwave when clicked.
 */
export function Orb({
  state,
  level = 0,
  size,
  className = "relative h-full w-full",
  onActivate,
}: {
  state: CoreState;
  level?: number;
  size?: number;
  className?: string;
  onActivate?: (() => void) | undefined;
}) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(level);
  stateRef.current = state;
  levelRef.current = level;

  useEffect(() => {
    const cv = cvRef.current!;
    const ctx = cv.getContext("2d")!;
    const wrap = cv.parentElement!;
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const n = window.innerWidth < 640 ? 2600 : 4200;
    const { shapes, k, sz } = build(n);
    const pos = new Float32Array(shapes[0]!);
    const vel = new Float32Array(n * 3);
    const sx = new Float32Array(n);
    const sy = new Float32Array(n);
    const sprites = makeSprites();
    const links: [number, number][] = [];
    const B = shapes[2]!;
    for (let j = 0; links.length < 16 && j < 600; j++) {
      const a = (Math.random() * n) | 0;
      const b = (Math.random() * n) | 0;
      const dd = Math.hypot(B[a * 3]! - B[b * 3]!, B[a * 3 + 1]! - B[b * 3 + 1]!, B[a * 3 + 2]! - B[b * 3 + 2]!);
      if (dd > 0.35 && dd < 0.7) links.push([a, b]);
    }
    const ptr = { x: 0, y: 0, ex: 0, ey: 0, px: -9999, py: -9999 };
    const waves: { t: number; x: number; y: number }[] = [];
    let W = 1, H = 1, dpr = 1, t = 0, raf = 0;
    let last = performance.now();
    let yaw = 0, pitch = 0, bw = 0, prevShape = -1, introT = 0;
    let introOn = !introPlayed && !rm;

    const fit = () => {
      const rc = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.width = Math.max(1, Math.round(rc.width * dpr));
      H = cv.height = Math.max(1, Math.round(rc.height * dpr));
    };
    const onMove = (e: PointerEvent) => {
      const rc = cv.getBoundingClientRect();
      ptr.px = (e.clientX - rc.left) * dpr;
      ptr.py = (e.clientY - rc.top) * dpr;
      ptr.x = clamp((e.clientX - (rc.left + rc.width / 2)) / (window.innerWidth / 2), -1, 1);
      ptr.y = clamp((e.clientY - (rc.top + rc.height / 2)) / (window.innerHeight / 2), -1, 1);
    };
    const onLeave = () => { ptr.px = ptr.py = -9999; };
    const onDown = (e: PointerEvent) => {
      const rc = cv.getBoundingClientRect();
      waves.push({ t, x: (e.clientX - rc.left) * dpr, y: (e.clientY - rc.top) * dpr });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    window.addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);
    cv.addEventListener("pointerdown", onDown);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.033, (now - last) / 1000) * (rm ? 0.3 : 1);
      last = now;
      t += dt;
      const st = stateRef.current;
      const level = clamp(levelRef.current);
      let shape = st === "listening" ? 1 : st === "thinking" ? 2 : 0;
      if (introOn) {
        if (st !== "idle") { introOn = false; introPlayed = true; }
        else {
          introT += dt;
          shape = introT < 1.8 ? 0 : introT < 4.3 ? 1 : introT < 7 ? 2 : 0;
          if (introT > 8.2) { introOn = false; introPlayed = true; }
        }
      }
      if (shape !== prevShape && prevShape >= 0 && !rm) {
        for (let i = 0; i < n; i++) {
          const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
          const l = Math.hypot(x, y, z) + 0.001;
          if (shape === 1) {
            const m = 0.9 + sz[i]! * 1.6;
            vel[i * 3]! += (x / l) * m; vel[i * 3 + 1]! += (y / l) * m; vel[i * 3 + 2]! += (z / l) * m;
          } else if (shape === 2) {
            vel[i * 3]! += z * 1.1; vel[i * 3 + 2]! -= x * 1.1;
          }
        }
      }
      prevShape = shape;

      const env = st === "speaking" ? 0.2 + 0.8 * Math.abs(Math.sin(t * 5.7) * Math.sin(t * 2.3 + 1.2)) : 0;
      const sc = shape === 0 ? 1 + 0.035 * Math.sin(t * 1.4) + env * 0.04 : shape === 1 ? 1 + level * 0.14 : 1;
      const damp = Math.exp(-4.2 * dt);
      const S = shapes[shape]!;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        let x = S[i3]!, y = S[i3 + 1]!, z = S[i3 + 2]!;
        if (shape === 1) {
          const a = t * (Math.hypot(x, z) < 0.2 ? 0.5 : 0.2);
          const c = Math.cos(a), s = Math.sin(a);
          [x, z] = [x * c - z * s, x * s + z * c];
        } else if (shape === 0) {
          const f = sc * (1 + env * 0.07 * Math.sin(y * 11 - t * 7));
          x *= f; y *= f; z *= f;
        } else {
          const f = 1 + 0.008 * Math.sin(t * 2 + i);
          x *= f; y *= f; z *= f;
        }
        if (st === "error") { x += (Math.random() - 0.5) * 0.06; y += (Math.random() - 0.5) * 0.06; }
        vel[i3]! += (x - pos[i3]!) * k[i]! * dt;
        vel[i3 + 1]! += (y - pos[i3 + 1]!) * k[i]! * dt;
        vel[i3 + 2]! += (z - pos[i3 + 2]!) * k[i]! * dt;
        vel[i3]! *= damp; vel[i3 + 1]! *= damp; vel[i3 + 2]! *= damp;
        pos[i3]! += vel[i3]! * dt; pos[i3 + 1]! += vel[i3 + 1]! * dt; pos[i3 + 2]! += vel[i3 + 2]! * dt;
      }

      ptr.ex += (ptr.x - ptr.ex) * 0.06;
      ptr.ey += (ptr.y - ptr.ey) * 0.06;
      const tYaw = shape === 2 ? Math.sin(t * 0.45) * 0.45 : (t * 0.15) % TAU;
      const tPitch = shape === 1 ? 1.02 : shape === 2 ? 0.08 : 0.25;
      yaw += wrapPi(tYaw - yaw) * 0.05;
      pitch += (tPitch - pitch) * 0.05;
      const cy = Math.cos(yaw + ptr.ex * 0.5), sy_ = Math.sin(yaw + ptr.ex * 0.5);
      const cp = Math.cos(pitch - ptr.ey * 0.35), sp = Math.sin(pitch - ptr.ey * 0.35);
      const R = Math.min(W, H) * 0.43;
      const px0 = W / 2, py0 = H / 2;
      const unit = clamp(R / (200 * dpr), 0.5, 1.6) * dpr;
      const lensR = 110 * dpr;
      bw += ((shape === 2 ? 1 : 0) - bw) * 0.05;
      const wf = ((t * 0.8) % 2.8) - 1.4;
      for (let j = waves.length - 1; j >= 0; j--) if (t - waves[j]!.t > 2.5) waves.splice(j, 1);

      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, W, H);
      const glow = 0.1 + env * 0.1 + level * 0.14 + (shape === 2 ? 0.05 : 0);
      const gg = ctx.createRadialGradient(px0, py0, 0, px0, py0, R * 1.15);
      gg.addColorStop(0, `rgba(140,90,255,${glow})`);
      gg.addColorStop(0.5, `rgba(110,255,214,${glow * 0.3})`);
      gg.addColorStop(1, "rgba(110,255,214,0)");
      ctx.fillStyle = gg;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";

      for (let i = 0; i < n; i++) {
        const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
        const z1 = -x * sy_ + z * cy;
        const x1 = x * cy + z * sy_;
        const y2 = y * cp - z1 * sp;
        const z2 = y * sp + z1 * cp;
        const d = 2.8 / (2.8 + z2);
        let px = px0 + x1 * R * d, py = py0 + y2 * R * d;
        const dx = px - ptr.px, dy = py - ptr.py;
        const dist = Math.hypot(dx, dy) + 0.001;
        let prox = 0;
        if (dist < lensR) {
          prox = 1 - dist / lensR;
          const f = prox * prox * 38 * dpr;
          px += (dx / dist) * f; py += (dy / dist) * f;
        }
        for (const w of waves) {
          const age = t - w.t;
          const wx = px - w.x, wy = py - w.y;
          const wd = Math.hypot(wx, wy) + 0.001;
          const delta = Math.abs(wd - age * 600 * dpr);
          if (delta < 60 * dpr) {
            const f = (1 - delta / (60 * dpr)) * Math.exp(-age * 2.2) * 26 * dpr;
            px += (wx / wd) * f; py += (wy / wd) * f; prox += 0.4;
          }
        }
        sx[i] = px; sy[i] = py;
        const pulse = bw > 0.02 ? Math.exp(-(((x - wf) / 0.17) ** 2)) * bw : 0;
        const dn = clamp((d - 0.7) / 0.8);
        const h = clamp(0.5 + x * 0.5 + y * 0.42 + (sz[i]! - 0.5) * 0.3);
        let a = (0.28 + 0.72 * dn) * (0.55 + 0.45 * sz[i]!) + pulse * 0.9 + prox * 0.6;
        if (shape === 1) a *= 1 + level * 0.8;
        const s = (3.2 + sz[i]! * 5.5 + pulse * 5 + prox * 3) * unit * d;
        ctx.globalAlpha = Math.min(1, a);
        ctx.drawImage(sprites[st === "error" ? 16 : Math.round(h * 15)]!, px - s, py - s, s * 2, s * 2);
      }

      if (bw > 0.02) {
        ctx.lineWidth = dpr;
        links.forEach(([a, b], j) => {
          ctx.globalAlpha = 0.2 * bw;
          ctx.strokeStyle = "rgb(110,255,214)";
          ctx.beginPath(); ctx.moveTo(sx[a]!, sy[a]!); ctx.lineTo(sx[b]!, sy[b]!); ctx.stroke();
          const q = (t * 0.6 + j * 0.37) % 1;
          const s = 9 * unit;
          ctx.globalAlpha = bw;
          ctx.drawImage(sprites[2]!, sx[a]! + (sx[b]! - sx[a]!) * q - s, sy[a]! + (sy[b]! - sy[a]!) * q - s, s * 2, s * 2);
        });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      cv.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return (
    <div
      className={className}
      style={size ? { width: size, height: size } : undefined}
      role={onActivate ? "button" : "img"}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={onActivate ? `JARVIS core, ${state}. Activate to talk.` : `JARVIS core: ${state}`}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (onActivate && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onActivate();
        }
      }}
    >
      <canvas ref={cvRef} className="block h-full w-full" />
    </div>
  );
}

/** Drifting star dust that shifts with the pointer. */
export function Particles() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stars = Array.from({ length: 90 }, (_, i) => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8, v: i % 3 }));
    let mx = 0, my = 0, ex = 0, ey = 0, raf = 0;
    const fit = () => { cv.width = window.innerWidth; cv.height = window.innerHeight; };
    const mv = (e: PointerEvent) => { mx = e.clientX / window.innerWidth - 0.5; my = e.clientY / window.innerHeight - 0.5; };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("pointermove", mv);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      ex += (mx - ex) * 0.05; ey += (my - ey) * 0.05;
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const s of stars) {
        if (!rm) { s.y -= s.z * 0.00012; if (s.y < 0) s.y += 1; }
        const x = (((s.x - ex * s.z * 0.06) % 1) + 1) % 1 * cv.width;
        const y = (((s.y - ey * s.z * 0.06) % 1) + 1) % 1 * cv.height;
        ctx.fillStyle = `rgba(${s.v ? "110,255,214" : "150,100,255"},${0.15 + s.z * 0.45})`;
        ctx.beginPath(); ctx.arc(x, y, s.z * 1.4, 0, TAU); ctx.fill();
      }
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
      window.removeEventListener("pointermove", mv);
    };
  }, []);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 -z-10" aria-hidden />;
}
