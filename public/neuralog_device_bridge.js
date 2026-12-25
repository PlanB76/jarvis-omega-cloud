/**
 * NEURALOG v17.0 OMNI-DEVICE — Universal Client Device Bridge
 * Zero CDN, zero external deps. Works on Android Chrome/Brave, iOS Safari PWA, Tablet, Windows/macOS Desktop.
 * Handles instant (<50ms) device-local actions with explicit user gesture & browser permission compliance:
 * - Screen Wake Lock (auto-reacquire while active listening is ON)
 * - Live speaking countdown timers (Vibration + Web Notification + Voice callback)
 * - Phone call (tel:), WhatsApp (wa.me:), SMS (sms:), Email (mailto:)
 * - GPS & turn-by-turn Maps navigation (Google Maps / Apple Maps)
 * - App Deep-Links (YouTube, Spotify, Telegram, Instagram, Maps, Gmail, Calendar, Drive)
 * - Rear/Front Camera Vision AI capture (captures 1 JPEG frame, immediately stops camera stream!)
 * - Device status (platform, formFactor, battery, network, capabilities)
 * - Native Share & Clipboard write
 */
(function () {
  let wakeLock = null;
  let wakeWanted = false;
  const activeTimers = [];

  function detectPlatform() {
    const ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'android';
    if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
    if (/win/i.test(ua)) return 'windows';
    if (/mac/i.test(ua)) return 'macos';
    if (/linux/i.test(ua)) return 'linux';
    return 'unknown';
  }

  function detectFormFactor() {
    const w = Math.min(window.innerWidth || 1024, screen?.width || 1024);
    const ua = navigator.userAgent || '';
    if (/iPad|Tablet/i.test(ua) || (w >= 600 && w <= 1024 && 'ontouchstart' in window)) return 'tablet';
    if (/Mobi|Android|iPhone|iPod/i.test(ua) || w < 600) return 'phone';
    return 'desktop';
  }

  async function getBatteryInfo() {
    try {
      if (typeof navigator.getBattery === 'function') {
        const b = await navigator.getBattery();
        return { available: true, percent: Math.round(b.level * 100), charging: Boolean(b.charging) };
      }
    } catch {}
    return { available: false, percent: null, charging: null };
  }

  async function getContext() {
    const bat = await getBatteryInfo();
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    return {
      platform: detectPlatform(),
      formFactor: detectFormFactor(),
      battery: bat,
      network: {
        online: navigator.onLine !== false,
        effectiveType: conn?.effectiveType || null,
      },
      wakeLockActive: Boolean(wakeLock),
      capabilities: {
        mic: Boolean(navigator.mediaDevices?.getUserMedia),
        camera: Boolean(navigator.mediaDevices?.getUserMedia),
        gps: Boolean(navigator.geolocation),
        share: Boolean(navigator.share),
        clipboard: Boolean(navigator.clipboard?.writeText),
        vibrate: Boolean(navigator.vibrate),
        wakeLock: Boolean(navigator.wakeLock?.request),
        notifications: typeof Notification !== 'undefined',
      },
    };
  }

  async function acquireWakeLock() {
    wakeWanted = true;
    try {
      if (navigator.wakeLock?.request && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
        return true;
      }
    } catch {}
    return false;
  }

  function releaseWakeLock() {
    wakeWanted = false;
    try {
      if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    } catch {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wakeWanted && !wakeLock) {
      acquireWakeLock();
    }
  });

  function safeVibrate(pattern = [120, 60, 120]) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
  }

  function safeNotify(title, body) {
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(title, { body, icon: './icon-192.png' });
      }
    } catch {}
  }

  function getGpsOnce(timeoutMs = 5500) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: Math.round(pos.coords.accuracy || 0) }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60000 }
      );
    });
  }

  async function captureCameraVision({ apiFetch, isLocal, prompt }) {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, reply: 'Fotocamera non supportata da questo browser.' };
    }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.playsInline = true;
      await video.play();
      await new Promise((r) => setTimeout(r, 300));
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const scale = Math.min(1, 640 / Math.max(vw, vh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(160, Math.round(vw * scale));
      canvas.height = Math.max(120, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const b64 = dataUrl.split(',')[1] || '';

      // Immediately release camera stream!
      stream.getTracks().forEach((t) => t.stop());
      stream = null;

      const endpoint = isLocal ? '/api/pocket/vision' : '/api/bridge/vision';
      const r = isLocal
        ? await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageBase64: b64, prompt }) })
        : await apiFetch(endpoint, { method: 'POST', body: JSON.stringify({ imageBase64: b64, prompt }) });
      const d = await r.json();
      if (r.ok && (d.description || d.reply || d.analysis)) {
        return { ok: true, reply: d.description || d.analysis || d.reply };
      }
      return { ok: false, reply: d.error || 'Analisi visiva momentaneamente non disponibile (verifica PC online).' };
    } catch (e) {
      return { ok: false, reply: `Accesso fotocamera non riuscito o negato (${e?.message || e}).` };
    } finally {
      if (stream) { try { stream.getTracks().forEach((t) => t.stop()); } catch {} }
    }
  }

  function openDeepLink(url) {
    try {
      const a = document.createElement('a');
      a.href = url;
      a.target = /^https?:/i.test(url) ? '_blank' : '_self';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 250);
    } catch {
      try { window.open(url, '_blank'); } catch {}
    }
  }

  function startTimer(seconds, label, onDone) {
    const ms = Math.max(1, Math.min(86400, Number(seconds) || 10)) * 1000;
    const endAt = Date.now() + ms;
    const id = setTimeout(() => {
      safeVibrate([200, 100, 200, 100, 300]);
      safeNotify('NEURALOG Timer', label || 'Il timer è scaduto.');
      if (typeof onDone === 'function') onDone(label || 'Il timer è scaduto.');
    }, ms);
    activeTimers.push({ id, label, endAt });
    return { id, endAt, seconds: Math.round(ms / 1000) };
  }

  function executeDeviceAction(action) {
    if (!action || typeof action !== 'object') return;
    if (action.type === 'open_url' && action.url) openDeepLink(action.url);
    else if (action.type === 'vibrate') safeVibrate(action.pattern || [120, 60, 120]);
    else if (action.type === 'copy' && action.text) navigator.clipboard?.writeText(action.text).catch(() => {});
    else if (action.type === 'share' && action.text && navigator.share) navigator.share({ title: action.title || 'NEURALOG', text: action.text, url: action.url }).catch(() => {});
    else if (action.type === 'notify') safeNotify(action.title || 'NEURALOG', action.body || '');
  }

  async function tryInstantClientCommand(text, hooks = {}) {
    const raw = String(text || '').trim();
    const low = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!low) return null;
    const { onSpeak, apiFetch, isLocal } = hooks;
    const plat = detectPlatform();

    // 1. Live Talking Timer
    const mTimer = low.match(/(?:imposta|metti|avvia|fai)?\s*(?:un\s+)?timer(?:\s+di|\s+da)?\s+(\d+)\s*(second[oi]|minut[oi]|or[ae])|^avvisami\s+tra\s+(\d+)\s*(second[oi]|minut[oi]|or[ae])/i);
    if (mTimer) {
      const qty = Number(mTimer[1] || mTimer[3]);
      const unit = (mTimer[2] || mTimer[4] || 'secondi').toLowerCase();
      const mult = unit.startsWith('or') ? 3600 : unit.startsWith('min') ? 60 : 1;
      const secs = qty * mult;
      const human = `${qty} ${unit}`;
      startTimer(secs, `Timer di ${human} scaduto!`, (msg) => {
        if (typeof onSpeak === 'function') onSpeak(msg);
      });
      safeVibrate([80]);
      return { handled: true, reply: `Timer impostato per ${human}. Ti avviso io con voce e vibrazione allo scadere.` };
    }

    // 2. Device Status / Battery / Capabilities
    if (/^(stato\s+(?:del\s+)?dispositivo|batteria\s+(?:del\s+)?telefono|che\s+dispositivo\s+e|capacita\s+(?:del\s+)?dispositivo|quanto\s+sono\s+carico)/i.test(low)) {
      const ctx = await getContext();
      const batTxt = ctx.battery.available ? `${ctx.battery.percent}% (${ctx.battery.charging ? 'in carica' : 'a batteria'})` : 'non esposta dal browser';
      const capList = Object.entries(ctx.capabilities).filter(([, v]) => v).map(([k]) => k).join(', ');
      return {
        handled: true,
        reply: `Dispositivo attivo: ${ctx.platform.toUpperCase()} (${ctx.formFactor}). Batteria: ${batTxt}. Rete: ${ctx.network.online ? (ctx.network.effectiveType || 'online') : 'offline'}. Wake Lock: ${ctx.wakeLockActive ? 'ATTIVO' : 'standby'}. Capacità browser pronte: ${capList}.`,
      };
    }

    // 3. GPS Location ("dove sono")
    if (/^(dove\s+sono|la\s+mia\s+posizione|coordinate\s+gps|trovami)/i.test(low)) {
      const pos = await getGpsOnce();
      if (!pos) return { handled: true, reply: 'Posizione GPS non disponibile o permesso non ancora concesso dal dispositivo.' };
      const mapUrl = `https://www.google.com/maps?q=${pos.lat},${pos.lon}`;
      return {
        handled: true,
        reply: `Ti trovi alle coordinate ${pos.lat.toFixed(4)}, ${pos.lon.toFixed(4)} (precisione ~${pos.acc} m).`,
        sources: [{ title: 'Apri posizione su Google Maps', url: mapUrl, source: 'GPS' }],
      };
    }

    // 4. Phone Call (tel:)
    const mCall = raw.match(/^(?:chiama|telefona\s+a)\s+([+\d][\d\s-]{4,})$/i);
    if (mCall) {
      const num = mCall[1].replace(/[\s-]/g, '');
      openDeepLink(`tel:${num}`);
      return { handled: true, reply: `Apro subito la chiamata verso ${num}.` };
    }

    // 5. WhatsApp message (wa.me:)
    const mWa = raw.match(/^(?:scrivi|manda|invia)\s+(?:su\s+)?whatsapp\s+a\s+([+\d][\d\s-]{4,})[:\s]+(.+)$/i);
    if (mWa) {
      const num = mWa[1].replace(/[^0-9]/g, '');
      const msg = mWa[2].trim();
      openDeepLink(`https://wa.me/${num}?text=${encodeURIComponent(msg)}`);
      return { handled: true, reply: `Ho preparato il messaggio WhatsApp per ${mWa[1].trim()}. Conferma l'invio nell'app.` };
    }

    // 6. SMS (sms:)
    const mSms = raw.match(/^(?:manda|invia|scrivi)\s+(?:un\s+)?sms\s+a\s+([+\d][\d\s-]{4,})[:\s]+(.+)$/i);
    if (mSms) {
      const num = mSms[1].replace(/[\s-]/g, '');
      const msg = mSms[2].trim();
      openDeepLink(`sms:${num}?body=${encodeURIComponent(msg)}`);
      return { handled: true, reply: `Apro l'app SMS verso ${num} con il messaggio pronto.` };
    }

    // 7. Email (mailto:)
    const mMail = raw.match(/^(?:scrivi|invia|manda)\s+(?:una?\s+)?(?:email|mail)\s+a\s+([^\s:]+@[^\s:]+)[:\s]+(.+)$/i);
    if (mMail) {
      openDeepLink(`mailto:${encodeURIComponent(mMail[1])}?body=${encodeURIComponent(mMail[2].trim())}`);
      return { handled: true, reply: `Apro il client email verso ${mMail[1]} con il testo pronto.` };
    }

    // 8. Maps Navigation
    const mNav = raw.match(/^(?:portami\s+a|naviga\s+verso|indicazioni\s+per|trova)\s+(.+)$/i);
    if (mNav && !/file|skill|notizi|drive|pdf/i.test(mNav[1])) {
      const dest = mNav[1].trim();
      const isNear = /vicino\s+a\s+me/i.test(dest);
      const url = plat === 'ios'
        ? `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}`
        : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
      openDeepLink(isNear ? `https://www.google.com/maps/search/${encodeURIComponent(dest)}` : url);
      return {
        handled: true,
        reply: `Apro subito la navigazione su Mappe verso ${dest}.`,
        sources: [{ title: `Mappe: ${dest}`, url, source: 'Maps' }],
      };
    }

    // 9. YouTube / Spotify / Mobile App Deep-Links
    const mYt = raw.match(/^(?:metti|cerca|riproduci|apri)\s+su\s+youtube\s+(.+)$/i);
    if (mYt) {
      const q = mYt[1].trim();
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      openDeepLink(url);
      return { handled: true, reply: `Apro YouTube cercando "${q}".`, sources: [{ title: `YouTube: ${q}`, url, source: 'YouTube' }] };
    }
    const mSp = raw.match(/^(?:metti|cerca|apri)\s+(?:su\s+)?spotify\s+(.+)$/i);
    if (mSp) {
      const q = mSp[1].trim();
      const url = `https://open.spotify.com/search/${encodeURIComponent(q)}`;
      openDeepLink(url);
      return { handled: true, reply: `Apro Spotify cercando "${q}".`, sources: [{ title: `Spotify: ${q}`, url, source: 'Spotify' }] };
    }

    // On mobile/tablet, open common apps directly via instant deep-link
    if (plat === 'android' || plat === 'ios') {
      const appMap = {
        whatsapp: 'https://wa.me/',
        telegram: 'https://t.me/',
        instagram: 'https://www.instagram.com/',
        youtube: 'https://www.youtube.com/',
        spotify: 'https://open.spotify.com/',
        maps: 'https://maps.google.com/',
        gmail: 'https://mail.google.com/',
        calendario: 'https://calendar.google.com/',
        drive: 'https://drive.google.com/',
      };
      const mApp = low.match(/^apri\s+(whatsapp|telegram|instagram|youtube|spotify|maps|gmail|calendario|drive)$/);
      if (mApp) {
        const u = appMap[mApp[1]];
        openDeepLink(u);
        return { handled: true, reply: `Apro ${mApp[1]} sul tuo dispositivo.` };
      }
    }

    // 10. Camera Vision AI ("guarda con la fotocamera" / "cosa vedi")
    if (/^(guarda\s+con\s+la\s+fotocamera|cosa\s+vedi|scansiona\s+con\s+la\s+fotocamera|apri\s+visione)/i.test(low)) {
      const vr = await captureCameraVision({ apiFetch, isLocal, prompt: 'Descrivi chiaramente in 2 frasi in italiano cosa vedi in questa foto.' });
      return { handled: true, reply: vr.reply };
    }

    // 11. Share & Clipboard
    const mShare = raw.match(/^condividi[:\s]+(.+)$/i);
    if (mShare) {
      const txt = mShare[1].trim();
      if (navigator.share) {
        navigator.share({ title: 'NEURALOG', text: txt }).catch(() => {});
        return { handled: true, reply: 'Ho aperto il pannello di condivisione del dispositivo.' };
      }
      await navigator.clipboard?.writeText(txt).catch(() => {});
      return { handled: true, reply: 'Condivisione nativa non disponibile qui: testo copiato negli appunti.' };
    }
    const mCopy = raw.match(/^copia[:\s]+(.+)$/i);
    if (mCopy && !/appunti\s+del\s+pc/i.test(low)) {
      await navigator.clipboard?.writeText(mCopy[1].trim()).catch(() => {});
      return { handled: true, reply: 'Testo copiato negli appunti del dispositivo.' };
    }

    return null;
  }

  window.NeuralogDevice = {
    getContext,
    acquireWakeLock,
    releaseWakeLock,
    tryInstantClientCommand,
    executeDeviceAction,
    captureCameraVision,
    getActiveTimersCount: () => activeTimers.filter((t) => t.endAt > Date.now()).length,
  };
})();
