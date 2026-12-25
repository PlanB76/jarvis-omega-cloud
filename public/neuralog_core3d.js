/**
 * NEURALOG JARVIS v11.0 — Living 3D Interactive Neural Core (Zero CDN, HiDPI 60fps)
 * Inspired by JARVIS / ULTRON / NEURALOG:
 * - Double-shell Fibonacci neural sphere (inner plasma core + outer synaptic cortex)
 * - Dynamic axon network with traveling light pulses
 * - 3 orthogonal gyroscopic orbital rings with telemetry ticks
 * - Real-time voice/audio reactivity via setAudioLevel(0..1)
 * - Smooth state transitions: 'idle' | 'listening' | 'osint' | 'thinking' | 'speaking'
 * - Touch/Mouse drag-to-orbit with physical inertia + tap / double-tap callbacks
 */
(function () {
  const PALETTES = {
    idle: {
      core: [255, 214, 130],
      primary: [240, 170, 70],
      secondary: [0, 215, 255],
      glow: [240, 160, 50],
      pulse: [255, 240, 195],
      speed: 0.45,
    },
    listening: {
      core: [185, 255, 255],
      primary: [0, 238, 255],
      secondary: [255, 210, 90],
      glow: [0, 220, 255],
      pulse: [255, 255, 255],
      speed: 0.95,
    },
    osint: {
      core: [255, 220, 120],
      primary: [255, 118, 24],
      secondary: [255, 58, 48],
      glow: [255, 92, 16],
      pulse: [255, 244, 170],
      speed: 1.9,
    },
    thinking: {
      core: [255, 220, 120],
      primary: [255, 118, 24],
      secondary: [255, 58, 48],
      glow: [255, 92, 16],
      pulse: [255, 244, 170],
      speed: 1.7,
    },
    speaking: {
      core: [255, 250, 235],
      primary: [255, 194, 72],
      secondary: [0, 230, 255],
      glow: [255, 196, 80],
      pulse: [255, 255, 255],
      speed: 1.15,
    },
  };

  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpRgb(c1, c2, t) {
    return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
  }
  function rgba(c, a) {
    return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  }

  function makeFibSphere(count, radius) {
    const pts = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = golden * i;
      pts.push({
        x: Math.cos(th) * r * radius,
        y: y * radius,
        z: Math.sin(th) * r * radius,
        phase: (i * 1.618) % (Math.PI * 2),
        size: 1.1 + ((i * 37) % 10) / 8,
      });
    }
    return pts;
  }

  window.NeuralogCore3D = function NeuralogCore3D(canvas, opts = {}) {
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const onTap = typeof opts.onTap === 'function' ? opts.onTap : null;
    const onDoubleTap = typeof opts.onDoubleTap === 'function' ? opts.onDoubleTap : null;

    let state = 'idle';
    let activePersona = 'neuralog';
    const PERSONA_THEMES = {
      neuralog: { core: [255, 214, 130], primary: [240, 170, 70], secondary: [0, 215, 255], glow: [240, 160, 50], pulse: [255, 240, 195] },
      jarvis:   { core: [255, 214, 130], primary: [240, 170, 70], secondary: [0, 215, 255], glow: [240, 160, 50], pulse: [255, 240, 195] },
      ultron:   { core: [255, 190, 150], primary: [255, 77, 26], secondary: [255, 36, 56], glow: [255, 58, 20], pulse: [255, 232, 210] },
      edith:    { core: [190, 255, 255], primary: [0, 229, 255], secondary: [72, 149, 255], glow: [0, 200, 255], pulse: [240, 255, 255] },
      friday:   { core: [196, 255, 226], primary: [53, 242, 160], secondary: [0, 210, 220], glow: [40, 220, 145], pulse: [240, 255, 246] },
      karen:    { core: [232, 214, 255], primary: [179, 136, 255], secondary: [0, 215, 255], glow: [148, 96, 255], pulse: [250, 244, 255] },
      jocasta:  { core: [255, 224, 236], primary: [255, 143, 184], secondary: [240, 170, 70], glow: [255, 108, 164], pulse: [255, 245, 250] },
    };
    let targetAudio = 0;
    let smoothAudio = 0;
    let rotY = 0.4;
    let rotX = 0.22;
    let velY = 0;
    let velX = 0;
    let dragging = false;
    let dragMoved = 0;
    let lastPX = 0;
    let lastPY = 0;
    let lastTapTs = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let lastDoubleFireTs = 0;

    function fireDoubleTap() {
      const now = performance.now();
      if (lastDoubleFireTs > 0 && (now - lastDoubleFireTs) < 480) return;
      lastDoubleFireTs = now;
      lastTapTs = 0;
      targetAudio = 1.0;
      velY += 0.08;
      if (onDoubleTap) onDoubleTap();
    }

    // Color state (lerped smoothly at 60fps)
    const curPal = {
      core: [...PALETTES.idle.core],
      primary: [...PALETTES.idle.primary],
      secondary: [...PALETTES.idle.secondary],
      glow: [...PALETTES.idle.glow],
      pulse: [...PALETTES.idle.pulse],
      speed: PALETTES.idle.speed,
    };

    // Double neural shell
    const outerNodes = makeFibSphere(92, 1.0);
    const innerNodes = makeFibSphere(48, 0.56);
    const allNodes = [
      ...outerNodes.map((n) => ({ ...n, shell: 1 })),
      ...innerNodes.map((n) => ({ ...n, shell: 0 })),
    ];

    // Precompute synaptic edges between nearby nodes
    const edges = [];
    for (let i = 0; i < outerNodes.length; i++) {
      let linked = 0;
      for (let j = i + 1; j < outerNodes.length; j++) {
        const dx = outerNodes[i].x - outerNodes[j].x;
        const dy = outerNodes[i].y - outerNodes[j].y;
        const dz = outerNodes[i].z - outerNodes[j].z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.24 && linked < 4) {
          edges.push({ a: i, b: j, seed: Math.random() });
          linked++;
        }
      }
    }
    // Cross-shell axons linking inner plasma core to cortex
    const offsetIn = outerNodes.length;
    for (let i = 0; i < innerNodes.length; i++) {
      const targetOut = (i * 2) % outerNodes.length;
      edges.push({ a: offsetIn + i, b: targetOut, seed: Math.random(), radial: true });
      const nextIn = (i + 3) % innerNodes.length;
      edges.push({ a: offsetIn + i, b: offsetIn + nextIn, seed: Math.random(), inner: true });
    }

    // Active synaptic impulses
    const impulses = Array.from({ length: 28 }, (_, idx) => ({
      edgeIdx: (idx * 7) % edges.length,
      t: Math.random(),
      speed: 0.45 + Math.random() * 0.85,
      dir: Math.random() > 0.5 ? 1 : -1,
    }));

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(120, Math.round(rect.width * dpr));
      const h = Math.max(120, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);

    // Interactive orbit + tap
    const getPos = (e) => (e.touches && e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : { x: e.clientX, y: e.clientY });
    const down = (e) => {
      dragging = true;
      dragMoved = 0;
      const p = getPos(e);
      lastPX = p.x;
      lastPY = p.y;
    };
    const move = (e) => {
      if (!dragging) return;
      const p = getPos(e);
      const dx = p.x - lastPX;
      const dy = p.y - lastPY;
      dragMoved += Math.hypot(dx, dy);
      velY = dx * 0.008;
      velX = dy * 0.008;
      rotY += velY;
      rotX = Math.max(-1.25, Math.min(1.25, rotX + velX));
      lastPX = p.x;
      lastPY = p.y;
    };
    const up = () => {
      if (dragging && dragMoved < 26) {
        const now = performance.now();
        if (lastTapTs > 0 && (now - lastTapTs) <= 520 && Math.hypot(lastPX - lastTapX, lastPY - lastTapY) < 78) {
          fireDoubleTap();
        } else {
          lastTapTs = now;
          lastTapX = lastPX;
          lastTapY = lastPY;
          if (onTap) onTap();
        }
      }
      dragging = false;
    };
    const cancel = () => { dragging = false; };
    const onDblClick = (e) => {
      e.preventDefault();
      fireDoubleTap();
    };
    let touchMoved = 0;
    let touchStartX = 0;
    let touchStartY = 0;
    let lastTouchTapTs = 0;
    let lastTouchTapX = 0;
    let lastTouchTapY = 0;
    const onTouchStart = (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      touchMoved = 0;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    };
    const onTouchMove = (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      touchMoved += Math.hypot(e.touches[0].clientX - touchStartX, e.touches[0].clientY - touchStartY);
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    };
    const onTouchEnd = (e) => {
      if (touchMoved >= 26) return;
      const now = performance.now();
      if (lastTouchTapTs > 0 && (now - lastTouchTapTs) <= 520 && Math.hypot(touchStartX - lastTouchTapX, touchStartY - lastTouchTapY) < 78) {
        if (e.cancelable) e.preventDefault();
        lastTouchTapTs = 0;
        fireDoubleTap();
      } else {
        lastTouchTapTs = now;
        lastTouchTapX = touchStartX;
        lastTouchTapY = touchStartY;
      }
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: false });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);

    function project(x, y, z, cx, cy, R) {
      const cy1 = Math.cos(rotY), sy1 = Math.sin(rotY);
      const cx1 = Math.cos(rotX), sx1 = Math.sin(rotX);
      const x1 = x * cy1 + z * sy1;
      const z1 = -x * sy1 + z * cy1;
      const y2 = y * cx1 - z1 * sx1;
      const z2 = y * sx1 + z1 * cx1;
      const fov = 3.2;
      const s = fov / (fov + z2);
      return { x: cx + x1 * R * s, y: cy + y2 * R * s, z: z2, s };
    }

    function drawRing(cx, cy, R, tiltX, tiltZ, spin, radiusScale, color, alpha, width, ticks) {
      ctx.save();
      ctx.strokeStyle = rgba(color, alpha);
      ctx.lineWidth = width;
      ctx.beginPath();
      const segs = 90;
      const cX = Math.cos(tiltX), sX = Math.sin(tiltX);
      const cZ = Math.cos(tiltZ), sZ = Math.sin(tiltZ);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2 + spin;
        let x = Math.cos(a) * radiusScale;
        let y = 0;
        let z = Math.sin(a) * radiusScale;
        // Tilt X
        const y1 = y * cX - z * sX;
        const z1 = y * sX + z * cX;
        // Tilt Z
        const x2 = x * cZ - y1 * sZ;
        const y2 = x * sZ + y1 * cZ;
        const p = project(x2, y2, z1, cx, cy, R);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      if (ticks > 0) {
        ctx.strokeStyle = rgba(curPal.pulse, alpha * 0.9);
        ctx.lineWidth = Math.max(1, width * 0.9);
        for (let k = 0; k < ticks; k++) {
          const a = (k / ticks) * Math.PI * 2 + spin;
          const r0 = radiusScale * 0.96;
          const r1 = radiusScale * (k % 3 === 0 ? 1.07 : 1.03);
          const pt = (rr) => {
            const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
            const y1 = -z * sX, z1 = z * cX;
            return project(x * cZ - y1 * sZ, x * sZ + y1 * cZ, z1, cx, cy, R);
          };
          const p0 = pt(r0), p1 = pt(r1);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    let lastTs = performance.now();
    let rafId = 0;
    let disposed = false;

    function frame(ts) {
      if (disposed) return;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const t = ts * 0.001;

      const baseTarget = PALETTES[state] || PALETTES.idle;
      const pTheme = PERSONA_THEMES[activePersona] || PERSONA_THEMES.neuralog;
      const target = state === 'idle'
        ? { ...baseTarget, ...pTheme }
        : state === 'speaking'
          ? { ...baseTarget, primary: pTheme.primary, glow: pTheme.glow, secondary: pTheme.secondary }
          : baseTarget;
      const k = 1 - Math.exp(-dt * 4.2);
      curPal.core = lerpRgb(curPal.core, target.core, k);
      curPal.primary = lerpRgb(curPal.primary, target.primary, k);
      curPal.secondary = lerpRgb(curPal.secondary, target.secondary, k);
      curPal.glow = lerpRgb(curPal.glow, target.glow, k);
      curPal.pulse = lerpRgb(curPal.pulse, target.pulse, k);
      curPal.speed = lerp(curPal.speed, target.speed, k);

      smoothAudio = lerp(smoothAudio, targetAudio, 1 - Math.exp(-dt * 12));
      targetAudio *= Math.exp(-dt * 3.5);

      if (!dragging) {
        rotY += dt * (0.28 * curPal.speed + smoothAudio * 0.45) + velY;
        rotX = Math.max(-1.1, Math.min(1.1, rotX + velX));
        velY *= 0.92;
        velX *= 0.92;
      }

      const w = canvas.width;
      const h = canvas.height;
      const cx = w * 0.5;
      const cy = h * 0.5;
      const baseR = Math.min(w, h) * 0.30;
      const breath = 1 + Math.sin(t * (1.8 + curPal.speed * 0.7)) * 0.025 + smoothAudio * 0.13;
      const R = baseR * breath;

      ctx.clearRect(0, 0, w, h);

      // Ambient holographic halo
      const haloR = baseR * (1.72 + smoothAudio * 0.36);
      const halo = ctx.createRadialGradient(cx, cy, baseR * 0.05, cx, cy, haloR);
      halo.addColorStop(0, rgba(curPal.core, 0.42 + smoothAudio * 0.25));
      halo.addColorStop(0.28, rgba(curPal.glow, 0.20 + smoothAudio * 0.16));
      halo.addColorStop(0.62, rgba(curPal.secondary, 0.06));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 3 gyroscopic orbital rings
      const dprScale = Math.max(1, Math.min(w, h) / 360);
      drawRing(cx, cy, baseR, 0.42 + Math.sin(t * 0.3) * 0.12, 0.28, t * 0.32 * curPal.speed, 1.32 + smoothAudio * 0.08, curPal.primary, 0.48, 1.3 * dprScale, 24);
      drawRing(cx, cy, baseR, -1.02 + Math.cos(t * 0.24) * 0.1, 0.55, -t * 0.45 * curPal.speed, 1.18 + smoothAudio * 0.06, curPal.secondary, 0.36, 1.1 * dprScale, 12);
      drawRing(cx, cy, baseR, 1.24, -0.35 + Math.sin(t * 0.19) * 0.15, t * 0.22 * curPal.speed, 1.44 + smoothAudio * 0.1, curPal.primary, 0.22, 0.9 * dprScale, 0);

      // Project neural nodes with subtle organic displacement
      const proj = allNodes.map((n) => {
        const wave = n.shell === 1
          ? 1 + Math.sin(t * (2.6 * curPal.speed) + n.phase) * (0.025 + smoothAudio * 0.09)
          : 1 + Math.cos(t * (3.4 * curPal.speed) + n.phase) * (0.04 + smoothAudio * 0.11);
        return { ...project(n.x * wave, n.y * wave, n.z * wave, cx, cy, R), n };
      });

      // Draw synaptic axons
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = proj[e.a], b = proj[e.b];
        const depth = Math.max(0.08, Math.min(1, 0.58 - (a.z + b.z) * 0.26));
        const col = e.radial ? curPal.secondary : e.inner ? curPal.core : curPal.primary;
        const alpha = (e.radial ? 0.14 : e.inner ? 0.24 : 0.20) * depth + smoothAudio * 0.12 * depth;
        ctx.strokeStyle = rgba(col, alpha);
        ctx.lineWidth = (e.inner ? 1.0 : 0.85) * dprScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      // Traveling synaptic impulses
      const impSpeedMult = curPal.speed + smoothAudio * 1.8;
      for (let i = 0; i < impulses.length; i++) {
        const im = impulses[i];
        im.t += dt * im.speed * impSpeedMult * im.dir;
        if (im.t > 1 || im.t < 0) {
          im.edgeIdx = (Math.random() * edges.length) | 0;
          im.t = im.dir > 0 ? 0 : 1;
        }
        const e = edges[im.edgeIdx];
        const a = proj[e.a], b = proj[e.b];
        const px = lerp(a.x, b.x, im.t);
        const py = lerp(a.y, b.y, im.t);
        const pr = (1.9 + smoothAudio * 2.1) * dprScale * ((a.s + b.s) * 0.5);
        ctx.fillStyle = rgba(curPal.pulse, 0.88);
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Inner molten plasma nucleus (JARVIS/ULTRON signature)
      const nucR = baseR * (0.23 + smoothAudio * 0.09 + Math.sin(t * 4.2) * 0.014);
      const nuc = ctx.createRadialGradient(cx, cy, nucR * 0.08, cx, cy, nucR * 2.2);
      nuc.addColorStop(0, rgba(curPal.pulse, 0.96));
      nuc.addColorStop(0.28, rgba(curPal.core, 0.84));
      nuc.addColorStop(0.62, rgba(curPal.primary, 0.34));
      nuc.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = nuc;
      ctx.beginPath();
      ctx.arc(cx, cy, nucR * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Sort & draw neural nodes front-to-back
      const sorted = [...proj].sort((a, b) => b.z - a.z);
      for (const p of sorted) {
        const depth = Math.max(0.18, Math.min(1, 0.65 - p.z * 0.35));
        const rad = p.n.size * p.s * (p.n.shell === 1 ? 1.4 : 1.7) * dprScale * (1 + smoothAudio * 0.28);
        const col = p.n.shell === 1
          ? (Math.sin(t * 2.4 + p.n.phase) > 0.55 ? curPal.pulse : curPal.primary)
          : curPal.core;
        ctx.fillStyle = rgba(col, 0.55 * depth + 0.35 * (p.n.shell === 0 ? 1 : 0));
        ctx.beginPath();
        ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);

    return {
      setState(nextState) {
        state = PALETTES[nextState] ? nextState : 'idle';
      },
      setPersona(key) {
        const raw = String(key || '').toLowerCase();
        const k = raw === 'jarvis' ? 'neuralog' : raw;
        if (PERSONA_THEMES[k]) {
          activePersona = k;
          targetAudio = Math.max(targetAudio, 0.85);
          velY += 0.06;
        }
      },
      getPersona() { return activePersona; },
      getState() { return state; },
      setAudioLevel(lvl) {
        const v = Number(lvl) || 0;
        if (v > targetAudio) targetAudio = Math.min(1, v);
      },
      pulseBurst() {
        targetAudio = 1.0;
        velY += 0.08;
      },
      destroy() {
        disposed = true;
        cancelAnimationFrame(rafId);
        if (ro) ro.disconnect();
        canvas.removeEventListener('pointerdown', down);
        canvas.removeEventListener('dblclick', onDblClick);
        canvas.removeEventListener('touchstart', onTouchStart);
        canvas.removeEventListener('touchmove', onTouchMove);
        canvas.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
      },
    };
  };
})();
