/**
 * NEURALOG v32.0 — Living 3D Electronic Female Face (Zero CDN, HiDPI 60fps)
 * - Parametric 3D anatomical female face mesh (34 x 30 = 1,020 vertices)
 * - Translucent Lambert/specular holographic surface + geodesic wireframe + neural nodes
 * - Expressive 3D almond eyes: multi-ring electronic irises, pupil dilation, organic blinking,
 *   double corneal catchlight, gaze tracking (mouse/touch/camera), expressive eyebrows
 * - Articulated 3D jaw & lips driven by real-time audio lip-sync (open, width, energy)
 * - Sonar listening arcs at temples reacting to microphone level
 * - Backward-compatible API: setState, setPersona, getPersona, getState, setAudioLevel,
 *   pulseBurst, destroy + new: setLipSync, setGazeTarget, setVisionActive
 */
(function () {
  const PALETTES = {
    idle: {
      core: [220, 244, 255],
      primary: [240, 178, 84],
      secondary: [0, 224, 255],
      glow: [0, 180, 255],
      pulse: [255, 245, 210],
      iris: [0, 232, 255],
      lip: [255, 196, 118],
      speed: 0.55,
      browLift: 0.0,
      browTilt: 0.0,
    },
    listening: {
      core: [215, 255, 255],
      primary: [0, 238, 255],
      secondary: [53, 242, 160],
      glow: [0, 220, 255],
      pulse: [255, 255, 255],
      iris: [0, 255, 238],
      lip: [110, 240, 255],
      speed: 1.0,
      browLift: 0.032,
      browTilt: -0.02,
    },
    osint: {
      core: [255, 228, 170],
      primary: [255, 122, 32],
      secondary: [255, 62, 54],
      glow: [255, 96, 20],
      pulse: [255, 248, 205],
      iris: [255, 134, 38],
      lip: [255, 148, 72],
      speed: 1.6,
      browLift: -0.018,
      browTilt: 0.045,
    },
    thinking: {
      core: [255, 232, 180],
      primary: [255, 148, 48],
      secondary: [0, 218, 255],
      glow: [255, 130, 32],
      pulse: [255, 248, 210],
      iris: [255, 188, 66],
      lip: [255, 192, 110],
      speed: 1.35,
      browLift: -0.012,
      browTilt: 0.032,
    },
    speaking: {
      core: [255, 252, 242],
      primary: [255, 198, 92],
      secondary: [0, 235, 255],
      glow: [255, 196, 86],
      pulse: [255, 255, 255],
      iris: [96, 242, 255],
      lip: [255, 216, 138],
      speed: 1.2,
      browLift: 0.014,
      browTilt: -0.01,
    },
  };

  const PERSONA_THEMES = {
    neuralog: { primary: [240, 178, 84], secondary: [0, 224, 255], glow: [0, 180, 255], iris: [0, 232, 255] },
    jarvis:   { primary: [240, 178, 84], secondary: [0, 224, 255], glow: [0, 180, 255], iris: [0, 232, 255] },
    ultron:   { primary: [255, 80, 28],  secondary: [255, 36, 56], glow: [255, 58, 20], iris: [255, 76, 42] },
    edith:    { primary: [0, 229, 255],  secondary: [72, 149, 255], glow: [0, 200, 255], iris: [72, 240, 255] },
    friday:   { primary: [53, 242, 160], secondary: [0, 210, 220], glow: [40, 220, 145], iris: [64, 255, 188] },
    karen:    { primary: [179, 136, 255], secondary: [0, 215, 255], glow: [148, 96, 255], iris: [198, 152, 255] },
    jocasta:  { primary: [255, 143, 184], secondary: [240, 170, 70], glow: [255, 108, 164], iris: [255, 160, 202] },
  };

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerpRgb(c1, c2, t) {
    return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
  }
  function rgba(c, a) {
    return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  }
  function gauss(d2, sigma2) { return Math.exp(-d2 / sigma2); }

  const ROWS = 34;
  const COLS = 30;

  function buildRestFaceGrid() {
    const grid = [];
    for (let r = 0; r < ROWS; r++) {
      const v = -1 + (r / (ROWS - 1)) * 2;
      const row = [];
      for (let c = 0; c < COLS; c++) {
        const u = -1 + (c / (COLS - 1)) * 2;
        const au = Math.abs(u);

        let width;
        if (v < -0.22) {
          const t = (v + 0.22) / 0.78;
          const tAbs = Math.min(1, Math.abs(t));
          width = 0.735 * Math.pow(Math.max(0.06, 1 - Math.pow(tAbs, 2.35)), 0.42);
        } else if (v < 0.60) {
          const t = (v + 0.22) / 0.82;
          width = 0.735 * (1 - 0.565 * Math.pow(t, 1.52));
        } else {
          const t = (v - 0.60) / 0.40;
          width = lerp(0.32, 0.305 + 0.16 * t * t, t);
        }

        const x = u * width;
        const y = v * 0.92;

        const angle = u * Math.PI * 0.50;
        let z;
        if (v < 0.64) {
          const vRad = v < -0.15 ? (v + 0.15) / 0.88 : (v + 0.15) / 0.92;
          const dome = Math.sqrt(Math.max(0.02, 1 - Math.min(0.98, vRad * vRad * 0.92)));
          z = Math.cos(angle) * dome * 0.62;
          if (v > 0.42) z *= lerp(1.0, 0.78, (v - 0.42) / 0.22);
        } else {
          const t = (v - 0.64) / 0.36;
          z = Math.cos(angle * 0.86) * 0.34 - 0.10 * t;
        }

        const browRidge = gauss((v + 0.25) * (v + 0.25), 0.008) * gauss((au - 0.36) * (au - 0.36), 0.065) * 0.055;
        z += browRidge;

        const cheek = gauss((au - 0.48) * (au - 0.48) + (v - 0.07) * (v - 0.07) * 1.3, 0.048) * 0.115;
        z += cheek;

        const hollow = gauss((au - 0.58) * (au - 0.58) + (v - 0.26) * (v - 0.26) * 1.4, 0.032) * 0.045;
        z -= hollow;

        const dEyeL = (u + 0.37) * (u + 0.37) * 1.2 + (v + 0.11) * (v + 0.11) * 4.0;
        const dEyeR = (u - 0.37) * (u - 0.37) * 1.2 + (v + 0.11) * (v + 0.11) * 4.0;
        z -= (gauss(dEyeL, 0.026) + gauss(dEyeR, 0.026)) * 0.105;

        if (v > -0.20 && v < 0.24) {
          const tN = (v + 0.20) / 0.40;
          const ridgeEnv = Math.sin(clamp(tN, 0, 1) * Math.PI * 0.92);
          const ridgeW = lerp(0.016, 0.011, Math.min(1, tN));
          z += gauss(u * u, ridgeW) * (0.04 + 0.175 * ridgeEnv);
          z += gauss(u * u * 1.8 + (v - 0.145) * (v - 0.145) * 4.5, 0.011) * 0.088;
          const wing = gauss((au - 0.13) * (au - 0.13) + (v - 0.17) * (v - 0.17) * 3.8, 0.008) * 0.038;
          z += wing;
        }

        z -= gauss(u * u * 3.2 + (v - 0.245) * (v - 0.245) * 7.5, 0.004) * 0.022;

        const lipUpper = gauss((v - 0.305) * (v - 0.305) * 16 + u * u * 1.1, 0.013) * (1 - 0.22 * gauss(u * u, 0.004)) * 0.068;
        const lipLower = gauss((v - 0.355) * (v - 0.355) * 15 + u * u * 1.2, 0.015) * 0.074;
        const lipCrease = gauss((v - 0.330) * (v - 0.330) * 65 + u * u * 1.1, 0.009) * 0.036;
        z += lipUpper + lipLower - lipCrease;

        z -= gauss(u * u * 1.6 + (v - 0.445) * (v - 0.445) * 11, 0.012) * 0.032;
        z += gauss(u * u * 2.0 + (v - 0.545) * (v - 0.545) * 5.0, 0.022) * 0.056;

        const jawMask = (v > 0.22 && v < 0.60) ? 1 : 0;
        const jawWeight = jawMask * clamp((v - 0.22) / 0.38, 0, 1) * Math.max(0, 1 - au * 0.55);

        row.push({ x, y, z, u, v, jawWeight });
      }
      grid.push(row);
    }
    return grid;
  }

  window.NeuralogCore3D = function NeuralogCore3D(canvas, opts = {}) {
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const onTap = typeof opts.onTap === 'function' ? opts.onTap : null;
    const onDoubleTap = typeof opts.onDoubleTap === 'function' ? opts.onDoubleTap : null;

    let state = 'idle';
    let activePersona = 'neuralog';

    let targetAudio = 0;
    let smoothAudio = 0;
    let targetLipOpen = 0;
    let targetLipWidth = 0;
    let targetLipEnergy = 0;
    let smoothLipOpen = 0;
    let smoothLipWidth = 0;
    let smoothLipEnergy = 0;

    let pointerGazeX = 0;
    let pointerGazeY = 0;
    let externalGazeX = 0;
    let externalGazeY = 0;
    let externalGazeTs = 0;
    let pointerMoveTs = 0;
    let gazeX = 0;
    let gazeY = 0;
    let visionActive = false;

    let rotY = 0;
    let rotX = 0.03;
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

    let blinkAmt = 0;
    let blinkPhase = 0;
    let nextBlinkAt = performance.now() + 2600;
    let saccadeX = 0;
    let saccadeY = 0;
    let nextSaccadeAt = performance.now() + 1800;

    const restGrid = buildRestFaceGrid();

    const particles = Array.from({ length: 42 }, (_, i) => ({
      a: (i / 42) * Math.PI * 2 + Math.random() * 0.4,
      rad: 0.92 + Math.random() * 0.56,
      y: -0.95 + Math.random() * 1.9,
      speed: 0.14 + Math.random() * 0.28,
      size: 0.9 + Math.random() * 1.7,
      phase: Math.random() * Math.PI * 2,
    }));

    const curPal = {
      core: [...PALETTES.idle.core],
      primary: [...PALETTES.idle.primary],
      secondary: [...PALETTES.idle.secondary],
      glow: [...PALETTES.idle.glow],
      pulse: [...PALETTES.idle.pulse],
      iris: [...PALETTES.idle.iris],
      lip: [...PALETTES.idle.lip],
      speed: PALETTES.idle.speed,
      browLift: 0,
      browTilt: 0,
    };

    function triggerBlink(quick = false) {
      if (blinkPhase === 0) blinkPhase = 1;
      if (quick) nextBlinkAt = performance.now() + 2800 + Math.random() * 2400;
    }

    function fireDoubleTap() {
      const now = performance.now();
      if (lastDoubleFireTs > 0 && (now - lastDoubleFireTs) < 480) return;
      lastDoubleFireTs = now;
      lastTapTs = 0;
      targetAudio = 1.0;
      triggerBlink(true);
      if (onDoubleTap) onDoubleTap();
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(140, Math.round(rect.width * dpr));
      const h = Math.max(140, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);

    const getPos = (e) => (e.touches && e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : { x: e.clientX, y: e.clientY });
    const down = (e) => {
      dragging = true;
      dragMoved = 0;
      const p = getPos(e);
      lastPX = p.x;
      lastPY = p.y;
    };
    const move = (e) => {
      const p = getPos(e);
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.44;
        pointerGazeX = clamp((p.x - cx) / (window.innerWidth * 0.42), -1, 1);
        pointerGazeY = clamp((p.y - cy) / (window.innerHeight * 0.42), -1, 1);
        pointerMoveTs = performance.now();
      }
      if (!dragging) return;
      const dx = p.x - lastPX;
      const dy = p.y - lastPY;
      dragMoved += Math.hypot(dx, dy);
      velY = dx * 0.0065;
      velX = dy * 0.005;
      rotY = clamp(rotY + velY, -0.78, 0.78);
      rotX = clamp(rotX + velX, -0.38, 0.38);
      lastPX = p.x;
      lastPY = p.y;
    };
    const up = () => {
      if (dragging && dragMoved < 26) {
        const now = performance.now();
        if (lastTapTs > 0 && (now - lastTapTs) <= 520 && Math.hypot(lastPX - lastTapX, lastPY - lastTapY) < 84) {
          fireDoubleTap();
        } else {
          lastTapTs = now;
          lastTapX = lastPX;
          lastTapY = lastPY;
          triggerBlink(true);
          if (onTap) onTap();
        }
      }
      dragging = false;
    };
    const cancel = () => { dragging = false; };
    const onDblClick = (e) => { e.preventDefault(); fireDoubleTap(); };

    let touchMoved = 0, touchStartX = 0, touchStartY = 0, lastTouchTapTs = 0, lastTouchTapX = 0, lastTouchTapY = 0;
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
      if (lastTouchTapTs > 0 && (now - lastTouchTapTs) <= 520 && Math.hypot(touchStartX - lastTouchTapX, touchStartY - lastTouchTapY) < 84) {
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
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);

    function project(x, y, z, cx, cy, R, curRotY, curRotX) {
      const cy1 = Math.cos(curRotY), sy1 = Math.sin(curRotY);
      const cx1 = Math.cos(curRotX), sx1 = Math.sin(curRotX);
      const x1 = x * cy1 + z * sy1;
      const z1 = -x * sy1 + z * cy1;
      const y2 = y * cx1 - z1 * sx1;
      const z2 = y * sx1 + z1 * cx1;
      const fov = 3.05;
      const s = fov / (fov - z2);
      return { x: cx + x1 * R * s, y: cy + y2 * R * s, z: z2, s, rx: x1, ry: y2 };
    }

    function drawHoloRing(cx, cy, R, tiltX, tiltZ, spin, radScale, color, alpha, width, curRotY, curRotX, ticks) {
      ctx.save();
      ctx.strokeStyle = rgba(color, alpha);
      ctx.lineWidth = width;
      ctx.beginPath();
      const segs = 72;
      const cX = Math.cos(tiltX), sX = Math.sin(tiltX);
      const cZ = Math.cos(tiltZ), sZ = Math.sin(tiltZ);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2 + spin;
        const x = Math.cos(a) * radScale;
        const z = Math.sin(a) * radScale - 0.16;
        const y1 = -z * sX;
        const z1 = z * cX;
        const x2 = x * cZ - y1 * sZ;
        const y2 = x * sZ + y1 * cZ;
        const p = project(x2, y2, z1, cx, cy, R, curRotY * 0.45, curRotX * 0.45);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      if (ticks) {
        ctx.strokeStyle = rgba(color, alpha * 0.72);
        ctx.lineWidth = width * 0.9;
        for (let i = 0; i < ticks; i++) {
          const a = (i / ticks) * Math.PI * 2 + spin;
          const x = Math.cos(a), z = Math.sin(a);
          const p0 = project(x * radScale * cZ, x * radScale * sZ - z * sX * radScale, z * cX * radScale - 0.16, cx, cy, R, curRotY * 0.45, curRotX * 0.45);
          const rOut = radScale + (i % 4 === 0 ? 0.055 : 0.025);
          const p1 = project(x * rOut * cZ, x * rOut * sZ - z * sX * rOut, z * cX * rOut - 0.16, cx, cy, R, curRotY * 0.45, curRotX * 0.45);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawTempleSonar(cx, cy, R, curRotY, curRotX, t, dprScale) {
      const listenBoost = state === 'listening' ? 1.0 : (0.18 + smoothAudio * 0.55);
      const col = state === 'listening' ? curPal.iris : curPal.secondary;
      for (const side of [-1, 1]) {
        const anchor = project(side * 0.74, -0.02, -0.05, cx, cy, R, curRotY, curRotX);
        for (let k = 0; k < 3; k++) {
          const wave = (t * 1.45 + k * 0.34) % 1;
          const rad = R * (0.09 + wave * (0.18 + smoothAudio * 0.18));
          const alpha = (1 - wave) * (0.14 + smoothAudio * 0.45) * listenBoost;
          if (alpha < 0.02) continue;
          ctx.save();
          ctx.strokeStyle = rgba(col, alpha);
          ctx.lineWidth = (1.6 - k * 0.3) * dprScale;
          ctx.beginPath();
          const startA = side < 0 ? Math.PI * 0.68 : -Math.PI * 0.32;
          const endA = side < 0 ? Math.PI * 1.32 : Math.PI * 0.32;
          ctx.arc(anchor.x, anchor.y, rad, startA, endA);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    function drawEye(side, cx, cy, R, curRotY, curRotX, t, dprScale) {
      const ex = side * 0.255;
      const ey = -0.105;
      const ez = 0.468;
      const c = project(ex, ey, ez, cx, cy, R, curRotY, curRotX);
      const eyeW = R * 0.155 * c.s;
      const openFactor = clamp(1 - blinkAmt, 0.06, 1.0);
      const stateWide = state === 'listening' ? 1.12 : (state === 'osint' || state === 'thinking' ? 0.92 : 1.0);
      const eyeH = R * 0.070 * c.s * openFactor * stateWide;

      const buildLidPath = () => {
        ctx.beginPath();
        const innerX = c.x - side * eyeW * 0.96;
        const innerY = c.y + eyeH * 0.16;
        const outerX = c.x + side * eyeW * 1.04;
        const outerY = c.y - eyeH * 0.10;
        ctx.moveTo(innerX, innerY);
        ctx.bezierCurveTo(
          c.x - side * eyeW * 0.38, c.y - eyeH * 1.48,
          c.x + side * eyeW * 0.42, c.y - eyeH * 1.52,
          outerX, outerY
        );
        ctx.bezierCurveTo(
          c.x + side * eyeW * 0.42, c.y + eyeH * 1.15,
          c.x - side * eyeW * 0.35, c.y + eyeH * 1.20,
          innerX, innerY
        );
        ctx.closePath();
      };

      const halo = ctx.createRadialGradient(c.x, c.y, eyeW * 0.1, c.x, c.y, eyeW * 1.55);
      const irisCol = visionActive ? [53, 242, 160] : curPal.iris;
      halo.addColorStop(0, rgba(irisCol, 0.24 * openFactor));
      halo.addColorStop(1, rgba(irisCol, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(c.x, c.y, eyeW * 1.55, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      buildLidPath();
      const sclera = ctx.createRadialGradient(c.x, c.y, eyeW * 0.06, c.x, c.y, eyeW * 1.1);
      sclera.addColorStop(0, rgba([220, 248, 255], 0.28));
      sclera.addColorStop(1, rgba([12, 34, 58], 0.72));
      ctx.fillStyle = sclera;
      ctx.fill();
      ctx.clip();

      if (openFactor > 0.14) {
        const ix = c.x + gazeX * eyeW * 0.34;
        const iy = c.y + gazeY * R * 0.032 * c.s;
        const ir = R * 0.056 * c.s;

        const ig = ctx.createRadialGradient(ix, iy, ir * 0.15, ix, iy, ir * 1.22);
        ig.addColorStop(0, rgba([255, 255, 255], 0.92));
        ig.addColorStop(0.28, rgba(irisCol, 0.95));
        ig.addColorStop(0.72, rgba(curPal.primary, 0.55));
        ig.addColorStop(1, rgba(irisCol, 0));
        ctx.fillStyle = ig;
        ctx.beginPath();
        ctx.arc(ix, iy, ir * 1.22, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = rgba(irisCol, 0.95);
        ctx.lineWidth = 1.45 * dprScale;
        ctx.beginPath();
        ctx.arc(ix, iy, ir * 0.96, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = rgba([255, 255, 255], 0.65);
        ctx.lineWidth = 0.85 * dprScale;
        ctx.beginPath();
        ctx.arc(ix, iy, ir * 0.66, 0, Math.PI * 2);
        ctx.stroke();

        const spin = t * (visionActive ? 1.8 : 0.45) * side;
        const ticks = visionActive ? 16 : 12;
        for (let k = 0; k < ticks; k++) {
          const a = spin + (k / ticks) * Math.PI * 2;
          const r0 = ir * (k % 3 === 0 ? 0.36 : 0.52);
          const r1 = ir * 0.94;
          ctx.beginPath();
          ctx.moveTo(ix + Math.cos(a) * r0, iy + Math.sin(a) * r0);
          ctx.lineTo(ix + Math.cos(a) * r1, iy + Math.sin(a) * r1);
          ctx.strokeStyle = rgba(irisCol, k % 3 === 0 ? 0.85 : 0.42);
          ctx.lineWidth = (k % 3 === 0 ? 1.2 : 0.7) * dprScale;
          ctx.stroke();
        }

        const pupilScale = 0.30 + (state === 'listening' ? 0.10 : 0) + (visionActive ? 0.06 : 0) + smoothAudio * 0.06;
        ctx.fillStyle = 'rgba(2, 6, 14, 0.94)';
        ctx.beginPath();
        ctx.arc(ix, iy, ir * pupilScale, 0, Math.PI * 2);
        ctx.fill();

        if (visionActive) {
          ctx.strokeStyle = rgba([53, 242, 160], 0.95);
          ctx.lineWidth = 1.6 * dprScale;
          ctx.beginPath();
          ctx.arc(ix, iy, ir * 1.12, t * 2.4, t * 2.4 + Math.PI * 0.75);
          ctx.stroke();
        }

        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.beginPath();
        ctx.arc(ix - ir * 0.30, iy - ir * 0.32, Math.max(1.2, ir * 0.19), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(220, 250, 255, 0.78)';
        ctx.beginPath();
        ctx.arc(ix + ir * 0.28, iy + ir * 0.24, Math.max(0.7, ir * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.save();
      buildLidPath();
      ctx.strokeStyle = rgba(curPal.core, 0.88);
      ctx.lineWidth = 1.75 * dprScale;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(c.x - side * eyeW * 0.98, c.y + eyeH * 0.14);
      ctx.bezierCurveTo(
        c.x - side * eyeW * 0.38, c.y - eyeH * 1.50,
        c.x + side * eyeW * 0.42, c.y - eyeH * 1.56,
        c.x + side * eyeW * 1.09, c.y - eyeH * 0.16
      );
      ctx.strokeStyle = rgba(irisCol, 0.95);
      ctx.lineWidth = 2.15 * dprScale;
      ctx.stroke();
      ctx.restore();

      const bLift = curPal.browLift + (state === 'speaking' ? smoothLipEnergy * 0.015 : 0);
      const bTilt = curPal.browTilt;
      const b0 = project(side * 0.135, -0.228 - bLift - bTilt * 0.5, 0.515, cx, cy, R, curRotY, curRotX);
      const b1 = project(side * 0.285, -0.265 - bLift, 0.495, cx, cy, R, curRotY, curRotX);
      const b2 = project(side * 0.435, -0.220 - bLift + bTilt * 0.6, 0.410, cx, cy, R, curRotY, curRotX);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(b0.x, b0.y);
      ctx.quadraticCurveTo(b1.x, b1.y, b2.x, b2.y);
      ctx.strokeStyle = rgba(curPal.primary, 0.88);
      ctx.lineWidth = 2.5 * dprScale;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = rgba(curPal.core, 0.72);
      ctx.lineWidth = 1.0 * dprScale;
      ctx.stroke();
      ctx.restore();
    }

    function drawMouthAndLips(cx, cy, R, curRotY, curRotX, t, dprScale) {
      const open = smoothLipOpen;
      const widthMod = 1 + smoothLipWidth * 0.14;
      const halfW = 0.225 * widthMod;
      const my = 0.304;
      const mz = 0.532;
      const drop = open * 0.118;
      const innerDrop = open * 0.022;
      const smile = (state === 'idle' ? 0.018 : (state === 'speaking' ? 0.012 + smoothLipEnergy * 0.010 : 0.008));

      const cornerL = project(-halfW, my + 0.012 - smile, mz - 0.105, cx, cy, R, curRotY, curRotX);
      const cornerR = project(halfW, my + 0.012 - smile, mz - 0.105, cx, cy, R, curRotY, curRotX);
      const cupL = project(-halfW * 0.26, my - 0.036 - innerDrop, mz + 0.028, cx, cy, R, curRotY, curRotX);
      const cupC = project(0, my - 0.020 - innerDrop, mz + 0.032, cx, cy, R, curRotY, curRotX);
      const cupR = project(halfW * 0.26, my - 0.036 - innerDrop, mz + 0.028, cx, cy, R, curRotY, curRotX);
      const upperIn = project(0, my + 0.002 - innerDrop * 0.9, mz + 0.018, cx, cy, R, curRotY, curRotX);
      const lowerIn = project(0, my + 0.014 + drop * 0.92, mz + 0.012, cx, cy, R, curRotY, curRotX);
      const lowerOut = project(0, my + 0.062 + drop * 1.02, mz + 0.016, cx, cy, R, curRotY, curRotX);

      if (open > 0.04 || smoothLipEnergy > 0.06) {
        const mc = project(0, my + drop * 0.45, mz, cx, cy, R, curRotY, curRotX);
        const gr = R * (0.14 + open * 0.16) * mc.s;
        const glow = ctx.createRadialGradient(mc.x, mc.y, gr * 0.08, mc.x, mc.y, gr);
        glow.addColorStop(0, rgba(curPal.core, 0.42 * clamp(open + 0.15, 0, 1)));
        glow.addColorStop(0.5, rgba(curPal.lip, 0.22 * clamp(open + 0.15, 0, 1)));
        glow.addColorStop(1, rgba(curPal.lip, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(mc.x, mc.y, gr, 0, Math.PI * 2);
        ctx.fill();
      }

      if (open > 0.03) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cornerL.x, cornerL.y);
        ctx.quadraticCurveTo(upperIn.x, upperIn.y, cornerR.x, cornerR.y);
        ctx.quadraticCurveTo(lowerIn.x, lowerIn.y, cornerL.x, cornerL.y);
        ctx.closePath();
        const cav = ctx.createLinearGradient(upperIn.x, upperIn.y, lowerIn.x, lowerIn.y);
        cav.addColorStop(0, rgba(curPal.lip, 0.42 * open));
        cav.addColorStop(0.48, rgba([255, 250, 240], 0.72 * open));
        cav.addColorStop(1, rgba(curPal.secondary, 0.36 * open));
        ctx.fillStyle = cav;
        ctx.fill();

        if (open > 0.14) {
          ctx.strokeStyle = rgba([255, 255, 255], 0.86 * clamp(open, 0, 1));
          ctx.lineWidth = 1.2 * dprScale;
          ctx.beginPath();
          const midY = (upperIn.y + lowerIn.y) * 0.5;
          const spanX = (cornerR.x - cornerL.x) * 0.68;
          const startX = (cornerL.x + cornerR.x) * 0.5 - spanX * 0.5;
          for (let i = 0; i <= 14; i++) {
            const frac = i / 14;
            const env = Math.sin(frac * Math.PI);
            const wx = startX + frac * spanX;
            const wy = midY + Math.sin(t * 26 + i * 1.4) * env * (lowerIn.y - upperIn.y) * 0.34;
            if (i === 0) ctx.moveTo(wx, wy);
            else ctx.lineTo(wx, wy);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cornerL.x, cornerL.y);
      ctx.quadraticCurveTo((cornerL.x + cupL.x) * 0.5, (cornerL.y + cupL.y) * 0.5 - 2 * dprScale, cupL.x, cupL.y);
      ctx.quadraticCurveTo(cupC.x, cupC.y + 1.5 * dprScale, cupR.x, cupR.y);
      ctx.quadraticCurveTo((cornerR.x + cupR.x) * 0.5, (cornerR.y + cupR.y) * 0.5 - 2 * dprScale, cornerR.x, cornerR.y);
      ctx.quadraticCurveTo(upperIn.x, upperIn.y, cornerL.x, cornerL.y);
      ctx.closePath();
      ctx.fillStyle = rgba(curPal.lip, 0.30 + smoothLipEnergy * 0.28);
      ctx.fill();
      ctx.strokeStyle = rgba(curPal.lip, 0.90);
      ctx.lineWidth = 1.65 * dprScale;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cornerL.x, cornerL.y);
      ctx.quadraticCurveTo(lowerIn.x, lowerIn.y, cornerR.x, cornerR.y);
      ctx.quadraticCurveTo(lowerOut.x, lowerOut.y + 2 * dprScale, cornerL.x, cornerL.y);
      ctx.closePath();
      ctx.fillStyle = rgba(curPal.lip, 0.26 + smoothLipEnergy * 0.24);
      ctx.fill();
      ctx.strokeStyle = rgba(curPal.core, 0.86);
      ctx.lineWidth = 1.5 * dprScale;
      ctx.stroke();

      ctx.beginPath();
      const hlW = (cornerR.x - cornerL.x) * 0.22;
      const hlX = (lowerIn.x + lowerOut.x) * 0.5;
      const hlY = lerp(lowerIn.y, lowerOut.y, 0.42);
      ctx.moveTo(hlX - hlW, hlY);
      ctx.quadraticCurveTo(hlX, hlY + 2 * dprScale, hlX + hlW, hlY);
      ctx.strokeStyle = rgba([255, 255, 255], 0.55 + smoothLipEnergy * 0.28);
      ctx.lineWidth = 1.4 * dprScale;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    let rafId = 0;
    let lastTs = performance.now();
    let t = 0;
    let disposed = false;

    function frame(now) {
      if (disposed) return;
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const basePal = PALETTES[state] || PALETTES.idle;
      const pTheme = PERSONA_THEMES[activePersona] || PERSONA_THEMES.neuralog;
      const targetPal = (state === 'idle' || state === 'speaking')
        ? { ...basePal, primary: pTheme.primary, secondary: pTheme.secondary, glow: pTheme.glow, iris: pTheme.iris }
        : basePal;
      const k = 1 - Math.exp(-dt * 4.5);
      curPal.core = lerpRgb(curPal.core, targetPal.core, k);
      curPal.primary = lerpRgb(curPal.primary, targetPal.primary, k);
      curPal.secondary = lerpRgb(curPal.secondary, targetPal.secondary, k);
      curPal.glow = lerpRgb(curPal.glow, targetPal.glow, k);
      curPal.pulse = lerpRgb(curPal.pulse, targetPal.pulse, k);
      curPal.iris = lerpRgb(curPal.iris, targetPal.iris, k);
      curPal.lip = lerpRgb(curPal.lip, targetPal.lip, k);
      curPal.speed = lerp(curPal.speed, targetPal.speed, k);
      curPal.browLift = lerp(curPal.browLift, targetPal.browLift, k);
      curPal.browTilt = lerp(curPal.browTilt, targetPal.browTilt, k);

      t += dt * curPal.speed;

      smoothAudio = lerp(smoothAudio, targetAudio, targetAudio > smoothAudio ? 0.34 : 0.14);
      targetAudio *= Math.pow(0.08, dt);

      smoothLipOpen = lerp(smoothLipOpen, targetLipOpen, targetLipOpen > smoothLipOpen ? 0.45 : 0.22);
      smoothLipWidth = lerp(smoothLipWidth, targetLipWidth, 0.25);
      smoothLipEnergy = lerp(smoothLipEnergy, targetLipEnergy, targetLipEnergy > smoothLipEnergy ? 0.40 : 0.18);
      targetLipOpen *= Math.pow(0.04, dt);
      targetLipEnergy *= Math.pow(0.05, dt);

      if (blinkPhase === 0 && now >= nextBlinkAt) {
        blinkPhase = 1;
      } else if (blinkPhase === 1) {
        blinkAmt += dt * 11.5;
        if (blinkAmt >= 1) { blinkAmt = 1; blinkPhase = 2; }
      } else if (blinkPhase === 2) {
        blinkAmt -= dt * 7.5;
        if (blinkAmt <= 0) {
          blinkAmt = 0;
          blinkPhase = 0;
          nextBlinkAt = now + (state === 'listening' ? 3200 : 2800) + Math.random() * 2800;
        }
      }

      let desiredGX = 0, desiredGY = 0;
      if (externalGazeTs > 0 && (now - externalGazeTs) < 1500) {
        desiredGX = externalGazeX;
        desiredGY = externalGazeY;
      } else if (pointerMoveTs > 0 && (now - pointerMoveTs) < 3500) {
        desiredGX = pointerGazeX;
        desiredGY = pointerGazeY;
      } else {
        if (now >= nextSaccadeAt) {
          saccadeX = (Math.random() - 0.5) * 0.28;
          saccadeY = (Math.random() - 0.5) * 0.16;
          nextSaccadeAt = now + 1800 + Math.random() * 2400;
        }
        desiredGX = saccadeX;
        desiredGY = saccadeY;
      }
      gazeX = lerp(gazeX, desiredGX, 1 - Math.exp(-dt * 7.0));
      gazeY = lerp(gazeY, desiredGY, 1 - Math.exp(-dt * 7.0));

      if (!dragging) {
        rotY = lerp(rotY, 0, 1 - Math.exp(-dt * 1.4));
        rotX = lerp(rotX, 0.02, 1 - Math.exp(-dt * 1.4));
      }
      const breatheY = Math.sin(t * 1.25) * 0.018;
      const headNod = state === 'speaking' ? Math.sin(t * 4.2) * 0.022 * (0.4 + smoothLipEnergy) : 0;
      const curRotY = clamp(rotY + gazeX * 0.20 + Math.sin(t * 0.62) * 0.055, -0.82, 0.82);
      const curRotX = clamp(rotX + gazeY * 0.11 + breatheY + headNod, -0.40, 0.40);

      const W = canvas.width, H = canvas.height;
      const cx = W * 0.5, cy = H * 0.49;
      const R = Math.min(W, H) * 0.415;
      const dprScale = Math.min(window.devicePixelRatio || 1, 2);

      ctx.clearRect(0, 0, W, H);

      const haloR = R * (1.35 + smoothAudio * 0.12);
      const bgGlow = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, haloR);
      bgGlow.addColorStop(0, rgba(curPal.glow, 0.22 + smoothAudio * 0.16));
      bgGlow.addColorStop(0.45, rgba(curPal.primary, 0.07));
      bgGlow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = bgGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      drawHoloRing(cx, cy, R, 0.48, 0.24, t * 0.28, 1.06, curPal.secondary, 0.20, 1.0 * dprScale, curRotY, curRotX, 36);
      drawHoloRing(cx, cy, R, -0.58, -0.22, -t * 0.21, 1.18, curPal.primary, 0.14, 0.85 * dprScale, curRotY, curRotX, 0);

      const proj = new Array(ROWS);
      const world = new Array(ROWS);
      const jawDropMax = smoothLipOpen * 0.128;
      for (let r = 0; r < ROWS; r++) {
        const pRow = new Array(COLS);
        const wRow = new Array(COLS);
        for (let c = 0; c < COLS; c++) {
          const vtx = restGrid[r][c];
          const jw = vtx.jawWeight;
          const dy = jw * jawDropMax + breatheY * 0.18;
          const dz = -jw * jawDropMax * 0.28;
          const wx = vtx.x;
          const wy = vtx.y + dy;
          const wz = vtx.z + dz;
          wRow[c] = { x: wx, y: wy, z: wz };
          pRow[c] = project(wx, wy, wz, cx, cy, R, curRotY, curRotX);
        }
        world[r] = wRow;
        proj[r] = pRow;
      }

      drawTempleSonar(cx, cy, R, curRotY, curRotX, t, dprScale);

      const lx = -0.26, ly = -0.34, lz = 0.90;
      for (let r = 0; r < ROWS - 1; r++) {
        for (let c = 0; c < COLS - 1; c++) {
          const w00 = world[r][c];
          const w10 = world[r][c + 1];
          const w01 = world[r + 1][c];
          const ax = w10.x - w00.x, ay = w10.y - w00.y, az = w10.z - w00.z;
          const bx = w01.x - w00.x, by = w01.y - w00.y, bz = w01.z - w00.z;
          let nx = ay * bz - az * by;
          let ny = az * bx - ax * bz;
          let nz = ax * by - ay * bx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          if (nz < -0.15) continue;

          const ndotl = clamp(nx * lx + ny * ly + nz * lz, 0, 1);
          const spec = Math.pow(clamp(ndotl, 0, 1), 6.0) * 0.22;
          const rim = Math.pow(1 - clamp(Math.abs(nz), 0, 1), 2.0);
          const fillAlpha = 0.06 + ndotl * 0.22 + spec + rim * 0.24 + smoothAudio * 0.05;
          const col = lerpRgb(curPal.secondary, curPal.core, ndotl * 0.65 + spec);

          const p00 = proj[r][c];
          const p10 = proj[r][c + 1];
          const p11 = proj[r + 1][c + 1];
          const p01 = proj[r + 1][c];
          ctx.fillStyle = rgba(col, fillAlpha);
          ctx.beginPath();
          ctx.moveTo(p00.x, p00.y);
          ctx.lineTo(p10.x, p10.y);
          ctx.lineTo(p11.x, p11.y);
          ctx.lineTo(p01.x, p01.y);
          ctx.closePath();
          ctx.fill();
        }
      }

      ctx.save();
      ctx.lineCap = 'round';
      for (let r = 2; r < ROWS - 1; r += 2) {
        ctx.beginPath();
        for (let c = 0; c < COLS; c++) {
          const p = proj[r][c];
          if (c === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        const edgeFade = 1 - Math.abs(-1 + (r / (ROWS - 1)) * 2) * 0.42;
        ctx.strokeStyle = rgba(curPal.secondary, (0.11 + smoothAudio * 0.12) * edgeFade);
        ctx.lineWidth = 0.65 * dprScale;
        ctx.stroke();
      }
      for (let c = 1; c < COLS - 1; c += 2) {
        ctx.beginPath();
        for (let r = 2; r < ROWS; r++) {
          const p = proj[r][c];
          if (r === 2) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        const uNorm = Math.abs(-1 + (c / (COLS - 1)) * 2);
        const col = uNorm < 0.15 ? curPal.core : curPal.primary;
        ctx.strokeStyle = rgba(col, (uNorm < 0.15 ? 0.16 : 0.10) + smoothAudio * 0.10);
        ctx.lineWidth = 0.65 * dprScale;
        ctx.stroke();
      }

      const nTop = project(0, -0.145, 0.505, cx, cy, R, curRotY, curRotX);
      const nMid = project(0, 0.025, 0.615, cx, cy, R, curRotY, curRotX);
      const nTip = project(0, 0.135, 0.695, cx, cy, R, curRotY, curRotX);
      const nSub = project(0, 0.178, 0.610, cx, cy, R, curRotY, curRotX);
      const wL = project(-0.088, 0.158, 0.585, cx, cy, R, curRotY, curRotX);
      const wR = project(0.088, 0.158, 0.585, cx, cy, R, curRotY, curRotX);
      const nSideL = project(-0.052, -0.02, 0.575, cx, cy, R, curRotY, curRotX);
      const nSideR = project(0.052, -0.02, 0.575, cx, cy, R, curRotY, curRotX);

      ctx.beginPath();
      ctx.moveTo(nTop.x, nTop.y);
      ctx.quadraticCurveTo(nMid.x, nMid.y, nTip.x, nTip.y);
      ctx.strokeStyle = rgba(curPal.core, 0.62);
      ctx.lineWidth = 1.3 * dprScale;
      ctx.stroke();

      ctx.strokeStyle = rgba(curPal.secondary, 0.34);
      ctx.lineWidth = 0.9 * dprScale;
      ctx.beginPath(); ctx.moveTo(nTop.x - 4 * dprScale, nTop.y); ctx.quadraticCurveTo(nSideL.x, nSideL.y, wL.x, wL.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(nTop.x + 4 * dprScale, nTop.y); ctx.quadraticCurveTo(nSideR.x, nSideR.y, wR.x, wR.y); ctx.stroke();

      ctx.strokeStyle = rgba(curPal.core, 0.72);
      ctx.lineWidth = 1.2 * dprScale;
      ctx.beginPath();
      ctx.moveTo(wL.x, wL.y);
      ctx.quadraticCurveTo(nSub.x - 6 * dprScale, nSub.y + 2 * dprScale, nSub.x, nSub.y);
      ctx.quadraticCurveTo(nSub.x + 6 * dprScale, nSub.y + 2 * dprScale, wR.x, wR.y);
      ctx.stroke();

      for (const side of [-1, 1]) {
        for (let sIdx = 0; sIdx < 4; sIdx++) {
          const offset = sIdx * 0.058;
          ctx.beginPath();
          for (let k = 0; k <= 16; k++) {
            const f = k / 16;
            const yH = -0.84 + f * 1.72;
            const arch = Math.sin(f * Math.PI * 0.92);
            const wave = Math.sin(t * 1.3 + f * 3.8 + sIdx * 0.7) * 0.025 * f;
            const xH = side * (0.36 + arch * (0.40 + offset) + f * (0.09 + offset * 0.65) + wave);
            const zH = 0.06 - f * 0.24 - sIdx * 0.06;
            const ph = project(xH, yH, zH, cx, cy, R, curRotY, curRotX);
            if (k === 0) ctx.moveTo(ph.x, ph.y);
            else ctx.lineTo(ph.x, ph.y);
          }
          const hCol = sIdx % 2 === 0 ? curPal.secondary : curPal.primary;
          ctx.strokeStyle = rgba(hCol, 0.42 - sIdx * 0.08 + smoothAudio * 0.14);
          ctx.lineWidth = (1.5 - sIdx * 0.24) * dprScale;
          ctx.stroke();
        }
      }

      for (const sideCol of [0, COLS - 1]) {
        ctx.beginPath();
        for (let r = 3; r < ROWS; r++) {
          const p = proj[r][sideCol];
          if (r === 3) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = rgba(curPal.primary, 0.68 + smoothAudio * 0.24);
        ctx.lineWidth = 1.55 * dprScale;
        ctx.stroke();
      }
      ctx.restore();

      for (let r = 3; r < ROWS - 2; r += 4) {
        for (let c = 2; c < COLS - 2; c += 4) {
          const p = proj[r][c];
          const pulse = 0.5 + 0.5 * Math.sin(t * 2.5 + r * 0.7 + c * 0.9);
          if (pulse < 0.62 && state === 'idle') continue;
          const col = pulse > 0.88 ? curPal.pulse : (c % 2 === 0 ? curPal.secondary : curPal.primary);
          ctx.fillStyle = rgba(col, (0.24 + pulse * 0.36) * (0.65 + p.z * 0.5));
          ctx.beginPath();
          ctx.arc(p.x, p.y, (0.75 + pulse * 0.65) * dprScale, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      drawEye(-1, cx, cy, R, curRotY, curRotX, t, dprScale);
      drawEye(1, cx, cy, R, curRotY, curRotX, t, dprScale);
      drawMouthAndLips(cx, cy, R, curRotY, curRotX, t, dprScale);

      if (visionActive) {
        const scanY = cy - R * 0.92 + ((t * 0.85) % 1) * (R * 1.84);
        const sg = ctx.createLinearGradient(cx - R, scanY, cx + R, scanY);
        sg.addColorStop(0, 'rgba(53,242,160,0)');
        sg.addColorStop(0.5, 'rgba(53,242,160,0.45)');
        sg.addColorStop(1, 'rgba(53,242,160,0)');
        ctx.strokeStyle = sg;
        ctx.lineWidth = 1.6 * dprScale;
        ctx.beginPath();
        ctx.moveTo(cx - R * 0.78, scanY);
        ctx.lineTo(cx + R * 0.78, scanY);
        ctx.stroke();
      }

      for (const pt of particles) {
        const a = pt.a + t * pt.speed * 0.35;
        const px = Math.cos(a) * pt.rad;
        const pz = Math.sin(a) * pt.rad * 0.55 - 0.12;
        const py = pt.y + Math.sin(t * 0.9 + pt.phase) * 0.05;
        const pp = project(px, py, pz, cx, cy, R, curRotY * 0.5, curRotX * 0.4);
        const tw = 0.35 + 0.65 * Math.sin(t * 2.2 + pt.phase);
        ctx.fillStyle = rgba(tw > 0.7 ? curPal.pulse : curPal.secondary, 0.28 * tw + smoothAudio * 0.22);
        ctx.beginPath();
        ctx.arc(pp.x, pp.y, pt.size * pp.s * dprScale * 0.85, 0, Math.PI * 2);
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
          targetAudio = Math.max(targetAudio, 0.7);
          triggerBlink(true);
        }
      },
      getPersona() { return activePersona; },
      getState() { return state; },
      setAudioLevel(lvl) {
        const v = Number(lvl) || 0;
        if (v > targetAudio) targetAudio = clamp(v, 0, 1);
      },
      setLipSync(open, width = 0, energy = 0) {
        targetLipOpen = clamp(Number(open) || 0, 0, 1);
        targetLipWidth = clamp(Number(width) || 0, -1, 1);
        targetLipEnergy = clamp(Number(energy) || 0, 0, 1);
        if (targetLipEnergy > targetAudio) targetAudio = targetLipEnergy;
      },
      setGazeTarget(nx, ny) {
        externalGazeX = clamp(Number(nx) || 0, -1, 1);
        externalGazeY = clamp(Number(ny) || 0, -1, 1);
        externalGazeTs = performance.now();
      },
      setVisionActive(on) {
        visionActive = Boolean(on);
        if (visionActive) triggerBlink(true);
      },
      pulseBurst() {
        targetAudio = 1.0;
        triggerBlink(true);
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
