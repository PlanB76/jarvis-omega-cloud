/* JARVIS OMEGA Cloud v6.0 — Resilient Multi-Cloud Client (Auto-Failover + SSE + PWA) */
(() => {
  const CFG = window.JARVIS_CLOUD_CONFIG || {
    endpoints: [{ id: 'cf-primary', label: 'Cloudflare Primary', url: window.location.origin }],
    nodes: [],
    localFallback: 'http://127.0.0.1:4200',
  };

  const TOKEN_KEY = 'jarvis_omega_cloud_token';
  const ROLE_KEY = 'jarvis_omega_cloud_role';
  const BRIDGE_KEY = 'jarvis_omega_home_bridge';

  const $ = (id) => document.getElementById(id);

  let sessionToken = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
  let sessionRole = localStorage.getItem(ROLE_KEY) || sessionStorage.getItem(ROLE_KEY) || 'owner';
  let activeEndpoint = CFG.endpoints[0];
  let hudState = 'ONLINE';
  let muted = false;
  let recognition = null;
  let micListening = false;
  let neuronsData = [];
  let nodePositions = [];

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  function updateClock() {
    $('clockDisplay').textContent = new Date().toLocaleTimeString('it-IT');
  }
  updateClock();
  setInterval(updateClock, 1000);

  function getOrderedEndpoints() {
    const list = [...CFG.endpoints];
    const custom = (localStorage.getItem(BRIDGE_KEY) || '').trim().replace(/\/+$/, '');
    if (custom && /^https?:\/\//i.test(custom)) {
      list.push({ id: 'pc-home', label: 'PC Home Bridge', url: custom });
    }
    return list;
  }

  function setActiveNodeUI(ep, degraded = false) {
    activeEndpoint = ep;
    const badge = $('activeNodeBadge');
    badge.textContent = ep.id.toUpperCase();
    badge.className = `hotkey-pill ${degraded ? 'node-pill-warn' : 'node-pill-ok'}`;
  }

  function showPinGate(msg = '') {
    $('pinGate').classList.remove('hidden');
    if (msg) $('pinError').textContent = msg;
    setTimeout(() => $('pinInput')?.focus(), 80);
  }

  function hidePinGate() {
    $('pinGate').classList.add('hidden');
    $('pinError').textContent = '';
    $('roleBadge').textContent = sessionRole.toUpperCase();
  }

  function saveToken(token, role, remember) {
    sessionToken = token;
    sessionRole = role || 'owner';
    if (remember) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(ROLE_KEY, sessionRole);
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(ROLE_KEY);
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(ROLE_KEY, sessionRole);
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(ROLE_KEY);
    }
  }

  function clearToken() {
    sessionToken = '';
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ROLE_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ROLE_KEY);
  }

  async function apiFetch(path, options = {}, requiresAuth = true) {
    const endpoints = getOrderedEndpoints();
    let lastErr = null;
    for (let i = 0; i < endpoints.length; i++) {
      const ep = endpoints[i];
      const headers = new Headers(options.headers || {});
      if (requiresAuth && sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
      if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      try {
        const res = await fetch(`${ep.url}${path}`, { ...options, headers });
        setActiveNodeUI(ep, i > 0);
        if (res.status === 401 && requiresAuth) {
          clearToken();
          showPinGate('Sessione scaduta o PIN non valido.');
          throw new Error('UNAUTHORIZED');
        }
        return res;
      } catch (e) {
        if (e.message === 'UNAUTHORIZED') throw e;
        lastErr = e;
      }
    }
    throw lastErr || new Error('Tutti i nodi API non rispondono');
  }

  function setHudState(label) {
    hudState = label;
    $('stateLabel').textContent = label;
  }

  function speakText(text) {
    if (muted || !text || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.slice(0, 600));
      u.lang = 'it-IT';
      u.rate = 1.06;
      u.onstart = () => setHudState('PARLA');
      u.onend = () => setHudState('ONLINE');
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function appendMessage(role, content, meta = '') {
    const log = $('chatLog');
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    const body = document.createElement('div');
    body.className = 'msg-body';
    body.textContent = content;
    div.appendChild(body);
    if (meta) {
      const m = document.createElement('div');
      m.className = 'msg-meta';
      m.textContent = meta;
      div.appendChild(m);
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return { div, body };
  }

  // Holographic 3D Reactor animation
  function renderReactor(ts) {
    const c = $('reactorCanvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height, cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);
    const t = ts * 0.001;
    const spd = hudState === 'ELABORAZIONE' ? 2.8 : hudState === 'PARLA' ? 1.9 : 0.7;
    const pulse = hudState === 'PARLA' ? Math.sin(t * 13) * 6 : hudState === 'ASCOLTO' ? Math.sin(t * 8) * 5 : Math.sin(t * 2.5) * 2.5;
    const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 94 + pulse);
    grad.addColorStop(0, 'rgba(0,229,255,0.88)');
    grad.addColorStop(0.32, 'rgba(0,229,255,0.28)');
    grad.addColorStop(1, 'rgba(0,229,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(cx, cy, 96 + pulse, 0, Math.PI * 2); ctx.fill();

    const R = 58 + pulse * 0.6;
    const rotY = t * 0.65 * spd, rotX = t * 0.28 * spd;
    const proj = (x, y, z) => {
      const y1 = y * Math.cos(rotX) - z * Math.sin(rotX);
      const z1 = y * Math.sin(rotX) + z * Math.cos(rotX);
      const x2 = x * Math.cos(rotY) + z1 * Math.sin(rotY);
      const z2 = -x * Math.sin(rotY) + z1 * Math.cos(rotY);
      const p = 240 / (240 + z2);
      return { x: cx + x2 * p, y: cy + y1 * p };
    };
    ctx.lineWidth = 1.1;
    for (let lat = -2; lat <= 2; lat++) {
      const phi = (lat / 3) * (Math.PI / 2);
      const ry = Math.sin(phi) * R, rr = Math.cos(phi) * R;
      ctx.strokeStyle = `rgba(0,229,255,${lat === 0 ? 0.65 : 0.3})`;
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
      ctx.strokeStyle = 'rgba(0,229,255,0.28)';
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const ph = (i / 24) * Math.PI * 2;
        const p = proj(Math.cos(ph) * Math.cos(th) * R, Math.sin(ph) * R, Math.cos(ph) * Math.sin(th) * R);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(cx, cy, 18 + pulse * 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  }

  function renderBrainGraph(ts) {
    const c = $('brainCanvas');
    if (!c || !nodePositions.length) return;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height, t = ts * 0.0012;
    ctx.clearRect(0, 0, w, h);
    for (const np of nodePositions) {
      np.x = np.bx + Math.sin(t + np.ph) * 2.8;
      np.y = np.by + Math.cos(t * 0.85 + np.ph) * 2.8;
    }
    ctx.strokeStyle = 'rgba(0,229,255,0.22)';
    ctx.lineWidth = 0.9;
    for (let i = 0; i < nodePositions.length - 1; i++) {
      const a = nodePositions[i];
      const b = nodePositions[(i + 1) % nodePositions.length];
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (i % 3 === 0 && nodePositions[i + 3]) {
        const c2 = nodePositions[i + 3];
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c2.x, c2.y); ctx.stroke();
      }
    }
    for (const np of nodePositions) {
      ctx.fillStyle = '#00e5ff';
      ctx.shadowColor = '#00e5ff';
      ctx.shadowBlur = 6;
      ctx.beginPath(); ctx.arc(np.x, np.y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  function loop(ts) {
    renderReactor(ts);
    renderBrainGraph(ts);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  $('brainCanvas').addEventListener('mousemove', (e) => {
    const r = $('brainCanvas').getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * $('brainCanvas').width;
    const my = ((e.clientY - r.top) / r.height) * $('brainCanvas').height;
    const hit = nodePositions.find((np) => Math.hypot(np.x - mx, np.y - my) < 10);
    const tip = $('nodeTooltip');
    if (hit) {
      tip.classList.remove('hidden');
      tip.textContent = `[${hit.n.category}] ${hit.n.label} — ${hit.n.summary || ''}`;
    } else tip.classList.add('hidden');
  });

  // Tab switching
  function switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  }
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  document.querySelectorAll('.mobile-dock button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.dock;
      if (target === 'chat') $('centerSection').scrollIntoView({ behavior: 'smooth' });
      else {
        switchTab(target);
        $('rightSection').scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  // Check all 4 nodes live
  async function checkAllNodes() {
    const box = $('nodesCardsBox');
    box.innerHTML = '';
    const nodes = CFG.nodes || [];
    await Promise.all(nodes.map(async (node) => {
      const pill = $(`pill-${node.id}`);
      if (pill) { pill.textContent = '...'; pill.className = 'svc-pill'; }
      const t0 = performance.now();
      let ok = false, statusText = 'OFFLINE', latency = 0;
      try {
        const res = await fetch(node.check, { mode: 'cors', cache: 'no-store' });
        latency = Math.round(performance.now() - t0);
        ok = res.ok;
        statusText = ok ? `OK ${latency}ms` : `HTTP ${res.status}`;
      } catch {
        statusText = 'NO-CORS / OFF';
      }
      if (pill) {
        pill.textContent = ok ? `${latency}ms` : 'ERR';
        pill.className = `svc-pill ${ok ? 'ok' : 'err'}`;
      }
      const card = document.createElement('div');
      card.className = 'node-card';
      card.innerHTML = `<div class="node-card-top"><strong>${node.label}</strong><span class="svc-pill ${ok ? 'ok' : 'warn'}">${statusText}</span></div><a href="${node.url}" target="_blank" rel="noopener">${node.url}</a>`;
      box.appendChild(card);
    }));
  }

  async function refreshBridgeStatus() {
    try {
      const res = await apiFetch('/api/bridge/status');
      const d = await res.json();
      const badge = $('pcBridgeBadge');
      const stPc = $('statPcBridge');
      const stMb = $('statMausbot');
      const stSs = $('statSsot');
      const stPl = $('statCloudPool');
      if (d.pcOnline) {
        if (badge) {
          const filesLbl = d.pcStats?.aiBrain?.ssotFiles ? `${(d.pcStats.aiBrain.ssotFiles / 1000000).toFixed(2)}M` : '1.22M';
          badge.textContent = `PC-LINK: ONLINE (${filesLbl})`;
          badge.className = 'hotkey-pill node-pill-ok';
        }
        if (stPc) { stPc.textContent = 'ONLINE'; stPc.className = 'svc-pill ok'; }
        if (stMb) { stMb.textContent = `${d.pcStats?.mausbotBots ?? 0} BOT`; stMb.className = d.pcStats?.mausbotOnline ? 'svc-pill ok' : 'svc-pill warn'; }
        if (stSs && d.pcStats?.aiBrain?.ssotFiles) { stSs.textContent = d.pcStats.aiBrain.ssotFiles.toLocaleString('it-IT'); }
      } else {
        if (badge) { badge.textContent = 'CLOUD-SWARM'; badge.className = 'hotkey-pill'; }
        if (stPc) { stPc.textContent = 'PC OFF'; stPc.className = 'svc-pill warn'; }
        if (stMb) { stMb.textContent = 'OFFLINE'; stMb.className = 'svc-pill err'; }
      }
      if (stPl && d.cloudPoolCounts) {
        const tot = (d.cloudPoolCounts.groq || 0) + (d.cloudPoolCounts.nvidia || 0) + (d.cloudPoolCounts.gemini || 0) + (d.cloudPoolCounts.openai || 0) + (d.cloudPoolCounts.openrouter || 0);
        stPl.textContent = `${tot} KEY`;
        stPl.className = tot > 0 ? 'svc-pill ok' : 'svc-pill warn';
      }
    } catch {}
  }

  async function loadBriefingAndState() {
    refreshBridgeStatus();
    const [bRes, mRes, fRes, brRes, aRes, lRes, rRes] = await Promise.all([
      apiFetch('/api/briefing'),
      apiFetch('/api/messages'),
      apiFetch('/api/memory/facts'),
      apiFetch('/api/brain'),
      apiFetch('/api/agenda'),
      apiFetch('/api/crm/leads'),
      apiFetch('/api/business/revenue'),
    ]);
    const b = await bRes.json();
    if (b.weather) {
      $('weatherTemp').textContent = `${b.weather.temp}°C`;
      $('weatherDesc').textContent = b.weather.desc;
      $('weatherCity').textContent = b.weather.city;
      $('weatherWind').textContent = `Vento ${b.weather.wind} km/h`;
    }
    if (b.settings) {
      $('selPersonality').value = b.settings.personality || 'ironic';
      $('inpCity').value = b.settings.city || 'Milano';
    }
    $('statFacts').textContent = b.counts?.facts ?? 0;
    $('statNeurons').textContent = b.counts?.neurons ?? 0;
    $('statAgenda').textContent = b.counts?.agenda ?? 0;
    $('statLeads').textContent = b.counts?.leads ?? 0;

    const m = await mRes.json();
    $('chatLog').innerHTML = '';
    if ((m.messages || []).length === 0) {
      appendMessage('assistant', 'Signore, JARVIS OMEGA Cloud è online 24/7 su infrastruttura ridondata a 4 nodi. Come posso assisterla oggi?', `${activeEndpoint.id.toUpperCase()} · READY`);
    } else {
      for (const msg of m.messages) appendMessage(msg.role, msg.content, msg.engine || '');
    }

    renderFacts((await fRes.json()).facts || []);
    renderBrain((await brRes.json()).neurons || []);
    renderAgenda((await aRes.json()).events || []);
    renderLeads((await lRes.json()).leads || []);
    const rev = await rRes.json();
    $('kpiRevenue').textContent = `€${Number(rev.totalEur || 0).toLocaleString('it-IT')}`;
  }

  function renderFacts(facts) {
    $('brainFactsCount').textContent = facts.length;
    $('statFacts').textContent = facts.length;
    const box = $('factsList');
    box.innerHTML = '';
    for (const f of facts) {
      const row = document.createElement('div');
      row.className = 'item-row';
      row.innerHTML = `<div><strong>${f.fact_key}</strong>: ${f.fact_value}<small>${f.category}</small></div>`;
      const del = document.createElement('button');
      del.className = 'item-del'; del.type = 'button'; del.textContent = '×';
      del.onclick = async () => {
        await apiFetch(`/api/memory/facts/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
        const d = await (await apiFetch('/api/memory/facts')).json();
        renderFacts(d.facts || []);
      };
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  function renderBrain(neurons) {
    neuronsData = neurons;
    $('brainNeuronsCount').textContent = neurons.length;
    $('statNeurons').textContent = neurons.length;
    const cx = 190, cy = 97, rx = 160, ry = 76;
    nodePositions = neurons.slice(0, 40).map((n, i) => {
      const a = (i / Math.max(1, Math.min(40, neurons.length))) * Math.PI * 2;
      const ring = i < 6 ? 0.32 : 0.65 + ((i * 19) % 30) / 100;
      return { n, bx: cx + Math.cos(a) * rx * ring, by: cy + Math.sin(a) * ry * ring, x: cx, y: cy, ph: i * 0.6 };
    });
  }

  function renderAgenda(events) {
    $('statAgenda').textContent = events.length;
    const box = $('agendaList');
    box.innerHTML = '';
    if (!events.length) {
      box.innerHTML = '<div class="info-note">Nessun evento in agenda cloud.</div>';
      return;
    }
    for (const ev of events) {
      const row = document.createElement('div');
      row.className = 'item-row';
      row.innerHTML = `<div><strong>${ev.title}</strong><small>${ev.event_date} ${ev.event_time || ''}</small></div>`;
      const del = document.createElement('button');
      del.className = 'item-del'; del.type = 'button'; del.textContent = '×';
      del.onclick = async () => {
        await apiFetch(`/api/agenda/${encodeURIComponent(ev.id)}`, { method: 'DELETE' });
        const d = await (await apiFetch('/api/agenda')).json();
        renderAgenda(d.events || []);
      };
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  function renderLeads(leads) {
    $('statLeads').textContent = leads.length;
    const total = leads.reduce((s, l) => s + Number(l.est_value || 0), 0);
    $('kpiPipeline').textContent = `€${total.toLocaleString('it-IT')}`;
    const box = $('leadsList');
    box.innerHTML = '';
    if (!leads.length) {
      box.innerHTML = '<div class="info-note">Nessun lead registrato nel cloud.</div>';
      return;
    }
    for (const l of leads) {
      const row = document.createElement('div');
      row.className = 'item-row';
      row.innerHTML = `<div><strong>${l.name}</strong> · €${Number(l.est_value || 0).toLocaleString('it-IT')}<small>${l.project || 'Generale'} · ${l.stage || 'new'}</small></div>`;
      box.appendChild(row);
    }
  }

  // Streaming Chat SSE
  async function sendChat(text) {
    const msg = (text || '').trim();
    if (!msg) return;
    $('chatInput').value = '';
    appendMessage('user', msg);
    setHudState('ELABORAZIONE');
    const engine = $('selEngine').value;
    const personality = $('selPersonality').value;
    const t0 = performance.now();
    const { body, div } = appendMessage('assistant', '…', 'connessione…');
    const metaEl = div.querySelector('.msg-meta');
    let fullText = '';
    let usedModel = engine;
    let usedPcLink = false;
    try {
      const res = await apiFetch('/api/chat/stream', {
        method: 'POST',
        body: JSON.stringify({ message: msg, engine, personality }),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const ev = JSON.parse(payload);
            if (ev.meta) { usedModel = ev.meta.model || usedModel; usedPcLink = Boolean(ev.meta.pcLinked); }
            if (ev.delta) {
              fullText += ev.delta;
              body.textContent = fullText;
              $('chatLog').scrollTop = $('chatLog').scrollHeight;
            }
          } catch {}
        }
      }
      const ms = Math.round(performance.now() - t0);
      if (metaEl) metaEl.textContent = `${usedPcLink ? 'PC-SUPER-LINK' : activeEndpoint.id.toUpperCase()} · ${usedModel} · ${ms}ms`;
      $('modelLabel').textContent = usedModel;
      setHudState('ONLINE');
      speakText(fullText);
    } catch (e) {
      body.textContent = `Errore temporaneo: ${e.message}`;
      if (metaEl) metaEl.textContent = 'FAILOVER ERROR';
      setHudState('ONLINE');
    }
  }

  // War Room
  async function runWarRoom() {
    const topic = ($('wrTopic').value || '').trim();
    if (!topic) return;
    $('wrOutput').innerHTML = '<div class="info-note">⚔ 3 Agenti in dibattito parallelo sul cloud…</div>';
    try {
      const res = await apiFetch('/api/omega/warroom', { method: 'POST', body: JSON.stringify({ topic }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      $('wrOutput').innerHTML = '';
      for (const a of d.agents || []) {
        const card = document.createElement('div');
        card.className = 'mini-card';
        card.innerHTML = `<strong>${a.role}:</strong> ${a.opinion}`;
        $('wrOutput').appendChild(card);
      }
      if (d.synthesis) {
        const syn = document.createElement('div');
        syn.className = 'mini-card';
        syn.style.borderLeft = '2px solid #00e676';
        syn.innerHTML = `<strong>SINTESI ESECUTIVA:</strong> ${d.synthesis}`;
        $('wrOutput').appendChild(syn);
      }
    } catch (e) {
      $('wrOutput').innerHTML = `<div class="info-note">Errore War Room: ${e.message}</div>`;
    }
  }

  // Web Intel
  async function runIntel() {
    const q = ($('intelQuery').value || '').trim();
    if (!q) return;
    $('intelOutput').innerHTML = '<div class="info-note">🌐 Scansione Google News IT + Wikipedia…</div>';
    try {
      const res = await apiFetch(`/api/omega/research?q=${encodeURIComponent(q)}`);
      const d = await res.json();
      $('intelOutput').innerHTML = '';
      if (d.summary) {
        const syn = document.createElement('div');
        syn.className = 'mini-card';
        syn.innerHTML = `<strong>Sintesi AI:</strong> ${d.summary}`;
        $('intelOutput').appendChild(syn);
      }
      for (const item of d.articles || []) {
        const row = document.createElement('div');
        row.className = 'item-row';
        const link = document.createElement('a');
        link.href = item.url; link.target = '_blank'; link.rel = 'noopener';
        link.textContent = item.title;
        const small = document.createElement('small');
        small.textContent = item.source || 'Web';
        const wrap = document.createElement('div');
        wrap.appendChild(link); wrap.appendChild(small);
        row.appendChild(wrap);
        $('intelOutput').appendChild(row);
      }
    } catch (e) {
      $('intelOutput').innerHTML = `<div class="info-note">Errore Intel: ${e.message}</div>`;
    }
  }

  // URL Reader
  async function runReadUrl() {
    const url = ($('urlInput').value || '').trim();
    if (!url) return;
    const out = $('urlOutput');
    out.classList.remove('hidden');
    out.textContent = 'Lettura sicura (SSRF-Shield)…';
    try {
      const res = await apiFetch('/api/omega/read-url', { method: 'POST', body: JSON.stringify({ url }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      out.textContent = d.summary || d.excerpt || 'Nessun testo estratto.';
    } catch (e) {
      out.textContent = `Bloccato/Errore: ${e.message}`;
    }
  }

  // Events
  $('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pinInput').value.trim();
    if (!/^\d{6}$/.test(pin)) {
      $('pinError').textContent = 'Inserisci 6 cifre numeriche.';
      return;
    }
    $('pinError').textContent = 'Verifica in corso…';
    try {
      const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ pin }) }, false);
      const d = await res.json();
      if (!res.ok) {
        $('pinError').textContent = d.error || 'PIN errato.';
        return;
      }
      saveToken(d.token, d.role, $('pinRemember').checked);
      $('pinInput').value = '';
      hidePinGate();
      await loadBriefingAndState();
    } catch (err) {
      $('pinError').textContent = `Errore rete: ${err.message}`;
    }
  });

  $('btnLogout').addEventListener('click', () => {
    clearToken();
    showPinGate('Sessione chiusa.');
  });

  $('chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatInput').value); });
  $('btnBriefing').addEventListener('click', () => sendChat('Dammi un briefing esecutivo rapido su meteo, agenda di oggi, priorità e stato dei sistemi.'));
  $('btnQuickWarRoom').addEventListener('click', () => { switchTab('omega'); $('wrTopic').focus(); });
  $('btnQuickIntel').addEventListener('click', () => { switchTab('omega'); $('intelQuery').focus(); });
  $('btnQuickAiBrain')?.addEventListener('click', async () => {
    const q = prompt('Cerca nei 1.228.210 file AI-BRAIN (PC + D: + Drive):', 'DELTA');
    if (!q || !q.trim()) return;
    switchTab('omega');
    $('intelOutput').innerHTML = `<div class="info-note">🔎 Interrogazione AI-BRAIN SSOT per "${q.trim()}"…</div>`;
    try {
      const res = await apiFetch(`/api/omni/search?q=${encodeURIComponent(q.trim())}`);
      const d = await res.json();
      const box = $('intelOutput');
      box.innerHTML = '';
      if (d.pcLinked && d.sources) {
        const files = d.sources.files?.items || [];
        const rag = d.sources.ragChunks?.items || [];
        const syn = document.createElement('div');
        syn.className = 'mini-card';
        syn.innerHTML = `<strong>AI-BRAIN LIVE (${d.sources.files?.total?.toLocaleString('it-IT') || '1.22M'} file · ${d.latencyMs || 0}ms):</strong> ${files.length} file, ${rag.length} estratti RAG, ${(d.sources.council?.items || []).length} GOAT.`;
        box.appendChild(syn);
        for (const f of files.slice(0, 5)) {
          const row = document.createElement('div');
          row.className = 'item-row';
          row.innerHTML = `<div><strong>[${f.source_disk}] ${f.file_name}</strong><small>${f.full_path || f.rel_path || ''}</small></div>`;
          box.appendChild(row);
        }
      } else {
        const facts = d.sources?.facts || [];
        const syn = document.createElement('div');
        syn.className = 'mini-card';
        syn.innerHTML = `<strong>Ricerca Cloud (PC offline):</strong> ${facts.length} fatti trovati.`;
        box.appendChild(syn);
        for (const f of facts) {
          const row = document.createElement('div');
          row.className = 'item-row';
          row.innerHTML = `<div><strong>${f.fact_key}</strong><small>${f.fact_value}</small></div>`;
          box.appendChild(row);
        }
      }
    } catch (e) {
      $('intelOutput').innerHTML = `<div class="info-note">Errore ricerca AI-BRAIN: ${e.message}</div>`;
    }
  });
  $('btnRunWarRoom').addEventListener('click', runWarRoom);
  $('btnRunIntel').addEventListener('click', runIntel);
  $('btnReadUrl').addEventListener('click', runReadUrl);
  $('btnRefreshNodes').addEventListener('click', () => { checkAllNodes(); refreshBridgeStatus(); });
  $('btnMute').addEventListener('click', () => {
    muted = !muted;
    $('btnMute').textContent = muted ? '🔇' : '🔊';
    if (muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  });

  $('btnSaveSettings').addEventListener('click', async () => {
    await apiFetch('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ personality: $('selPersonality').value, city: $('inpCity').value.trim() || 'Milano' }),
    });
    const b = await (await apiFetch('/api/briefing')).json();
    if (b.weather) {
      $('weatherTemp').textContent = `${b.weather.temp}°C`;
      $('weatherDesc').textContent = b.weather.desc;
      $('weatherCity').textContent = b.weather.city;
      $('weatherWind').textContent = `Vento ${b.weather.wind} km/h`;
    }
  });

  $('factForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('factKey').value.trim(), val = $('factVal').value.trim();
    if (!key || !val) return;
    await apiFetch('/api/memory/facts', { method: 'POST', body: JSON.stringify({ fact_key: key, fact_value: val, category: 'persona' }) });
    $('factKey').value = ''; $('factVal').value = '';
    const d = await (await apiFetch('/api/memory/facts')).json();
    renderFacts(d.facts || []);
  });

  $('agendaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/agenda', {
      method: 'POST',
      body: JSON.stringify({ title: $('agTitle').value.trim(), event_date: $('agDate').value, event_time: $('agTime').value }),
    });
    $('agTitle').value = '';
    const d = await (await apiFetch('/api/agenda')).json();
    renderAgenda(d.events || []);
  });

  $('leadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/crm/leads', {
      method: 'POST',
      body: JSON.stringify({ name: $('leadName').value.trim(), est_value: Number($('leadValue').value || 0), project: $('leadProject').value.trim() }),
    });
    $('leadName').value = ''; $('leadValue').value = ''; $('leadProject').value = '';
    const d = await (await apiFetch('/api/crm/leads')).json();
    renderLeads(d.leads || []);
  });

  $('revForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/business/revenue', {
      method: 'POST',
      body: JSON.stringify({ project: $('revProject').value.trim(), amount_eur: Number($('revAmount').value || 0) }),
    });
    $('revProject').value = ''; $('revAmount').value = '';
    const d = await (await apiFetch('/api/business/revenue')).json();
    $('kpiRevenue').textContent = `€${Number(d.totalEur || 0).toLocaleString('it-IT')}`;
  });

  $('inpCustomBridge').value = localStorage.getItem(BRIDGE_KEY) || '';
  $('btnSaveBridge').addEventListener('click', () => {
    const u = $('inpCustomBridge').value.trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\//i.test(u)) return;
    localStorage.setItem(BRIDGE_KEY, u);
    appendMessage('assistant', u ? `Bridge PC configurato come fallback: ${u}` : 'Bridge PC rimosso.', 'NODI');
  });

  // Voice STT
  $('btnMic').addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { appendMessage('assistant', 'Riconoscimento vocale non supportato su questo browser.', 'VOICE'); return; }
    if (micListening && recognition) { recognition.stop(); return; }
    recognition = new SR();
    recognition.lang = 'it-IT';
    recognition.interimResults = false;
    recognition.onstart = () => { micListening = true; $('btnMic').classList.add('active'); setHudState('ASCOLTO'); };
    recognition.onend = () => { micListening = false; $('btnMic').classList.remove('active'); if (hudState === 'ASCOLTO') setHudState('ONLINE'); };
    recognition.onresult = (ev) => {
      const txt = ev.results?.[0]?.[0]?.transcript;
      if (txt) sendChat(txt);
    };
    recognition.start();
  });

  // Command Palette
  const CMDS = [
    { name: 'Briefing Esecutivo', desc: 'Meteo + Agenda + Priorità', fn: () => sendChat('Dammi un briefing rapido esecutivo.') },
    { name: 'Apri War Room', desc: 'Dibattito 3 agenti AI', fn: () => { switchTab('omega'); $('wrTopic').focus(); } },
    { name: 'Apri Web Intel', desc: 'News IT + Wikipedia', fn: () => { switchTab('omega'); $('intelQuery').focus(); } },
    { name: 'Apri Memoria Cloud', desc: 'Fatti Persona & Neuroni D1', fn: () => switchTab('memory') },
    { name: 'Verifica 4 Nodi Live', desc: 'CF Primary / Mirror / Hostinger / GH', fn: () => { switchTab('nodes'); checkAllNodes(); } },
  ];
  function toggleCmd(show) {
    $('cmdPalette').classList.toggle('hidden', !show);
    if (show) { $('cmdSearch').value = ''; renderCmds(''); $('cmdSearch').focus(); }
  }
  function renderCmds(q) {
    const list = $('cmdList');
    list.innerHTML = '';
    for (const c of CMDS.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()))) {
      const el = document.createElement('div');
      el.className = 'cmd-item';
      el.innerHTML = `<strong>${c.name}</strong><span>${c.desc}</span>`;
      el.onclick = () => { toggleCmd(false); c.fn(); };
      list.appendChild(el);
    }
  }
  $('btnCmdPalette').addEventListener('click', () => toggleCmd(true));
  $('cmdPalette').addEventListener('click', (e) => { if (e.target.id === 'cmdPalette') toggleCmd(false); });
  $('cmdSearch').addEventListener('input', (e) => renderCmds(e.target.value));
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggleCmd(true); }
    if (e.key === 'Escape') toggleCmd(false);
  });

  // Set default date in Agenda
  $('agDate').value = new Date().toISOString().slice(0, 10);

  // Boot
  checkAllNodes();
  setInterval(() => { if (sessionToken) refreshBridgeStatus(); }, 45000);
  if (sessionToken) {
    hidePinGate();
    loadBriefingAndState().catch(() => {});
  } else {
    showPinGate();
  }
})();
