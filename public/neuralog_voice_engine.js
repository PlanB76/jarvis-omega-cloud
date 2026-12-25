/**
 * NEURALOG v19.0 POLYGLOT VOICE ENGINE — True Universal Active Listening + Unlocked Audio
 * Zero CDN, zero external deps. Works on Brave, Chrome, Edge, Firefox, Safari iOS, Android PWA.
 *
 * - Adaptive VAD (Voice Activity Detection) using Web Audio AnalyserNode + MediaRecorder
 * - Sends speech segments directly to POST /api/stt (Groq whisper-large-v3-turbo, 99+ languages!)
 * - Zero 60-second browser SpeechRecognition timeout; stays genuinely active H24 when armed
 * - Intelligent Barge-In: speaking firmly interrupts NEURALOG's current audio immediately
 * - Single unlocked master <audio> element for reliable natural MP3 playback on iOS/Android
 * - Graceful automatic fallback to Web SpeechRecognition if MediaRecorder/STT unavailable
 */
(function () {
  let masterAudio = null;
  let micStream = null;
  let audioCtx = null;
  let analyser = null;
  let recorder = null;
  let recChunks = [];
  let vadActive = false;
  let rafId = 0;
  let isRecording = false;
  let speechStartTs = 0;
  let lastVoiceTs = 0;
  let noiseFloor = 0.012;
  let bargeStreak = 0;
  let lastClapMs = 0;
  let prevPeak = 0;
  let lastClapTriggerMs = 0;
  let sendingStt = false;

  const SILENCE_MS = 850;
  const MIN_SPEECH_MS = 350;
  const MAX_SPEECH_MS = 18000;

  function unlockAudio() {
    try {
      if (!masterAudio) {
        masterAudio = new Audio();
        masterAudio.preload = 'auto';
        masterAudio.playsInline = true;
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      if ('speechSynthesis' in window) window.speechSynthesis.resume();
    } catch {}
  }

  function pickRecorderMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (const m of candidates) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch {}
    }
    return '';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const comma = s.indexOf(',');
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  function isGarbageTranscript(txt) {
    const t = String(txt || '').trim();
    if (t.length < 2) return true;
    // Common Whisper silence hallucinations
    return /^(sottotitoli|subtitles|thank you for watching|grazie per la visione|\.+|\[.*\]|\(.*\)|you|ciao\.?)$/i.test(t) && t.length <= 24;
  }

  async function startVadListening(hooks = {}) {
    if (vadActive) return true;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return false;
    }
    const {
      onLevel,
      onTranscript,
      onStatus,
      onBargeIn,
      onDoubleClap,
      isSpeakingFn,
      isBusyFn,
      apiFetch,
      isLocal,
    } = hooks;

    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);

      const timeBuf = new Float32Array(analyser.fftSize);
      const freqBuf = new Uint8Array(analyser.frequencyBinCount);
      const mimeType = pickRecorderMime();
      vadActive = true;
      noiseFloor = 0.012;
      bargeStreak = 0;

      const finishSegment = async () => {
        if (!recChunks.length) return;
        const duration = Date.now() - speechStartTs;
        const chunks = recChunks;
        recChunks = [];
        if (duration < MIN_SPEECH_MS) return;
        const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
        if (blob.size < 900 || sendingStt) return;

        sendingStt = true;
        try {
          if (typeof onStatus === 'function') onStatus('◈ TRASCRIZIONE MULTILINGUA...', 'listening');
          const b64 = await blobToBase64(blob);
          const payload = { audioBase64: b64, mimeType: blob.type || mimeType || 'audio/webm', language: 'auto' };
          const res = isLocal
            ? await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            : await apiFetch('/api/stt', { method: 'POST', body: JSON.stringify(payload) });
          if (res.ok) {
            const d = await res.json();
            const txt = String(d?.text || '').trim();
            if (d?.ok && txt && !isGarbageTranscript(txt)) {
              if (typeof onTranscript === 'function') onTranscript(txt, d.language || 'auto');
              return;
            }
          }
          if (typeof onStatus === 'function') onStatus('● IN ASCOLTO · TUTTE LE LINGUE', 'listening');
        } catch {
          if (typeof onStatus === 'function') onStatus('● IN ASCOLTO · TUTTE LE LINGUE', 'listening');
        } finally {
          sendingStt = false;
        }
      };

      const startSegment = () => {
        if (isRecording || !micStream || !vadActive) return;
        try {
          recChunks = [];
          recorder = mimeType ? new MediaRecorder(micStream, { mimeType }) : new MediaRecorder(micStream);
          recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) recChunks.push(ev.data); };
          recorder.onstop = () => {
            isRecording = false;
            finishSegment();
          };
          recorder.start(250);
          isRecording = true;
          speechStartTs = Date.now();
          lastVoiceTs = Date.now();
        } catch {
          isRecording = false;
        }
      };

      const stopSegment = () => {
        if (recorder && isRecording && recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { isRecording = false; }
        }
      };

      const tick = () => {
        if (!vadActive || !analyser) return;
        analyser.getFloatTimeDomainData(timeBuf);
        let sumSq = 0;
        for (let i = 0; i < timeBuf.length; i++) sumSq += timeBuf[i] * timeBuf[i];
        const rms = Math.sqrt(sumSq / timeBuf.length);

        analyser.getByteFrequencyData(freqBuf);
        let peak = 0;
        for (let i = 0; i < freqBuf.length; i++) if (freqBuf[i] > peak) peak = freqBuf[i];

        const speaking = typeof isSpeakingFn === 'function' && isSpeakingFn();
        const busy = typeof isBusyFn === 'function' && isBusyFn();

        if (!speaking && typeof onLevel === 'function') {
          onLevel(Math.min(1, rms * 14));
        }

        // Real-time Barge-In while NEURALOG is talking
        if (speaking) {
          if (isRecording) { recChunks = []; stopSegment(); }
          if (rms > 0.085) {
            bargeStreak++;
            if (bargeStreak >= 7) {
              bargeStreak = 0;
              if (typeof onBargeIn === 'function') onBargeIn();
            }
          } else {
            bargeStreak = Math.max(0, bargeStreak - 1);
          }
          prevPeak = peak;
          rafId = requestAnimationFrame(tick);
          return;
        }
        bargeStreak = 0;

        // Opt-in Double-Clap detection when idle
        if (!busy && !isRecording) {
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
        }
        prevPeak = peak;

        // Adaptive noise floor tracking during silence
        if (!isRecording && rms < 0.045) {
          noiseFloor = noiseFloor * 0.96 + rms * 0.04;
        }
        const threshold = Math.max(0.028, noiseFloor * 2.5);
        const now = Date.now();

        if (!busy && !sendingStt) {
          if (rms > threshold) {
            lastVoiceTs = now;
            if (!isRecording) startSegment();
            else if (now - speechStartTs > MAX_SPEECH_MS) stopSegment();
          } else if (isRecording && (now - lastVoiceTs) > SILENCE_MS) {
            stopSegment();
          }
        } else if (isRecording && busy) {
          recChunks = [];
          stopSegment();
        }

        rafId = requestAnimationFrame(tick);
      };
      tick();
      return true;
    } catch {
      stopVadListening();
      return false;
    }
  }

  function stopVadListening() {
    vadActive = false;
    cancelAnimationFrame(rafId);
    if (recorder && recorder.state !== 'inactive') {
      try { recChunks = []; recorder.stop(); } catch {}
    }
    recorder = null;
    isRecording = false;
    recChunks = [];
    if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    analyser = null;
  }

  function playAudioSrc(src, { onEnd, onError } = {}) {
    unlockAudio();
    const audio = masterAudio || new Audio();
    masterAudio = audio;
    audio.onended = () => { if (typeof onEnd === 'function') onEnd(); };
    audio.onerror = () => { if (typeof onError === 'function') onError(); };
    audio.src = src;
    audio.currentTime = 0;
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => { if (typeof onError === 'function') onError(); });
    return audio;
  }

  function stopAudio() {
    if (masterAudio) {
      try { masterAudio.pause(); masterAudio.currentTime = 0; } catch {}
    }
  }

  window.NeuralogVoice = {
    unlockAudio,
    startVadListening,
    stopVadListening,
    isVadActive: () => vadActive,
    playAudioSrc,
    stopAudio,
    supported: () => Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'),
  };
})();
