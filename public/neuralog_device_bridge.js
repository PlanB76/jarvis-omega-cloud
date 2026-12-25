/**
 * NEURALOG v23.0 OMNI-OS — Universal OS Controller (APK Android + PWA Desktop Win/Mac/Linux + PWA Mobile Android/iOS)
 * Zero CDN, zero external deps.
 * - Android APK: Native Java bridge (openApp, askInstalledLlm, mediaControl, shareTextToApp, searchInApp, Accessibility 360°, Notifications, Flashlight, Volume, Brightness, TTS)
 * - Desktop PWA (HTTPS or local): Auto-discovers Local OS Agent on http://127.0.0.1:4200 via CORS+PNA for full app/LLM/window/media/lock/volume control!
 * - Mobile PWA Browser (Android Chrome/Brave & iOS Safari): Launches real native apps via intent:// (Android) & URL schemes (iOS) with instant web fallback!
 */
(function () {
  let wakeLock = null;
  let wakeWanted = false;
  let desktopAgentState = { checked: false, online: false, baseUrl: 'http://127.0.0.1:4200', info: null };
  const activeTimers = [];
  let pendingFlow = null; // Multi-turn conversational state (e.g. WhatsApp guided flow, 2-min timeout)

  function setPendingFlow(obj) {
    pendingFlow = obj ? { ...obj, at: Date.now() } : null;
  }

  function getActivePendingFlow() {
    if (!pendingFlow) return null;
    if (Date.now() - pendingFlow.at > 120000) { pendingFlow = null; return null; }
    return pendingFlow;
  }

  function executeWaSend(contactOrPhone, displayName, msgText) {
    if (hasNative() && window.NeuralogAndroid.sendWhatsApp) {
      const out = safeJsonParse(window.NeuralogAndroid.sendWhatsApp(contactOrPhone, msgText, true), {});
      if (out?.ok) {
        if (out.mode === 'auto_send_accessibility') {
          return { handled: true, reply: `Messaggio inviato su WhatsApp a ${out.contactName || displayName}: "${msgText}".` };
        }
        return { handled: true, reply: `Ho aperto WhatsApp su ${out.contactName || displayName} con il messaggio pronto. Per l'invio completamente automatico attiva Accessibilità in ⚡ 360°.` };
      }
      if (out?.error === 'contacts_permission_denied') {
        return { handled: true, reply: 'Per cercare i contatti per nome concedi il permesso Contatti a NEURALOG nelle impostazioni app, oppure dettami il numero.' };
      }
      if (out?.error === 'contact_not_found') {
        return { handled: true, reply: `Non trovo "${displayName}" in rubrica. Dimmi il nome esatto o il numero di telefono.` };
      }
      return { handled: true, reply: `Non sono riuscita ad inviare su WhatsApp (${out?.error || 'errore'}).` };
    }
    const digits = String(contactOrPhone || '').replace(/[^0-9]/g, '');
    if (digits.length >= 6) {
      const waNum = (digits.startsWith('3') && digits.length <= 10) ? `39${digits}` : digits;
      openDeepLink(`https://wa.me/${waNum}?text=${encodeURIComponent(msgText)}`);
      return { handled: true, reply: `Ho aperto WhatsApp verso ${displayName} con il messaggio pronto.` };
    }
    openDeepLink(`https://wa.me/?text=${encodeURIComponent(msgText)}`);
    return { handled: true, reply: `Ho aperto WhatsApp con il testo pronto: scegli ${displayName} per inviarlo.` };
  }

  const MOBILE_NATIVE_APPS = {
    gmail: { label: 'Gmail', pkg: 'com.google.android.gm', ios: 'googlegmail://', web: 'https://mail.google.com/' },
    mail: { label: 'Gmail', pkg: 'com.google.android.gm', ios: 'googlegmail://', web: 'https://mail.google.com/' },
    email: { label: 'Gmail', pkg: 'com.google.android.gm', ios: 'googlegmail://', web: 'https://mail.google.com/' },
    posta: { label: 'Gmail', pkg: 'com.google.android.gm', ios: 'googlegmail://', web: 'https://mail.google.com/' },
    chatgpt: { label: 'ChatGPT', pkg: 'com.openai.chatgpt', ios: 'chatgpt://', web: 'https://chatgpt.com/' },
    gpt: { label: 'ChatGPT', pkg: 'com.openai.chatgpt', ios: 'chatgpt://', web: 'https://chatgpt.com/' },
    gemini: { label: 'Google Gemini', pkg: 'com.google.android.apps.bard', ios: 'googleapp://', web: 'https://gemini.google.com/' },
    claude: { label: 'Claude', pkg: 'com.anthropic.claude', ios: 'claude://', web: 'https://claude.ai/' },
    perplexity: { label: 'Perplexity', pkg: 'ai.perplexity.app.android', ios: 'perplexity://', web: 'https://www.perplexity.ai/' },
    copilot: { label: 'Copilot', pkg: 'com.microsoft.copilot', ios: 'copilot://', web: 'https://copilot.microsoft.com/' },
    deepseek: { label: 'DeepSeek', pkg: 'com.deepseek.chat', ios: 'deepseek://', web: 'https://chat.deepseek.com/' },
    grok: { label: 'Grok', pkg: 'ai.x.grok', ios: 'grok://', web: 'https://grok.com/' },
    whatsapp: { label: 'WhatsApp', pkg: 'com.whatsapp', ios: 'whatsapp://', web: 'https://wa.me/' },
    telegram: { label: 'Telegram', pkg: 'org.telegram.messenger', ios: 'tg://', web: 'https://t.me/' },
    maps: { label: 'Google Maps', pkg: 'com.google.android.apps.maps', ios: 'comgooglemaps://', web: 'https://maps.google.com/' },
    mappe: { label: 'Google Maps', pkg: 'com.google.android.apps.maps', ios: 'comgooglemaps://', web: 'https://maps.google.com/' },
    youtube: { label: 'YouTube', pkg: 'com.google.android.youtube', ios: 'youtube://', web: 'https://www.youtube.com/' },
    spotify: { label: 'Spotify', pkg: 'com.spotify.music', ios: 'spotify://', web: 'https://open.spotify.com/' },
    calendario: { label: 'Google Calendar', pkg: 'com.google.android.calendar', ios: 'calshow://', web: 'https://calendar.google.com/' },
    calendar: { label: 'Google Calendar', pkg: 'com.google.android.calendar', ios: 'calshow://', web: 'https://calendar.google.com/' },
    drive: { label: 'Google Drive', pkg: 'com.google.android.apps.docs', ios: 'googledrive://', web: 'https://drive.google.com/' },
    instagram: { label: 'Instagram', pkg: 'com.instagram.android', ios: 'instagram://', web: 'https://www.instagram.com/' },
    linkedin: { label: 'LinkedIn', pkg: 'com.linkedin.android', ios: 'linkedin://', web: 'https://www.linkedin.com/' },
    chrome: { label: 'Chrome', pkg: 'com.android.chrome', ios: 'googlechrome://', web: 'https://www.google.com/' },
  };

  function hasNative() {
    return Boolean(window.NeuralogAndroid && window.NeuralogAndroid.isNativeApp && window.NeuralogAndroid.isNativeApp());
  }

  function safeJsonParse(raw, fallback = null) {
    try { return JSON.parse(raw); } catch { return fallback; }
  }

  function detectPlatform() {
    if (hasNative()) return 'android-apk';
    const ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'android';
    if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
    if (/win/i.test(ua)) return 'windows';
    if (/mac/i.test(ua)) return 'macos';
    if (/linux/i.test(ua)) return 'linux';
    return 'unknown';
  }

  function isDesktopPlatform() {
    const p = detectPlatform();
    return p === 'windows' || p === 'macos' || p === 'linux';
  }

  function detectFormFactor() {
    const w = Math.min(window.innerWidth || 1024, screen?.width || 1024);
    const ua = navigator.userAgent || '';
    if (/iPad|Tablet/i.test(ua) || (w >= 600 && w <= 1024 && 'ontouchstart' in window)) return 'tablet';
    if (/Mobi|Android|iPhone|iPod/i.test(ua) || w < 600) return 'phone';
    return 'desktop';
  }

  function getLocalAgentBase() {
    if (location.hostname === '127.0.0.1' || location.hostname === 'localhost' || location.port === '4200') {
      return '';
    }
    return 'http://127.0.0.1:4200';
  }

  async function probeDesktopOsAgent(force = false) {
    if (!isDesktopPlatform()) return desktopAgentState;
    if (!force && desktopAgentState.checked && desktopAgentState.online) return desktopAgentState;
    const base = getLocalAgentBase();
    try {
      const r = await fetch(`${base}/api/os/status`, {
        method: 'GET',
        signal: AbortSignal.timeout(1800),
      });
      if (r.ok) {
        const d = await r.json();
        if (d?.ok) {
          desktopAgentState = { checked: true, online: true, baseUrl: base || location.origin, info: d };
          return desktopAgentState;
        }
      }
    } catch {}
    desktopAgentState = { checked: true, online: false, baseUrl: base || 'http://127.0.0.1:4200', info: null };
    return desktopAgentState;
  }

  async function callDesktopOs(path, method = 'GET', bodyObj = null, timeoutMs = 9000) {
    const st = await probeDesktopOsAgent(false);
    if (!st.online) return { ok: false, offline: true, error: 'OS Agent desktop non attivo su 127.0.0.1:4200.' };
    const base = getLocalAgentBase();
    try {
      const opts = { method, signal: AbortSignal.timeout(timeoutMs) };
      if (bodyObj !== null) {
        opts.headers = { 'Content-Type': 'application/json' };
        opts.body = JSON.stringify(bodyObj);
      }
      const r = await fetch(`${base}${path}`, opts);
      return await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    } catch (e) {
      desktopAgentState.online = false;
      return { ok: false, error: String(e?.message || e) };
    }
  }

  function openMobileNativeApp(targetKey) {
    const k = String(targetKey || '').trim().toLowerCase();
    const spec = MOBILE_NATIVE_APPS[k];
    if (!spec) return null;
    const plat = detectPlatform();
    if (plat === 'android') {
      const intentUrl = `intent://#Intent;package=${spec.pkg};action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;S.browser_fallback_url=${encodeURIComponent(spec.web)};end`;
      try {
        window.location.href = intentUrl;
        return { ok: true, app: spec.label, mode: 'android_intent' };
      } catch {
        openDeepLink(spec.web);
        return { ok: true, app: spec.label, mode: 'web_fallback' };
      }
    }
    if (plat === 'ios') {
      const started = Date.now();
      try { window.location.href = spec.ios; } catch {}
      setTimeout(() => {
        if (document.visibilityState === 'visible' && (Date.now() - started) < 2200) {
          openDeepLink(spec.web);
        }
      }, 1200);
      return { ok: true, app: spec.label, mode: 'ios_scheme' };
    }
    openDeepLink(spec.web);
    return { ok: true, app: spec.label, mode: 'web' };
  }

  async function getBatteryInfo() {
    if (hasNative() && window.NeuralogAndroid.getDeviceTelemetry) {
      const tel = safeJsonParse(window.NeuralogAndroid.getDeviceTelemetry(), null);
      if (tel && typeof tel.batteryPct === 'number' && tel.batteryPct >= 0) {
        return { available: true, percent: tel.batteryPct, charging: Boolean(tel.charging) };
      }
    }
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
    if (isDesktopPlatform() && !desktopAgentState.checked) {
      await probeDesktopOsAgent(false).catch(() => {});
    }
    const base = {
      platform: detectPlatform(),
      formFactor: detectFormFactor(),
      nativeAndroid: hasNative(),
      desktopAgentOnline: desktopAgentState.online,
      desktopOs: desktopAgentState.info?.platform || null,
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
        vibrate: Boolean(navigator.vibrate || hasNative()),
        wakeLock: Boolean(navigator.wakeLock?.request),
        notifications: typeof Notification !== 'undefined',
        nativeTts: Boolean(window.NeuralogAndroid?.speak),
        nativeAppControl: Boolean(window.NeuralogAndroid?.openApp || desktopAgentState.online),
        nativeLlmScan: Boolean(window.NeuralogAndroid?.scanInstalledLLMs || desktopAgentState.online),
      },
    };
    if (hasNative() && window.NeuralogAndroid.getDeviceTelemetry) {
      const tel = safeJsonParse(window.NeuralogAndroid.getDeviceTelemetry(), null);
      if (tel) {
        base.nativeTelemetry = {
          version: tel.version,
          model: tel.model,
          android: tel.android,
          ramFreeMb: tel.ramFreeMb,
          ramTotalMb: tel.ramTotalMb,
          mediaVolumePct: tel.mediaVolumePct,
          ttsReady: tel.ttsReady,
          accessibilityEnabled: tel.accessibilityEnabled,
          notificationAccessEnabled: tel.notificationAccessEnabled,
          overlayEnabled: tel.overlayEnabled,
          writeSettingsEnabled: tel.writeSettingsEnabled,
          installedLlmsCount: tel.installedLlmsCount,
          installedLlms: (tel.installedLlms || []).map((x) => x.name),
        };
      }
    }
    return base;
  }

  function getAndroidGmailFallback() {
    if (!hasNative() || !window.NeuralogAndroid.getNotifications) return null;
    const data = safeJsonParse(window.NeuralogAndroid.getNotifications('gmail'), null);
    if (!data || !data.active || !Array.isArray(data.items) || !data.items.length) return data;
    return data;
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
    if (document.visibilityState === 'visible' && wakeWanted && !wakeLock) acquireWakeLock();
  });

  function safeVibrate(pattern = [120, 60, 120]) {
    try {
      if (hasNative() && window.NeuralogAndroid.vibrate) {
        window.NeuralogAndroid.vibrate(Array.isArray(pattern) ? (pattern[0] || 120) : Number(pattern) || 120);
        return;
      }
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {}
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
    if (hasNative() && window.NeuralogAndroid.openUrl) {
      try { if (window.NeuralogAndroid.openUrl(url)) return true; } catch {}
    }
    try {
      const a = document.createElement('a');
      a.href = url;
      a.target = /^https?:/i.test(url) ? '_blank' : '_self';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 250);
      return true;
    } catch {
      try { window.open(url, '_blank'); return true; } catch { return false; }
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
    else if (action.type === 'open_app' && action.app) {
      if (hasNative() && window.NeuralogAndroid.openApp) window.NeuralogAndroid.openApp(action.app);
      else if (desktopAgentState.online) callDesktopOs('/api/os/action', 'POST', { action: 'open', app: action.app });
      else openMobileNativeApp(action.app);
    }
    else if (action.type === 'vibrate') safeVibrate(action.pattern || [120, 60, 120]);
    else if (action.type === 'copy' && action.text) navigator.clipboard?.writeText(action.text).catch(() => {});
    else if (action.type === 'share' && action.text && navigator.share) navigator.share({ title: action.title || 'NEURALOG', text: action.text, url: action.url }).catch(() => {});
    else if (action.type === 'notify') safeNotify(action.title || 'NEURALOG', action.body || '');
    else if (action.type === 'read_gmail_notifications' && hasNative()) {
      const fb = getAndroidGmailFallback();
      if (fb?.items?.length) {
        const msg = `Dalle notifiche Gmail del telefono: ${fb.items.slice(0, 4).map((n, i) => `${i + 1}. ${n.title}: ${n.text.slice(0, 90)}`).join(' ')}`;
        window.dispatchEvent(new CustomEvent('neuralog-speak-now', { detail: { text: msg } }));
      }
    }
  }

  function formatNotificationsSpeech(data, filterLabel) {
    if (!data) return 'Servizio notifiche non disponibile su questo dispositivo.';
    if (!data.active) {
      return 'Per leggere le notifiche in tempo reale, tocca ⚡ 360° e attiva "NEURALOG Lettore Notifiche Live".';
    }
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) return `Nessuna notifica recente${filterLabel && filterLabel !== 'all' ? ` per ${filterLabel}` : ''}.`;
    const lines = items.slice(0, 5).map((n, idx) => `${idx + 1}. ${n.app}: ${n.title}${n.text ? ' — ' + n.text.slice(0, 95) : ''}.`);
    return `Trovate ${items.length} notifiche${filterLabel && filterLabel !== 'all' ? ` di ${filterLabel}` : ''}: ${lines.join(' ')}`;
  }

  async function tryInstantClientCommand(text, hooks = {}) {
    const raw = String(text || '').trim();
    const low = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!low) return null;
    const { onSpeak, apiFetch, isLocal } = hooks;
    const plat = detectPlatform();
    const native = hasNative();
    const isDesk = isDesktopPlatform();

    // ─── -1. Multi-Turn Guided WhatsApp Dialog State Machine (v25.0 SOVEREIGN) ───
    const pf = getActivePendingFlow();
    if (pf) {
      if (/^(?:annulla|basta|cancella|lascia\s+stare|stop|fermati|niente)$/i.test(low)) {
        setPendingFlow(null);
        return { handled: true, reply: 'Operazione annullata.' };
      }
      if (pf.type === 'wa_ask_recipient') {
        const cleanedRec = raw.replace(/^(?:a|ad|per|su\s+whatsapp\s+a|al\s+contatto|scrivi\s+a|manda\s+a)\s+/i, '').trim();
        if (!cleanedRec) return { handled: true, reply: 'Dimmi il nome del contatto o il numero di telefono.' };
        const looksPhone = /^[+\d][\d\s\-()]{5,}$/.test(cleanedRec);
        if (looksPhone || !native || !window.NeuralogAndroid.findContact) {
          setPendingFlow({ type: 'wa_ask_message', name: cleanedRec, phone: cleanedRec });
          return { handled: true, reply: `Perfetto, destinatario ${cleanedRec}. Che messaggio vuoi che gli invii su WhatsApp?` };
        }
        const fRes = safeJsonParse(window.NeuralogAndroid.findContact(cleanedRec), {});
        if (fRes?.permissionGranted === false) {
          return { handled: true, reply: 'Per cercare per nome concedi il permesso Contatti a NEURALOG, oppure dettami il numero di telefono.' };
        }
        const contacts = (fRes?.contacts || []).filter((c) => c.waPhone);
        if (contacts.length === 0) {
          return { handled: true, reply: `Non trovo "${cleanedRec}" in rubrica. Ripeti il nome esatto oppure dettami il numero.` };
        }
        if (contacts.length === 1) {
          setPendingFlow({ type: 'wa_ask_message', name: contacts[0].name, phone: contacts[0].waPhone });
          return { handled: true, reply: `Perfetto, trovato ${contacts[0].name}. Che messaggio vuoi che gli invii?` };
        }
        const topC = contacts.slice(0, 4);
        setPendingFlow({ type: 'wa_pick_contact', candidates: topC });
        return {
          handled: true,
          reply: `Ho trovato più contatti: ${topC.map((c, i) => `${i + 1}. ${c.name}`).join(', ')}. Quale scegli?`,
        };
      }
      if (pf.type === 'wa_pick_contact') {
        const ordMap = { primo: 1, prima: 1, uno: 1, secondo: 2, seconda: 2, due: 2, terzo: 3, terza: 3, tre: 3, quarto: 4, quattro: 4 };
        const mIdx = low.match(/\b([1-4])\b/) || low.match(/\b(primo|prima|uno|secondo|seconda|due|terzo|terza|tre|quarto|quattro)\b/);
        let picked = null;
        if (mIdx) {
          const idx = Number(mIdx[1]) || ordMap[mIdx[1]] || 0;
          if (idx >= 1 && idx <= pf.candidates.length) picked = pf.candidates[idx - 1];
        }
        if (!picked) picked = pf.candidates.find((c) => c.name.toLowerCase().includes(low));
        if (!picked) return { handled: true, reply: `Dimmi il numero (da 1 a ${pf.candidates.length}) o il nome completo del contatto.` };
        setPendingFlow({ type: 'wa_ask_message', name: picked.name, phone: picked.waPhone });
        return { handled: true, reply: `Ok, ${picked.name}. Che messaggio vuoi che gli invii?` };
      }
      if (pf.type === 'wa_ask_message') {
        setPendingFlow(null);
        return executeWaSend(pf.phone, pf.name, raw);
      }
    }

    // ─── -0.5. WhatsApp Guided Start / One-Shot / Background Reply / Contacts (v25.0) ───
    // 1) Incomplete WhatsApp request -> start guided dialog!
    if (/^(?:scrivi(?:mi)?|manda(?:mi)?|invia(?:mi)?)\s+(?:un\s+)?(?:messaggio|msg|wa|whatsapp)(?:\s+su\s+(?:whatsapp|wa))?$|^(?:voglio\s+)?(?:scrivere|mandare|inviare)\s+(?:un\s+)?(?:messaggio|msg)?\s*(?:su\s+)?(?:whatsapp|wa)$/i.test(low)) {
      setPendingFlow({ type: 'wa_ask_recipient' });
      return { handled: true, reply: 'Certo! A chi vuoi mandare il messaggio su WhatsApp?' };
    }
    // 2) Full one-shot WhatsApp message (by contact NAME or phone!)
    const mWaFull = raw.match(/^(?:scrivi(?:mi)?|manda(?:mi)?|invia(?:mi)?)\s+(?:un\s+)?(?:messaggio|msg)?\s*(?:su\s+)?(?:whatsapp|wa)\s+a\s+([^:]+?)(?:\s*[:]\s*|\s+(?:dicendo(?:gli|le)?|con\s+scritto|che)\s+)(.+)$/i);
    if (mWaFull) {
      const rec = mWaFull[1].trim();
      const body = mWaFull[2].trim();
      return executeWaSend(rec, rec, body);
    }
    // 3) Recipient given, message missing -> resolve contact & ask for message!
    const mWaRecOnly = raw.match(/^(?:scrivi(?:mi)?|manda(?:mi)?|invia(?:mi)?)\s+(?:un\s+)?(?:messaggio|msg)?\s*(?:su\s+)?(?:whatsapp|wa)\s+a\s+([^:]+)$/i);
    if (mWaRecOnly) {
      const rec = mWaRecOnly[1].trim();
      const looksPhone = /^[+\d][\d\s\-()]{5,}$/.test(rec);
      if (looksPhone || !native || !window.NeuralogAndroid.findContact) {
        setPendingFlow({ type: 'wa_ask_message', name: rec, phone: rec });
        return { handled: true, reply: `Ok, scrivo a ${rec}. Che messaggio vuoi che gli invii?` };
      }
      const fRes = safeJsonParse(window.NeuralogAndroid.findContact(rec), {});
      const contacts = (fRes?.contacts || []).filter((c) => c.waPhone);
      if (fRes?.permissionGranted === false) {
        return { handled: true, reply: 'Concedi il permesso Contatti a NEURALOG per trovare il contatto per nome.' };
      }
      if (contacts.length === 1) {
        setPendingFlow({ type: 'wa_ask_message', name: contacts[0].name, phone: contacts[0].waPhone });
        return { handled: true, reply: `Trovato ${contacts[0].name}. Che messaggio vuoi che gli invii?` };
      }
      if (contacts.length > 1) {
        const topC = contacts.slice(0, 4);
        setPendingFlow({ type: 'wa_pick_contact', candidates: topC });
        return { handled: true, reply: `Ho trovato più contatti: ${topC.map((c, i) => `${i + 1}. ${c.name}`).join(', ')}. Quale scegli?` };
      }
      return { handled: true, reply: `Non trovo "${rec}" in rubrica.` };
    }
    // 4) Background Reply to last WhatsApp / Telegram / SMS notification (RemoteInput — no app switch!)
    const mReply = raw.match(/^rispondi\s+(?:su\s+(whatsapp|wa|telegram|sms)\s+)?(?:a\s+([^:]+?)\s*)?(?:all['’]?ultimo\s+messaggio\s*)?[:]\s*(.+)$|^rispondi\s+(?:all['’]?ultimo\s+messaggio|su\s+(whatsapp|wa|telegram))(?:\s+dicendo)?\s+(.+)$/i);
    if (mReply && native && window.NeuralogAndroid.replyLastNotification) {
      const appFlt = (mReply[1] || mReply[4] || 'all').toLowerCase();
      const contactHint = (mReply[2] || '').trim();
      const replyTxt = (mReply[3] || mReply[5] || '').trim();
      const out = safeJsonParse(window.NeuralogAndroid.replyLastNotification(appFlt, contactHint, replyTxt), {});
      if (out?.ok) return { handled: true, reply: `Risposta inviata in background su ${out.app} a ${out.sender || 'ultimo mittente'}.` };
      return { handled: true, reply: 'Nessuna notifica recente a cui rispondere (attiva Notifiche in ⚡ 360°).' };
    }
    // 5) Who wrote me / Read WhatsApp messages
    if (/^(?:chi\s+mi\s+ha\s+scritto|leggi(?:mi)?\s+(?:i\s+)?messaggi(?:\s+(?:di|su)\s+(?:whatsapp|wa))?|ho\s+messaggi\s+su\s+(?:whatsapp|wa))/i.test(low) && native && window.NeuralogAndroid.getNotifications) {
      const flt = /whatsapp|\bwa\b/i.test(low) ? 'whatsapp' : 'all';
      return { handled: true, reply: formatNotificationsSpeech(safeJsonParse(window.NeuralogAndroid.getNotifications(flt), null), flt) };
    }
    // 6) Ringer Mode (Vibrate / Silent / Normal)
    if (native && window.NeuralogAndroid.setRingerMode) {
      if (/(?:metti|attiva)\s+(?:la\s+)?vibrazione/i.test(low)) { window.NeuralogAndroid.setRingerMode('vibrate'); return { handled: true, reply: 'Telefono impostato in vibrazione.' }; }
      if (/(?:metti|attiva)\s+(?:il\s+)?silenzioso/i.test(low)) { window.NeuralogAndroid.setRingerMode('silent'); return { handled: true, reply: 'Telefono impostato in silenzioso.' }; }
      if (/(?:riattiva|metti|attiva)\s+(?:la\s+)?suoneria(?:\s+normale)?/i.test(low)) { window.NeuralogAndroid.setRingerMode('normal'); return { handled: true, reply: 'Suoneria normale riattivata.' }; }
    }

    // 0. Native Android 360° Privilege Setup Commands (1-tap!)
    if (native && window.NeuralogAndroid.openPermissionSettings) {
      if (/attiva\s+accessibilit|abilita\s+accessibilit|apri\s+accessibilit/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('accessibility');
        return { handled: true, reply: 'Apro le impostazioni di Accessibilità. Attiva "NEURALOG STARK-OS Controllo 360°".' };
      }
      if (/attiva\s+notific|abilita\s+notific|permesso\s+notific/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('notifications');
        return { handled: true, reply: 'Apro l\'accesso alle notifiche. Attiva "NEURALOG Lettore Notifiche Live".' };
      }
      if (/imposta.*assistente\s+predefinito|attiva\s+assistente|cambia\s+assistente/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('assistant');
        return { handled: true, reply: 'Apro le impostazioni dell\'assistente predefinito. Seleziona NEURALOG al posto di Google.' };
      }
      if (/attiva\s+overlay|sovrapposizione/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('overlay');
        return { handled: true, reply: 'Apro il permesso di sovrapposizione schermo per NEURALOG.' };
      }
    }

    // 1. Cross-OS LLM & App Scanner ("quali llm ho", "quali app ho", "scansiona sistema")
    if (/quali\s+(?:llm|ai|intelligenze|modelli)\s+(?:ho|ci\s+sono|sono\s+installat)|scansiona\s+(?:llm|ai|app|sistema)|stato\s+privilegi|privilegi\s+(?:neuralog|360|telefono)/i.test(low)) {
      if (native && window.NeuralogAndroid.getDeviceTelemetry) {
        const tel = safeJsonParse(window.NeuralogAndroid.getDeviceTelemetry(), {});
        const llms = (tel.installedLlms || []).map((x) => x.name);
        const llmTxt = llms.length ? `App LLM rilevate (${llms.length}): ${llms.join(', ')}.` : 'Nessuna altra app LLM esterna rilevata sul telefono.';
        const privTxt = `Privilegi 360°: Accessibilità ${tel.accessibilityEnabled ? 'ATTIVA' : 'OFF'}, Notifiche ${tel.notificationAccessEnabled ? 'ATTIVE' : 'OFF'}, Overlay ${tel.overlayEnabled ? 'ATTIVO' : 'OFF'}, Voce nativa ${tel.ttsReady ? 'PRONTA' : 'OFF'}.`;
        return { handled: true, reply: `${tel.model || 'Android'} (${tel.android || ''}), batteria ${tel.batteryPct ?? '?'}%, RAM libera ${tel.ramFreeMb ?? '?'} MB. ${llmTxt} ${privTxt}` };
      }
      if (isDesk) {
        const [llms, apps] = await Promise.all([callDesktopOs('/api/os/llms'), callDesktopOs('/api/os/apps')]);
        if (llms?.ok) {
          const names = (llms.installed || []).map((x) => x.name);
          const wins = (apps?.windows || []).slice(0, 6).map((w) => w.name || w.process || w.title).filter(Boolean);
          return {
            handled: true,
            reply: `OS Agent connesso (${llms.platform}). App LLM/AI rilevate sul PC (${names.length}): ${names.join(', ') || 'nessuna'}. App di sistema trovate: ${apps?.count || 0}.${wins.length ? ' Finestre aperte: ' + wins.join(', ') + '.' : ''}`,
          };
        }
        return { handled: true, reply: 'OS Agent desktop non è ancora attivo su 127.0.0.1:4200. Apri ⚡ 360° per scaricare e avviare neuralog-os-agent.mjs.' };
      }
    }

    // 2. Native Android Live Notifications Reader (Gmail, WhatsApp, Telegram, SMS, All)
    const mNotif = low.match(/^(?:leggi|controlla|mostra|dimmi)\s+(?:le\s+)?notifiche(?:\s+(?:di\s+|da\s+)?(gmail|mail|whatsapp|wa|telegram|sms|llm|ai))?/i);
    if (mNotif && native && window.NeuralogAndroid.getNotifications) {
      const flt = (mNotif[1] || 'all').toLowerCase();
      return { handled: true, reply: formatNotificationsSpeech(safeJsonParse(window.NeuralogAndroid.getNotifications(flt), null), flt) };
    }

    // 3. Autonomous Control of Installed LLM Apps on Android APK, Desktop PWA, or Mobile PWA
    const mLlm = raw.match(/^(?:chiedi\s+a|invia\s+a|usa|domanda\s+a)\s+(chatgpt|gpt|gemini|claude|perplexity|copilot|deepseek|grok|poe|mistral|qwen)(?:\s+sul\s+(?:telefono|pc)|\s+e\s+chiedi)?[:,\s]+(.+)$/i);
    if (mLlm) {
      const llm = mLlm[1].trim().toLowerCase();
      const prompt = mLlm[2].trim();
      if (native && window.NeuralogAndroid.askInstalledLlm) {
        const out = safeJsonParse(window.NeuralogAndroid.askInstalledLlm(llm, prompt), {});
        if (out?.ok) {
          if (out.mode === 'autonomous_accessibility') return { handled: true, reply: `Apro ${llm} in controllo autonomo e invio subito la tua richiesta.` };
          if (out.mode === 'share_intent') return { handled: true, reply: `Ho inviato il prompt direttamente a ${llm}.` };
          return { handled: true, reply: `Apro ${llm} con la domanda copiata negli appunti. Attiva Accessibilità in ⚡ 360° per l'invio automatico.` };
        }
        return { handled: true, reply: `L'app ${llm} non risulta installata su questo telefono.` };
      }
      if (isDesk) {
        const st = await probeDesktopOsAgent(false);
        if (st.online) {
          const r = await callDesktopOs('/api/os/action', 'POST', { action: 'ask_llm', app: llm, text: prompt });
          return { handled: true, reply: r?.message || r?.error || `Inviato prompt a ${llm}.` };
        }
      }
      await navigator.clipboard?.writeText(prompt).catch(() => {});
      const launched = openMobileNativeApp(llm);
      if (launched?.ok) return { handled: true, reply: `Apro ${launched.app} con la domanda già copiata negli appunti: ti basta incollare.` };
    }

    // 4. Share text directly to another app ("condividi su whatsapp: ...", "invia a telegram: ...")
    const mShareApp = raw.match(/^(?:condividi|manda|invia)\s+(?:su|a)\s+(whatsapp|telegram|gmail|chatgpt|gemini|claude|mail)[:\s]+(.+)$/i);
    if (mShareApp && native && window.NeuralogAndroid.shareTextToApp) {
      const out = safeJsonParse(window.NeuralogAndroid.shareTextToApp(mShareApp[1].trim(), mShareApp[2].trim()), {});
      return { handled: true, reply: out?.ok ? `Contenuto inviato verso ${mShareApp[1].trim()}.` : 'Impossibile condividere nell\'app richiesta.' };
    }

    // 5. Cross-OS Media Controls (APK + Desktop PWA via Local OS Agent!)
    if (/^(?:metti\s+in\s+pausa|pausa|riprendi|play\s*pausa)\s*(?:la\s+)?(?:musica|video|media|riproduzione)?$/i.test(low)) {
      if (native && window.NeuralogAndroid.mediaControl) {
        window.NeuralogAndroid.mediaControl('play_pause');
        return { handled: true, reply: 'Play o pausa media eseguito.' };
      }
      if (isDesk && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'media_play_pause' });
        return { handled: true, reply: r?.message || 'Play/Pausa inviato al PC.' };
      }
    }
    if (/^(?:prossima|successiva|salta)\s+(?:canzone|traccia|brano)/i.test(low)) {
      if (native && window.NeuralogAndroid.mediaControl) {
        window.NeuralogAndroid.mediaControl('next');
        return { handled: true, reply: 'Traccia successiva.' };
      }
      if (isDesk && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'media_next' });
        return { handled: true, reply: r?.message || 'Traccia successiva sul PC.' };
      }
    }
    if (/^(?:precedente)\s+(?:canzone|traccia|brano)/i.test(low)) {
      if (native && window.NeuralogAndroid.mediaControl) {
        window.NeuralogAndroid.mediaControl('prev');
        return { handled: true, reply: 'Traccia precedente.' };
      }
      if (isDesk && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'media_prev' });
        return { handled: true, reply: r?.message || 'Traccia precedente sul PC.' };
      }
    }

    // 6. Desktop OS Window Control via HTTPS PWA -> Local OS Agent
    if (isDesk && !native) {
      if (/^(?:alza|aumenta)\s+(?:il\s+)?volume/i.test(low) && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'volume_up' });
        return { handled: true, reply: r?.message || 'Volume PC alzato.' };
      }
      if (/^(?:abbassa|diminuisci)\s+(?:il\s+)?volume/i.test(low) && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'volume_down' });
        return { handled: true, reply: r?.message || 'Volume PC abbassato.' };
      }
      if (/^(?:muta|silenzia)(?:\s+il\s+pc)?$/i.test(low) && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'volume_mute' });
        return { handled: true, reply: r?.message || 'Audio PC silenziato.' };
      }
      if (/^(?:blocca\s+(?:il\s+)?pc|blocca\s+(?:lo\s+)?schermo)/i.test(low) && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'lock_screen' });
        return { handled: true, reply: r?.message || 'Schermo del PC bloccato.' };
      }
      if (/^(?:finestre\s+aperte|quali\s+app\s+sono\s+aperte)/i.test(low) && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'windows' });
        const list = (r?.windows || []).slice(0, 8).map((w) => w.title || w.name || w.process).filter(Boolean);
        return { handled: true, reply: list.length ? `Finestre aperte: ${list.join(', ')}.` : 'Nessuna finestra desktop rilevata.' };
      }
      const mFocus = raw.match(/^(?:porta\s+in\s+primo\s+piano|vai\s+a|passa\s+a\s+finestra)\s+(.+)$/i);
      if (mFocus && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'focus', app: mFocus[1].trim() });
        return { handled: true, reply: r?.message || r?.error || 'Fatto.' };
      }
      const mClose = raw.match(/^chiudi\s+(?:l'app\s+|la\s+finestra\s+)?(.+)$/i);
      if (mClose && (await probeDesktopOsAgent(false)).online) {
        const r = await callDesktopOs('/api/os/action', 'POST', { action: 'close', app: mClose[1].trim() });
        return { handled: true, reply: r?.message || r?.error || 'Operazione completata.' };
      }
    }

    // 7. Background Automation Triggers (Tasker-style local Android rules, v26.0)
    if (native && window.NeuralogAndroid.listTriggers) {
      if (/^(?:mostra|elenca|quali)\s+(?:le\s+mie\s+)?regole(?:\s+auto)?/i.test(low)) {
        const res = safeJsonParse(window.NeuralogAndroid.listTriggers(), {});
        const list = res?.triggers || [];
        if (!list.length) return { handled: true, reply: 'Non hai ancora regole automatiche. Prova: "crea regola quando batteria bassa avvisami".' };
        return { handled: true, reply: `Regole attive (${list.length}): ${list.map((r) => `${r.name} [id:${r.id}]`).join('; ')}.` };
      }
      const mDelTr = raw.match(/^(?:elimina|rimuovi|cancella)\s+regola\s+(tr_\d+)/i);
      if (mDelTr && window.NeuralogAndroid.deleteTrigger) {
        const ok = window.NeuralogAndroid.deleteTrigger(mDelTr[1]);
        return { handled: true, reply: ok ? `Regola ${mDelTr[1]} eliminata.` : `Regola ${mDelTr[1]} non trovata.` };
      }
      const mNewBat = low.match(/^crea\s+regola\s+(?:quando\s+)?batteria\s+bassa\s+(.+)$/i);
      if (mNewBat && window.NeuralogAndroid.addTrigger) {
        const actTxt = mNewBat[1].trim();
        const action = /silenzios/i.test(actTxt) ? 'set_ringer' : /vibrazion/i.test(actTxt) ? 'set_ringer' : /torcia/i.test(actTxt) ? 'flashlight_on' : 'notify';
        const value = /silenzios/i.test(actTxt) ? 'silent' : /vibrazion/i.test(actTxt) ? 'vibrate' : actTxt;
        const out = safeJsonParse(window.NeuralogAndroid.addTrigger(JSON.stringify({ name: `Batteria bassa -> ${actTxt}`, event: 'battery_low', action, value })), {});
        return { handled: true, reply: out?.ok ? `Regola automatica salvata: quando la batteria è bassa -> ${actTxt}.` : 'Impossibile salvare la regola.' };
      }
      const mNewWa = raw.match(/^crea\s+regola\s+(?:quando\s+)?arriva\s+(?:whatsapp|wa)\s+con\s+([^:]+?)(?:\s*[:]\s*|\s+(?:avvisami|rispondi)\s+)(.+)$/i);
      if (mNewWa && window.NeuralogAndroid.addTrigger) {
        const kw = mNewWa[1].trim();
        const val = mNewWa[2].trim();
        const isReply = /rispondi/i.test(raw);
        const out = safeJsonParse(window.NeuralogAndroid.addTrigger(JSON.stringify({
          name: `WA "${kw}" -> ${val}`,
          event: 'notification_match',
          appFilter: 'whatsapp',
          keyword: kw,
          action: isReply ? 'reply_wa' : 'notify',
          value: val,
        })), {});
        return { handled: true, reply: out?.ok ? `Regola WhatsApp creata: se arriva "${kw}" -> ${val}.` : 'Impossibile creare la regola.' };
      }
    }

    // 8. Autonomous Multi-Step Android Screen Agent (DroidRun-style loop, v26.0)
    const mAgent = raw.match(/^(?:esegui\s+sul\s+telefono|pilota\s+il\s+telefono\s+per|fai\s+in\s+autonomia\s+sul\s+telefono)[:\s]+(.+)$/i);
    if (mAgent && native && window.NeuralogAndroid.dumpUiTree && window.NeuralogAndroid.executeUiAction) {
      const goal = mAgent[1].trim();
      const agentRes = await runAutonomousPhoneAgent(goal, { apiFetch, isLocal });
      return { handled: true, reply: agentRes.reply };
    }

    // 7. Native Android Hardware & Accessibility 360° Controls
    if (native) {
      if (/(?:accendi|attiva)\s+(?:la\s+)?torcia/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.setFlashlight?.(true) ? 'Torcia accesa.' : 'Torcia non disponibile.' };
      }
      if (/(?:spegni|disattiva)\s+(?:la\s+)?torcia/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.setFlashlight?.(false) ? 'Torcia spenta.' : 'Torcia non disponibile.' };
      }
      const mVol = low.match(/(?:volume|metti\s+il\s+volume)(?:\s+(suoneria|sveglia|notifiche|media))?(?:\s+al|\s+a)?\s+(\d{1,3})\s*%?/i);
      if (mVol) {
        const pct = Math.max(0, Math.min(100, Number(mVol[2])));
        window.NeuralogAndroid.setVolume?.(mVol[1] || 'music', pct);
        return { handled: true, reply: `Volume${mVol[1] ? ' ' + mVol[1] : ''} impostato al ${pct} percento.` };
      }
      if (/^(?:metti\s+)?(?:silenzioso|muta\s+audio|volume\s+zero)/i.test(low)) {
        window.NeuralogAndroid.setVolume?.('music', 0);
        return { handled: true, reply: 'Volume media azzerato.' };
      }
      if (/volume\s+al\s+massimo/i.test(low)) {
        window.NeuralogAndroid.setVolume?.('music', 100);
        return { handled: true, reply: 'Volume media al massimo.' };
      }
      const mBri = low.match(/luminosita(?:\s+al|\s+a)?\s+(\d{1,3})\s*%?/i);
      if (mBri) {
        const pct = Math.max(5, Math.min(100, Number(mBri[1])));
        window.NeuralogAndroid.setBrightness?.(pct);
        return { handled: true, reply: `Luminosità impostata al ${pct} percento.` };
      }
      const mAlarm = low.match(/(?:imposta|metti)\s+(?:una\s+)?sveglia\s+(?:alle\s+)?(\d{1,2})[:.](\d{2})/i);
      if (mAlarm) {
        const h = Number(mAlarm[1]);
        const m = Number(mAlarm[2]);
        const ok = window.NeuralogAndroid.setAlarm?.(h, m, 'NEURALOG');
        return { handled: true, reply: ok ? `Sveglia impostata alle ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}.` : 'Impossibile impostare la sveglia.' };
      }
      if (/^(?:torna\s+alla\s+home|vai\s+alla\s+home|schermata\s+home)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('home') ? 'Torno alla schermata Home.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:torna\s+indietro|vai\s+indietro|premi\s+indietro)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('back') ? 'Torno indietro.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:app\s+recenti|mostra\s+recenti)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('recents') ? 'Mostro le app recenti.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:apri\s+(?:la\s+)?tendina(?:\s+notifiche)?|mostra\s+barra\s+notifiche)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('notifications') ? 'Apro la tendina delle notifiche.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:fai\s+(?:uno\s+)?screenshot|cattura\s+(?:lo\s+)?schermo)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('screenshot') ? 'Screenshot eseguito.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:blocca\s+(?:lo\s+)?schermo|spegni\s+(?:lo\s+)?schermo)/i.test(low)) {
        return { handled: true, reply: window.NeuralogAndroid.globalAction?.('lock_screen') ? 'Schermo bloccato.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:leggi\s+(?:lo\s+)?schermo|cosa\s+c'e\s+sullo\s+schermo)/i.test(low)) {
        const txt = window.NeuralogAndroid.readScreenText?.() || '';
        return { handled: true, reply: txt ? `Sullo schermo leggo: ${txt.slice(0, 600)}` : 'Nessun testo letto. Attiva Accessibilità in ⚡ 360°.' };
      }
      const mClick = raw.match(/^(?:clicca|premi|tocca)\s+(?:su\s+)?(.+)$/i);
      if (mClick && !/logo|icona/i.test(mClick[1])) {
        const ok = window.NeuralogAndroid.clickOnScreen?.(mClick[1].trim());
        return { handled: true, reply: ok ? `Ho premuto su "${mClick[1].trim()}".` : `Non trovo "${mClick[1].trim()}" sullo schermo o Accessibilità non attiva.` };
      }
      if (/^scorri\s+(?:in\s+)?giu/i.test(low)) return { handled: true, reply: window.NeuralogAndroid.scrollScreen?.(true) ? 'Scorro verso il basso.' : 'Attiva Accessibilità in ⚡ 360°.' };
      if (/^scorri\s+(?:in\s+)?su/i.test(low)) return { handled: true, reply: window.NeuralogAndroid.scrollScreen?.(false) ? 'Scorro verso l\'alto.' : 'Attiva Accessibilità in ⚡ 360°.' };
    }

    // 8. Live Talking Timer
    const mTimer = low.match(/(?:imposta|metti|avvia|fai)?\s*(?:un\s+)?timer(?:\s+di|\s+da)?\s+(\d+)\s*(second[oi]|minut[oi]|or[ae])|^avvisami\s+tra\s+(\d+)\s*(second[oi]|minut[oi]|or[ae])/i);
    if (mTimer) {
      const qty = Number(mTimer[1] || mTimer[3]);
      const unit = (mTimer[2] || mTimer[4] || 'secondi').toLowerCase();
      const secs = qty * (unit.startsWith('or') ? 3600 : unit.startsWith('min') ? 60 : 1);
      const human = `${qty} ${unit}`;
      startTimer(secs, `Timer di ${human} scaduto!`, (msg) => { if (typeof onSpeak === 'function') onSpeak(msg); });
      if (native && window.NeuralogAndroid.setNativeTimer) {
        try { window.NeuralogAndroid.setNativeTimer(secs, 'NEURALOG'); } catch {}
      }
      safeVibrate([80]);
      return { handled: true, reply: `Timer impostato per ${human}. Ti avviso io con voce e vibrazione allo scadere.` };
    }

    // 9. Device Status / Battery / Capabilities
    if (/^(stato\s+(?:del\s+)?dispositivo|batteria\s+(?:del\s+)?telefono|che\s+dispositivo\s+e|capacita\s+(?:del\s+)?dispositivo|quanto\s+sono\s+carico)/i.test(low)) {
      const ctx = await getContext();
      const batTxt = ctx.battery.available ? `${ctx.battery.percent}% (${ctx.battery.charging ? 'in carica' : 'a batteria'})` : 'non esposta dal browser';
      if (ctx.nativeTelemetry) {
        const t = ctx.nativeTelemetry;
        return {
          handled: true,
          reply: `${t.model} Android ${t.android} (APK ${t.version}). Batteria: ${batTxt}. RAM libera: ${t.ramFreeMb} su ${t.ramTotalMb} MB. Volume: ${t.mediaVolumePct}%. App LLM trovate: ${t.installedLlmsCount}${t.installedLlms.length ? ' (' + t.installedLlms.join(', ') + ')' : ''}. Accessibilità: ${t.accessibilityEnabled ? 'ON' : 'OFF'}, Notifiche: ${t.notificationAccessEnabled ? 'ON' : 'OFF'}.`,
        };
      }
      return {
        handled: true,
        reply: `Dispositivo: ${ctx.platform.toUpperCase()} (${ctx.formFactor}). Batteria: ${batTxt}. OS Agent Desktop: ${ctx.desktopAgentOnline ? 'CONNESSO' : 'offline'}. Rete: ${ctx.network.online ? (ctx.network.effectiveType || 'online') : 'offline'}.`,
      };
    }

    // 10. GPS / Call / WhatsApp / SMS / Email / Maps
    if (/^(dove\s+sono|la\s+mia\s+posizione|coordinate\s+gps|trovami)/i.test(low)) {
      const pos = await getGpsOnce();
      if (!pos) return { handled: true, reply: 'Posizione GPS non disponibile o permesso negato.' };
      return {
        handled: true,
        reply: `Ti trovi alle coordinate ${pos.lat.toFixed(4)}, ${pos.lon.toFixed(4)} (precisione ~${pos.acc} m).`,
        sources: [{ title: 'Apri posizione su Google Maps', url: `https://www.google.com/maps?q=${pos.lat},${pos.lon}`, source: 'GPS' }],
      };
    }
    const mCall = raw.match(/^(?:chiama|telefona\s+a)\s+([+\d][\d\s-]{4,}|[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s'.-]{1,40})$/i);
    if (mCall) {
      const target = mCall[1].trim();
      const isPhone = /^[+\d][\d\s-]{4,}$/.test(target);
      if (native && window.NeuralogAndroid.callContact && !isPhone) {
        const out = safeJsonParse(window.NeuralogAndroid.callContact(target), {});
        if (out?.ok) return { handled: true, reply: `Chiamo subito ${out.name || target}.` };
        if (out?.error === 'contacts_permission_denied') return { handled: true, reply: 'Concedi il permesso Contatti per chiamare per nome.' };
        return { handled: true, reply: `Non trovo "${target}" in rubrica.` };
      }
      if (isPhone) {
        const num = target.replace(/[\s-]/g, '');
        if (native && window.NeuralogAndroid.dialNumber) window.NeuralogAndroid.dialNumber(num);
        else openDeepLink(`tel:${num}`);
        return { handled: true, reply: `Avvio subito la chiamata verso ${num}.` };
      }
    }
    const mWa = raw.match(/^(?:scrivi|manda|invia)\s+(?:su\s+)?whatsapp\s+a\s+([+\d][\d\s-]{4,})[:\s]+(.+)$/i);
    if (mWa) {
      return executeWaSend(mWa[1].trim(), mWa[1].trim(), mWa[2].trim());
    }
    const mSms = raw.match(/^(?:manda|invia|scrivi)\s+(?:un\s+)?sms\s+a\s+([^:]+)[:\s]+(.+)$/i);
    if (mSms) {
      const rec = mSms[1].trim();
      const msg = mSms[2].trim();
      if (native && window.NeuralogAndroid.sendSms) {
        const out = safeJsonParse(window.NeuralogAndroid.sendSms(rec, msg), {});
        if (out?.ok) return { handled: true, reply: `Apro SMS verso ${out.name || rec} con il testo pronto.` };
      }
      openDeepLink(`sms:${rec.replace(/[\s-]/g, '')}?body=${encodeURIComponent(msg)}`);
      return { handled: true, reply: `Apro l'app SMS verso ${rec}.` };
    }
    const mMail = raw.match(/^(?:scrivi|invia|manda)\s+(?:una?\s+)?(?:email|mail)\s+a\s+([^:]+)[:\s]+(.+)$/i);
    if (mMail) {
      const rec = mMail[1].trim();
      const body = mMail[2].trim();
      if (native && window.NeuralogAndroid.emailContact) {
        const out = safeJsonParse(window.NeuralogAndroid.emailContact(rec, 'Messaggio da NEURALOG', body), {});
        if (out?.ok) return { handled: true, reply: `Apro Gmail verso ${out.name || rec} con il testo pronto.` };
      }
      openDeepLink(`mailto:${encodeURIComponent(rec)}?body=${encodeURIComponent(body)}`);
      return { handled: true, reply: `Apro Gmail verso ${rec} con il testo pronto.` };
    }
    const mNav = raw.match(/^(?:portami\s+a|naviga\s+verso|indicazioni\s+per|trova)\s+(.+)$/i);
    if (mNav && !/file|skill|notizi|drive|pdf/i.test(mNav[1])) {
      const dest = mNav[1].trim();
      const url = plat === 'ios' ? `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
      openDeepLink(/vicino\s+a\s+me/i.test(dest) ? `https://www.google.com/maps/search/${encodeURIComponent(dest)}` : url);
      return { handled: true, reply: `Apro subito la navigazione verso ${dest}.`, sources: [{ title: `Mappe: ${dest}`, url, source: 'Maps' }] };
    }

    // 11. Search inside apps (YouTube / Spotify / Play Store / Maps)
    const mYt = raw.match(/^(?:metti|cerca|riproduci|apri)\s+su\s+youtube\s+(.+)$/i);
    if (mYt) {
      const q = mYt[1].trim();
      if (native && window.NeuralogAndroid.searchInApp) window.NeuralogAndroid.searchInApp('youtube', q);
      else openDeepLink(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`);
      return { handled: true, reply: `Cerco "${q}" su YouTube.` };
    }
    const mSp = raw.match(/^(?:metti|cerca|apri)\s+(?:su\s+)?spotify\s+(.+)$/i);
    if (mSp) {
      const q = mSp[1].trim();
      if (native && window.NeuralogAndroid.searchInApp) window.NeuralogAndroid.searchInApp('spotify', q);
      else openDeepLink(`https://open.spotify.com/search/${encodeURIComponent(q)}`);
      return { handled: true, reply: `Cerco "${q}" su Spotify.` };
    }

    // 12. UNIVERSAL App Launcher ("apri gmail", "apri chatgpt", "apri word", "apri <qualsiasi app>")
    const mOpenApp = low.match(/^(?:apri|lancia|avvia)\s+(?:l'app\s+|la\s+|il\s+|l')?([a-z0-9._\-\s]{2,32})$/i);
    if (mOpenApp && !/visione|sito|url|file|notizi|briefing|agenda|terminale|wsl/i.test(mOpenApp[1])) {
      const target = mOpenApp[1].trim().replace(/\s+sul\s+pc$/i, '');
      // Tier 1: Android APK native launch
      if (native && window.NeuralogAndroid.openApp) {
        const out = safeJsonParse(window.NeuralogAndroid.openApp(target), null);
        if (out?.ok) return { handled: true, reply: `Apro subito ${out.app || target} sul telefono.` };
        if (MOBILE_NATIVE_APPS[target]) {
          openDeepLink(MOBILE_NATIVE_APPS[target].web);
          return { handled: true, reply: `Apro ${MOBILE_NATIVE_APPS[target].label} in versione web.` };
        }
        return { handled: true, reply: `Non trovo l'app "${target}" installata sul telefono.` };
      }
      // Tier 2: Desktop PWA (HTTPS or local) -> Local OS Agent 127.0.0.1:4200
      if (isDesk) {
        const st = await probeDesktopOsAgent(false);
        if (st.online) {
          const r = await callDesktopOs('/api/os/action', 'POST', { action: 'open', app: target });
          if (r?.ok) return { handled: true, reply: r.message || `Apro ${r.app || target} sul PC.` };
        }
        if (MOBILE_NATIVE_APPS[target]) {
          openDeepLink(MOBILE_NATIVE_APPS[target].web);
          return { handled: true, reply: `Apro ${MOBILE_NATIVE_APPS[target].label} (per aprire anche app native del PC avvia OS Agent in ⚡ 360°).` };
        }
      }
      // Tier 3: Mobile PWA Browser -> Android intent:// or iOS URL scheme!
      if (plat === 'android' || plat === 'ios') {
        const mob = openMobileNativeApp(target);
        if (mob?.ok) return { handled: true, reply: `Apro ${mob.app} sul tuo dispositivo.` };
      }
    }

    // 13. Camera Vision AI
    if (/^(guarda\s+con\s+la\s+fotocamera|cosa\s+vedi|scansiona\s+con\s+la\s+fotocamera|apri\s+visione)/i.test(low)) {
      const vr = await captureCameraVision({ apiFetch, isLocal, prompt: 'Descrivi chiaramente in 2 frasi in italiano cosa vedi in questa foto.' });
      return { handled: true, reply: vr.reply };
    }

    // 14. Share & Clipboard
    const mShare = raw.match(/^condividi[:\s]+(.+)$/i);
    if (mShare) {
      const txt = mShare[1].trim();
      if (navigator.share) {
        navigator.share({ title: 'NEURALOG', text: txt }).catch(() => {});
        return { handled: true, reply: 'Ho aperto il pannello di condivisione.' };
      }
      await navigator.clipboard?.writeText(txt).catch(() => {});
      return { handled: true, reply: 'Testo copiato negli appunti.' };
    }
    const mCopy = raw.match(/^copia[:\s]+(.+)$/i);
    if (mCopy && !/appunti\s+del\s+pc/i.test(low)) {
      await navigator.clipboard?.writeText(mCopy[1].trim()).catch(() => {});
      return { handled: true, reply: 'Testo copiato negli appunti.' };
    }

    return null;
  }

  async function runAutonomousPhoneAgent(goal, hooks = {}) {
    if (!hasNative() || !window.NeuralogAndroid.dumpUiTree || !window.NeuralogAndroid.executeUiAction) {
      return { ok: false, reply: 'Agente schermo disponibile solo nell\'APK Android nativa.' };
    }
    const { apiFetch, isLocal } = hooks;
    const history = [];
    for (let step = 1; step <= 8; step++) {
      const tree = safeJsonParse(window.NeuralogAndroid.dumpUiTree(), { ok: false, nodes: [] });
      if (!tree?.ok) {
        return { ok: false, reply: 'Attiva Accessibilità 360° nel pannello ⚡ 360° per avviare l\'agente schermo.' };
      }
      const payload = { goal, activePkg: tree.activePkg || '', uiTree: (tree.nodes || []).slice(0, 50), history, step };
      let plan = null;
      try {
        const r = isLocal
          ? await fetch('/api/agent/phone-step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          : await apiFetch('/api/agent/phone-step', { method: 'POST', body: JSON.stringify(payload) });
        plan = await r.json().catch(() => null);
      } catch {}
      if (!plan?.ok || !plan.action) {
        return { ok: false, reply: 'Planner non raggiungibile al momento.' };
      }
      if (plan.action === 'done') {
        return { ok: true, reply: `Obiettivo completato in ${step} passaggi: ${plan.reason || goal}.` };
      }
      if (plan.action === 'ask_user') {
        return { ok: true, reply: `Mi fermo al passo ${step} per tua conferma: ${plan.reason || 'azione sensibile rilevata.'}` };
      }
      const execOut = safeJsonParse(window.NeuralogAndroid.executeUiAction(JSON.stringify(plan)), { ok: false });
      history.push({ step, action: plan.action, text: plan.text || '', ok: Boolean(execOut?.ok) });
      await new Promise((r) => setTimeout(r, 1250));
    }
    return { ok: true, reply: `Completati 8 passaggi automatici per "${goal}". Controlla il risultato sullo schermo.` };
  }

  window.NeuralogDevice = {
    hasNative,
    runAutonomousPhoneAgent,
    detectPlatform,
    isDesktopPlatform,
    probeDesktopOsAgent,
    callDesktopOs,
    openMobileNativeApp,
    MOBILE_NATIVE_APPS,
    getContext,
    getAndroidGmailFallback,
    acquireWakeLock,
    releaseWakeLock,
    tryInstantClientCommand,
    executeDeviceAction,
    captureCameraVision,
    openDeepLink,
    getActiveTimersCount: () => activeTimers.filter((t) => t.endAt > Date.now()).length,
  };
})();
