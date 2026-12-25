/* JARVIS OMNI SUPREMACY v4.0 — Client (Mini-HUD, 3D Modal, Vision, Turbo Voice, Watchdog, OMNI-Search, Dock) */
(() => {
  const CAT_COLORS = {
    conversation: '#00e5ff', email: '#ff4d6d', script: '#ff9f1c',
    project: '#ffd166', calendar: '#2ec4b6', skill: '#b388ff', memory: '#69f0ae',
  };

  const urlParams = new URLSearchParams(window.location.search);
  const isMini = urlParams.get('mode') === 'mini';
  if (isMini) document.body.classList.add('mode-mini');

  let hudState = 'STANDBY';
  let muted = false;
  let turboVoice = false;
  let holo3d = true;
  let duplexActive = false;
  let redAlertActive = false;
  let alertBeepPlayed = false;
  let brainNodes = [];
  let brainSynapses = [];
  let nodePositions = [];
  let wakeWordActive = false;
  let recognition = null;
  let pttActive = false;
  let pairingUrlCache = '';
  let lastLocalUserMsg = '';
  let audioCtx = null;
  let audioAnalyser = null;
  let audioFreqData = null;
  let audioLiveLevel = 0;
  const isMobile = /android|iphone|ipad|mobile/i.test(navigator.userAgent);
  const $ = (id) => document.getElementById(id);

  function ensureAudioAnalyser() {
    if (audioAnalyser) return;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaElementSource($('ttsAudio'));
      audioAnalyser = audioCtx.createAnalyser();
      audioAnalyser.fftSize = 64;
      audioFreqData = new Uint8Array(audioAnalyser.frequencyBinCount);
      src.connect(audioAnalyser);
      audioAnalyser.connect(audioCtx.destination);
    } catch {}
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  setInterval(() => { $('clockDisplay').textContent = new Date().toLocaleTimeString('it-IT'); }, 1000);
  $('clockDisplay').textContent = new Date().toLocaleTimeString('it-IT');

  function playChime(f1 = 520, f2 = 880, vol = 0.05) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(f1, now); osc.frequency.exponentialRampToValueAtTime(f2, now + 0.14);
      gain.gain.setValueAtTime(vol, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain); gain.connect(ctx.destination); osc.start(now); osc.stop(now + 0.2);
    } catch {}
  }

  function playAlertTone() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const now = ctx.currentTime;
      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'sawtooth'; osc.frequency.setValueAtTime(660, now + i * 0.28); osc.frequency.exponentialRampToValueAtTime(340, now + i * 0.28 + 0.22);
        gain.gain.setValueAtTime(0.08, now + i * 0.28); gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.28 + 0.24);
        osc.connect(gain); gain.connect(ctx.destination); osc.start(now + i * 0.28); osc.stop(now + i * 0.28 + 0.25);
      }
    } catch {}
  }

  function speakFallback(text) {
    if (muted || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'it-IT'; u.rate = 1.08;
      u.onstart = () => setHudState('PARLA');
      u.onend = () => setHudState(redAlertActive ? 'RED ALERT' : 'STANDBY');
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function playReplyAudio(audioUrl, fallbackText) {
    if (muted) return;
    if (turboVoice) { speakFallback(fallbackText); return; }
    if (audioUrl) {
      ensureAudioAnalyser();
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      const audio = $('ttsAudio');
      audio.src = audioUrl; setHudState('PARLA');
      audio.onended = () => setHudState(redAlertActive ? 'RED ALERT' : 'STANDBY');
      audio.onerror = () => speakFallback(fallbackText);
      audio.play().catch(() => speakFallback(fallbackText));
    } else if (fallbackText) speakFallback(fallbackText);
  }

  function setHudState(label) { hudState = label; $('stateLabel').textContent = label; }
  function fmtNum(n) { return Number(n || 0).toLocaleString('it-IT'); }

  function appendMessage(role, content, meta = '', extraData = null) {
    const log = $('chatLog');
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    div.textContent = content;

    if (extraData?.imageUrl) {
      const img = document.createElement('img');
      img.src = extraData.imageUrl; img.className = 'vision-thumb'; img.alt = 'Screenshot analizzato';
      div.appendChild(img);
    }
    if (extraData?.panelists?.length) {
      const box = document.createElement('div'); box.className = 'panel-cards';
      for (const p of extraData.panelists) {
        const c = document.createElement('div'); c.className = 'mini-card';
        c.innerHTML = `<strong>${p.label}</strong> (${p.latencyMs}ms): ${p.answer}`;
        box.appendChild(c);
      }
      div.appendChild(box);
    }
    if (extraData?.members?.length) {
      const box = document.createElement('div'); box.className = 'panel-cards';
      for (const m of extraData.members) {
        const c = document.createElement('div'); c.className = 'mini-card';
        c.innerHTML = `<strong>#${m.seat} ${m.name}</strong> · ${m.domain}`;
        box.appendChild(c);
      }
      div.appendChild(box);
    }
    if (meta) {
      const m = document.createElement('div'); m.className = 'msg-meta'; m.textContent = meta;
      div.appendChild(m);
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function applyTelemetry(t) {
    if (!t) return;
    const bat = t.battery || {}, pct = typeof bat.percent === 'number' ? bat.percent : 100;
    $('batFillRect').setAttribute('width', String(Math.max(4, Math.min(88, Math.round((pct / 100) * 88)))));
    if (bat.available) {
      $('batPercent').textContent = `${pct}%`;
      $('batState').textContent = bat.simulated ? 'SIMULAZIONE' : bat.charging ? 'In carica (AC)' : 'A batteria';
      $('batBolt').classList.toggle('hidden', !bat.charging);
    } else {
      $('batPercent').textContent = 'AC'; $('batState').textContent = 'Rete AC'; $('batBolt').classList.remove('hidden');
    }
    $('batFillRect').style.fill = pct < 20 ? '#ff2a2a' : pct <= 50 ? '#ffc107' : '#00e676';

    const wantRed = Boolean(bat.redAlert);
    if (wantRed !== redAlertActive) {
      redAlertActive = wantRed;
      document.body.classList.toggle('theme-red', redAlertActive);
      $('alertBadge').classList.toggle('hidden', !redAlertActive);
      if (redAlertActive && !alertBeepPlayed) { alertBeepPlayed = true; playAlertTone(); setHudState('RED ALERT'); }
      else if (!redAlertActive) { alertBeepPlayed = false; setHudState('STANDBY'); }
    }

    $('ramText').textContent = `${t.ram.freeMb} / ${t.ram.totalMb} MB lib.`;
    $('ramBar').style.width = `${t.ram.usedPct}%`;
    $('cpuText').textContent = `${t.cpu.percent}% (${t.cpu.cores}T)`;
    $('cpuBar').style.width = `${t.cpu.percent}%`;
    if (t.weather) {
      $('weatherTemp').textContent = t.weather.tempC !== null ? `${t.weather.tempC}°C` : '--°C';
      $('weatherDesc').textContent = t.weather.description || 'n/d';
      $('weatherCity').textContent = t.weather.city || 'Milano';
      $('weatherWind').textContent = t.weather.windKmh !== null ? `Vento ${t.weather.windKmh} km/h` : '';
      if (!$('inpCity').matches(':focus')) $('inpCity').value = t.weather.city || '';
    }
    const setPill = (id, ok, txt) => { const el = $(id); if (el) { el.textContent = txt; el.className = `svc-pill ${ok ? 'ok' : 'warn'}`; } };
    setPill('svcSwarm', t.services.swarm4000, t.services.swarm4000 ? 'ONLINE' : 'OFF');
    setPill('svcOmb', t.services.mausbot8799, t.services.mausbot8799 ? `${t.services.mausbotBots} BOT` : 'OFF');
    setPill('svcGmail', t.services.gmailSynced > 0, t.services.gmailSynced > 0 ? `${t.services.gmailSynced} MAIL` : 'SYNC');
    setPill('svcWd', t.watchdog?.ok !== false, t.watchdog?.checkedAt ? `${t.watchdog.sitesOnline}/${t.watchdog.sitesTotal}` : 'WAIT');
    setPill('svcTg', Boolean(t.services.telegram?.enabled), t.services.telegram?.enabled ? 'ON' : 'PRONTO');
    setPill('svcRss', true, `${t.jarvisRssMb} MB`);
    if (t.aiBrain) {
      $('abCouncil').textContent = fmtNum(t.aiBrain.councilMembers);
      $('abFiles').textContent = t.aiBrain.ssotFiles >= 1000000 ? `${(t.aiBrain.ssotFiles / 1000000).toFixed(2)}M` : fmtNum(t.aiBrain.ssotFiles);
      $('abSkills').textContent = fmtNum(t.services.skillsIndexed);
      $('abKg').textContent = fmtNum(t.aiBrain.kgNodes);
    }
    if (t.brain) { $('statNeurons').textContent = t.brain.neurons; $('statSynapses').textContent = t.brain.synapses; }
  }

  async function pollTelemetry() {
    try { const r = await fetch('/api/telemetry'); if (r.ok) applyTelemetry(await r.json()); } catch {}
  }

  // ─── Second Brain & Arc Reactor ─────────────────────────────────────────────
  function layoutBrainNodes(w, h) {
    const cx = w / 2, cy = h / 2, rx = Math.max(85, w * 0.42), ry = Math.max(70, h * 0.4);
    nodePositions = brainNodes.map((n, i) => {
      const a = (i / Math.max(1, brainNodes.length)) * Math.PI * 2 + (n.id % 5) * 0.14;
      const ring = i < 4 ? 0.28 : 0.62 + ((n.id * 17) % 36) / 100;
      return { node: n, baseX: cx + Math.cos(a) * rx * ring, baseY: cy + Math.sin(a) * ry * ring, x: cx, y: cy, phase: n.id * 0.7, r: n.source === 'seed' ? 5.4 : 4.5 };
    });
  }

  function renderBrainGraph(ts) {
    if (isMini) return;
    const canvas = $('brainCanvas'), ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const rgb = redAlertActive ? '255,42,42' : '0,229,255', byId = new Map(), t = ts * 0.0012;
    for (const np of nodePositions) { np.x = np.baseX + Math.sin(t + np.phase) * 3; np.y = np.baseY + Math.cos(t * 0.9 + np.phase) * 3; byId.set(np.node.id, np); }
    ctx.lineWidth = 1;
    for (const s of brainSynapses) {
      const a = byId.get(s.source_id), b = byId.get(s.target_id);
      if (!a || !b) continue;
      ctx.strokeStyle = `rgba(${rgb},0.25)`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (const np of nodePositions) {
      const col = CAT_COLORS[np.node.category] || '#00e5ff';
      ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 7; ctx.beginPath(); ctx.arc(np.x, np.y, np.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  $('brainCanvas').addEventListener('mousemove', (e) => {
    const rect = $('brainCanvas').getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * $('brainCanvas').width;
    const my = ((e.clientY - rect.top) / rect.height) * $('brainCanvas').height;
    const hit = nodePositions.find((np) => Math.hypot(np.x - mx, np.y - my) < 11)?.node;
    const tip = $('nodeTooltip');
    if (hit) { tip.classList.remove('hidden'); tip.innerHTML = `<strong>[${hit.category}] ${hit.label}</strong><br>${hit.summary || ''}`; }
    else tip.classList.add('hidden');
  });

  async function loadBrain() {
    try {
      const d = await fetch('/api/brain').then((r) => r.json());
      brainNodes = d.neurons || []; brainSynapses = d.synapses || [];
      $('statNeurons').textContent = d.stats?.totalNeurons ?? brainNodes.length;
      $('statSynapses').textContent = d.stats?.totalSynapses ?? brainSynapses.length;
      layoutBrainNodes($('brainCanvas').width, $('brainCanvas').height);
    } catch {}
  }

  function renderReactor(ts) {
    if (audioAnalyser && hudState === 'PARLA' && audioFreqData) {
      try {
        audioAnalyser.getByteFrequencyData(audioFreqData);
        let sum = 0; for (let i = 0; i < audioFreqData.length; i++) sum += audioFreqData[i];
        audioLiveLevel = (sum / audioFreqData.length) / 255;
      } catch {}
    } else audioLiveLevel *= 0.85;
    const c = $('reactorCanvas'), ctx = c.getContext('2d'), w = c.width, h = c.height, cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);
    const t = ts * 0.001, rgb = redAlertActive ? '255,42,42' : '0,229,255';
    const spd = hudState === 'ELABORAZIONE' ? 2.6 : hudState === 'PARLA' ? 1.8 : 0.65;
    const fftBoost = audioLiveLevel * 22;
    const pulse = hudState === 'PARLA' ? Math.sin(t * 14) * 4 + fftBoost : hudState === 'ASCOLTO' ? Math.sin(t * 8) * 4 : Math.sin(t * 2.5) * 2;
    const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 92 + pulse);
    grad.addColorStop(0, `rgba(${rgb},0.85)`); grad.addColorStop(0.3, `rgba(${rgb},0.28)`); grad.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(cx, cy, 96 + pulse, 0, Math.PI * 2); ctx.fill();

    if (holo3d) {
      // Nucleo Olografico 3D (Sfera geodetica + 3 anelli giroscopici inclinati)
      const R = 58 + pulse * 0.6;
      const rotY = t * 0.65 * spd, rotX = t * 0.28 * spd;
      const proj = (x, y, z) => {
        const y1 = y * Math.cos(rotX) - z * Math.sin(rotX);
        const z1 = y * Math.sin(rotX) + z * Math.cos(rotX);
        const x2 = x * Math.cos(rotY) + z1 * Math.sin(rotY);
        const z2 = -x * Math.sin(rotY) + z1 * Math.cos(rotY);
        const persp = 240 / (240 + z2);
        return { x: cx + x2 * persp, y: cy + y1 * persp, z: z2, s: persp };
      };
      ctx.lineWidth = 1.1;
      for (let lat = -2; lat <= 2; lat++) {
        const phi = (lat / 3) * (Math.PI / 2);
        const ry = Math.sin(phi) * R, rr = Math.cos(phi) * R;
        ctx.strokeStyle = `rgba(${rgb},${lat === 0 ? 0.62 : 0.3})`;
        ctx.beginPath();
        for (let i = 0; i <= 28; i++) {
          const th = (i / 28) * Math.PI * 2;
          const p = proj(Math.cos(th) * rr, ry, Math.sin(th) * rr);
          if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      for (let lon = 0; lon < 6; lon++) {
        const th = (lon / 6) * Math.PI;
        ctx.strokeStyle = `rgba(${rgb},0.28)`;
        ctx.beginPath();
        for (let i = 0; i <= 24; i++) {
          const ph = (i / 24) * Math.PI * 2;
          const p = proj(Math.cos(ph) * Math.cos(th) * R, Math.sin(ph) * R, Math.cos(ph) * Math.sin(th) * R);
          if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      // 3 anelli giroscopici esterni
      const drawGyro = (rad, tiltX, tiltY, dash) => {
        ctx.save(); ctx.strokeStyle = `rgba(${rgb},0.72)`; ctx.lineWidth = 2.2; ctx.setLineDash(dash); ctx.beginPath();
        for (let i = 0; i <= 36; i++) {
          const a = (i / 36) * Math.PI * 2 + t * spd;
          const x = Math.cos(a) * rad, y = Math.sin(a) * rad * Math.cos(tiltX), z = Math.sin(a) * rad * Math.sin(tiltX);
          const x2 = x * Math.cos(tiltY) + z * Math.sin(tiltY);
          const p = 240 / (240 + z);
          if (i === 0) ctx.moveTo(cx + x2 * p, cy + y * p); else ctx.lineTo(cx + x2 * p, cy + y * p);
        }
        ctx.stroke(); ctx.restore();
      };
      drawGyro(84, 1.05, t * 0.25, [16, 12]);
      drawGyro(76, -0.75, -t * 0.35, [8, 16]);
    } else {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.35 * spd); ctx.strokeStyle = `rgba(${rgb},0.65)`; ctx.lineWidth = 3; ctx.setLineDash([14, 9]); ctx.beginPath(); ctx.arc(0, 0, 86, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-t * 0.65 * spd); ctx.strokeStyle = `rgba(${rgb},0.85)`; ctx.lineWidth = 4.5; ctx.setLineDash([8, 16]); ctx.beginPath(); ctx.arc(0, 0, 64, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }

    // Nucleo luminoso centrale + waveform audio
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.shadowColor = `rgb(${rgb})`; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(cx, cy, 18 + pulse * 0.35, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  }
  const animate = (ts) => { renderReactor(ts); renderBrainGraph(ts); requestAnimationFrame(animate); };
  requestAnimationFrame(animate);

  // ─── Invio Chat ─────────────────────────────────────────────────────────────
  function renderSitesBox(sitesData) {
    const box = $('sitesStatusBox'); if (!box || !sitesData?.sites) return;
    box.innerHTML = '';
    for (const s of sitesData.sites) {
      const row = document.createElement('div'); row.className = 'site-row';
      row.innerHTML = `<span>${s.site.replace('https://', '')}</span><span class="${s.ok ? 'site-ok' : 'site-err'}">${s.ok ? `HTTP ${s.status} · ${s.latencyMs}ms` : 'ERR'}</span>`;
      box.appendChild(row);
    }
  }

  async function sendToJarvis(text, engineOverride = null) {
    const clean = String(text || '').trim(); if (!clean) return;
    const engine = engineOverride || $('selEngine').value || 'auto';
    lastLocalUserMsg = clean;
    appendMessage('user', clean, engine !== 'auto' ? `→ ${engine}` : '');
    setHudState('ELABORAZIONE');

    // Real-Time Streaming SSE (POST /api/chat/stream)
    const log = $('chatLog');
    const liveDiv = document.createElement('div');
    liveDiv.className = 'msg assistant';
    liveDiv.textContent = '▌';
    log.appendChild(liveDiv);
    log.scrollTop = log.scrollHeight;
    let streamedText = '';
    let spokeFirstSentence = false;

    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: clean, engine, channel: isMobile ? 'phone' : 'hud', audio: !muted && !turboVoice }),
      });
      if (!res.ok || !res.body) throw new Error('stream_unavailable');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalPayload = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const blk of blocks) {
          const evMatch = blk.match(/^event:\s*(.+)$/m);
          const daMatch = blk.match(/^data:\s*(.+)$/m);
          if (!evMatch || !daMatch) continue;
          const evName = evMatch[1].trim();
          let payload = {};
          try { payload = JSON.parse(daMatch[1]); } catch {}
          if (evName === 'delta' && payload.text) {
            streamedText += payload.text;
            liveDiv.textContent = streamedText + ' ▌';
            log.scrollTop = log.scrollHeight;
          } else if (evName === 'sentence' && turboVoice && !muted && !spokeFirstSentence && payload.text) {
            spokeFirstSentence = true;
            speakFallback(payload.text);
          } else if (evName === 'done') {
            finalPayload = payload;
          }
        }
      }

      const data = finalPayload || { reply: streamedText || 'OK.' };
      liveDiv.remove();
      const meta = [data.intent, data.model, data.latencyMs ? `${data.latencyMs}ms` : '', turboVoice ? 'turbo' : data.ttsEngine].filter(Boolean).join(' · ');
      appendMessage('assistant', data.reply || streamedText || 'OK.', meta, data.actionData);
      $('modelLabel').textContent = `${data.model || engine} · ${data.intent || 'stream'}`;
      if (data.telemetry) applyTelemetry(data.telemetry);
      if (data.newNeuron) loadBrain();
      if (data.intent === 'sites' && data.actionData) renderSitesBox(data.actionData);
      if (data.intent === 'agenda_add' || data.intent === 'emails') loadAgendaAndMail();
      if (data.intent === 'warroom' || data.intent === 'user_facts') loadOmegaPanel();
      if (!muted && !spokeFirstSentence) playReplyAudio(data.audioUrl, data.spokenText || data.reply);
      else if (!spokeFirstSentence) setHudState(redAlertActive ? 'RED ALERT' : 'STANDBY');
    } catch {
      liveDiv.remove();
      appendMessage('assistant', 'Errore di comunicazione con JARVIS OMEGA v6.0.');
      setHudState('STANDBY');
    }
  }

  // ─── Voce (PTT, Wake-Word & Turbo Toggle) ───────────────────────────────────
  function initSR() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const r = new SR(); r.lang = 'it-IT'; r.interimResults = false; return r;
  }
  function startPttListen() {
    // Barge-In: interrompe immediatamente la voce di JARVIS
    try { $('ttsAudio').pause(); window.speechSynthesis?.cancel(); } catch {}
    if (pttActive) return;
    const r = initSR(); if (!r) { appendMessage('assistant', 'Microfono Web Speech non supportato.'); return; }
    pttActive = true; playChime(); setHudState('ASCOLTO'); $('btnMic').classList.add('active');
    r.onresult = (e) => { const t = e.results?.[0]?.[0]?.transcript || ''; if (t) sendToJarvis(t); };
    r.onerror = () => setHudState('STANDBY');
    r.onend = () => {
      pttActive = false; $('btnMic').classList.remove('active');
      if (hudState === 'ASCOLTO') setHudState('STANDBY');
      if (duplexActive) setTimeout(() => { if (duplexActive) startPttListen(); }, 600);
    };
    try { r.start(); } catch { pttActive = false; $('btnMic').classList.remove('active'); }
  }
  $('btnMic').addEventListener('click', startPttListen);
  $('btnHoloToggle')?.addEventListener('click', () => {
    holo3d = !holo3d;
    $('btnHoloToggle').textContent = holo3d ? '🌀 3D' : '⭕ 2D';
    $('btnHoloToggle').classList.toggle('turbo-on', holo3d);
  });
  $('btnTurboVoice').addEventListener('click', () => {
    turboVoice = !turboVoice;
    $('btnTurboVoice').textContent = turboVoice ? '⚡ Turbo' : '🎙 HD';
    $('btnTurboVoice').classList.toggle('turbo-on', turboVoice);
  });
  $('btnDuplex')?.addEventListener('click', () => {
    duplexActive = !duplexActive;
    $('btnDuplex').classList.toggle('active', duplexActive);
    if (duplexActive) startPttListen();
    else { try { recognition?.stop(); } catch {} }
  });

  // ─── Modale Brain 3D Embedded (lazy iframe) ─────────────────────────────────
  function open3dModal() {
    $('modal3d').classList.remove('hidden');
    if (!$('iframe3d').src) $('iframe3d').src = '/brain3d/cortex_os_webgl.html';
  }
  $('btnOpen3dModal').addEventListener('click', open3dModal);
  $('btnClose3dModal').addEventListener('click', () => { $('modal3d').classList.add('hidden'); });

  // ─── SSE Live (Hotkey + Sync + Briefing Proattivo + Watchdog Alert) ────────
  function connectHudStream() {
    try {
      const es = new EventSource('/api/hud/stream');
      es.addEventListener('listen', () => startPttListen());
      es.addEventListener('briefing_updated', () => { loadAgendaAndMail(); pollTelemetry(); });
      es.addEventListener('sync_brain', () => loadBrain());
      es.addEventListener('sync_message', (ev) => {
        try {
          const m = JSON.parse(ev.data);
          const myCh = isMobile ? 'phone' : 'hud';
          if (m.channel && m.channel !== myCh && m.content !== lastLocalUserMsg) appendMessage(m.role === 'user' ? 'user' : 'assistant', m.content, `sync · ${m.channel}`);
        } catch {}
      });
      es.addEventListener('proactive_briefing', (ev) => {
        try {
          const p = JSON.parse(ev.data);
          appendMessage('assistant', p.text, `Briefing Proattivo · ${p.slot}`);
          if (!muted) playReplyAudio(p.audioUrl, p.text);
        } catch {}
      });
      es.addEventListener('watchdog_alert', (ev) => {
        try {
          const w = JSON.parse(ev.data);
          playAlertTone();
          appendMessage('assistant', `⚠ Watchdog Alert: ${(w.issues || []).map((i) => `${i.source} (${i.message})`).join('; ')}`, 'watchdog');
          loadDevicePanel();
        } catch {}
      });
      es.addEventListener('focus_changed', (ev) => {
        try {
          const f = JSON.parse(ev.data);
          const b = $('focusBadge');
          if (b) { b.classList.toggle('hidden', !f.active); b.textContent = `FOCUS ${f.remainingMin}m`; }
        } catch {}
      });
    } catch {}
  }

  // ─── OMNI-Search (6 fonti) ──────────────────────────────────────────────────
  async function runAbSearch(scope, q) {
    const resEl = $('abResults'), metaEl = $('abMeta');
    metaEl.textContent = 'Ricerca in corso...'; resEl.innerHTML = '';
    if (scope === 'omni') {
      const d = await fetch(`/api/omni/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
      metaEl.textContent = `OMNI 6 fonti · ${d.latencyMs} ms`;
      const addCard = (title, dom, desc) => {
        const c = document.createElement('div'); c.className = 'skill-card';
        c.innerHTML = `<div class="skill-name">${title}</div><div class="skill-domain">${dom}</div><div class="skill-desc">${desc}</div>`;
        resEl.appendChild(c);
      };
      for (const f of (d.sources?.files?.items || []).slice(0, 3)) addCard(f.file_name, `FILE · ${f.source_disk}`, f.full_path);
      for (const m of (d.sources?.council?.items || []).slice(0, 3)) addCard(`#${m.seat_number} ${m.name}`, `GOAT · ${m.domain_name}`, String(m.decision_principles || '').slice(0, 120));
      for (const s of (d.sources?.skills?.items || []).slice(0, 3)) addCard(s.name, `SKILL · ${s.domain}`, s.description);
      for (const k of (d.sources?.kg?.items || []).slice(0, 2)) addCard(k.label, `KG · ${k.type}`, k.canonical_key);
      for (const n of (d.sources?.neurons?.items || []).slice(0, 2)) addCard(n.label, `NEURONE · ${n.category}`, n.summary);
    } else if (scope === 'files') {
      const d = await fetch(`/api/aibrain/files?q=${encodeURIComponent(q)}&limit=12`).then((r) => r.json());
      metaEl.textContent = `${fmtNum(d.total)} file · ${d.latencyMs} ms`;
      for (const f of d.files || []) { const c = document.createElement('div'); c.className = 'skill-card'; c.innerHTML = `<div class="skill-name">${f.file_name}</div><div class="skill-domain">${f.source_disk}</div><div class="skill-desc">${f.full_path}</div>`; resEl.appendChild(c); }
    } else if (scope === 'council') {
      const d = await fetch(`/api/aibrain/council?q=${encodeURIComponent(q)}&limit=8`).then((r) => r.json());
      metaEl.textContent = `${fmtNum(d.total)} GOAT · ${d.latencyMs} ms`;
      for (const m of d.members || []) { const c = document.createElement('div'); c.className = 'skill-card'; c.innerHTML = `<div class="skill-name">#${m.seat_number} ${m.name}</div><div class="skill-domain">${m.domain_name}</div><div class="skill-desc">${String(m.decision_principles || '').slice(0, 140)}</div>`; resEl.appendChild(c); }
    } else {
      const d = await fetch(`/api/skills?q=${encodeURIComponent(q)}&limit=10`).then((r) => r.json());
      metaEl.textContent = `${fmtNum(d.total)} skill · ${d.latencyMs} ms`;
      for (const m of d.matches || []) { const c = document.createElement('div'); c.className = 'skill-card'; c.innerHTML = `<div class="skill-name">${m.name}</div><div class="skill-domain">${m.domain}</div><div class="skill-desc">${m.description}</div>`; resEl.appendChild(c); }
    }
  }
  $('abSearchForm').addEventListener('submit', (e) => { e.preventDefault(); runAbSearch($('selAbScope').value, $('inpAbQuery').value.trim()); });

  // ─── Device, Watchdog, IoT/VoIP & LLM Status ────────────────────────────────
  async function loadDevicePanel() {
    try {
      const net = await fetch('/api/omni/network').then((r) => r.json());
      $('lanUrlText').textContent = net.tailscaleUrl ? `${net.lanUrl} | ${net.tailscaleUrl}` : net.lanUrl;
      $('omniPinText').textContent = net.pin || '------';
      if ($('guestPinText')) $('guestPinText').textContent = net.guestPin || '------';
      if ($('geoUrlText') && net.geofenceUrl) $('geoUrlText').textContent = `Webhook Geofence: ${net.geofenceUrl}`;
      pairingUrlCache = net.pairingUrl || net.lanUrl;
    } catch {}
    try {
      const [wd, iot] = await Promise.all([
        fetch('/api/watchdog').then((r) => r.json()),
        fetch('/api/iot/status').then((r) => r.json()),
      ]);
      const box = $('watchdogBox'); box.innerHTML = '';
      const l = wd.latest || {};
      box.innerHTML = `<div class="eng-row"><span>Siti Live</span><span class="${l.ok ? 'site-ok' : 'site-err'}">${l.sitesOnline ?? '-'}/${l.sitesTotal ?? 5}</span></div>` +
        `<div class="eng-row"><span>Home Assistant</span><span class="${iot.homeAssistant?.configured ? 'site-ok' : ''}">${iot.homeAssistant?.configured ? 'READY' : 'DA CONFIG'}</span></div>` +
        `<div class="eng-row"><span>Twilio VoIP</span><span class="${iot.twilioVoip?.configured ? 'site-ok' : ''}">${iot.twilioVoip?.configured ? 'READY' : 'DA CONFIG'}</span></div>`;
    } catch {}
    try {
      const eng = await fetch('/api/llm/engines').then((r) => r.json());
      const box = $('enginesList'); box.innerHTML = '';
      for (const c of eng.catalog || []) {
        const row = document.createElement('div'); row.className = 'eng-row';
        row.innerHTML = `<span>${c.label}</span><span class="${c.online ? 'site-ok' : 'site-err'}">${c.online ? 'ON' : 'OFF'}</span>`;
        box.appendChild(row);
      }
    } catch {}
  }

  $('btnRunWd').addEventListener('click', async () => {
    await fetch('/api/watchdog/run', { method: 'POST' });
    loadDevicePanel(); pollTelemetry();
  });
  $('btnCopyPair').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pairingUrlCache); $('pairCopyMsg').textContent = 'Link pairing copiato!'; }
    catch { $('pairCopyMsg').textContent = pairingUrlCache; }
  });
  $('busForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = await fetch('/api/bus/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: $('selBusTarget').value, message: $('inpBusMsg').value.trim(), title: 'JARVIS v4.0' }) }).then((r) => r.json());
    $('busStatus').textContent = out.ok ? `OK (${out.id})` : `Errore: ${out.error}`;
    if (out.ok) $('inpBusMsg').value = '';
  });

  // ─── Agenda, Gmail + Bozza Sicura ───────────────────────────────────────────
  async function loadAgendaAndMail() {
    try {
      const d = await fetch('/api/agenda').then((r) => r.json());
      const mb = $('emailsList'); mb.innerHTML = '';
      const emails = d.emails || [];
      $('gmailMeta').textContent = d.syncedAt ? `(${emails.length})` : '';
      if (!emails.length) mb.textContent = 'Nessuna email in cache.';
      else for (const em of emails.slice(0, 8)) {
        const el = document.createElement('div');
        el.className = `mail-item ${em.unread ? 'unread' : ''} ${em.isLead ? 'lead' : ''}`;
        el.innerHTML = `<div class="mail-subj">${em.subject} ${em.isLead ? '<span class="badge-tag">LEAD</span>' : ''} ${em.unread ? '<span class="badge-tag badge-unread">NEW</span>' : ''}</div><div class="mail-meta"><span>${em.from}</span><button class="draft-mini-btn" data-mid="${em.id}" data-subj="${em.subject.replace(/"/g, '')}">✍ Bozza</button></div>`;
        mb.appendChild(el);
      }
      mb.querySelectorAll('.draft-mini-btn').forEach((btn) => {
        btn.addEventListener('click', () => sendToJarvis(`Prepara bozza risposta per ${btn.dataset.subj}`));
      });
      const ab = $('agendaList'); ab.innerHTML = '';
      for (const ev of d.events || []) {
        const row = document.createElement('div'); row.className = 'ag-item';
        row.innerHTML = `<div><strong>${ev.title}</strong><div class="mail-meta">${ev.date || ''} ${ev.time || ''} · ${ev.tag || 'Jarvis'}</div></div>${typeof ev.id === 'number' ? `<button class="ag-del" data-del="${ev.id}">✕</button>` : ''}`;
        ab.appendChild(row);
      }
      ab.querySelectorAll('.ag-del').forEach((b) => b.addEventListener('click', async () => { await fetch(`/api/agenda/${b.dataset.del}`, { method: 'DELETE' }); loadAgendaAndMail(); }));
    } catch {}
  }
  $('agendaForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const title = $('inpEvTitle').value.trim(); if (!title) return;
    await fetch('/api/agenda', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, date: $('inpEvDate').value || new Date().toISOString().slice(0, 10), time: $('inpEvTime').value || '', tag: 'Jarvis' }) });
    $('inpEvTitle').value = ''; loadAgendaAndMail(); loadBrain();
  });
  $('btnReloadTg').addEventListener('click', async () => {
    const out = await fetch('/api/telegram/reload', { method: 'POST' }).then((r) => r.json());
    $('tgReloadMsg').textContent = out.telegram?.enabled ? 'Telegram ATTIVO.' : `Telegram pronto (${out.telegram?.reason}).`;
    pollTelemetry();
  });

  // ─── Flotta ─────────────────────────────────────────────────────────────────
  async function loadFleet() {
    try {
      const d = await fetch('/api/fleet').then((r) => r.json());
      const box = $('fleetList'), sel = $('selBotTarget');
      if (!d.online || !d.bots?.length) { box.textContent = 'OpenMausBot :8799 offline.'; return; }
      box.innerHTML = ''; sel.innerHTML = '';
      for (const b of d.bots) {
        const div = document.createElement('div'); div.className = 'fleet-item';
        div.innerHTML = `<div><span class="fleet-dot ${b.busy ? 'busy' : 'idle'}"></span><strong>${b.name}</strong><div class="fleet-sec">${b.section}</div></div><span>${b.busy ? 'BUSY' : 'IDLE'}</span>`;
        box.appendChild(div);
        const opt = document.createElement('option'); opt.value = b.id; opt.textContent = b.name; sel.appendChild(opt);
      }
    } catch {}
  }
  $('dispatchForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const botId = $('selBotTarget').value, message = $('txtBotMsg').value.trim(); if (!botId || !message) return;
    const out = await fetch('/api/fleet/dispatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ botId, message }) }).then((r) => r.json());
    $('dispatchStatus').textContent = out.ok ? `OK inviato a ${out.bot}` : `Errore: ${out.error}`;
    if (out.ok) { $('txtBotMsg').value = ''; loadBrain(); loadFleet(); }
  });

  // ─── Action Bar & Mobile Dock ───────────────────────────────────────────────
  document.querySelectorAll('.act-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.act;
      if (a === 'sites') sendToJarvis('Controlla i miei siti');
      else if (a === 'warroom') { document.querySelector('[data-tab="studio"]').click(); document.querySelector('[data-sub="omega"]').click(); $('inpWrTopic').focus(); }
      else if (a === 'webintel') { document.querySelector('[data-tab="studio"]').click(); document.querySelector('[data-sub="omega"]').click(); $('inpWiQuery').focus(); }
      else if (a === 'supreme') sendToJarvis('Verdetto supremo: quale è la singola priorità ad alto ROI oggi?');
      else if (a === 'backup') sendToJarvis('Fai backup jarvis');
      else if (a === 'watchdog') sendToJarvis('Stato watchdog');
    });
  });

  // ─── OMEGA Sub-Tab (War Room, Web Intel, URL Reader, Persona Memory) ────────
  async function loadOmegaPanel() {
    try {
      const d = await fetch('/api/memory/facts').then((r) => r.json());
      const box = $('factsList'); if (!box) return;
      box.innerHTML = '';
      for (const f of d.facts || []) {
        const row = document.createElement('div'); row.className = 'eng-row';
        row.innerHTML = `<span><strong>${f.fact_key}</strong>: ${String(f.fact_value).slice(0, 44)}</span><button class="ag-del fact-del" data-id="${f.id}">✕</button>`;
        box.appendChild(row);
      }
      box.querySelectorAll('.fact-del').forEach((b) => b.addEventListener('click', async () => { await fetch(`/api/memory/facts/${b.dataset.id}`, { method: 'DELETE' }); loadOmegaPanel(); }));
    } catch {}
  }
  $('warroomForm')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const t = $('inpWrTopic').value.trim(); if (!t) return;
    $('omegaOutBox').textContent = 'War Room 3-Agenti in corso (Groq vs Qwen vs Gemini)...';
    const d = await fetch('/api/omega/warroom', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: t }) }).then((r) => r.json());
    $('omegaOutBox').textContent = d.ok ? d.battlePlan : `Errore: ${d.error}`;
    if (d.ok) { appendMessage('assistant', d.battlePlan, `War Room · ${d.model} · ${d.latencyMs}ms`, { members: d.members }); loadStudioData(); loadBrain(); }
    $('inpWrTopic').value = '';
  });
  $('webIntelForm')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const q = $('inpWiQuery').value.trim(); if (!q) return;
    $('omegaOutBox').textContent = 'Ricerca notizie live...';
    const d = await fetch('/api/omega/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) }).then((r) => r.json());
    $('omegaOutBox').innerHTML = d.ok ? `${d.briefing}<br>` + (d.articles || []).slice(0, 3).map((a) => `· <a href="${a.link}" target="_blank" rel="noopener" style="color:#00e5ff">${a.title}</a>`).join('<br>') : `Errore: ${d.error}`;
    $('inpWiQuery').value = '';
  });
  $('urlReadForm')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const u = $('inpReadUrl').value.trim(); if (!u) return;
    $('omegaOutBox').textContent = 'Lettura pagina sicura...';
    const d = await fetch('/api/omega/read-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: u }) }).then((r) => r.json());
    $('omegaOutBox').textContent = d.ok ? `[${d.title}] ${d.summary}` : `Bloccato/Errore: ${d.error}`;
    $('inpReadUrl').value = '';
  });
  $('factForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await fetch('/api/memory/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: $('inpFactKey').value, value: $('inpFactVal').value }) });
    $('inpFactKey').value = ''; $('inpFactVal').value = ''; loadOmegaPanel();
  });

  // ─── Command Palette (Ctrl+K) ───────────────────────────────────────────────
  const COMMANDS = [
    { label: '⚡ Svegliati Jarvis', hint: 'boot', run: () => sendToJarvis('Svegliati, Jarvis') },
    { label: '🏠 Briefing "Papà è a casa"', hint: 'briefing', run: () => sendToJarvis('Papà è a casa') },
    { label: '⚔️ Apri War Room 3-Agenti', hint: 'omega', run: () => { document.querySelector('[data-tab="studio"]').click(); document.querySelector('[data-sub="omega"]').click(); $('inpWrTopic').focus(); } },
    { label: '🌍 Web Intel & Notizie Live', hint: 'news', run: () => { document.querySelector('[data-tab="studio"]').click(); document.querySelector('[data-sub="omega"]').click(); $('inpWiQuery').focus(); } },
    { label: '👑 Verdetto Supremo (GOAT + 3-LLM)', hint: 'supreme', run: () => sendToJarvis('Verdetto supremo: quale è la priorità ad alto ROI oggi?') },
    { label: '⚖️ Giuria 3-LLM Parallela', hint: 'jury', run: () => sendToJarvis('Dammi la migliore leva strategica di oggi', 'jury') },
    { label: '🧠 Apri Cervello 3D WebGL', hint: 'brain3d', run: open3dModal },
    { label: '👁 Vision (Analizza schermo)', hint: 'vision', run: captureAndAnalyzeScreen },
    { label: '🌐 Controlla 5 Siti Live', hint: 'sites', run: () => sendToJarvis('Controlla i miei siti') },
    { label: '📧 Leggi Gmail Reale', hint: 'gmail', run: () => sendToJarvis('Controlla le mie email') },
    { label: '🛡 Watchdog H24 Check', hint: 'watchdog', run: () => sendToJarvis('Stato watchdog') },
    { label: '📚 Statistiche Catalogo Libri', hint: 'books', run: () => sendToJarvis('Quanti libri ho nel catalogo?') },
    { label: '💾 Backup JARVIS su D:', hint: 'backup', run: () => sendToJarvis('Fai backup jarvis') },
    { label: '🧾 Genera Digest Settimanale', hint: 'digest', run: () => sendToJarvis('Digest settimanale') },
    { label: '🎯 Attiva Focus Shield 45m', hint: 'focus', run: () => sendToJarvis('Attiva modalità focus per 45 minuti') },
    { label: '✨ Ottimizza DB & Cache', hint: 'optimize', run: () => $('btnOptimize').click() },
  ];

  function renderCommands(filter = '') {
    const q = filter.toLowerCase();
    const list = $('cmdList'); list.innerHTML = '';
    for (const cmd of COMMANDS.filter((c) => `${c.label} ${c.hint}`.toLowerCase().includes(q))) {
      const div = document.createElement('div'); div.className = 'cmd-item';
      div.innerHTML = `<strong>${cmd.label}</strong><span>${cmd.hint}</span>`;
      div.addEventListener('click', () => { $('cmdPalette').classList.add('hidden'); cmd.run(); });
      list.appendChild(div);
    }
  }
  function openCmdPalette() {
    $('cmdPalette').classList.remove('hidden');
    $('cmdSearch').value = '';
    renderCommands('');
    setTimeout(() => $('cmdSearch').focus(), 20);
  }
  $('btnCmdPalette')?.addEventListener('click', openCmdPalette);
  $('cmdSearch')?.addEventListener('input', (e) => renderCommands(e.target.value));
  $('cmdPalette')?.addEventListener('click', (e) => { if (e.target === $('cmdPalette')) $('cmdPalette').classList.add('hidden'); });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdPalette(); }
    if (e.key === 'Escape') $('cmdPalette')?.classList.add('hidden');
  });

  async function captureAndAnalyzeScreen() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      appendMessage('assistant', 'Condivisione schermo non supportata su questo browser mobile/desktop.');
      return;
    }
    setHudState('ELABORAZIONE');
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'always' }, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => setTimeout(r, 180));
      const maxW = 1280;
      const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      stream.getTracks().forEach((t) => t.stop());
      stream = null;

      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      appendMessage('user', '👁 Analizza questo schermo');
      const res = await fetch('/api/vision/screen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: dataUrl, mimeType: 'image/jpeg', prompt: 'Descrivi in italiano in modo chiaro e conciso (2-3 frasi) cosa vedi su questo schermo e se noti errori o azioni urgenti.' }),
      });
      const out = await res.json();
      if (out.ok) {
        appendMessage('assistant', out.analysis, `vision · ${out.model} · ${out.latencyMs}ms`, { imageUrl: out.imageUrl });
        loadBrain();
        if (!muted) playReplyAudio(null, out.analysis);
      } else {
        appendMessage('assistant', `Errore analisi Vision: ${out.error}`);
      }
    } catch {
      appendMessage('assistant', 'Condivisione schermo annullata.');
    } finally {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      setHudState(redAlertActive ? 'RED ALERT' : 'STANDBY');
    }
  }

  $('btnVision').addEventListener('click', captureAndAnalyzeScreen);
  $('dockMic').addEventListener('click', startPttListen);
  $('dockVision').addEventListener('click', captureAndAnalyzeScreen);
  $('dock3d').addEventListener('click', open3dModal);
  $('dockJury').addEventListener('click', () => sendToJarvis('Dammi il consiglio strategico più importante per oggi', 'jury'));
  $('dockSites').addEventListener('click', () => sendToJarvis('Controlla i miei siti'));

  $('chatForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('chatInput').value; $('chatInput').value = ''; sendToJarvis(v); });
  $('btnWake').addEventListener('click', () => sendToJarvis('Svegliati, Jarvis'));
  $('btnHome').addEventListener('click', () => sendToJarvis('Papà è a casa'));
  $('btnMute').addEventListener('click', () => { muted = !muted; $('btnMute').textContent = muted ? '🔇 MUTO' : '🔊 ON'; if (muted) { $('ttsAudio').pause(); window.speechSynthesis?.cancel(); } });
  $('btnSimAlert').addEventListener('click', async () => { await fetch('/api/telemetry/simulate-battery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ percent: 15 }) }); pollTelemetry(); });
  $('btnResetBat').addEventListener('click', async () => { await fetch('/api/telemetry/simulate-battery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ percent: null }) }); pollTelemetry(); });
  $('selPersonality').addEventListener('change', (e) => fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personality: e.target.value }) }));
  $('selVoice').addEventListener('change', (e) => fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice: e.target.value }) }));
  $('btnSaveCity').addEventListener('click', async () => { const c = $('inpCity').value.trim(); if (!c) return; await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ city: c }) }); pollTelemetry(); });
  $('neuronForm').addEventListener('submit', async (e) => { e.preventDefault(); const label = $('inpMemLabel').value.trim(); if (!label) return; await fetch('/api/brain/neuron', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, category: $('selMemCat').value, summary: label }) }); $('inpMemLabel').value = ''; loadBrain(); });

  // ─── STUDIO SINGULARITY (Livelli D + E + F + G) ─────────────────────────────
  async function loadStudioData() {
    // Approvals
    try {
      const d = await fetch('/api/approvals').then((r) => r.json());
      const box = $('approvalsList'); box.innerHTML = '';
      if (!d.approvals?.length) box.textContent = 'Nessuna azione in coda.';
      else for (const a of d.approvals) {
        const r = document.createElement('div'); r.className = `ap-row ${a.status !== 'pending' ? 'done' : ''}`;
        r.innerHTML = `<span>#${a.id} ${a.title} <em>(${a.status})</em></span>${a.status === 'pending' ? `<div class="ap-actions"><button class="chip-btn ap-ok" data-id="${a.id}">✓</button><button class="chip-btn danger-chip ap-no" data-id="${a.id}">✕</button></div>` : ''}`;
        box.appendChild(r);
      }
      box.querySelectorAll('.ap-ok').forEach((b) => b.addEventListener('click', async () => { await fetch(`/api/approvals/${b.dataset.id}/approve`, { method: 'POST' }); loadStudioData(); }));
      box.querySelectorAll('.ap-no').forEach((b) => b.addEventListener('click', async () => { await fetch(`/api/approvals/${b.dataset.id}/reject`, { method: 'POST' }); loadStudioData(); }));
    } catch {}
    // Workflows
    try {
      const d = await fetch('/api/workflows').then((r) => r.json());
      const box = $('wfRulesList'); box.innerHTML = '';
      for (const w of d.rules || []) {
        const r = document.createElement('div'); r.className = 'ap-row';
        r.innerHTML = `<span>${w.name} (${w.runs_count}x)</span><button class="chip-btn wf-tog" data-id="${w.id}">${w.enabled ? 'ON' : 'OFF'}</button>`;
        box.appendChild(r);
      }
      box.querySelectorAll('.wf-tog').forEach((b) => b.addEventListener('click', async () => { await fetch(`/api/workflows/${b.dataset.id}/toggle`, { method: 'POST' }); loadStudioData(); }));
    } catch {}
    // Business KPI & CRM
    try {
      const [kpi, crm] = await Promise.all([fetch('/api/business/kpi').then((r) => r.json()), fetch('/api/crm/leads').then((r) => r.json())]);
      $('kpiTotal').textContent = `€${Number(kpi.totalRevenue || 0).toFixed(0)}`;
      $('kpiPipeline').textContent = `€${Number(kpi.pipelineValue || 0).toFixed(0)}`;
      const cbox = $('crmList'); cbox.innerHTML = '';
      if (!crm.leads?.length) cbox.textContent = 'Nessun lead ancora.';
      else for (const l of crm.leads) {
        const r = document.createElement('div'); r.className = 'eng-row';
        r.innerHTML = `<span>${l.name} (${l.project}) €${l.est_value}</span><button class="draft-mini-btn fu-btn" data-id="${l.id}">Follow-up</button>`;
        cbox.appendChild(r);
      }
      cbox.querySelectorAll('.fu-btn').forEach((b) => b.addEventListener('click', async () => {
        const f = await fetch(`/api/crm/leads/${b.dataset.id}/followup`, { method: 'POST' }).then((r) => r.json());
        if (f.ok) appendMessage('assistant', f.message, `CRM follow-up · ${f.lead.name}`);
      }));
    } catch {}
    // Deep Health & Supremacy Score
    try {
      const h = await fetch('/api/meta/health-deep').then((r) => r.json());
      if ($('scoreBadge')) $('scoreBadge').textContent = `SCORE ${h.supremacyScore}`;
      if ($('focusBadge')) { $('focusBadge').classList.toggle('hidden', !h.focus?.active); $('focusBadge').textContent = `FOCUS ${h.focus?.remainingMin || 0}m`; }
      $('metaHealthBox').innerHTML = `<div class="eng-row"><span>Supremacy Score</span><span class="site-ok">${h.supremacyScore}/100</span></div>` +
        `<div class="eng-row"><span>Audit SHA-256</span><span class="${h.chainValid ? 'site-ok' : 'site-err'}">${h.chainValid ? 'VALID' : 'ERR'}</span></div>` +
        `<div class="eng-row"><span>Vettori 768-D</span><span>${h.vectorsCount}</span></div>` +
        `<div class="eng-row"><span>Custom Skills</span><span>${h.customSkillsCount}</span></div>`;
    } catch {}
  }

  document.querySelectorAll('.sub-btn').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.sub-btn').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.sub-pane').forEach((x) => x.classList.remove('active'));
    b.classList.add('active'); $(`sub-${b.dataset.sub}`).classList.add('active');
  }));
  $('btnWeeklyDigest')?.addEventListener('click', async () => { const d = await fetch('/api/memory/weekly-digest', { method: 'POST' }).then((r) => r.json()); if (d.ok) appendMessage('assistant', d.summary, 'Weekly Digest → Obsidian'); });
  $('dagForm')?.addEventListener('submit', async (e) => { e.preventDefault(); const g = $('inpDagGoal').value.trim(); if (!g) return; $('inpDagGoal').value = ''; sendToJarvis(`Lancia pipeline ${g}`); setTimeout(loadStudioData, 1500); });
  $('revForm')?.addEventListener('submit', async (e) => { e.preventDefault(); await fetch('/api/business/revenue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: $('inpRevAmt').value, source: $('inpRevSrc').value }) }); $('inpRevAmt').value = ''; $('inpRevSrc').value = ''; loadStudioData(); });
  $('leadForm')?.addEventListener('submit', async (e) => { e.preventDefault(); await fetch('/api/crm/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('inpLeadName').value, project: $('inpLeadProj').value || 'generale' }) }); $('inpLeadName').value = ''; $('inpLeadProj').value = ''; loadStudioData(); });
  $('cfForm')?.addEventListener('submit', async (e) => { e.preventDefault(); const t = $('inpCfTopic').value.trim(); if (!t) return; $('docResult').textContent = 'Generazione Content Pack...'; const d = await fetch('/api/content/factory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: t }) }).then((r) => r.json()); $('docResult').textContent = d.content || d.error; $('inpCfTopic').value = ''; loadBrain(); });
  $('btnAnalyzeDoc')?.addEventListener('click', async () => {
    const file = $('inpDocFile').files?.[0]; if (!file) { $('docResult').textContent = 'Seleziona un file PDF/TXT/MD.'; return; }
    $('docResult').textContent = 'Analisi in corso...';
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    let body = { fileName: file.name };
    if (isPdf) {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf); let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      body.base64Pdf = btoa(bin);
    } else body.textContent = await file.text();
    const out = await fetch('/api/docs/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    $('docResult').textContent = out.ok ? out.analysis : `Errore: ${out.error}`;
  });
  $('btnSemIdx')?.addEventListener('click', async () => { $('semResults').textContent = 'Indicizzazione 768-D...'; const d = await fetch('/api/semantic/index', { method: 'POST' }).then((r) => r.json()); $('semResults').textContent = `Indicizzati ${d.indexed} (tot ${d.totalVectors}).`; loadStudioData(); });
  $('semForm')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const q = $('inpSemQ').value.trim(); if (!q) return;
    const d = await fetch(`/api/semantic/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
    $('semResults').innerHTML = (d.matches || []).map((m) => `<div class="eng-row"><span>${m.title}</span><span class="site-ok">${m.score}</span></div>`).join('') || (d.note || 'Nessun risultato.');
  });
  document.querySelectorAll('.focus-btn').forEach((b) => b.addEventListener('click', async () => { await fetch('/api/meta/focus-mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ minutes: Number(b.dataset.min) }) }); loadStudioData(); }));
  $('btnOptimize')?.addEventListener('click', async () => { const o = await fetch('/api/meta/optimize', { method: 'POST' }).then((r) => r.json()); appendMessage('assistant', `Ottimizzazione completata: ${(o.actions || []).join('; ')}`, 'auto-optimize'); loadStudioData(); });
  $('metaSkillForm')?.addEventListener('submit', async (e) => { e.preventDefault(); const t = $('inpMetaSkill').value.trim(); if (!t) return; $('inpMetaSkill').value = ''; const s = await fetch('/api/meta/skills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: t }) }).then((r) => r.json()); appendMessage('assistant', `Skill "${s.slug}" creata e salvata su Obsidian.`, 'meta-builder'); loadStudioData(); loadBrain(); });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active'); $(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'fleet') loadFleet();
      if (btn.dataset.tab === 'agenda') loadAgendaAndMail();
      if (btn.dataset.tab === 'aibrain' && !$('abResults').children.length) runAbSearch('omni', 'neuralog');
      if (btn.dataset.tab === 'studio') loadStudioData();
      if (btn.dataset.tab === 'device') loadDevicePanel();
    });
  });

  // ─── Init ───────────────────────────────────────────────────────────────────
  (async () => {
    $('inpEvDate').value = new Date().toISOString().slice(0, 10);
    connectHudStream();
    await Promise.all([pollTelemetry(), loadBrain(), loadFleet(), loadAgendaAndMail(), loadDevicePanel(), loadStudioData(), loadOmegaPanel()]);
    const conv = await fetch('/api/conversations').then((r) => r.json()).catch(() => ({ messages: [] }));
    for (const m of (conv.messages || []).slice(isMini ? -2 : -5)) appendMessage(m.role === 'user' ? 'user' : 'assistant', m.content, m.channel);
    if (urlParams.get('autolisten') === '1') setTimeout(startPttListen, 450);
  })();
  setInterval(pollTelemetry, 15000);
})();
