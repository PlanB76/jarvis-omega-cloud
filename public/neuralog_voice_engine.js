/**
 * NEURALOG v20.0 — Full-Duplex Native Audio Engine (Gemini 3.1 Live WebSocket + Groq PCM 16kHz WAV Fallback)
 * Zero CDN, zero external deps. Works on Brave, Chrome, Edge, Firefox, Safari iOS, Android PWA & Native App.
 *
 * PRIMARY:  startLiveDuplex()   — Gemini 3.1 Flash Live native audio-to-audio via ephemeral token
 *           - 16kHz Int16 PCM mic streaming -> WebSocket
 *           - Gapless 24kHz Int16 PCM playback
 *           - Native server-side interruption / Barge-In
 *           - Real-time input/output transcriptions + neuralog_action tool calling
 *           - Zero API keys ever exposed to the browser!
 * FALLBACK: startVadListening() — Universal PCM 16kHz WAV + 500ms Pre-Roll -> Groq whisper-large-v3-turbo
 */
(function () {
  const SILENT_WAV_DATA_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const TARGET_SR = 16000;
  const OUTPUT_SR = 24000;
  const SILENCE_MS = 950;
  const MIN_SPEECH_MS = 300;
  const MAX_SPEECH_MS = 22000;
  const PRE_ROLL_SEC = 0.5;
  const BARGE_RMS_THRESHOLD = 0.065;
  const BARGE_STREAK_FRAMES = 5;

  let masterAudio = null;
  let sharedAudioCtx = null;
  let audioUnlocked = false;

  // Shared mic/graph state (VAD mode)
  let micStream = null;
  let micTrack = null;
  let sourceNode = null;
  let analyserNode = null;
  let processorNode = null;
  let zeroGainNode = null;
  let vadActive = false;

  let isRecording = false;
  let speechStartTs = 0;
  let lastVoiceTs = 0;
  let noiseFloor = 0.004;
  let lastRms = 0;
  let bargeStreak = 0;
  let sendingStt = false;

  let preRollChunks = [];
  let preRollSamples = 0;
  let speechChunks = [];
  let speechSamples = 0;

  let lastClapMs = 0;
  let prevPeak = 0;
  let lastClapTriggerMs = 0;
  let freqBuf = null;

  // Live Full-Duplex state (Gemini 3.1 Flash Live)
  let liveActive = false;
  let liveWs = null;
  let liveStream = null;
  let liveTrack = null;
  let liveSource = null;
  let liveProc = null;
  let liveZeroGain = null;
  let liveNextPlayTime = 0;
  let liveActiveSources = new Set();
  let liveSpeaking = false;
  let liveClosingIntentionally = false;
  let liveUserTranscript = '';
  let liveBotTranscript = '';
  let liveHooks = null;

  function getAudioContextClass() {
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function prepareGesture() {
    try {
      const AC = getAudioContextClass();
      if (AC && (!sharedAudioCtx || sharedAudioCtx.state === 'closed')) {
        sharedAudioCtx = new AC();
      }
      if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    } catch {}
    try {
      if (!masterAudio) {
        masterAudio = new Audio();
        masterAudio.preload = 'auto';
        masterAudio.playsInline = true;
      }
      if (!audioUnlocked && masterAudio.paused) {
        masterAudio.muted = true;
        masterAudio.src = SILENT_WAV_DATA_URI;
        const p = masterAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            try { masterAudio.pause(); masterAudio.currentTime = 0; } catch {}
            masterAudio.muted = false;
            audioUnlocked = true;
          }).catch(() => {
            masterAudio.muted = false;
          });
        } else {
          masterAudio.muted = false;
        }
      }
    } catch {}
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.resume();
    } catch {}
  }

  function unlockAudio() {
    prepareGesture();
  }

  async function ensureAudioRunning() {
    try {
      const AC = getAudioContextClass();
      if (AC && (!sharedAudioCtx || sharedAudioCtx.state === 'closed')) sharedAudioCtx = new AC();
      if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
        await sharedAudioCtx.resume();
      }
      return sharedAudioCtx?.state || 'none';
    } catch {
      return sharedAudioCtx?.state || 'error';
    }
  }

  function isLocalhostHost() {
    const h = String(location.hostname || '');
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
  }

  function mapMicError(err) {
    const name = String(err?.name || '');
    const msg = String(err?.message || '');
    const rawError = `${name || 'Error'}: ${msg}`.trim().slice(0, 120);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied|not allowed/i.test(msg)) {
      return { ok: false, code: 'not_allowed', rawError, message: 'MICROFONO NEGATO · CONSENTI DAL BROWSER' };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /not found|no device/i.test(msg)) {
      return { ok: false, code: 'no_device', rawError, message: 'NESSUN MICROFONO TROVATO SUL DEVICE' };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || /could not start|busy|in use/i.test(msg)) {
      return { ok: false, code: 'busy', rawError, message: 'MICROFONO OCCUPATO DA UN ALTRA APP' };
    }
    if (name === 'SecurityError' || /secure context|https/i.test(msg)) {
      return { ok: false, code: 'insecure_context', rawError, message: 'SERVE HTTPS PER ATTIVARE IL MICROFONO' };
    }
    return { ok: false, code: 'mic_error', rawError, message: (msg || 'ERRORE ATTIVAZIONE MICROFONO').slice(0, 64).toUpperCase() };
  }

  async function acquireMicrophoneStream() {
    try {
      const s1 = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      return { ok: true, stream: s1 };
    } catch (err1) {
      const name1 = String(err1?.name || '');
      if (name1 === 'NotAllowedError' || name1 === 'PermissionDeniedError' || name1 === 'SecurityError') {
        return mapMicError(err1);
      }
      // Retry with bare { audio: true } for drivers/devices that reject constraints
      try {
        const s2 = await navigator.mediaDevices.getUserMedia({ audio: true });
        return { ok: true, stream: s2 };
      } catch (err2) {
        return mapMicError(err2);
      }
    }
  }

  function isGarbageTranscript(txt, avgRms = 1) {
    const t = String(txt || '').trim();
    if (t.length < 2) return true;
    if (/^[\s.,!?;:…\-–—'"()\[\]]+$/.test(t)) return true;
    if (/^(\[[^\]]*\]|\([^)]*\))$/.test(t)) return true;
    const low = t.toLowerCase().replace(/[.!,?]+$/g, '').trim();
    if (/^(sottotitoli|subtitles|thank you for watching|thanks for watching|grazie per la visione|amara\.org|mbc|sottotitoli creati dalla comunità amara\.org)$/i.test(low)) {
      return true;
    }
    // Filter common bare Whisper silence hallucinations when signal energy is very low
    if (avgRms < 0.014 && /^(thank you|thanks|grazie|you|yes|bye|okay|ok|uh|um|hm|hmm)$/i.test(low)) {
      return true;
    }
    return false;
  }

  function concatFloat32(chunks, totalLen) {
    const out = new Float32Array(totalLen);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (offset + c.length > totalLen) {
        out.set(c.subarray(0, totalLen - offset), offset);
        break;
      }
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  function downsampleTo16k(samples, inputSr) {
    if (!inputSr || inputSr === TARGET_SR) return samples;
    const ratio = inputSr / TARGET_SR;
    const outLen = Math.max(1, Math.floor(samples.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = samples[idx] || 0;
      const s1 = idx + 1 < samples.length ? samples[idx + 1] : s0;
      out[i] = s0 + (s1 - s0) * frac;
    }
    return out;
  }

  function floatToInt16Bytes(samples, gain = 1.0) {
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) {
      let s = samples[i] * gain;
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(i * 2, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
    }
    return bytes;
  }

  function encodeWav16k(chunks, totalSamples, inputSr) {
    const merged = concatFloat32(chunks, totalSamples);
    const down = downsampleTo16k(merged, inputSr);

    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < down.length; i++) {
      const v = down[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sumSq += v * v;
    }
    const avgRms = down.length ? Math.sqrt(sumSq / down.length) : 0;
    let gain = 1.0;
    if (peak > 0.005 && peak < 0.25) {
      gain = Math.min(4.0, 0.72 / peak);
    }

    const pcmBytes = floatToInt16Bytes(down, gain);
    const dataBytes = pcmBytes.length;
    const buf = new Uint8Array(44 + dataBytes);
    const view = new DataView(buf.buffer);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, TARGET_SR, true);
    view.setUint32(28, TARGET_SR * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);
    buf.set(pcmBytes, 44);
    return { wavBytes: buf, avgRms };
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function resetRecordingBuffers() {
    isRecording = false;
    speechChunks = [];
    speechSamples = 0;
  }

  // ─── PRIMARY: Gemini 3.1 Flash Live Native Audio-to-Audio Full-Duplex ──────

  function clearLivePlaybackQueue() {
    for (const s of liveActiveSources) {
      try { s.onended = null; s.stop(); } catch {}
    }
    liveActiveSources.clear();
    liveNextPlayTime = 0;
    if (liveSpeaking) {
      liveSpeaking = false;
      liveHooks?.onSpeakingChange?.(false);
    }
  }

  function enqueueLivePcm24k(base64Data) {
    if (!sharedAudioCtx || !base64Data) return;
    try {
      const bytes = base64ToUint8(base64Data);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (sampleCount <= 0) return;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const f32 = new Float32Array(sampleCount);
      let sumSq = 0;
      for (let i = 0; i < sampleCount; i++) {
        const s = view.getInt16(i * 2, true) / 32768;
        f32[i] = s;
        sumSq += s * s;
      }
      const outLvl = Math.min(1, Math.pow(Math.sqrt(sumSq / sampleCount) * 6, 0.7));
      liveHooks?.onLevel?.(outLvl, outLvl);

      const ab = sharedAudioCtx.createBuffer(1, sampleCount, OUTPUT_SR);
      ab.getChannelData(0).set(f32);
      const src = sharedAudioCtx.createBufferSource();
      src.buffer = ab;
      src.connect(sharedAudioCtx.destination);

      const now = sharedAudioCtx.currentTime;
      if (liveNextPlayTime < now + 0.02) liveNextPlayTime = now + 0.03;
      src.start(liveNextPlayTime);
      liveNextPlayTime += ab.duration;

      if (!liveSpeaking) {
        liveSpeaking = true;
        liveHooks?.onSpeakingChange?.(true);
        liveHooks?.onStatus?.('◉ LIVE · NEURALOG PARLA', 'speaking');
      }
      liveActiveSources.add(src);
      src.onended = () => {
        liveActiveSources.delete(src);
        if (liveActiveSources.size === 0 && liveSpeaking) {
          liveSpeaking = false;
          liveHooks?.onSpeakingChange?.(false);
          if (liveActive) liveHooks?.onStatus?.('● LIVE FULL-DUPLEX · TI ASCOLTO', 'listening');
        }
      };
    } catch {}
  }

  async function startLiveDuplex(hooks = {}) {
    if (liveActive) {
      await ensureAudioRunning();
      return { ok: true, mode: 'gemini-live', alreadyActive: true, audioState: sharedAudioCtx?.state || 'running' };
    }
    if (!window.isSecureContext && !isLocalhostHost()) {
      return { ok: false, code: 'insecure_context', message: 'SERVE HTTPS PER ATTIVARE IL MICROFONO' };
    }
    const AC = getAudioContextClass();
    if (!navigator.mediaDevices?.getUserMedia || !AC || typeof WebSocket === 'undefined') {
      return { ok: false, code: 'unsupported', message: 'BROWSER SENZA SUPPORTO LIVE AUDIO' };
    }

    liveHooks = hooks;
    const { isLocal, apiFetch, mode = 'assistant', targetLang = 'en', voice = 'Aoede', onStatus, onLevel, onLiveTranscript, onToolCall, onEnded, onLiveFallback } = hooks;

    // 1. Synchronously ensure AudioContext started inside gesture
    try {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') sharedAudioCtx = new AC();
      if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    } catch {}

    // 2 & 3. Acquire real microphone stream + mint ephemeral token IN PARALLEL (zero API key in browser!)
    const tokenPromise = (async () => {
      try {
        const ac = new AbortController();
        const tTimer = setTimeout(() => ac.abort(), 7000);
        const tokenBody = JSON.stringify({ voice: voice || 'Aoede', mode: mode || 'assistant', targetLang: targetLang || 'en' });
        const tRes = isLocal
          ? await fetch('/api/live/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: tokenBody, signal: ac.signal })
          : await apiFetch('/api/live/token', { method: 'POST', body: tokenBody, signal: ac.signal });
        clearTimeout(tTimer);
        if (tRes && tRes.ok) return await tRes.json();
      } catch {}
      return null;
    })();

    const micPromise = acquireMicrophoneStream();

    const [micRes, tokRes] = await Promise.all([micPromise, tokenPromise]);
    if (!micRes?.ok || !micRes.stream) {
      return micRes?.ok === false ? micRes : { ok: false, code: 'mic_error', message: 'ERRORE ATTIVAZIONE MICROFONO' };
    }
    const stream = micRes.stream;
    const tok = tokRes || null;

    const track = stream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!track) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      return { ok: false, code: 'no_live_track', message: 'TRACCIA MICROFONO NON ATTIVA' };
    }

    if (!tok?.ok || !tok?.token || !tok?.wsUrl) {
      // CRITICAL: keep mic stream alive so Groq fallback reuses it without a second getUserMedia!
      return { ok: false, code: 'live_fallback', stream, message: 'LIVE NON DISPONIBILE · USO GROQ' };
    }

    // 4. Open constrained Gemini Live WebSocket and wait for setupComplete
    const wsUrl = `${tok.wsUrl}?access_token=${encodeURIComponent(tok.token)}`;
    let ws = null;
    const setupOk = await new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => { try { ws?.close(); } catch {} done(false); }, 6500);
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        return done(false);
      }
      ws.addEventListener('open', () => {
        try {
          ws.send(JSON.stringify({ setup: { model: tok.model || 'models/gemini-3.1-flash-live-preview' } }));
        } catch { done(false); }
      });
      ws.addEventListener('message', async (ev) => {
        if (settled) return;
        let txt = '';
        try {
          if (typeof ev.data === 'string') txt = ev.data;
          else if (ev.data instanceof Blob) txt = await ev.data.text();
          else txt = new TextDecoder().decode(ev.data);
          const msg = JSON.parse(txt);
          if (msg.setupComplete !== undefined) return done(true);
        } catch {}
      });
      ws.addEventListener('close', () => done(false));
      ws.addEventListener('error', () => done(false));
    });

    if (!setupOk || !ws || ws.readyState !== WebSocket.OPEN) {
      try { ws?.close(); } catch {}
      // Keep mic stream alive for instant Groq fallback!
      return { ok: false, code: 'live_fallback', stream, message: 'LIVE TIMEOUT · USO GROQ' };
    }

    // 5. Wire full-duplex streaming messages & mic PCM 16kHz input
    liveWs = ws;
    liveStream = stream;
    liveTrack = track;
    liveActive = true;
    liveClosingIntentionally = false;
    liveUserTranscript = '';
    liveBotTranscript = '';
    liveNextPlayTime = 0;

    liveTrack.onended = () => {
      if (!liveActive) return;
      stopLiveDuplex();
      onEnded?.('MICROFONO DISCONNESSO DAL DEVICE');
    };

    ws.addEventListener('message', async (ev) => {
      if (!liveActive) return;
      try {
        const txt = typeof ev.data === 'string'
          ? ev.data
          : (ev.data instanceof Blob ? await ev.data.text() : new TextDecoder().decode(ev.data));
        const msg = JSON.parse(txt);

        // Handle synchronous function calls (neuralog_action)
        if (msg.toolCall?.functionCalls?.length) {
          const responses = [];
          for (const fc of msg.toolCall.functionCalls) {
            onStatus?.('◈ ESEGUO AZIONE NEURALOG...', 'osint');
            let resultTxt = 'Azione completata.';
            if (typeof onToolCall === 'function') {
              try {
                const out = await onToolCall(fc.name, fc.args || {});
                resultTxt = String(out || 'Fatto.').slice(0, 1200);
              } catch (e) {
                resultTxt = `Errore azione: ${String(e?.message || e).slice(0, 120)}`;
              }
            }
            responses.push({ id: fc.id, name: fc.name, response: { result: resultTxt } });
          }
          if (liveWs && liveWs.readyState === WebSocket.OPEN) {
            liveWs.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
          }
          return;
        }

        const sc = msg.serverContent;
        if (!sc) return;

        // Instant server-side Barge-In
        if (sc.interrupted === true) {
          clearLivePlaybackQueue();
          onStatus?.('● INTERROTTA · TI ASCOLTO', 'listening');
          return;
        }

        // Process ALL parts (audio + transcripts can arrive together!)
        if (sc.modelTurn?.parts?.length) {
          for (const part of sc.modelTurn.parts) {
            if (part.inlineData?.data && /audio\/pcm/i.test(part.inlineData.mimeType || 'audio/pcm')) {
              enqueueLivePcm24k(part.inlineData.data);
            }
          }
        }
        if (sc.inputTranscription?.text) {
          liveUserTranscript += sc.inputTranscription.text;
          onLiveTranscript?.({ role: 'user', text: liveUserTranscript.trim(), turnComplete: false });
        }
        if (sc.outputTranscription?.text) {
          liveBotTranscript += sc.outputTranscription.text;
          onLiveTranscript?.({ role: 'assistant', text: liveBotTranscript.trim(), turnComplete: false });
        }
        if (sc.turnComplete) {
          if (liveBotTranscript.trim()) {
            onLiveTranscript?.({ role: 'assistant', text: liveBotTranscript.trim(), turnComplete: true });
          }
          liveUserTranscript = '';
          liveBotTranscript = '';
        }
      } catch {}
    });

    ws.addEventListener('close', () => {
      if (!liveActive || liveClosingIntentionally) return;
      stopLiveDuplex();
      onLiveFallback?.();
    });

    try {
      if (sharedAudioCtx.state === 'suspended') {
        try { await sharedAudioCtx.resume(); } catch {}
      }
      const inputSr = sharedAudioCtx.sampleRate || 48000;
      liveSource = sharedAudioCtx.createMediaStreamSource(liveStream);
      liveProc = sharedAudioCtx.createScriptProcessor(2048, 1, 1);
      liveZeroGain = sharedAudioCtx.createGain();
      liveZeroGain.gain.value = 0;

      liveSource.connect(liveProc);
      liveProc.connect(liveZeroGain);
      liveZeroGain.connect(sharedAudioCtx.destination);

      liveProc.onaudioprocess = (ev) => {
        if (!liveActive || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
        const raw = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < raw.length; i++) sumSq += raw[i] * raw[i];
        const rms = Math.sqrt(sumSq / raw.length);
        lastRms = rms;
        if (!liveSpeaking) {
          const lvl = Math.min(1, Math.pow(rms * 24, 0.75));
          onLevel?.(lvl, rms);
        }
        const down = downsampleTo16k(raw, inputSr);
        const pcm = floatToInt16Bytes(down, 1.0);
        try {
          liveWs.send(JSON.stringify({
            realtimeInput: {
              audio: {
                mimeType: 'audio/pcm;rate=16000',
                data: uint8ToBase64(pcm),
              },
            },
          }));
        } catch {}
      };

      return { ok: true, mode: 'gemini-live', audioState: sharedAudioCtx.state, micLabel: track.label || '', voice: tok.voice || 'Aoede' };
    } catch (err) {
      stopLiveDuplex();
      return { ok: false, code: 'live_fallback', message: String(err?.message || 'live_audio_err').slice(0, 60) };
    }
  }

  function sendLiveText(text) {
    const clean = String(text || '').trim();
    if (!liveActive || !liveWs || liveWs.readyState !== WebSocket.OPEN || !clean) return false;
    try {
      liveWs.send(JSON.stringify({ realtimeInput: { text: clean } }));
      return true;
    } catch {
      return false;
    }
  }

  let visionStream = null;
  let visionTimer = null;
  let visionGazeTimer = null;
  let visionVideoEl = null;

  function captureVisionSnapshot(maxW = 640, quality = 0.72) {
    if (!visionStream || !visionVideoEl) return null;
    const vw = visionVideoEl.videoWidth || 0;
    const vh = visionVideoEl.videoHeight || 0;
    if (!vw || !vh) return null;
    const scale = Math.min(1, maxW / vw);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(160, Math.round(vw * scale));
    canvas.height = Math.max(120, Math.round(vh * scale));
    try {
      const ctx = canvas.getContext('2d');
      ctx.drawImage(visionVideoEl, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const comma = dataUrl.indexOf(',');
      if (comma > 0) return { mimeType: 'image/jpeg', base64: dataUrl.slice(comma + 1) };
    } catch {}
    return null;
  }

  async function startLiveVision({ mode = 'camera', videoEl = null, onState = null, onGaze = null } = {}) {
    if (visionStream) return { ok: true, alreadyActive: true, mode: 'camera' };
    try {
      let stream = null;
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      const wantScreen = mode === 'screen';
      if (wantScreen && navigator.mediaDevices?.getDisplayMedia) {
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5, width: { ideal: 960 } }, audio: false });
        } catch {
          return { ok: false, error: 'screen_canceled' };
        }
      }
      if (!stream && navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'user' }, width: { ideal: isMobile ? 480 : 640 }, height: { ideal: isMobile ? 360 : 480 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      }
      if (!stream) return { ok: false, error: 'no_video_source' };

      visionStream = stream;
      visionVideoEl = videoEl || document.createElement('video');
      visionVideoEl.muted = true;
      visionVideoEl.playsInline = true;
      visionVideoEl.srcObject = stream;
      try { await visionVideoEl.play(); } catch {}
      visionVideoEl.classList?.remove('hidden');

      const vTrack = stream.getVideoTracks()[0];
      if (vTrack) {
        vTrack.onended = () => { stopLiveVision(); onState?.(false); };
      }

      if (typeof onGaze === 'function' && !wantScreen) {
        const gCanvas = document.createElement('canvas');
        gCanvas.width = 32;
        gCanvas.height = 24;
        const gCtx = gCanvas.getContext('2d', { willReadFrequently: true });
        let prevLuma = null;
        visionGazeTimer = setInterval(() => {
          if (!visionStream || !visionVideoEl || visionVideoEl.readyState < 2) return;
          try {
            gCtx.drawImage(visionVideoEl, 0, 0, 32, 24);
            const data = gCtx.getImageData(0, 0, 32, 24).data;
            let sumW = 0, sumX = 0, sumY = 0;
            const curLuma = new Float32Array(32 * 24);
            for (let y = 0; y < 24; y++) {
              for (let x = 0; x < 32; x++) {
                const idx = y * 32 + x;
                const p = idx * 4;
                const lum = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
                curLuma[idx] = lum;
                if (prevLuma) {
                  const diff = Math.abs(lum - prevLuma[idx]);
                  if (diff > 11) {
                    sumW += diff;
                    sumX += (31 - x) * diff;
                    sumY += y * diff;
                  }
                }
              }
            }
            prevLuma = curLuma;
            if (sumW > 220) {
              const nx = ((sumX / sumW) / 31) * 2 - 1;
              const ny = ((sumY / sumW) / 23) * 2 - 1;
              onGaze(Math.max(-1, Math.min(1, nx * 1.25)), Math.max(-1, Math.min(1, ny * 1.15)));
            }
          } catch {}
        }, 90);
      }

      if (liveActive && liveWs && liveWs.readyState === WebSocket.OPEN) {
        const maxW = wantScreen ? 960 : 640;
        visionTimer = setInterval(() => {
          if (!liveActive || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
          const snap = captureVisionSnapshot(maxW, 0.68);
          if (snap) {
            try {
              liveWs.send(JSON.stringify({ realtimeInput: { video: { mimeType: snap.mimeType, data: snap.base64 } } }));
            } catch {}
          }
        }, 1000);
      }

      onState?.(true);
      return { ok: true, mode: wantScreen ? 'screen' : 'camera' };
    } catch (e) {
      stopLiveVision();
      return { ok: false, error: String(e?.message || e).slice(0, 80) };
    }
  }

  function stopLiveVision() {
    if (visionTimer) { clearInterval(visionTimer); visionTimer = null; }
    if (visionGazeTimer) { clearInterval(visionGazeTimer); visionGazeTimer = null; }
    if (visionStream) {
      visionStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      visionStream = null;
    }
    if (visionVideoEl) {
      try { visionVideoEl.srcObject = null; } catch {}
      visionVideoEl.classList?.add('hidden');
    }
  }

  function stopLiveDuplex() {
    liveClosingIntentionally = true;
    liveActive = false;
    stopLiveVision();
    clearLivePlaybackQueue();
    if (liveProc) {
      try { liveProc.onaudioprocess = null; liveProc.disconnect(); } catch {}
      liveProc = null;
    }
    if (liveSource) {
      try { liveSource.disconnect(); } catch {}
      liveSource = null;
    }
    if (liveZeroGain) {
      try { liveZeroGain.disconnect(); } catch {}
      liveZeroGain = null;
    }
    if (liveWs) {
      try { liveWs.close(); } catch {}
      liveWs = null;
    }
    if (liveTrack) {
      try { liveTrack.onended = null; } catch {}
      liveTrack = null;
    }
    if (liveStream) {
      liveStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      liveStream = null;
    }
    liveUserTranscript = '';
    liveBotTranscript = '';
  }

  // ─── FALLBACK: Universal PCM 16kHz WAV + 500ms Pre-Roll -> Groq Whisper ────

  async function startVadListening(hooks = {}) {
    if (vadActive) {
      await ensureAudioRunning();
      return {
        ok: true,
        alreadyActive: true,
        mode: 'groq-vad',
        audioState: sharedAudioCtx?.state || 'running',
        micLabel: micTrack?.label || '',
      };
    }

    if (!window.isSecureContext && !isLocalhostHost()) {
      return { ok: false, code: 'insecure_context', message: 'SERVE HTTPS PER ATTIVARE IL MICROFONO' };
    }
    const AC = getAudioContextClass();
    if (!navigator.mediaDevices?.getUserMedia || !AC) {
      return { ok: false, code: 'unsupported', message: 'BROWSER SENZA SUPPORTO MICROFONO WEB AUDIO' };
    }

    const { existingStream = null, onLevel, onTranscript, onStatus, onBargeIn, onDoubleClap, onEnded, isSpeakingFn, isBusyFn, apiFetch, isLocal } = hooks;

    try {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') sharedAudioCtx = new AC();
      if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    } catch {}

    let stream = null;
    if (existingStream && existingStream.getAudioTracks?.().some((t) => t.readyState === 'live')) {
      stream = existingStream;
    } else {
      const acq = await acquireMicrophoneStream();
      if (!acq?.ok || !acq.stream) return acq;
      stream = acq.stream;
    }

    const liveTrk = stream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!liveTrk) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      return { ok: false, code: 'no_live_track', message: 'TRACCIA MICROFONO NON ATTIVA' };
    }

    micStream = stream;
    micTrack = liveTrk;
    liveTrk.onended = () => {
      if (!vadActive) return;
      stopVadListening();
      if (typeof onEnded === 'function') onEnded('MICROFONO DISCONNESSO DAL DEVICE');
    };

    try {
      if (sharedAudioCtx.state === 'suspended') {
        try { await sharedAudioCtx.resume(); } catch {}
      }
      const inputSr = sharedAudioCtx.sampleRate || 48000;
      const maxPreRollSamples = Math.round(inputSr * PRE_ROLL_SEC);

      sourceNode = sharedAudioCtx.createMediaStreamSource(micStream);
      analyserNode = sharedAudioCtx.createAnalyser();
      analyserNode.fftSize = 512;
      freqBuf = new Uint8Array(analyserNode.frequencyBinCount);

      processorNode = sharedAudioCtx.createScriptProcessor(2048, 1, 1);
      zeroGainNode = sharedAudioCtx.createGain();
      zeroGainNode.gain.value = 0;

      sourceNode.connect(analyserNode);
      sourceNode.connect(processorNode);
      processorNode.connect(zeroGainNode);
      zeroGainNode.connect(sharedAudioCtx.destination);

      vadActive = true;
      noiseFloor = 0.004;
      lastRms = 0;
      bargeStreak = 0;
      preRollChunks = [];
      preRollSamples = 0;
      resetRecordingBuffers();

      const restoreListeningStatus = () => {
        if (vadActive && typeof onStatus === 'function') {
          onStatus('● IN ASCOLTO · GROQ POLIGLOTTA', 'listening');
        }
      };

      const dispatchSegment = async (chunks, totalSamples, durationMs) => {
        if (!chunks.length || totalSamples < Math.floor(inputSr * 0.25) || durationMs < MIN_SPEECH_MS) return;
        if (sendingStt) return;
        sendingStt = true;
        try {
          if (typeof onStatus === 'function') onStatus('◈ COMPRENDO...', 'listening');
          const { wavBytes, avgRms } = encodeWav16k(chunks, totalSamples, inputSr);
          if (wavBytes.length < 1600) { restoreListeningStatus(); return; }
          const b64 = uint8ToBase64(wavBytes);
          const payload = { audioBase64: b64, mimeType: 'audio/wav', language: 'auto' };
          const res = isLocal
            ? await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            : await apiFetch('/api/stt', { method: 'POST', body: JSON.stringify(payload) });

          if (res && res.ok) {
            const d = await res.json();
            const txt = String(d?.text || '').trim();
            if (d?.ok && txt && !isGarbageTranscript(txt, avgRms)) {
              if (typeof onTranscript === 'function') onTranscript(txt, d.language || 'auto');
              return;
            }
            restoreListeningStatus();
            return;
          }
          if (typeof onStatus === 'function') onStatus('⚠ STT NON RAGGIUNGIBILE', 'listening');
          setTimeout(restoreListeningStatus, 1800);
        } catch {
          if (typeof onStatus === 'function') onStatus('⚠ STT NON RAGGIUNGIBILE', 'listening');
          setTimeout(restoreListeningStatus, 1800);
        } finally {
          sendingStt = false;
        }
      };

      const finalizeSpeech = () => {
        if (!isRecording) return;
        const chunks = speechChunks;
        const total = speechSamples;
        const dur = Date.now() - speechStartTs;
        resetRecordingBuffers();
        dispatchSegment(chunks, total, dur);
      };

      processorNode.onaudioprocess = (ev) => {
        if (!vadActive) return;
        const raw = ev.inputBuffer.getChannelData(0);
        const chunk = new Float32Array(raw.length);
        let sumSq = 0;
        for (let i = 0; i < raw.length; i++) {
          const v = raw[i];
          chunk[i] = v;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / raw.length);
        lastRms = rms;
        const level = Math.min(1, Math.pow(rms * 24, 0.75));
        const speaking = typeof isSpeakingFn === 'function' && isSpeakingFn();
        const busy = typeof isBusyFn === 'function' && isBusyFn();

        if (!speaking && typeof onLevel === 'function') onLevel(level, rms);

        if (speaking) {
          if (isRecording) resetRecordingBuffers();
          if (rms > BARGE_RMS_THRESHOLD) {
            bargeStreak++;
            if (bargeStreak >= BARGE_STREAK_FRAMES) {
              bargeStreak = 0;
              if (typeof onBargeIn === 'function') onBargeIn();
            }
          } else {
            bargeStreak = Math.max(0, bargeStreak - 1);
          }
          return;
        }
        bargeStreak = 0;

        if (!busy && !isRecording && analyserNode && freqBuf) {
          analyserNode.getByteFrequencyData(freqBuf);
          let peak = 0;
          for (let i = 0; i < freqBuf.length; i++) if (freqBuf[i] > peak) peak = freqBuf[i];
          const nowMs = performance.now();
          if (peak > 228 && prevPeak < 155) {
            if (lastClapMs > 0 && (nowMs - lastClapMs) >= 180 && (nowMs - lastClapMs) <= 580 && (nowMs - lastClapTriggerMs) > 5000) {
              lastClapMs = 0;
              lastClapTriggerMs = nowMs;
              if (typeof onDoubleClap === 'function') onDoubleClap();
            } else {
              lastClapMs = nowMs;
            }
          }
          prevPeak = peak;
        }

        if (!isRecording && rms < 0.035) {
          noiseFloor = noiseFloor * 0.97 + rms * 0.03;
        }
        const threshold = Math.max(0.010, noiseFloor * 2.15);
        const now = Date.now();

        if (!busy && !sendingStt) {
          if (rms > threshold) {
            lastVoiceTs = now;
            if (!isRecording) {
              isRecording = true;
              speechStartTs = now;
              speechChunks = preRollChunks.slice();
              speechSamples = preRollSamples;
              preRollChunks = [];
              preRollSamples = 0;
              if (typeof onStatus === 'function') onStatus('● TI SENTO...', 'listening');
            }
            speechChunks.push(chunk);
            speechSamples += chunk.length;
            if ((now - speechStartTs) >= MAX_SPEECH_MS) finalizeSpeech();
          } else if (isRecording) {
            speechChunks.push(chunk);
            speechSamples += chunk.length;
            if ((now - lastVoiceTs) > SILENCE_MS) finalizeSpeech();
          } else {
            preRollChunks.push(chunk);
            preRollSamples += chunk.length;
            while (preRollSamples > maxPreRollSamples && preRollChunks.length > 1) {
              const dropped = preRollChunks.shift();
              preRollSamples -= dropped.length;
            }
          }
        } else if (isRecording && busy) {
          resetRecordingBuffers();
        }
      };

      return { ok: true, mode: 'groq-vad', audioState: sharedAudioCtx.state, micLabel: liveTrk.label || '' };
    } catch (err) {
      stopVadListening();
      return mapMicError(err);
    }
  }

  function stopVadListening() {
    vadActive = false;
    resetRecordingBuffers();
    preRollChunks = [];
    preRollSamples = 0;
    lastRms = 0;
    bargeStreak = 0;

    if (processorNode) { try { processorNode.onaudioprocess = null; processorNode.disconnect(); } catch {} processorNode = null; }
    if (sourceNode) { try { sourceNode.disconnect(); } catch {} sourceNode = null; }
    if (analyserNode) { try { analyserNode.disconnect(); } catch {} analyserNode = null; }
    if (zeroGainNode) { try { zeroGainNode.disconnect(); } catch {} zeroGainNode = null; }
    if (micTrack) { try { micTrack.onended = null; } catch {} micTrack = null; }
    if (micStream) { micStream.getTracks().forEach((t) => { try { t.stop(); } catch {} }); micStream = null; }
  }

  function stopAllListening() {
    stopLiveDuplex();
    stopVadListening();
  }

  let lipRafId = 0;
  let lipBufferSource = null;

  function stopLipAnalysis() {
    if (lipRafId) { cancelAnimationFrame(lipRafId); lipRafId = 0; }
    if (lipBufferSource) {
      try { lipBufferSource.onended = null; lipBufferSource.stop(); } catch {}
      try { lipBufferSource.disconnect(); } catch {}
      lipBufferSource = null;
    }
  }

  let fallbackMediaSrcEl = null;
  let fallbackMediaSrcNode = null;

  function playAudioSrc(src, { onPlayStart, onEnd, onError, onLipSync, playbackRate = 1.0 } = {}) {
    const rate = Math.max(0.75, Math.min(1.4, Number(playbackRate) || 1.0));
    prepareGesture();
    stopLipAnalysis();
    // STRICT AUDIO LOCK: lips remain 100% closed during fetch/decode before real audio starts
    if (typeof onLipSync === 'function') {
      try { onLipSync({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
    }

    const canDecode = typeof onLipSync === 'function' && sharedAudioCtx && sharedAudioCtx.state !== 'closed'
      && (String(src || '').startsWith('data:audio/') || String(src || '').startsWith('/'));
    if (canDecode) {
      let stopped = false;
      const ctrl = {
        pause() {
          stopped = true;
          stopLipAnalysis();
          try { onLipSync({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
        },
        currentTime: 0,
      };
      (async () => {
        try {
          if (sharedAudioCtx.state === 'suspended') await sharedAudioCtx.resume().catch(() => {});
          const resp = await fetch(src);
          const ab = await resp.arrayBuffer();
          const decoded = await sharedAudioCtx.decodeAudioData(ab.slice(0));
          if (stopped) return;
          const bs = sharedAudioCtx.createBufferSource();
          const an = sharedAudioCtx.createAnalyser();
          // Fast 512-pt formant FFT for syllable-accurate A/E/I/O/U/S/F visemes
          an.fftSize = 512;
          an.smoothingTimeConstant = 0.28;
          bs.buffer = decoded;
          try { bs.playbackRate.value = rate; } catch {}
          bs.connect(an);
          an.connect(sharedAudioCtx.destination);
          lipBufferSource = bs;
          const freq = new Uint8Array(an.frequencyBinCount);
          const timeData = new Uint8Array(an.fftSize);
          const sr = sharedAudioCtx.sampleRate || 48000;
          const binHz = sr / an.fftSize;
          const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
          const tick = () => {
            if (stopped || !lipBufferSource) return;
            an.getByteFrequencyData(freq);
            an.getByteTimeDomainData(timeData);
            let sq = 0;
            let zc = 0;
            let prevS = (timeData[0] - 128) / 128;
            for (let i = 0; i < timeData.length; i++) {
              const v = (timeData[i] - 128) / 128;
              sq += v * v;
              if ((v >= 0 && prevS < 0) || (v < 0 && prevS >= 0)) zc++;
              prevS = v;
            }
            const rms = Math.sqrt(sq / timeData.length);
            const zcr = zc / timeData.length;
            // Adaptive noise gate: true pauses between words/commas close lips cleanly!
            if (rms < 0.016) {
              try { onLipSync({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
              lipRafId = requestAnimationFrame(tick);
              return;
            }
            const energy = clamp01((rms - 0.016) * 4.9);
            let low = 0, lowN = 0, openB = 0, openN = 0, mid = 0, midN = 0, hi = 0, hiN = 0;
            for (let i = 0; i < freq.length; i++) {
              const hz = i * binHz;
              const val = freq[i] / 255;
              if (hz >= 140 && hz < 550) { low += val; lowN++; }
              else if (hz >= 550 && hz < 1150) { openB += val; openN++; }
              else if (hz >= 1150 && hz < 2500) { mid += val; midN++; }
              else if (hz >= 2500 && hz <= 6500) { hi += val; hiN++; }
            }
            const bLow = lowN ? low / lowN : 0;
            const bOpen = openN ? openB / openN : 0;
            const bMid = midN ? mid / midN : 0;
            const bHigh = hiN ? hi / hiN : 0;
            // 4-band formant + Zero-Crossing Rate -> surgical A/E/I/O/U/S/F/V/T viseme mapping
            const zcrBoost = zcr > 0.16 ? clamp01((zcr - 0.16) * 3.8) : 0;
            const fric = clamp01((bHigh * 2.0 - bOpen * 0.5) * 1.15 + zcrBoost * 0.62) * (energy > 0.06 ? 1 : 0);
            const rawOpen = bOpen * 1.95 + bLow * 0.55 + energy * 0.35 - 0.09;
            const open = clamp01(rawOpen * (1 - zcrBoost * 0.38));
            const round = clamp01((bLow * 1.45 - bMid * 0.85) * 1.4) * (open > 0.08 ? 1 : 0);
            const width = Math.max(-0.65, Math.min(0.85, (bMid * 1.35 - bLow * 0.72) * 1.65 + zcrBoost * 0.18));
            try { onLipSync({ open, width, round, fric, energy }); } catch {}
            lipRafId = requestAnimationFrame(tick);
          };
          bs.onended = () => {
            if (stopped) return;
            stopped = true;
            stopLipAnalysis();
            try { onLipSync({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
            if (typeof onEnd === 'function') onEnd();
          };
          bs.start(0);
          // Trigger speaking state ONLY at the exact millisecond real sound begins!
          if (typeof onPlayStart === 'function') { try { onPlayStart(); } catch {} }
          lipRafId = requestAnimationFrame(tick);
        } catch {
          if (stopped) return;
          playAudioFallbackEl(src, { onPlayStart, onEnd, onError, onLipSync, playbackRate: rate });
        }
      })();
      return ctrl;
    }

    return playAudioFallbackEl(src, { onPlayStart, onEnd, onError, onLipSync, playbackRate: rate });
  }

  function playAudioFallbackEl(src, { onPlayStart, onEnd, onError, onLipSync, playbackRate = 1.0 } = {}) {
    const audio = masterAudio || new Audio();
    masterAudio = audio;
    audio.muted = false;
    try { audio.playbackRate = Math.max(0.75, Math.min(1.4, Number(playbackRate) || 1.0)); } catch {}
    let fbTimer = 0;
    let fbRaf = 0;
    let started = false;
    const stopFb = () => {
      if (fbTimer) { clearInterval(fbTimer); fbTimer = 0; }
      if (fbRaf) { cancelAnimationFrame(fbRaf); fbRaf = 0; }
      try { onLipSync?.({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
    };
    const startSyncAfterPlaying = () => {
      if (started) return;
      started = true;
      if (typeof onPlayStart === 'function') { try { onPlayStart(); } catch {} }
      if (typeof onLipSync !== 'function') return;
      // Try real WebAudio analyser on <audio> element once
      try {
        if (sharedAudioCtx && sharedAudioCtx.state !== 'closed' && !fallbackMediaSrcEl) {
          fallbackMediaSrcNode = sharedAudioCtx.createMediaElementSource(audio);
          fallbackMediaSrcEl = audio;
          const an = sharedAudioCtx.createAnalyser();
          an.fftSize = 512;
          an.smoothingTimeConstant = 0.28;
          fallbackMediaSrcNode.connect(an);
          an.connect(sharedAudioCtx.destination);
          fallbackMediaSrcNode.__an = an;
        }
        const an = fallbackMediaSrcEl === audio ? fallbackMediaSrcNode?.__an : null;
        if (an) {
          const freq = new Uint8Array(an.frequencyBinCount);
          const timeData = new Uint8Array(an.fftSize);
          const sr = sharedAudioCtx.sampleRate || 48000;
          const binHz = sr / an.fftSize;
          const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
          const loop = () => {
            if (audio.paused || audio.ended) return stopFb();
            an.getByteFrequencyData(freq);
            an.getByteTimeDomainData(timeData);
            let sq = 0; let zc = 0; let prevS = (timeData[0] - 128) / 128;
            for (let i = 0; i < timeData.length; i++) { const v = (timeData[i] - 128) / 128; sq += v * v; if ((v >= 0 && prevS < 0) || (v < 0 && prevS >= 0)) zc++; prevS = v; }
            const rms = Math.sqrt(sq / timeData.length);
            const zcr = zc / timeData.length;
            if (rms < 0.016) {
              try { onLipSync({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {}
            } else {
              const energy = clamp01((rms - 0.016) * 4.9);
              let low = 0, lowN = 0, openB = 0, openN = 0, mid = 0, midN = 0, hi = 0, hiN = 0;
              for (let i = 0; i < freq.length; i++) {
                const hz = i * binHz; const val = freq[i] / 255;
                if (hz >= 140 && hz < 550) { low += val; lowN++; }
                else if (hz >= 550 && hz < 1150) { openB += val; openN++; }
                else if (hz >= 1150 && hz < 2500) { mid += val; midN++; }
                else if (hz >= 2500 && hz <= 6500) { hi += val; hiN++; }
              }
              const bLow = lowN ? low / lowN : 0; const bOpen = openN ? openB / openN : 0;
              const bMid = midN ? mid / midN : 0; const bHigh = hiN ? hi / hiN : 0;
              const zcrBoost = zcr > 0.16 ? clamp01((zcr - 0.16) * 3.8) : 0;
              const fric = clamp01((bHigh * 2.0 - bOpen * 0.5) * 1.15 + zcrBoost * 0.62) * (energy > 0.06 ? 1 : 0);
              const open = clamp01((bOpen * 1.95 + bLow * 0.55 + energy * 0.35 - 0.09) * (1 - zcrBoost * 0.38));
              const round = clamp01((bLow * 1.45 - bMid * 0.85) * 1.4) * (open > 0.08 ? 1 : 0);
              const width = Math.max(-0.65, Math.min(0.85, (bMid * 1.35 - bLow * 0.72) * 1.65 + zcrBoost * 0.18));
              try { onLipSync({ open, width, round, fric, energy }); } catch {}
            }
            fbRaf = requestAnimationFrame(loop);
          };
          fbRaf = requestAnimationFrame(loop);
          return;
        }
      } catch {}
      // Last-resort gentle time-locked curve ONLY while audio.playing!
      fbTimer = setInterval(() => {
        if (audio.paused || audio.ended) return stopFb();
        const s = audio.currentTime || 0;
        const gate = Math.sin(s * 3.1) > -0.65 ? 1 : 0;
        const open = gate * Math.max(0, Math.min(0.82, 0.22 + 0.48 * Math.abs(Math.sin(s * 8.4))));
        onLipSync({ open, width: Math.sin(s * 4.3) * 0.35, round: Math.max(0, Math.sin(s * 5.1) * 0.4), fric: 0, energy: open * 0.85 });
      }, 45);
    };
    audio.onplaying = startSyncAfterPlaying;
    audio.onpause = () => { if (!audio.ended) try { onLipSync?.({ open: 0, width: 0, round: 0, fric: 0, energy: 0 }); } catch {} };
    audio.onended = () => { stopFb(); if (typeof onEnd === 'function') onEnd(); };
    audio.onerror = () => { stopFb(); if (typeof onError === 'function') onError(); };
    audio.src = src;
    try { audio.currentTime = 0; } catch {}
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => { stopFb(); if (typeof onError === 'function') onError(); });
    return audio;
  }

  function stopAudio() {
    clearLivePlaybackQueue();
    stopLipAnalysis();
    if (masterAudio) {
      try {
        masterAudio.onended = null;
        masterAudio.onerror = null;
        masterAudio.pause();
        masterAudio.currentTime = 0;
      } catch {}
    }
  }

  function getState() {
    return {
      liveActive,
      vadActive,
      mode: liveActive ? 'gemini-live' : (vadActive ? 'groq-vad' : 'off'),
      audioState: sharedAudioCtx?.state || 'none',
      baseLatency: Number((sharedAudioCtx?.baseLatency || 0).toFixed(4)),
      micLabel: (liveTrack || micTrack)?.label || '',
      isRecording: liveActive || isRecording,
      lastRms,
    };
  }

  window.NeuralogVoice = {
    prepareGesture,
    ensureAudioRunning,
    unlockAudio,
    startLiveDuplex,
    stopLiveDuplex,
    isLiveActive: () => liveActive,
    startLiveVision,
    stopLiveVision,
    captureVisionSnapshot,
    isVisionActive: () => Boolean(visionStream),
    sendLiveText,
    startVadListening,
    stopVadListening,
    isVadActive: () => vadActive,
    stopAllListening,
    getState,
    playAudioSrc,
    stopAudio,
    supported: () => Boolean(navigator.mediaDevices?.getUserMedia && getAudioContextClass()),
  };
})();
