/**
 * NEURALOG v19.1 — True Universal Active Listening Engine (PCM 16kHz WAV + Pre-Roll 500ms + Sync Unlock)
 * Zero CDN, zero external deps. Works on Brave, Chrome, Edge, Firefox, Safari iOS, Android PWA.
 *
 * - Synchronous prepareGesture() unlocks BOTH shared AudioContext and master <audio> element
 * - Captures continuous PCM audio via Web Audio with 500ms pre-roll ring buffer (never clips phrase starts!)
 * - Encodes clean 16kHz mono Int16 RIFF/WAVE in pure JS (zero MediaRecorder codec bugs on Safari/iOS/Brave)
 * - Gentle soft-gain normalization for distant voices before Groq whisper-large-v3-turbo (99+ languages)
 * - Sensitive adaptive VAD (threshold floor 0.010, 950ms silence tail, 22s max segment)
 * - Real-time Barge-In while NEURALOG is speaking + honest microphone permission/device error reporting
 */
(function () {
  const SILENT_WAV_DATA_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const TARGET_SR = 16000;
  const SILENCE_MS = 950;
  const MIN_SPEECH_MS = 300;
  const MAX_SPEECH_MS = 22000;
  const PRE_ROLL_SEC = 0.5;
  const BARGE_RMS_THRESHOLD = 0.065;
  const BARGE_STREAK_FRAMES = 5;

  let masterAudio = null;
  let sharedAudioCtx = null;
  let audioUnlocked = false;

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

  function getAudioContextClass() {
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function prepareGesture() {
    try {
      const AC = getAudioContextClass();
      if (AC && !sharedAudioCtx) {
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
      if (AC && !sharedAudioCtx) sharedAudioCtx = new AC();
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
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied|not allowed/i.test(msg)) {
      return { ok: false, code: 'not_allowed', message: 'MICROFONO NEGATO · CONSENTI DAL BROWSER' };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /not found|no device/i.test(msg)) {
      return { ok: false, code: 'no_device', message: 'NESSUN MICROFONO TROVATO SUL DEVICE' };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || /could not start|busy|in use/i.test(msg)) {
      return { ok: false, code: 'busy', message: 'MICROFONO OCCUPATO DA UN ALTRA APP' };
    }
    if (name === 'SecurityError' || /secure context|https/i.test(msg)) {
      return { ok: false, code: 'insecure_context', message: 'SERVE HTTPS PER ATTIVARE IL MICROFONO' };
    }
    return { ok: false, code: 'mic_error', message: (msg || 'ERRORE ATTIVAZIONE MICROFONO').slice(0, 64).toUpperCase() };
  }

  function isGarbageTranscript(txt) {
    const t = String(txt || '').trim();
    if (t.length < 2) return true;
    // Only punctuation or empty bracketed tags
    if (/^[\s.,!?;:…\-–—'"()\[\]]+$/.test(t)) return true;
    if (/^(\[[^\]]*\]|\([^)]*\))$/.test(t)) return true;
    // Known Whisper silence hallucinations (do NOT filter short real words like "ciao", "ok", "sì"!)
    const low = t.toLowerCase().replace(/[.!,]+$/g, '').trim();
    return /^(sottotitoli|subtitles|thank you for watching|thanks for watching|grazie per la visione|amara\.org|mbc|sottotitoli creati dalla comunità amara\.org)$/i.test(low);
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

  function encodeWav16k(chunks, totalSamples, inputSr) {
    const merged = concatFloat32(chunks, totalSamples);
    const down = downsampleTo16k(merged, inputSr);

    // Gentle normalization for distant / quiet voices (gain up to 4x when peak is low)
    let peak = 0;
    for (let i = 0; i < down.length; i++) {
      const a = Math.abs(down[i]);
      if (a > peak) peak = a;
    }
    let gain = 1.0;
    if (peak > 0.005 && peak < 0.25) {
      gain = Math.min(4.0, 0.72 / peak);
    }

    const numSamples = down.length;
    const dataBytes = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);

    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);          // PCM chunk size
    view.setUint16(20, 1, true);           // Linear PCM
    view.setUint16(22, 1, true);           // Mono
    view.setUint32(24, TARGET_SR, true);   // 16000 Hz
    view.setUint32(28, TARGET_SR * 2, true);
    view.setUint16(32, 2, true);           // Block align
    view.setUint16(34, 16, true);          // 16-bit
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      let s = down[i] * gain;
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(offset, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
      offset += 2;
    }
    return new Uint8Array(buf);
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function resetRecordingBuffers() {
    isRecording = false;
    speechChunks = [];
    speechSamples = 0;
  }

  async function startVadListening(hooks = {}) {
    if (vadActive) {
      await ensureAudioRunning();
      return {
        ok: true,
        alreadyActive: true,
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

    const {
      onLevel,
      onTranscript,
      onStatus,
      onBargeIn,
      onDoubleClap,
      onEnded,
      isSpeakingFn,
      isBusyFn,
      apiFetch,
      isLocal,
    } = hooks;

    // Ensure AudioContext is created/resumed cleanly inside gesture stack if possible
    try {
      if (!sharedAudioCtx) sharedAudioCtx = new AC();
      if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    } catch {}

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      return mapMicError(err);
    }

    const tracks = stream.getAudioTracks();
    const liveTrack = tracks.find((t) => t.readyState === 'live');
    if (!liveTrack) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      return { ok: false, code: 'no_live_track', message: 'TRACCIA MICROFONO NON ATTIVA' };
    }

    micStream = stream;
    micTrack = liveTrack;
    liveTrack.onended = () => {
      if (!vadActive) return;
      stopVadListening();
      if (typeof onEnded === 'function') onEnded('MICROFONO DISCONNESSO DAL DEVICE');
    };

    try {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AC();
      }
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
          onStatus('● IN ASCOLTO · MICROFONO ATTIVO', 'listening');
        }
      };

      const dispatchSegment = async (chunks, totalSamples, durationMs) => {
        if (!chunks.length || totalSamples < Math.floor(inputSr * 0.25) || durationMs < MIN_SPEECH_MS) return;
        if (sendingStt) return;
        sendingStt = true;
        try {
          if (typeof onStatus === 'function') onStatus('◈ COMPRENDO...', 'listening');
          const wavBytes = encodeWav16k(chunks, totalSamples, inputSr);
          if (wavBytes.length < 1600) {
            restoreListeningStatus();
            return;
          }
          const b64 = uint8ToBase64(wavBytes);
          const payload = { audioBase64: b64, mimeType: 'audio/wav', language: 'auto' };
          const res = isLocal
            ? await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            : await apiFetch('/api/stt', { method: 'POST', body: JSON.stringify(payload) });

          if (res && res.ok) {
            const d = await res.json();
            const txt = String(d?.text || '').trim();
            if (d?.ok && txt && !isGarbageTranscript(txt)) {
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

        if (!speaking && typeof onLevel === 'function') {
          onLevel(level, rms);
        }

        // Real-time Barge-In while NEURALOG is talking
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

        // Opt-in Double-Clap check when idle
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

        // Adaptive noise floor tracking during silence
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
            if ((now - speechStartTs) >= MAX_SPEECH_MS) {
              finalizeSpeech();
            }
          } else if (isRecording) {
            // Soft tail accumulation during pause
            speechChunks.push(chunk);
            speechSamples += chunk.length;
            if ((now - lastVoiceTs) > SILENCE_MS) {
              finalizeSpeech();
            }
          } else {
            // Maintain 500ms pre-roll ring buffer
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

      return {
        ok: true,
        audioState: sharedAudioCtx.state,
        micLabel: liveTrack.label || '',
      };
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

    if (processorNode) {
      try { processorNode.onaudioprocess = null; processorNode.disconnect(); } catch {}
      processorNode = null;
    }
    if (sourceNode) {
      try { sourceNode.disconnect(); } catch {}
      sourceNode = null;
    }
    if (analyserNode) {
      try { analyserNode.disconnect(); } catch {}
      analyserNode = null;
    }
    if (zeroGainNode) {
      try { zeroGainNode.disconnect(); } catch {}
      zeroGainNode = null;
    }
    if (micTrack) {
      try { micTrack.onended = null; } catch {}
      micTrack = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      micStream = null;
    }
  }

  function playAudioSrc(src, { onEnd, onError } = {}) {
    prepareGesture();
    const audio = masterAudio || new Audio();
    masterAudio = audio;
    audio.muted = false;
    audio.onended = () => { if (typeof onEnd === 'function') onEnd(); };
    audio.onerror = () => { if (typeof onError === 'function') onError(); };
    audio.src = src;
    try { audio.currentTime = 0; } catch {}
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => { if (typeof onError === 'function') onError(); });
    return audio;
  }

  function stopAudio() {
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
      vadActive,
      audioState: sharedAudioCtx?.state || 'none',
      micLabel: micTrack?.label || '',
      isRecording,
      lastRms,
    };
  }

  window.NeuralogVoice = {
    prepareGesture,
    ensureAudioRunning,
    unlockAudio,
    startVadListening,
    stopVadListening,
    isVadActive: () => vadActive,
    getState,
    playAudioSrc,
    stopAudio,
    supported: () => Boolean(navigator.mediaDevices?.getUserMedia && getAudioContextClass()),
  };
})();
