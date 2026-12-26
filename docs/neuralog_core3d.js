/**
 * NEURALOG v33.0 — Hyper-Real 3D Living Female AI Avatar (WebGL + Dual-Pass Compositor)
 * Zero CDN dependencies · 60fps HiDPI · Android WebView & Desktop PWA
 *
 * Architecture:
 * - Pass 1 (Offscreen WebGL 72x72 sculpted 3D relief mesh = 10,082 triangles):
 *     * Photorealistic portrait texture (./neuralog_avatar.jpg?v=33.0) calibrated to exact UVs
 *     * Real 3D perspective head rotation (yaw/pitch/roll), breathing & speaking nods
 *     * Real-time anatomical GPU lip-sync (upper lip lift + lower lip/jaw drop + realistic oral cavity)
 *     * Real-time gaze-tracking bionic irises with corneal catchlights & vision optical reticle
 *     * Organic upper/lower eyelid blinking sampled from real skin above the eye
 *     * Expressive brow lift/tilt driven by AI state
 *     * Dynamic 3D Fresnel studio rim-lighting + pulsing neural filament bioluminescence
 * - Pass 2 (2D Canvas Compositor on #coreCanvas):
 *     * Volumetric reactive aura behind silhouette
 *     * Delicate 3D-tilted holographic halo rings orbiting behind/around the head
 *     * Listening/speaking sonar temple arcs
 *     * Subtle ambient bokeh particles
 *     * Graceful Canvas2D fallback if WebGL context is unavailable
 *
 * Public API (100% backward compatible):
 *   setState, setPersona, getPersona, getState, setAudioLevel,
 *   setLipSync, setGazeTarget, setVisionActive, pulseBurst, destroy
 */
(function () {
  const AVATAR_URL = './neuralog_avatar.jpg?v=33.0';

  // Exact UV landmarks calibrated from 1024x1024 grid (u: left->right, v: top->bottom)
  const LM = {
    faceCx: 0.500, faceCy: 0.515,
    eyeLx: 0.402, eyeLy: 0.481,
    eyeRx: 0.598, eyeRy: 0.481,
    eyeRxRad: 0.051, eyeRyRad: 0.025,
    irisR: 0.026,
    browLx: 0.395, browLy: 0.427,
    browRx: 0.605, browRy: 0.427,
    noseTipX: 0.500, noseTipY: 0.585,
    mouthX: 0.500, mouthY: 0.684,
    mouthHalfW: 0.083,
    chinY: 0.798,
  };

  const PALETTES = {
    idle: {
      primary: [238, 198, 132],   // Luxury Champagne Gold
      secondary: [72, 206, 255],  // Deep Sapphire Cyan
      glow: [52, 162, 232],
      iris: [86, 224, 255],
      speed: 0.48,
      browLift: 0.0,
      browTilt: 0.0,
    },
    listening: {
      primary: [0, 238, 255],
      secondary: [53, 242, 160],
      glow: [0, 215, 235],
      iris: [40, 255, 225],
      speed: 1.0,
      browLift: 0.0085,
      browTilt: -0.003,
    },
    osint: {
      primary: [255, 122, 32],
      secondary: [255, 62, 54],
      glow: [255, 86, 22],
      iris: [255, 128, 36],
      speed: 1.65,
      browLift: -0.0045,
      browTilt: 0.008,
    },
    thinking: {
      primary: [255, 164, 58],
      secondary: [0, 218, 255],
      glow: [255, 140, 42],
      iris: [255, 194, 72],
      speed: 1.35,
      browLift: -0.003,
      browTilt: 0.006,
    },
    speaking: {
      primary: [255, 200, 96],
      secondary: [0, 235, 255],
      glow: [255, 184, 78],
      iris: [110, 240, 255],
      speed: 1.25,
      browLift: 0.004,
      browTilt: -0.0015,
    },
  };

  const PERSONA_THEMES = {
    neuralog: { primary: [240, 178, 84], secondary: [0, 224, 255], glow: [0, 168, 255], iris: [70, 225, 255] },
    jarvis:   { primary: [240, 178, 84], secondary: [0, 224, 255], glow: [0, 168, 255], iris: [70, 225, 255] },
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
  function rgbNorm(c) { return [c[0] / 255, c[1] / 255, c[2] / 255]; }
  function gauss(d2, s2) { return Math.exp(-d2 / s2); }

  // Sculpted 3D relief depth map calibrated to neuralog_avatar.jpg landmarks
  function computeReliefZ(u, v) {
    const dx = u - LM.faceCx;
    const dy = v - 0.505;
    // Head dome ellipsoid
    const headD2 = (dx / 0.245) * (dx / 0.245) + (dy / 0.340) * (dy / 0.340);
    let dome = 0;
    if (headD2 < 1.0) {
      dome = Math.pow(1.0 - headD2, 0.58) * 0.31;
    }
    // Hair volume halo slightly recessed behind forehead edge
    const hairD2 = (dx / 0.290) * (dx / 0.290) + ((v - 0.440) / 0.335) * ((v - 0.440) / 0.335);
    const hair = hairD2 < 1.0 ? Math.pow(1.0 - hairD2, 0.72) * 0.14 : 0;

    // Neck cylinder receding slightly below chin
    let neck = 0;
    if (v > 0.70) {
      const nv = clamp((v - 0.70) / 0.22, 0, 1);
      const nx = dx / 0.145;
      if (Math.abs(nx) < 1.0) {
        neck = Math.sqrt(Math.max(0, 1 - nx * nx)) * (0.145 - nv * 0.085);
      }
    }

    let z = Math.max(dome, hair, neck);

    // Sculpted anatomical features
    const noseBridge = gauss((u - 0.500) * (u - 0.500) / 0.0014 + (v - 0.545) * (v - 0.545) / 0.0068, 1.0) * 0.115;
    const noseTip = gauss((u - LM.noseTipX) * (u - LM.noseTipX) / 0.0012 + (v - LM.noseTipY) * (v - LM.noseTipY) / 0.0010, 1.0) * 0.105;
    const browL = gauss((u - LM.browLx) * (u - LM.browLx) / 0.0045 + (v - LM.browLy) * (v - LM.browLy) / 0.0009, 1.0) * 0.048;
    const browR = gauss((u - LM.browRx) * (u - LM.browRx) / 0.0045 + (v - LM.browRy) * (v - LM.browRy) / 0.0009, 1.0) * 0.048;
    const eyeSocketL = gauss((u - LM.eyeLx) * (u - LM.eyeLx) / 0.0028 + (v - LM.eyeLy) * (v - LM.eyeLy) / 0.0009, 1.0) * -0.042;
    const eyeSocketR = gauss((u - LM.eyeRx) * (u - LM.eyeRx) / 0.0028 + (v - LM.eyeRy) * (v - LM.eyeRy) / 0.0009, 1.0) * -0.042;
    const cheekL = gauss((u - 0.378) * (u - 0.378) / 0.0042 + (v - 0.585) * (v - 0.585) / 0.0038, 1.0) * 0.072;
    const cheekR = gauss((u - 0.622) * (u - 0.622) / 0.0042 + (v - 0.585) * (v - 0.585) / 0.0038, 1.0) * 0.072;
    const lips = gauss((u - LM.mouthX) * (u - LM.mouthX) / 0.0062 + (v - LM.mouthY) * (v - LM.mouthY) / 0.0012, 1.0) * 0.055;
    const chin = gauss((u - 0.500) * (u - 0.500) / 0.0038 + (v - 0.772) * (v - 0.772) / 0.0018, 1.0) * 0.045;

    z += noseBridge + noseTip + browL + browR + eyeSocketL + eyeSocketR + cheekL + cheekR + lips + chin;

    // Fade depth to 0 strictly at outer margin so edges never warp
    const edgeFade = Math.min(
      clamp(u / 0.14, 0, 1),
      clamp((1 - u) / 0.14, 0, 1),
      clamp(v / 0.12, 0, 1),
      clamp((1 - v) / 0.12, 0, 1)
    );
    return Math.max(0, z) * edgeFade;
  }

  const VS_AVATAR = `
    attribute vec2 aUv;
    attribute float aDepth;
    attribute vec3 aNormal;

    uniform float uYaw;
    uniform float uPitch;
    uniform float uRoll;
    uniform float uBreath;
    uniform float uLipOpen;
    uniform float uZoom;

    varying vec2 vUv;
    varying vec3 vNormal;
    varying float vDepth;
    varying vec3 vWorldPos;

    void main() {
      vUv = aUv;
      vDepth = aDepth;

      // Center in [-1, 1] space, Y up
      vec3 pos = vec3((aUv.x - 0.5) * 2.0, (0.5 - aUv.y) * 2.0, aDepth - 0.14);

      // Subtle 3D breathing expansion
      pos.y += uBreath * 0.012;
      pos.z += uBreath * 0.006 * clamp(aDepth * 3.0, 0.0, 1.0);

      // Subtle 3D jaw drop when speaking (smooth mask strictly below mouth line)
      float jx = (aUv.x - 0.500) / 0.125;
      float jawMaskX = exp(-(jx * jx));
      float jawMaskY = smoothstep(0.675, 0.725, aUv.y) * (1.0 - smoothstep(0.795, 0.870, aUv.y));
      float jawDrop = jawMaskX * jawMaskY * uLipOpen;
      pos.y -= jawDrop * 0.044;
      pos.z -= jawDrop * 0.014;

      // Rotate around head pivot (slightly forward of neck)
      vec3 pivot = vec3(0.0, -0.02, 0.02);
      vec3 p = pos - pivot;

      float cy = cos(uYaw), sy = sin(uYaw);
      float cp = cos(uPitch), sp = sin(uPitch);
      float cr = cos(uRoll), sr = sin(uRoll);

      // Yaw (around Y)
      vec3 p1 = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
      // Pitch (around X)
      vec3 p2 = vec3(p1.x, p1.y * cp - p1.z * sp, p1.y * sp + p1.z * cp);
      // Roll (around Z)
      vec3 p3 = vec3(p2.x * cr - p2.y * sr, p2.x * sr + p2.y * cr, p2.z);

      // Rotate normal consistently
      vec3 n1 = vec3(aNormal.x * cy + aNormal.z * sy, aNormal.y, -aNormal.x * sy + aNormal.z * cy);
      vec3 n2 = vec3(n1.x, n1.y * cp - n1.z * sp, n1.y * sp + n1.z * cp);
      vNormal = normalize(vec3(n2.x * cr - n2.y * sr, n2.x * sr + n2.y * cr, n2.z));
      vWorldPos = p3;

      float camZ = 2.85;
      float dist = camZ - p3.z;
      float persp = (camZ / max(0.8, dist)) * uZoom;

      gl_Position = vec4(p3.x * persp, p3.y * persp, -p3.z * 0.3, 1.0);
    }
  `;

  const FS_AVATAR = `
    precision highp float;

    uniform sampler2D uTex;
    uniform float uTime;
    uniform float uAudio;
    uniform float uLipOpen;
    uniform float uLipWidth;
    uniform float uLipRound;
    uniform float uLipFric;
    uniform float uLipEnergy;
    uniform float uBlink;
    uniform float uGazeX;
    uniform float uGazeY;
    uniform float uBrowL;
    uniform float uBrowR;
    uniform float uBrowTilt;
    uniform float uSmile;
    uniform float uCheekRaise;
    uniform float uEyeSquint;
    uniform float uPupilDilate;
    uniform float uVision;
    uniform float uYaw;
    uniform vec3 uPrimary;
    uniform vec3 uSecondary;
    uniform vec3 uIrisColor;

    varying vec2 vUv;
    varying vec3 vNormal;
    varying float vDepth;
    varying vec3 vWorldPos;

    // Anatomical constants matching LM (image space: v=0 top, v=1 bottom)
    const vec2 EYE_L = vec2(0.402, 0.481);
    const vec2 EYE_R = vec2(0.598, 0.481);
    const vec2 EYE_RAD = vec2(0.050, 0.024);
    const float IRIS_R = 0.0255;

    const vec2 BROW_L = vec2(0.395, 0.427);
    const vec2 BROW_R = vec2(0.605, 0.427);

    const float MOUTH_X = 0.500;
    const float MOUTH_Y = 0.684;
    const float MOUTH_HW = 0.082;

    float mouthCurveY(float dx) {
      float nx = dx / MOUTH_HW;
      // Subtle natural Cupid's bow curve & gentle corner lift (zero negative pow!)
      float bx = nx * 2.8;
      float bow = -0.0022 * exp(-(bx * bx));
      float ax = clamp(abs(nx), 0.0001, 1.0);
      float corners = -0.0018 * pow(ax, 2.4);
      return MOUTH_Y + bow + corners;
    }

    vec4 processEye(vec2 uv, vec2 center, float side, inout float irisGlow, inout float irisReticle) {
      vec2 d = (uv - center) / EYE_RAD;
      // Almond eye aperture shape (slightly tapered outer corner)
      float outerTaper = 1.0 + 0.14 * (d.x * side);
      vec2 da = vec2(d.x, d.y * (1.0 + 0.22 * d.x * d.x) * outerTaper);
      float eyeDist = length(da);

      // Soft aperture mask strictly inside the visible eye opening
      float eyeMask = 1.0 - smoothstep(0.68, 0.99, eyeDist);

      // Gaze UV shift (clamped inside sclera)
      vec2 gazeShift = vec2(uGazeX * 0.0095, uGazeY * 0.0046);
      // Sample shifted iris inside opening
      vec2 shiftedUv = uv - gazeShift * eyeMask;
      vec3 eyeCol = texture2D(uTex, clamp(shiftedUv, 0.002, 0.998)).rgb;

      // Locate shifted iris center for luminous bionic tint + catchlight + live pupil dilation
      vec2 irisPos = center + gazeShift;
      float id = length((uv - irisPos) / vec2(IRIS_R, IRIS_R));
      float irisRing = smoothstep(0.32, 0.52, id) * (1.0 - smoothstep(0.76, 0.98, id));
      float pupilR = 0.24 + clamp(uPupilDilate, 0.0, 1.0) * 0.11;
      float innerPupil = 1.0 - smoothstep(pupilR, pupilR + 0.12, id);

      if (eyeMask > 0.001) {
        // Subtle luminous bionic sapphire/state iris enhancement
        float luma = dot(eyeCol, vec3(0.299, 0.587, 0.114));
        float radialFiber = 0.5 + 0.5 * sin(atan(uv.y - irisPos.y, uv.x - irisPos.x) * 26.0 + uTime * 0.8 * side);
        float irisBoost = irisRing * eyeMask * (0.28 + 0.20 * radialFiber) * (0.45 + 0.55 * luma);
        eyeCol = mix(eyeCol, eyeCol + uIrisColor * 0.72, irisBoost * 0.75);
        // Subtle attentive pupil dilation (natural human micro-response)
        eyeCol *= (1.0 - innerPupil * eyeMask * clamp(uPupilDilate, 0.0, 1.0) * 0.42);
        // Deepen limbal ring for crystal-clear cinematic gaze
        float limbal = smoothstep(0.74, 0.88, id) * (1.0 - smoothstep(0.92, 1.04, id)) * eyeMask;
        eyeCol *= (1.0 - limbal * 0.38);

        // Crisp 3D corneal catchlight following light/gaze slightly
        vec2 catch1 = irisPos + vec2(-0.0068 + uYaw * 0.012, -0.0068);
        vec2 catch2 = irisPos + vec2(0.0062 + uYaw * 0.008, 0.0052);
        float c1 = exp(-dot(uv - catch1, uv - catch1) / 0.0000068) * eyeMask;
        float c2 = exp(-dot(uv - catch2, uv - catch2) / 0.0000032) * eyeMask;
        eyeCol += vec3(0.98, 0.99, 1.0) * (c1 * 0.55 + c2 * 0.24);

        irisGlow += irisRing * eyeMask * (0.18 + 0.22 * uAudio + 0.28 * uVision);

        // Vision active optical reticle micro-ring
        if (uVision > 0.02) {
          float ang = atan(uv.y - irisPos.y, uv.x - irisPos.x) + uTime * 1.9 * side;
          float seg = step(0.25, sin(ang * 4.0));
          float ring1 = smoothstep(0.04, 0.0, abs(id - 0.86)) * seg;
          float ring2 = smoothstep(0.028, 0.0, abs(id - 0.56));
          irisReticle += (ring1 * 0.85 + ring2 * 0.55) * eyeMask * uVision * (1.0 - innerPupil * 0.5);
        }
      }

      // Organic anatomical blinking (upper eyelid descends with real skin tone + lash line)
      if (uBlink > 0.005) {
        float closeAmt = clamp(uBlink, 0.0, 1.0);
        // Curve matches natural almond upper lid arc
        float lidArch = (1.0 - clamp(d.x * d.x, 0.0, 1.0)) * 0.005;
        float upperEdge = (center.y - EYE_RAD.y * 0.96 - lidArch) + closeAmt * EYE_RAD.y * 1.72;
        float lowerEdge = (center.y + EYE_RAD.y * 0.94) - closeAmt * EYE_RAD.y * 0.34;
        float horizMask = 1.0 - smoothstep(0.78, 1.08, abs(d.x));

        // Sample smooth skin just above upper crease (never black background!)
        vec2 skinSampleUv = clamp(vec2(uv.x, center.y - EYE_RAD.y * 1.38 + (uv.y - center.y) * 0.14), 0.002, 0.998);
        vec3 lidSkin = texture2D(uTex, skinSampleUv).rgb;
        // Soft lid contour shading (subtle depth under brow)
        float lidShade = 0.88 + 0.14 * smoothstep(center.y - EYE_RAD.y, center.y + EYE_RAD.y * 0.4, uv.y);
        lidSkin *= lidShade;

        float upperCover = (1.0 - smoothstep(upperEdge - 0.002, upperEdge + 0.0045, uv.y)) * smoothstep(center.y - EYE_RAD.y * 1.45, center.y - EYE_RAD.y * 0.90, uv.y) * horizMask;
        float lowerCover = smoothstep(lowerEdge - 0.004, lowerEdge + 0.0025, uv.y) * (1.0 - smoothstep(center.y + EYE_RAD.y * 0.88, center.y + EYE_RAD.y * 1.25, uv.y)) * horizMask;

        // Subtle dark eyelash line along the moving upper lid margin
        float ld = (uv.y - upperEdge) / 0.0028;
        float lashLine = exp(-(ld * ld)) * horizMask * smoothstep(0.08, 0.35, closeAmt);
        float cover = clamp(max(upperCover, lowerCover), 0.0, 1.0);
        eyeCol = mix(eyeCol, lidSkin, cover);
        eyeCol = mix(eyeCol, vec3(0.06, 0.05, 0.055), lashLine * 0.72 * closeAmt);
      }

      return vec4(eyeCol, eyeMask);
    }

    void main() {
      vec2 uv = vUv;

      // 1. Asymmetric expressive eyebrows driven by prosody & state
      vec2 bLd = (uv - BROW_L) / vec2(0.072, 0.030);
      vec2 bRd = (uv - BROW_R) / vec2(0.072, 0.030);
      float browMaskL = exp(-dot(bLd, bLd));
      float browMaskR = exp(-dot(bRd, bRd));
      float tiltL = (uv.x - BROW_L.x) * 8.0 * uBrowTilt;
      float tiltR = -(uv.x - BROW_R.x) * 8.0 * uBrowTilt;
      uv.y += browMaskL * (uBrowL + tiltL);
      uv.y += browMaskR * (uBrowR + tiltR);

      // 1b. Duchenne cheek raise + warm lower-eyelid squint (100% NaN-free!)
      if (uCheekRaise > 0.005 || uEyeSquint > 0.005) {
        float cLx = (uv.x - 0.382) / 0.068;
        float cRx = (uv.x - 0.618) / 0.068;
        float cY = (uv.y - 0.568) / 0.048;
        float cheekMask = exp(-(cY * cY)) * (exp(-(cLx * cLx)) + exp(-(cRx * cRx)));
        uv.y += cheekMask * uCheekRaise * 0.0068;

        float sqLx = (uv.x - EYE_L.x) / 0.056;
        float sqRx = (uv.x - EYE_R.x) / 0.056;
        float sqY = (uv.y - 0.514) / 0.020;
        float squintMask = exp(-(sqY * sqY)) * (exp(-(sqLx * sqLx)) + exp(-(sqRx * sqRx)));
        uv.y += squintMask * uEyeSquint * 0.0042;
      }

      // 1c. Subtle warm smile corner lift (100% NaN-free!)
      if (uSmile > 0.01) {
        float scL = (uv.x - (MOUTH_X - MOUTH_HW)) / 0.048;
        float scR = (uv.x - (MOUTH_X + MOUTH_HW)) / 0.048;
        float scY = (uv.y - MOUTH_Y) / 0.042;
        float smileMask = exp(-(scY * scY)) * (exp(-(scL * scL)) + exp(-(scR * scR)));
        uv.y += smileMask * uSmile * 0.0085;
      }

      // 2. Real-time formant-driven lip-sync (A/E/I/O/U/S/F visemes + jaw drop)
      float openAmt = clamp(uLipOpen, 0.0, 1.0);
      float roundAmt = clamp(uLipRound, 0.0, 1.0);
      float fricAmt = clamp(uLipFric, 0.0, 1.0);
      // Rounded O/U narrows mouth horizontally; wide E/I stretches slightly
      float wScale = clamp(1.0 + uLipWidth * 0.17 - roundAmt * 0.24, 0.72, 1.18);
      float dxM = uv.x - MOUTH_X;
      float effHW = MOUTH_HW * wScale;
      float nxM = dxM / effHW;
      float lineY = mouthCurveY(dxM);

      // Rounded arch for O/U vs wider ellipse for A/E/I (strictly NaN-free!)
      float cosArch = max(0.0001, cos(clamp(nxM, -1.0, 1.0) * 1.5707963));
      float archExp = mix(0.68, 1.12, roundAmt);
      float archProfile = pow(cosArch, archExp);
      float maxOpen = openAmt * (0.045 + roundAmt * 0.008) * archProfile;
      float upperShift = maxOpen * (0.24 + roundAmt * 0.08);
      float lowerShift = maxOpen * (0.76 - roundAmt * 0.08);

      float inMouthMask = 0.0;
      float mouthShadow = 0.0;

      if (openAmt > 0.008 && abs(nxM) < 1.35) {
        float topY = lineY - upperShift;
        float botY = lineY + lowerShift;
        float absNx = abs(nxM);

        // Smooth upper lip warp (absNx prevents NaN from pow(neg, 2.2) on left lip!)
        if (uv.y < topY && uv.y > topY - 0.055) {
          float tU = 1.0 - smoothstep(0.0, 0.055, topY - uv.y);
          float hxU = max(0.0001, absNx * 0.85);
          float hFall = exp(-pow(hxU, 2.2));
          uv.y += upperShift * tU * hFall * 0.88;
        }
        // Smooth lower lip & chin warp
        else if (uv.y > botY && uv.y < botY + 0.115) {
          float tL = 1.0 - smoothstep(0.0, 0.115, uv.y - botY);
          float hxL = absNx * 0.72;
          float hFall = exp(-(hxL * hxL));
          uv.y -= lowerShift * tL * hFall * 0.92;
        }
        // Inside oral cavity (between parted lips)
        else if (uv.y >= topY && uv.y <= botY && absNx < 1.02) {
          float innerTop = smoothstep(topY, topY + 0.0042 + 0.0028 * openAmt, uv.y);
          float innerBot = 1.0 - smoothstep(botY - 0.0052 - 0.0028 * openAmt, botY, uv.y);
          float innerHoriz = 1.0 - smoothstep(0.75, 1.0, absNx);
          inMouthMask = innerTop * innerBot * innerHoriz;

          float midT = (uv.y - topY) / max(0.0005, botY - topY);
          uv.y = mix(lineY - 0.001, lineY + 0.002, step(0.5, midT));
          mouthShadow = (1.0 - inMouthMask) * 0.18 * openAmt;
        }
      }

      // Horizontal lip corner articulation (O/U pucker pulls inward, E/I pulls slightly outward)
      float hArtic = uLipWidth * 0.068 - roundAmt * 0.095;
      if (abs(hArtic) > 0.005) {
        float wx = (uv.x - MOUTH_X) / 0.115;
        float wy = (uv.y - MOUTH_Y) / 0.044;
        float wMask = exp(-(wx * wx) - (wy * wy));
        uv.x -= (uv.x - MOUTH_X) * hArtic * wMask;
      }

      vec2 finalUv = clamp(uv, 0.002, 0.998);
      vec3 col = texture2D(uTex, finalUv).rgb;

      // Blend realistic dark oral cavity + upper teeth (enhanced slightly on fricatives S/F/V)
      if (inMouthMask > 0.001) {
        float topY = lineY - upperShift;
        float botY = lineY + lowerShift;
        float cavityV = clamp((vUv.y - topY) / max(0.001, botY - topY), 0.0, 1.0);
        float centerH = max(0.0001, 1.0 - clamp(abs(nxM), 0.0, 1.0));

        vec3 cavity = mix(vec3(0.088, 0.030, 0.034), vec3(0.028, 0.010, 0.015), smoothstep(0.16, 0.85, cavityV));

        float teethOpenGate = max(smoothstep(0.16, 0.50, openAmt), fricAmt * 0.82);
        float teethEnv = teethOpenGate * smoothstep(0.03, 0.15, cavityV) * (1.0 - smoothstep(0.28 + fricAmt * 0.10, 0.44 + fricAmt * 0.08, cavityV));
        float teethArch = pow(centerH, 0.7) * (1.0 - smoothstep(0.62, 0.88, abs(nxM)));
        float toothSep = 0.94 + 0.06 * cos(nxM * 26.0);
        vec3 teethCol = vec3(0.80, 0.75, 0.71) * toothSep * (0.68 + 0.32 * centerH);
        cavity = mix(cavity, teethCol, teethEnv * teethArch * (0.44 + fricAmt * 0.14));

        // Soft tongue warmth at bottom back
        float tongueEnv = smoothstep(0.58, 0.92, cavityV) * centerH * (1.0 - fricAmt * 0.5);
        cavity = mix(cavity, vec3(0.28, 0.11, 0.12), tongueEnv * 0.42);

        // Very restrained warm vocal depth sheen (luxury, never cartoonishly glowing)
        float gxM = nxM * 1.4;
        float gyM = (cavityV - 0.54) * 2.2;
        float glowCore = exp(-(gxM * gxM) - (gyM * gyM));
        vec3 vocalGlow = mix(uPrimary, uSecondary, 0.35 + 0.25 * sin(uTime * 5.0));
        cavity += vocalGlow * glowCore * (0.04 + 0.16 * uLipEnergy) * openAmt;

        col = mix(col, cavity, inMouthMask * 0.97);
      }

      // Luxury natural lower-lip specular sheen & cupid's bow highlight
      float lxS = (vUv.x - MOUTH_X) / 0.052;
      float lyS = (vUv.y - (lineY + lowerShift + 0.015)) / 0.0085;
      float lipSheen = exp(-(lxS * lxS) - (lyS * lyS));
      col += vec3(0.98, 0.91, 0.84) * lipSheen * (0.045 + 0.035 * uLipEnergy);

      // Soft lower lip shadow as jaw drops
      col *= (1.0 - mouthShadow);
      if (openAmt > 0.05) {
        float ux = (vUv.x - MOUTH_X) / 0.075;
        float uy = (vUv.y - (lineY + lowerShift + 0.024)) / 0.018;
        float underLip = exp(-(ux * ux) - (uy * uy));
        col *= (1.0 - underLip * openAmt * 0.12);
      }

      // 3. Process left & right eyes (gaze + bionic iris glow + blinking + vision reticle)
      float irisGlow = 0.0;
      float irisReticle = 0.0;
      vec4 eL = processEye(vUv, EYE_L, -1.0, irisGlow, irisReticle);
      vec4 eR = processEye(vUv, EYE_R, 1.0, irisGlow, irisReticle);
      float elx = (vUv.x - EYE_L.x) / 0.055;
      float ely = (vUv.y - EYE_L.y) / 0.028;
      float erx = (vUv.x - EYE_R.x) / 0.055;
      float ery = (vUv.y - EYE_R.y) / 0.028;
      col = mix(col, eL.rgb, clamp(eL.a + step(0.01, uBlink) * 0.98 * exp(-(elx * elx) - (ely * ely)), 0.0, 1.0));
      col = mix(col, eR.rgb, clamp(eR.a + step(0.01, uBlink) * 0.98 * exp(-(erx * erx) - (ery * ery)), 0.0, 1.0));

      // Apply subtle bionic iris glow and optical vision reticle
      col += uIrisColor * irisGlow * 0.24;
      col += vec3(0.28, 1.0, 0.72) * irisReticle * 0.65;

      // 4. Detect inlaid gold/cyan neural micro-filaments & pulse them organically with audio
      float maxC = max(col.r, max(col.g, col.b));
      float minC = min(col.r, min(col.g, col.b));
      float sat = maxC - minC;
      // Exclude center skin region (keep filaments crisp on temples, cheeks, jaw, neck)
      float sideMask = smoothstep(0.09, 0.18, abs(vUv.x - 0.500)) + smoothstep(0.75, 0.84, vUv.y);
      float isFilament = smoothstep(0.55, 0.85, maxC) * smoothstep(0.08, 0.26, sat) * clamp(sideMask, 0.0, 1.0);
      float wave = 0.5 + 0.5 * sin(uTime * 3.8 - vUv.y * 14.0 + abs(vUv.x - 0.5) * 8.0);
      vec3 filTint = mix(uPrimary, uSecondary, smoothstep(0.45, 0.62, vUv.x));
      col += filTint * isFilament * (0.14 + 0.28 * wave * (0.35 + uAudio));

      // 5. Dynamic 3D Fresnel studio rim-lighting responding to live head rotation
      vec3 N = normalize(vNormal);
      vec3 V = normalize(vec3(0.0, 0.0, 1.0));
      float ndv = clamp(dot(N, V), 0.0, 1.0);
      float f1 = 1.0 - ndv;
      float fresnel = f1 * f1 * f1;
      float lumaBase = dot(col, vec3(0.299, 0.587, 0.114));
      // Only rim-light visible subject (never black background)
      float subjMask = smoothstep(0.025, 0.18, lumaBase + vDepth * 0.45);
      vec3 leftRim = uPrimary * clamp(-N.x, 0.0, 1.0);
      vec3 rightRim = uSecondary * clamp(N.x, 0.0, 1.0);
      col += (leftRim + rightRim) * fresnel * subjMask * (0.28 + 0.24 * uAudio);

      // Subtle holographic micro-scan sweep during vision/osint mode
      if (uVision > 0.02) {
        float scanY = fract(uTime * 0.42);
        float sd = (vUv.y - scanY) / 0.012;
        float scanBand = exp(-(sd * sd));
        col += vec3(0.20, 0.96, 0.66) * scanBand * subjMask * 0.34 * uVision;
      }

      // 6. Luxury filmic color grading (gentle S-curve contrast without clipping highlights)
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);

      // 7. Seamless floating alpha mask (dissolves portrait organically into pure void)
      float ex = (vUv.x - 0.500) / 0.375;
      float ey = (vUv.y - 0.485) / 0.420;
      float er = sqrt(ex * ex + ey * ey);
      float radialAlpha = 1.0 - smoothstep(0.70, 0.98, er);
      float bottomFade = 1.0 - smoothstep(0.74, 0.89, vUv.y);
      float darkAlpha = smoothstep(0.018, 0.095, max(col.r, max(col.g, col.b)));
      float alpha = radialAlpha * bottomFade * mix(darkAlpha, 1.0, smoothstep(0.10, 0.25, vDepth));

      gl_FragColor = vec4(col * alpha, alpha);
    }
  `;

  function compileShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error('Shader compile error: ' + log);
    }
    return s;
  }

  function createWebGLAvatar(canvasSize) {
    const glCanvas = document.createElement('canvas');
    glCanvas.width = canvasSize;
    glCanvas.height = canvasSize;
    const gl = glCanvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    }) || glCanvas.getContext('experimental-webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return null;

    let prog;
    try {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VS_AVATAR);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_AVATAR);
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error('Program link error: ' + gl.getProgramInfoLog(prog));
      }
      gl.useProgram(prog);
    } catch (err) {
      console.warn('[NEURALOG-3D] WebGL fallback:', err.message);
      return null;
    }

    // Build high-density 72x72 sculpted 3D mesh
    const SEG = 72;
    const vertsPerRow = SEG + 1;
    const depthGrid = new Float32Array(vertsPerRow * vertsPerRow);
    for (let r = 0; r <= SEG; r++) {
      const v = r / SEG;
      for (let c = 0; c <= SEG; c++) {
        const u = c / SEG;
        depthGrid[r * vertsPerRow + c] = computeReliefZ(u, v);
      }
    }

    const uvs = new Float32Array(vertsPerRow * vertsPerRow * 2);
    const depths = new Float32Array(vertsPerRow * vertsPerRow);
    const normals = new Float32Array(vertsPerRow * vertsPerRow * 3);
    const step = 1 / SEG;

    for (let r = 0; r <= SEG; r++) {
      const v = r / SEG;
      for (let c = 0; c <= SEG; c++) {
        const u = c / SEG;
        const i = r * vertsPerRow + c;
        uvs[i * 2] = u;
        uvs[i * 2 + 1] = v;
        depths[i] = depthGrid[i];

        const zL = depthGrid[r * vertsPerRow + Math.max(0, c - 1)];
        const zR = depthGrid[r * vertsPerRow + Math.min(SEG, c + 1)];
        const zU = depthGrid[Math.max(0, r - 1) * vertsPerRow + c];
        const zD = depthGrid[Math.min(SEG, r + 1) * vertsPerRow + c];
        // World X goes +right (same as u), World Y goes +up (opposite to v)
        let nx = -(zR - zL) / (4 * step);
        let ny = (zD - zU) / (4 * step);
        let nz = 1.0;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        normals[i * 3] = nx / len;
        normals[i * 3 + 1] = ny / len;
        normals[i * 3 + 2] = nz / len;
      }
    }

    const indices = new Uint16Array(SEG * SEG * 6);
    let idxPtr = 0;
    for (let r = 0; r < SEG; r++) {
      for (let c = 0; c < SEG; c++) {
        const a = r * vertsPerRow + c;
        const b = a + 1;
        const d = a + vertsPerRow;
        const e = d + 1;
        indices[idxPtr++] = a; indices[idxPtr++] = d; indices[idxPtr++] = b;
        indices[idxPtr++] = b; indices[idxPtr++] = d; indices[idxPtr++] = e;
      }
    }

    function bindAttr(name, data, size) {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return buf;
    }

    bindAttr('aUv', uvs, 2);
    bindAttr('aDepth', depths, 1);
    bindAttr('aNormal', normals, 3);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // 1x1 dark placeholder until portrait loads
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([2, 3, 7, 0]));

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const locs = {
      uTex: gl.getUniformLocation(prog, 'uTex'),
      uYaw: gl.getUniformLocation(prog, 'uYaw'),
      uPitch: gl.getUniformLocation(prog, 'uPitch'),
      uRoll: gl.getUniformLocation(prog, 'uRoll'),
      uBreath: gl.getUniformLocation(prog, 'uBreath'),
      uLipOpen: gl.getUniformLocation(prog, 'uLipOpen'),
      uLipWidth: gl.getUniformLocation(prog, 'uLipWidth'),
      uLipRound: gl.getUniformLocation(prog, 'uLipRound'),
      uLipFric: gl.getUniformLocation(prog, 'uLipFric'),
      uLipEnergy: gl.getUniformLocation(prog, 'uLipEnergy'),
      uZoom: gl.getUniformLocation(prog, 'uZoom'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uAudio: gl.getUniformLocation(prog, 'uAudio'),
      uBlink: gl.getUniformLocation(prog, 'uBlink'),
      uGazeX: gl.getUniformLocation(prog, 'uGazeX'),
      uGazeY: gl.getUniformLocation(prog, 'uGazeY'),
      uBrowL: gl.getUniformLocation(prog, 'uBrowL'),
      uBrowR: gl.getUniformLocation(prog, 'uBrowR'),
      uBrowTilt: gl.getUniformLocation(prog, 'uBrowTilt'),
      uSmile: gl.getUniformLocation(prog, 'uSmile'),
      uCheekRaise: gl.getUniformLocation(prog, 'uCheekRaise'),
      uEyeSquint: gl.getUniformLocation(prog, 'uEyeSquint'),
      uPupilDilate: gl.getUniformLocation(prog, 'uPupilDilate'),
      uVision: gl.getUniformLocation(prog, 'uVision'),
      uPrimary: gl.getUniformLocation(prog, 'uPrimary'),
      uSecondary: gl.getUniformLocation(prog, 'uSecondary'),
      uIrisColor: gl.getUniformLocation(prog, 'uIrisColor'),
    };
    gl.uniform1i(locs.uTex, 0);

    return {
      canvas: glCanvas,
      gl,
      indexCount: indices.length,
      uploadImage(img) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      },
      resize(size) {
        const s = Math.max(128, Math.round(size));
        if (glCanvas.width !== s || glCanvas.height !== s) {
          glCanvas.width = s;
          glCanvas.height = s;
        }
        gl.viewport(0, 0, s, s);
      },
      render(u) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(prog);
        gl.uniform1f(locs.uYaw, u.yaw);
        gl.uniform1f(locs.uPitch, u.pitch);
        gl.uniform1f(locs.uRoll, u.roll);
        gl.uniform1f(locs.uBreath, u.breath);
        gl.uniform1f(locs.uLipOpen, u.lipOpen);
        gl.uniform1f(locs.uLipWidth, u.lipWidth);
        gl.uniform1f(locs.uLipRound, u.lipRound);
        gl.uniform1f(locs.uLipFric, u.lipFric);
        gl.uniform1f(locs.uLipEnergy, u.lipEnergy);
        gl.uniform1f(locs.uZoom, u.zoom);
        gl.uniform1f(locs.uTime, u.time);
        gl.uniform1f(locs.uAudio, u.audio);
        gl.uniform1f(locs.uBlink, u.blink);
        gl.uniform1f(locs.uGazeX, u.gazeX);
        gl.uniform1f(locs.uGazeY, u.gazeY);
        gl.uniform1f(locs.uBrowL, u.browL);
        gl.uniform1f(locs.uBrowR, u.browR);
        gl.uniform1f(locs.uBrowTilt, u.browTilt);
        gl.uniform1f(locs.uSmile, u.smile);
        gl.uniform1f(locs.uCheekRaise, u.cheekRaise);
        gl.uniform1f(locs.uEyeSquint, u.eyeSquint);
        gl.uniform1f(locs.uPupilDilate, u.pupilDilate);
        gl.uniform1f(locs.uVision, u.vision);
        gl.uniform3fv(locs.uPrimary, u.primary);
        gl.uniform3fv(locs.uSecondary, u.secondary);
        gl.uniform3fv(locs.uIrisColor, u.irisColor);
        gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      },
      dispose() {
        gl.deleteTexture(tex);
        gl.deleteProgram(prog);
      },
    };
  }

  window.NeuralogCore3D = function initNeuralogCore3D(canvas, opts = {}) {
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    let width = 360;
    let height = 360;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const glAvatar = createWebGLAvatar(Math.round(460 * dpr));
    const avatarImg = new Image();
    avatarImg.decoding = 'async';
    let imgReady = false;
    avatarImg.onload = () => {
      imgReady = true;
      if (glAvatar) {
        try { glAvatar.uploadImage(avatarImg); } catch (e) { console.warn('[NEURALOG-3D] tex upload:', e); }
      }
    };
    avatarImg.onerror = () => {
      console.warn('[NEURALOG-3D] Could not load avatar image:', AVATAR_URL);
    };
    avatarImg.src = AVATAR_URL;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const s = Math.max(160, Math.round(Math.min(rect.width || 360, rect.height || 360)));
      width = Math.round(s * dpr);
      height = Math.round(s * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (glAvatar) glAvatar.resize(width);
    }
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);

    // State & palette
    let state = 'idle';
    let activePersona = 'neuralog';
    const curPal = {
      primary: [...PALETTES.idle.primary],
      secondary: [...PALETTES.idle.secondary],
      glow: [...PALETTES.idle.glow],
      iris: [...PALETTES.idle.iris],
      speed: PALETTES.idle.speed,
      browLift: 0,
      browTilt: 0,
    };

    // Real-time formant facial animation state (100% AUDIO-LOCKED — zero fake pre-speech motion!)
    let targetAudio = 0, smoothAudio = 0;
    let targetLipOpen = 0, smoothLipOpen = 0;
    let targetLipWidth = 0, smoothLipWidth = 0;
    let targetLipRound = 0, smoothLipRound = 0;
    let targetLipFric = 0, smoothLipFric = 0;
    let targetLipEnergy = 0, smoothLipEnergy = 0;
    let prevEnergyForProsody = 0, lastEmphasisTs = 0, speakingActiveMs = 0, lastPauseBlinkTs = 0;
    let browEmphasisL = 0, browEmphasisR = 0, cheekRaise = 0, eyeSquint = 0;
    let tone = 'neutral', pupilDilate = 0.22;
    let visionActive = false, smoothVision = 0;

    // Gaze & head tracking
    let gazeX = 0, gazeY = 0;
    let externalGazeX = 0, externalGazeY = 0, externalGazeTs = 0;
    let headRotX = 0, headRotY = 0;
    let dragOffX = 0, dragOffY = 0;
    let dragging = false, moved = false, lastX = 0, lastY = 0, lastTapTs = 0, tapTimer = null;
    let saccadeX = 0, saccadeY = 0, nextSaccadeTs = 1800;

    // Living gestures: nod, shake & micro-smile
    let nodTimer = 0, nodDuration = 0.72, nodStrength = 0, nodFreq = 2.0, lastAutoNodTs = 0;
    let shakeTimer = 0, shakeDuration = 0.56, shakeStrength = 0;
    let targetSmile = 0.25, smoothSmile = 0.25;

    function triggerNod(strength = 1.0, count = 2) {
      nodStrength = clamp(Number(strength) || 1.0, 0.2, 1.4);
      nodFreq = clamp(Number(count) || 2, 1, 3);
      nodDuration = 0.36 * nodFreq + 0.12;
      nodTimer = nodDuration;
      targetSmile = Math.max(targetSmile, 0.55);
      triggerBlink(false);
    }
    function triggerShake(strength = 1.0) {
      shakeStrength = clamp(Number(strength) || 1.0, 0.2, 1.4);
      shakeDuration = 0.56;
      shakeTimer = shakeDuration;
      targetSmile = 0.05;
    }

    // Organic blinking
    let blinkVal = 0;
    let blinkPhase = 0; // 0 idle, 1 closing, 2 opening
    let nextBlinkTs = 2400 + Math.random() * 2600;
    let pendingDoubleBlink = false;

    function triggerBlink(allowDouble = false) {
      if (blinkPhase === 0) {
        blinkPhase = 1;
        pendingDoubleBlink = allowDouble && Math.random() < 0.35;
      }
    }

    // Bokeh particles orbiting gracefully around avatar edges
    const particles = Array.from({ length: 26 }, (_, i) => ({
      a: (i / 26) * Math.PI * 2,
      rad: 0.41 + (i % 5) * 0.032,
      y: ((i % 7) - 3) * 0.095,
      speed: (i % 2 === 0 ? 1 : -1) * (0.09 + (i % 4) * 0.03),
      size: 1.0 + (i % 3) * 0.7,
      phase: i * 1.13,
      gold: i % 3 === 0,
    }));

    function emitSingleTap() {
      if (typeof opts.onTap === 'function') opts.onTap();
    }
    function emitDoubleTap() {
      targetAudio = 1.0;
      triggerBlink(true);
      if (typeof opts.onDoubleTap === 'function') opts.onDoubleTap();
      else emitSingleTap();
    }
    function handleTapGesture() {
      const now = Date.now();
      if (now - lastTapTs < 400) {
        lastTapTs = 0;
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
        emitDoubleTap();
      } else {
        lastTapTs = now;
        if (tapTimer) clearTimeout(tapTimer);
        tapTimer = setTimeout(() => {
          tapTimer = null;
          if (lastTapTs !== 0 && Date.now() - lastTapTs >= 380) emitSingleTap();
        }, 410);
      }
    }

    function down(e) {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
    }
    function move(e) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = clamp((e.clientX - (rect.left + rect.width * 0.5)) / (rect.width * 0.9), -1, 1);
        const ny = clamp((e.clientY - (rect.top + rect.height * 0.5)) / (rect.height * 0.9), -1, 1);
        externalGazeX = nx;
        externalGazeY = ny;
        externalGazeTs = performance.now();
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      dragOffY = clamp(dragOffY + dx * 0.0055, -0.34, 0.34);
      dragOffX = clamp(dragOffX + dy * 0.0042, -0.22, 0.22);
      lastX = e.clientX;
      lastY = e.clientY;
    }
    function up() {
      if (!dragging) return;
      dragging = false;
      if (!moved) handleTapGesture();
    }
    function cancel() { dragging = false; }
    function onDblClick(e) {
      e.preventDefault();
      if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
      lastTapTs = 0;
      emitDoubleTap();
    }

    let touchStartX = 0, touchStartY = 0, touchMoved = false;
    function onTouchStart(e) {
      if (e.touches && e.touches[0]) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchMoved = false;
      }
    }
    function onTouchMove(e) {
      if (e.touches && e.touches[0]) {
        if (Math.abs(e.touches[0].clientX - touchStartX) + Math.abs(e.touches[0].clientY - touchStartY) > 12) touchMoved = true;
      }
    }
    function onTouchEnd() {
      if (!touchMoved) handleTapGesture();
    }

    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);

    let disposed = false;
    let rafId = 0;
    let prevTs = performance.now();

    function drawFallbackPortrait(cx, cy, R, t, yaw, pitch, dprScale) {
      ctx.save();
      const s = R * 2.02;
      ctx.translate(cx + yaw * R * 0.08, cy + pitch * R * 0.06);
      ctx.beginPath();
      ctx.ellipse(0, 0, R * 0.78, R * 0.88, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(avatarImg, -s * 0.5, -s * 0.5, s, s);
      // Soft reactive mouth tint in fallback
      if (smoothLipOpen > 0.05) {
        const mx = 0;
        const my = (LM.mouthY - 0.5) * s;
        ctx.fillStyle = `rgba(24,10,12,${(smoothLipOpen * 0.85).toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(mx, my + smoothLipOpen * R * 0.03, R * 0.14, R * 0.045 * smoothLipOpen, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function frame(ts) {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.008, (ts - prevTs) / 1000));
      prevTs = ts;
      const t = ts / 1000;

      // Smooth palette blending
      const basePal = PALETTES[state] || PALETTES.idle;
      const pTheme = PERSONA_THEMES[activePersona] || PERSONA_THEMES.neuralog;
      const targetPal = state === 'idle' ? { ...basePal, ...pTheme } : basePal;
      curPal.primary = lerpRgb(curPal.primary, targetPal.primary, 0.07);
      curPal.secondary = lerpRgb(curPal.secondary, targetPal.secondary, 0.07);
      curPal.glow = lerpRgb(curPal.glow, targetPal.glow, 0.07);
      curPal.iris = lerpRgb(curPal.iris, targetPal.iris, 0.09);
      curPal.speed = lerp(curPal.speed, basePal.speed, 0.07);
      curPal.browLift = lerp(curPal.browLift, basePal.browLift, 0.08);
      curPal.browTilt = lerp(curPal.browTilt, basePal.browTilt, 0.08);

      // STRICT AUDIO-LOCKED lip-sync smoothing (NO fake syllables before voice starts!)
      smoothLipOpen = lerp(smoothLipOpen, targetLipOpen, targetLipOpen > smoothLipOpen ? 0.58 : 0.44);
      smoothLipWidth = lerp(smoothLipWidth, targetLipWidth, 0.36);
      smoothLipRound = lerp(smoothLipRound, targetLipRound, 0.40);
      smoothLipFric = lerp(smoothLipFric, targetLipFric, 0.42);
      smoothLipEnergy = lerp(smoothLipEnergy, targetLipEnergy, 0.44);
      if (smoothLipOpen < 0.008 && targetLipOpen < 0.008) smoothLipOpen = 0;

      // Decay quickly so pauses between words close lips cleanly
      targetLipOpen *= 0.72;
      targetLipRound *= 0.72;
      targetLipFric *= 0.68;
      targetLipEnergy *= 0.74;
      smoothAudio = lerp(smoothAudio, Math.max(targetAudio, smoothLipEnergy * 0.9), 0.22);
      targetAudio *= 0.84;
      smoothVision = lerp(smoothVision, visionActive ? 1 : 0, 0.08);

      // Human prosody detector: voice emphasis peaks drive asymmetric brows, cheek warmth & head micro-nods!
      const dE = smoothLipEnergy - prevEnergyForProsody;
      prevEnergyForProsody = smoothLipEnergy;
      if (smoothLipEnergy > 0.08) {
        speakingActiveMs += dt * 1000;
        if (dE > 0.14 && ts - lastEmphasisTs > 650) {
          lastEmphasisTs = ts;
          const asym = Math.sin(t * 2.3) > 0 ? 1 : -1;
          browEmphasisL = Math.max(browEmphasisL, 0.0052 + (asym > 0 ? 0.0018 : 0.0));
          browEmphasisR = Math.max(browEmphasisR, 0.0052 + (asym < 0 ? 0.0018 : 0.0));
          if (smoothLipEnergy > 0.38 && nodTimer <= 0) triggerNod(0.32, 1);
        }
      } else {
        // Organic breath-pause blink after > 1.2s of active speech
        if (speakingActiveMs > 1200 && ts - lastPauseBlinkTs > 2200) {
          lastPauseBlinkTs = ts;
          triggerBlink(false);
        }
        speakingActiveMs = 0;
      }
      browEmphasisL *= 0.92;
      browEmphasisR *= 0.92;

      // Micro-saccades + gaze tracking
      if (ts > nextSaccadeTs) {
        saccadeX = (Math.random() - 0.5) * 0.18;
        saccadeY = (Math.random() - 0.5) * 0.10;
        nextSaccadeTs = ts + 1400 + Math.random() * 2400;
      }
      const extActive = ts - externalGazeTs < 4500;
      // Attentive eye-contact while speaking: gently pulls gaze toward user with organic micro-saccades
      const baseGx = extActive ? (state === 'speaking' ? externalGazeX * 0.45 : externalGazeX) : saccadeX;
      const baseGy = extActive ? (state === 'speaking' ? externalGazeY * 0.45 : externalGazeY) : saccadeY;
      const gxTgt = clamp(baseGx + (state === 'thinking' ? 0.22 : 0), -1, 1);
      const gyTgt = clamp(baseGy + (state === 'thinking' ? -0.18 : 0), -1, 1);
      gazeX = lerp(gazeX, gxTgt, 0.11);
      gazeY = lerp(gazeY, gyTgt, 0.11);
      const pupilTgt = state === 'listening' ? 0.62 : (state === 'speaking' ? (0.34 + smoothLipEnergy * 0.35) : (tone === 'warm' ? 0.55 : 0.22));
      pupilDilate = lerp(pupilDilate, clamp(pupilTgt, 0.08, 0.92), 0.08);

      // Organic head rotation (yaw/pitch/roll) + nod & shake gestures
      const idleYaw = Math.sin(t * 0.46) * 0.058;
      const idlePitch = Math.sin(t * 0.33 + 1.1) * 0.030;
      const speakNod = state === 'speaking' ? Math.sin(t * 3.1) * 0.025 + smoothLipEnergy * 0.025 : 0;
      const listenTilt = state === 'listening' ? 0.048 : (state === 'speaking' ? Math.sin(t * 1.4) * 0.024 : 0);

      let gesturePitch = 0;
      if (nodTimer > 0) {
        nodTimer = Math.max(0, nodTimer - dt);
        const p = 1.0 - (nodTimer / nodDuration);
        const env = Math.sin(p * Math.PI);
        gesturePitch = Math.sin(p * Math.PI * 2.0 * nodFreq) * env * 0.095 * nodStrength;
      }
      let gestureYaw = 0;
      if (shakeTimer > 0) {
        shakeTimer = Math.max(0, shakeTimer - dt);
        const p = 1.0 - (shakeTimer / shakeDuration);
        const env = Math.sin(p * Math.PI);
        gestureYaw = Math.sin(p * Math.PI * 4.0) * env * 0.11 * shakeStrength;
      }

      // Context-aware gentle Duchenne smile + tone expression (neutral | question | warm | focus)
      const toneSmileBonus = tone === 'warm' ? 0.28 : (tone === 'question' ? 0.12 : (tone === 'focus' ? -0.12 : 0));
      const baseSmile = clamp((state === 'listening' ? 0.48 : (state === 'idle' ? 0.26 : (state === 'speaking' ? (0.16 + smoothLipEnergy * 0.24) : 0.04))) + toneSmileBonus, 0, 1);
      smoothSmile = lerp(smoothSmile, Math.max(baseSmile, targetSmile), 0.09);
      targetSmile = lerp(targetSmile, baseSmile, 0.03);
      cheekRaise = lerp(cheekRaise, clamp(smoothSmile * 0.78 + (browEmphasisL + browEmphasisR) * 24, 0, 1), 0.10);
      eyeSquint = lerp(eyeSquint, clamp(smoothSmile * 0.58 + (state === 'listening' ? 0.12 : 0), 0, 0.85), 0.09);
      const toneRoll = tone === 'question' ? 0.032 : 0;
      const toneBrowL = tone === 'question' ? 0.0046 : (tone === 'focus' ? -0.0028 : 0);
      const toneBrowR = tone === 'question' ? 0.0012 : (tone === 'focus' ? -0.0028 : 0);

      if (!dragging) {
        dragOffX *= 0.988;
        dragOffY *= 0.988;
      }
      headRotY = lerp(headRotY, clamp(gazeX * 0.17 + idleYaw + dragOffY + gestureYaw, -0.34, 0.34), 0.09);
      headRotX = lerp(headRotX, clamp(gazeY * 0.10 + idlePitch + speakNod + dragOffX + gesturePitch, -0.22, 0.22), 0.11);
      const roll = Math.sin(t * 0.39) * 0.015 + listenTilt + toneRoll;
      const breath = Math.sin(t * 1.45) * 0.5 + 0.5;

      // Blink state machine
      if (blinkPhase === 0 && ts >= nextBlinkTs) {
        blinkPhase = 1;
        pendingDoubleBlink = Math.random() < 0.22;
      }
      if (blinkPhase === 1) {
        blinkVal += dt * 11.5;
        if (blinkVal >= 1.0) { blinkVal = 1.0; blinkPhase = 2; }
      } else if (blinkPhase === 2) {
        blinkVal -= dt * 7.8;
        if (blinkVal <= 0.0) {
          blinkVal = 0.0;
          blinkPhase = 0;
          nextBlinkTs = pendingDoubleBlink
            ? ts + 160 + Math.random() * 120
            : ts + 2800 + Math.random() * 3200;
          pendingDoubleBlink = false;
        }
      }

      // --- PASS 2: COMPOSITE CANVAS ---
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.5;
      const R = Math.min(width, height) * 0.44;
      const dprScale = Math.min(width, height) / 360;

      // 1. Volumetric aura behind avatar (ultra-soft, zero harsh edge circle)
      const auraR = R * (1.12 + smoothAudio * 0.14 + breath * 0.02);
      const aura = ctx.createRadialGradient(cx, cy - R * 0.03, R * 0.12, cx, cy, auraR);
      aura.addColorStop(0, rgba(curPal.glow, 0.16 + smoothAudio * 0.14));
      aura.addColorStop(0.42, rgba(curPal.primary, 0.06 + smoothAudio * 0.06));
      aura.addColorStop(0.74, rgba(curPal.secondary, 0.025));
      aura.addColorStop(1, 'rgba(2,3,7,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Ultra-fine 3D tilted holographic orbital rings BEHIND silhouette
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < 3; i++) {
        ctx.save();
        const speed = (i % 2 === 0 ? 1 : -1) * (0.14 + i * 0.08) * curPal.speed;
        const tilt = i === 0 ? 0.26 : (i === 1 ? -0.34 : 0.04);
        ctx.rotate(tilt + headRotY * 0.18);
        const rx = R * (0.94 + i * 0.075);
        const ry = R * (0.34 + i * 0.19);
        const dashOff = t * speed * 120;
        ctx.setLineDash(i === 1 ? [14 * dprScale, 12 * dprScale] : [48 * dprScale, 26 * dprScale]);
        ctx.lineDashOffset = dashOff;
        ctx.strokeStyle = rgba(i % 2 === 0 ? curPal.secondary : curPal.primary, 0.16 + smoothAudio * 0.15);
        ctx.lineWidth = (0.85 - i * 0.14) * dprScale;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 3. Sonar acoustic arcs at temples during listening or speaking
      if (state === 'listening' || state === 'speaking' || smoothAudio > 0.12) {
        const amp = state === 'listening' ? 0.55 + smoothAudio * 0.45 : smoothAudio;
        for (const side of [-1, 1]) {
          for (let k = 0; k < 3; k++) {
            const p = ((t * (1.2 + curPal.speed * 0.5) + k * 0.33) % 1);
            const ar = R * (0.68 + p * 0.38);
            const a = (1 - p) * amp * 0.52;
            ctx.strokeStyle = rgba(k % 2 === 0 ? curPal.secondary : curPal.primary, a);
            ctx.lineWidth = 1.35 * dprScale;
            ctx.beginPath();
            ctx.arc(cx, cy - R * 0.02, ar, side < 0 ? Math.PI - 0.52 : -0.52, side < 0 ? Math.PI + 0.52 : 0.52);
            ctx.stroke();
          }
        }
      }

      // 4. Pass 1 — WebGL 3D Living Super-Luxury Avatar (v36.0 audio-locked formant visemes + human expressions)
      if (imgReady && glAvatar) {
        const browBreath = Math.sin(t * 2.1) * 0.0012;
        glAvatar.render({
          yaw: headRotY,
          pitch: headRotX,
          roll,
          breath,
          lipOpen: smoothLipOpen,
          lipWidth: smoothLipWidth,
          lipRound: smoothLipRound,
          lipFric: smoothLipFric,
          lipEnergy: smoothLipEnergy,
          zoom: 1.16 + smoothAudio * 0.022 + (state === 'speaking' || state === 'listening' ? 0.014 : 0),
          time: t,
          audio: smoothAudio,
          blink: blinkVal,
          gazeX,
          gazeY,
          browL: curPal.browLift + browEmphasisL + toneBrowL + (nodTimer > 0 ? 0.0038 : 0) + browBreath,
          browR: curPal.browLift + browEmphasisR + toneBrowR + (nodTimer > 0 ? 0.0032 : 0) + browBreath * 0.85,
          browTilt: curPal.browTilt,
          smile: smoothSmile,
          cheekRaise,
          eyeSquint,
          pupilDilate,
          vision: smoothVision,
          primary: rgbNorm(curPal.primary),
          secondary: rgbNorm(curPal.secondary),
          irisColor: rgbNorm(curPal.iris),
        });
        ctx.drawImage(glAvatar.canvas, 0, 0, width, height);
      } else if (imgReady) {
        drawFallbackPortrait(cx, cy, R, t, headRotY, headRotX, dprScale);
      } else {
        // Minimal luminous core ring during first ms before texture decode
        const lr = R * 0.28 * (0.94 + Math.sin(t * 4) * 0.06);
        ctx.strokeStyle = rgba(curPal.secondary, 0.55);
        ctx.lineWidth = 2.0 * dprScale;
        ctx.beginPath();
        ctx.arc(cx, cy, lr, t * 2, t * 2 + Math.PI * 1.45);
        ctx.stroke();
      }

      // 5. Delicate bokeh particles orbiting margins (never blocking face center)
      for (const pt of particles) {
        const a = pt.a + t * pt.speed;
        const px = cx + Math.cos(a) * width * pt.rad + headRotY * R * 0.14;
        const py = cy + pt.y * height + Math.sin(t * 0.9 + pt.phase) * R * 0.04;
        const tw = 0.35 + 0.65 * Math.sin(t * 2.0 + pt.phase);
        const pc = pt.gold ? curPal.primary : curPal.secondary;
        ctx.fillStyle = rgba(pc, (0.20 + smoothAudio * 0.22) * tw);
        ctx.beginPath();
        ctx.arc(px, py, pt.size * dprScale, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);

    const api = {
      setState(nextState) {
        state = PALETTES[nextState] ? nextState : 'idle';
      },
      setPersona(key) {
        const raw = String(key || '').toLowerCase();
        const k = raw === 'jarvis' ? 'neuralog' : raw;
        if (PERSONA_THEMES[k]) {
          activePersona = k;
          targetAudio = Math.max(targetAudio, 0.72);
          triggerBlink(true);
        }
      },
      getPersona() { return activePersona; },
      getState() { return state; },
      setAudioLevel(lvl) {
        const v = Number(lvl) || 0;
        if (v > targetAudio) targetAudio = clamp(v, 0, 1);
        // Auto-nod gently while actively listening to Mirco speak!
        if (state === 'listening' && v > 0.24 && performance.now() - lastAutoNodTs > 2400) {
          lastAutoNodTs = performance.now();
          triggerNod(0.62, 1);
        }
      },
      nod(strength = 1.0, count = 2) { triggerNod(strength, count); },
      shake(strength = 1.0) { triggerShake(strength); },
      setSmile(amount = 0.4) { targetSmile = clamp(Number(amount) || 0, 0, 1); },
      setTone(nextTone = 'neutral') {
        const ok = ['neutral', 'question', 'warm', 'focus'];
        tone = ok.includes(nextTone) ? nextTone : 'neutral';
      },
      setLipSync(open, widthArg = 0, energy = 0, roundArg = 0, fricArg = 0) {
        targetLipOpen = clamp(Number(open) || 0, 0, 1);
        targetLipWidth = clamp(Number(widthArg) || 0, -1, 1);
        targetLipEnergy = clamp(Number(energy) || 0, 0, 1);
        targetLipRound = clamp(Number(roundArg) || 0, 0, 1);
        targetLipFric = clamp(Number(fricArg) || 0, 0, 1);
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
      getDebugInfo() {
        return {
          version: '37.0',
          webglActive: Boolean(glAvatar),
          imgReady,
          imgSize: imgReady ? [avatarImg.naturalWidth, avatarImg.naturalHeight] : [0, 0],
          state,
          tone,
          pupilDilate: Number(pupilDilate.toFixed(3)),
          lipOpen: Number(smoothLipOpen.toFixed(3)),
          lipRound: Number(smoothLipRound.toFixed(3)),
          lipFric: Number(smoothLipFric.toFixed(3)),
          browEmphasis: Number((browEmphasisL + browEmphasisR).toFixed(4)),
          cheekRaise: Number(cheekRaise.toFixed(3)),
          blink: Number(blinkVal.toFixed(3)),
          gaze: [Number(gazeX.toFixed(3)), Number(gazeY.toFixed(3))],
          nodding: nodTimer > 0,
          smile: Number(smoothSmile.toFixed(3)),
          visionActive,
        };
      },
      destroy() {
        disposed = true;
        cancelAnimationFrame(rafId);
        if (ro) ro.disconnect();
        if (glAvatar) glAvatar.dispose();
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
    canvas.__neuralogCore = api;
    return api;
  };
})();
