/**
 * NEURALOG v22.0 STARK-OS — Universal Client & Native Android 360° Device Bridge
 * Zero CDN, zero external deps. Works on Android APK (NeuralogAndroid), Android Chrome/Brave, iOS Safari PWA, Tablet, Desktop.
 * - Native Android 360° Control (Open Gmail & ANY app, Autonomous LLM App Controller for ChatGPT/Gemini/Claude/Perplexity/etc.,
 *   Live Notifications Reader, Screen Read/Click/Type/Scroll/Screenshot/Lock, Flashlight, Volume, Brightness, Alarm/Timer, Vibrate)
 * - Screen Wake Lock, GPS & Maps Navigation, Phone/WhatsApp/SMS/Email, Camera Vision AI, Share & Clipboard
 */
(function () {
  let wakeLock = null;
  let wakeWanted = false;
  const activeTimers = [];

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

  function detectFormFactor() {
    const w = Math.min(window.innerWidth || 1024, screen?.width || 1024);
    const ua = navigator.userAgent || '';
    if (/iPad|Tablet/i.test(ua) || (w >= 600 && w <= 1024 && 'ontouchstart' in window)) return 'tablet';
    if (/Mobi|Android|iPhone|iPod/i.test(ua) || w < 600) return 'phone';
    return 'desktop';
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
    const base = {
      platform: detectPlatform(),
      formFactor: detectFormFactor(),
      nativeAndroid: hasNative(),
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
        nativeAppControl: Boolean(window.NeuralogAndroid?.openApp),
        nativeLlmScan: Boolean(window.NeuralogAndroid?.scanInstalledLLMs),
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
    if (document.visibilityState === 'visible' && wakeWanted && !wakeLock) {
      acquireWakeLock();
    }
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
    // CRITICAL FIX: Inside Android WebView, <a target="_blank"> is silently dropped!
    if (hasNative() && window.NeuralogAndroid.openUrl) {
      try {
        if (window.NeuralogAndroid.openUrl(url)) return true;
      } catch {}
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
    else if (action.type === 'open_app' && action.app && hasNative() && window.NeuralogAndroid.openApp) window.NeuralogAndroid.openApp(action.app);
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
    if (!items.length) {
      return `Nessuna notifica recente${filterLabel && filterLabel !== 'all' ? ` per ${filterLabel}` : ''}.`;
    }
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

    // 0. Native Android 360° Privilege Setup Commands (1-tap!)
    if (native && window.NeuralogAndroid.openPermissionSettings) {
      if (/attiva\s+accessibilit|abilita\s+accessibilit|apri\s+accessibilit/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('accessibility');
        return { handled: true, reply: 'Apro le impostazioni di Accessibilità. Attiva "NEURALOG STARK-OS Controllo 360°" per il controllo autonomo completo.' };
      }
      if (/attiva\s+notific|abilita\s+notific|permesso\s+notific/i.test(low)) {
        window.NeuralogAndroid.openPermissionSettings('notifications');
        return { handled: true, reply: 'Apro l\'accesso alle notifiche. Attiva "NEURALOG Lettore Notifiche Live" per farmi leggere Gmail, WhatsApp e Telegram.' };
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

    // 1. Native Android LLM Scanner & 360° Privilege Status
    if (/quali\s+(?:llm|ai|intelligenze|modelli)\s+(?:ho|ci\s+sono|sono\s+installat)|scansiona\s+(?:llm|ai|app)|stato\s+privilegi|privilegi\s+(?:neuralog|360|telefono)/i.test(low)) {
      if (native && window.NeuralogAndroid.getDeviceTelemetry) {
        const tel = safeJsonParse(window.NeuralogAndroid.getDeviceTelemetry(), {});
        const llms = (tel.installedLlms || []).map((x) => x.name);
        const llmTxt = llms.length ? `App LLM rilevate (${llms.length}): ${llms.join(', ')}.` : 'Nessuna altra app LLM esterna rilevata sul telefono.';
        const privTxt = `Privilegi 360°: Accessibilità ${tel.accessibilityEnabled ? 'ATTIVA' : 'OFF'}, Notifiche ${tel.notificationAccessEnabled ? 'ATTIVE' : 'OFF'}, Overlay ${tel.overlayEnabled ? 'ATTIVO' : 'OFF'}, Scrittura sistema ${tel.writeSettingsEnabled ? 'ATTIVA' : 'OFF'}, Voce nativa ${tel.ttsReady ? 'PRONTA' : 'OFF'}.`;
        return { handled: true, reply: `${tel.model || 'Android'} (${tel.android || ''}), batteria ${tel.batteryPct ?? '?'}%, RAM libera ${tel.ramFreeMb ?? '?'} MB. ${llmTxt} ${privTxt}` };
      }
    }

    // 2. Native Android Live Notifications Reader (Gmail, WhatsApp, Telegram, SMS, All)
    const mNotif = low.match(/^(?:leggi|controlla|mostra|dimmi)\s+(?:le\s+)?notifiche(?:\s+(?:di\s+|da\s+)?(gmail|mail|whatsapp|wa|telegram|sms|llm|ai))?/i);
    if (mNotif && native && window.NeuralogAndroid.getNotifications) {
      const flt = (mNotif[1] || 'all').toLowerCase();
      const data = safeJsonParse(window.NeuralogAndroid.getNotifications(flt), null);
      return { handled: true, reply: formatNotificationsSpeech(data, flt) };
    }

    // 3. Autonomous Control of Installed LLM Apps ("chiedi a ChatGPT ...", "usa Gemini ...")
    const mLlm = raw.match(/^(?:chiedi\s+a|invia\s+a|usa|domanda\s+a)\s+(chatgpt|gpt|gemini|claude|perplexity|copilot|deepseek|grok|poe|mistral|qwen)(?:\s+sul\s+telefono|\s+e\s+chiedi)?[:,\s]+(.+)$/i);
    if (mLlm && native && window.NeuralogAndroid.askInstalledLlm) {
      const llm = mLlm[1].trim();
      const prompt = mLlm[2].trim();
      const out = safeJsonParse(window.NeuralogAndroid.askInstalledLlm(llm, prompt), {});
      if (out?.ok) {
        if (out.mode === 'autonomous_accessibility') {
          return { handled: true, reply: `Apro ${llm} in controllo autonomo e invio subito la tua richiesta.` };
        }
        if (out.mode === 'share_intent') {
          return { handled: true, reply: `Ho inviato il prompt direttamente a ${llm} tramite Android.` };
        }
        return { handled: true, reply: `Apro ${llm} con la domanda già copiata negli appunti. Per l'invio completamente automatico attiva Accessibilità in ⚡ 360°.` };
      }
      return { handled: true, reply: `L'app ${llm} non risulta installata su questo telefono.` };
    }

    // 4. Native Android Hardware & OS 360° Controls
    if (native) {
      if (/(?:accendi|attiva)\s+(?:la\s+)?torcia/i.test(low)) {
        const ok = window.NeuralogAndroid.setFlashlight?.(true);
        return { handled: true, reply: ok ? 'Torcia accesa.' : 'Impossibile attivare la torcia su questo dispositivo.' };
      }
      if (/(?:spegni|disattiva)\s+(?:la\s+)?torcia/i.test(low)) {
        const ok = window.NeuralogAndroid.setFlashlight?.(false);
        return { handled: true, reply: ok ? 'Torcia spenta.' : 'Impossibile spegnere la torcia.' };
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
        return { handled: true, reply: ok ? `Sveglia impostata alle ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}.` : 'Impossibile impostare la sveglia nativa.' };
      }

      // Accessibility OS Automation
      if (/^(?:torna\s+alla\s+home|vai\s+alla\s+home|schermata\s+home)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('home');
        return { handled: true, reply: ok ? 'Torno alla schermata Home.' : 'Attiva Accessibilità in ⚡ 360° per comandare la navigazione di sistema.' };
      }
      if (/^(?:torna\s+indietro|vai\s+indietro|premi\s+indietro)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('back');
        return { handled: true, reply: ok ? 'Torno indietro.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:app\s+recenti|mostra\s+recenti)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('recents');
        return { handled: true, reply: ok ? 'Mostro le app recenti.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:apri\s+(?:la\s+)?tendina(?:\s+notifiche)?|mostra\s+barra\s+notifiche)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('notifications');
        return { handled: true, reply: ok ? 'Apro la tendina delle notifiche.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^(?:fai\s+(?:uno\s+)?screenshot|cattura\s+(?:lo\s+)?schermo)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('screenshot');
        return { handled: true, reply: ok ? 'Screenshot eseguito.' : 'Attiva Accessibilità in ⚡ 360° per gli screenshot automatici.' };
      }
      if (/^(?:blocca\s+(?:lo\s+)?schermo|spegni\s+(?:lo\s+)?schermo)/i.test(low)) {
        const ok = window.NeuralogAndroid.globalAction?.('lock_screen');
        return { handled: true, reply: ok ? 'Schermo bloccato.' : 'Attiva Accessibilità in ⚡ 360° per bloccare lo schermo.' };
      }
      if (/^(?:leggi\s+(?:lo\s+)?schermo|cosa\s+c'e\s+sullo\s+schermo)/i.test(low)) {
        const txt = window.NeuralogAndroid.readScreenText?.() || '';
        return { handled: true, reply: txt ? `Sullo schermo leggo: ${txt.slice(0, 600)}` : 'Nessun testo letto. Attiva Accessibilità in ⚡ 360°.' };
      }
      const mClick = raw.match(/^(?:clicca|premi|tocca)\s+(?:su\s+)?(.+)$/i);
      if (mClick && !/logo|icona/i.test(mClick[1])) {
        const target = mClick[1].trim();
        const ok = window.NeuralogAndroid.clickOnScreen?.(target);
        return { handled: true, reply: ok ? `Ho premuto su "${target}".` : `Non trovo "${target}" sullo schermo o Accessibilità non attiva.` };
      }
      if (/^scorri\s+(?:in\s+)?giu/i.test(low)) {
        const ok = window.NeuralogAndroid.scrollScreen?.(true);
        return { handled: true, reply: ok ? 'Scorro verso il basso.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
      if (/^scorri\s+(?:in\s+)?su/i.test(low)) {
        const ok = window.NeuralogAndroid.scrollScreen?.(false);
        return { handled: true, reply: ok ? 'Scorro verso l\'alto.' : 'Attiva Accessibilità in ⚡ 360°.' };
      }
    }

    // 5. Live Talking Timer (+ Native Android Clock timer when inside APK)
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
      if (native && window.NeuralogAndroid.setNativeTimer) {
        try { window.NeuralogAndroid.setNativeTimer(secs, 'NEURALOG'); } catch {}
      }
      safeVibrate([80]);
      return { handled: true, reply: `Timer impostato per ${human}. Ti avviso io con voce e vibrazione allo scadere.` };
    }

    // 6. Device Status / Battery / Capabilities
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
      const capList = Object.entries(ctx.capabilities).filter(([, v]) => v).map(([k]) => k).join(', ');
      return {
        handled: true,
        reply: `Dispositivo attivo: ${ctx.platform.toUpperCase()} (${ctx.formFactor}). Batteria: ${batTxt}. Rete: ${ctx.network.online ? (ctx.network.effectiveType || 'online') : 'offline'}. Wake Lock: ${ctx.wakeLockActive ? 'ATTIVO' : 'standby'}. Capacità pronte: ${capList}.`,
      };
    }

    // 7. GPS Location ("dove sono")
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

    // 8. Phone Call (native APK or tel:)
    const mCall = raw.match(/^(?:chiama|telefona\s+a)\s+([+\d][\d\s-]{4,})$/i);
    if (mCall) {
      const num = mCall[1].replace(/[\s-]/g, '');
      if (native && window.NeuralogAndroid.dialNumber) window.NeuralogAndroid.dialNumber(num);
      else openDeepLink(`tel:${num}`);
      return { handled: true, reply: `Avvio subito la chiamata verso ${num}.` };
    }

    // 9. WhatsApp message
    const mWa = raw.match(/^(?:scrivi|manda|invia)\s+(?:su\s+)?whatsapp\s+a\s+([+\d][\d\s-]{4,})[:\s]+(.+)$/i);
    if (mWa) {
      const num = mWa[1].replace(/[^0-9]/g, '');
      const msg = mWa[2].trim();
      openDeepLink(`https://wa.me/${num}?text=${encodeURIComponent(msg)}`);
      return { handled: true, reply: `Ho preparato il messaggio WhatsApp per ${mWa[1].trim()}. Conferma l'invio nell'app.` };
    }

    // 10. SMS
    const mSms = raw.match(/^(?:manda|invia|scrivi)\s+(?:un\s+)?sms\s+a\s+([+\d][\d\s-]{4,})[:\s]+(.+)$/i);
    if (mSms) {
      const num = mSms[1].replace(/[\s-]/g, '');
      const msg = mSms[2].trim();
      openDeepLink(`sms:${num}?body=${encodeURIComponent(msg)}`);
      return { handled: true, reply: `Apro l'app SMS verso ${num} con il messaggio pronto.` };
    }

    // 11. Email compose (native Gmail on APK or mailto:)
    const mMail = raw.match(/^(?:scrivi|invia|manda)\s+(?:una?\s+)?(?:email|mail)\s+a\s+([^\s:]+@[^\s:]+)[:\s]+(.+)$/i);
    if (mMail) {
      if (native && window.NeuralogAndroid.composeEmail) {
        window.NeuralogAndroid.composeEmail(mMail[1], 'Messaggio da NEURALOG', mMail[2].trim());
      } else {
        openDeepLink(`mailto:${encodeURIComponent(mMail[1])}?body=${encodeURIComponent(mMail[2].trim())}`);
      }
      return { handled: true, reply: `Apro Gmail verso ${mMail[1]} con il testo pronto.` };
    }

    // 12. Maps Navigation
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

    // 13. YouTube / Spotify Search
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

    // 14. Open Native App ("apri gmail", "apri chatgpt", "apri la posta", "apri <qualsiasi app>")
    const mOpenApp = low.match(/^(?:apri|lancia|avvia)\s+(?:l'app\s+|la\s+|il\s+|l')?([a-z0-9._\-\s]{2,32})$/i);
    if (mOpenApp && !/visione|sito|url|file|notizi|briefing|agenda|pc|terminale|wsl/i.test(mOpenApp[1])) {
      const target = mOpenApp[1].trim();
      if (native && window.NeuralogAndroid.openApp) {
        const out = safeJsonParse(window.NeuralogAndroid.openApp(target), null);
        if (out?.ok) {
          return { handled: true, reply: `Apro subito ${out.app || target} sul telefono.` };
        }
        // Known web fallback for common services if app isn't installed
        const webFallbacks = {
          gmail: 'https://mail.google.com/',
          mail: 'https://mail.google.com/',
          email: 'https://mail.google.com/',
          posta: 'https://mail.google.com/',
          chatgpt: 'https://chatgpt.com/',
          gemini: 'https://gemini.google.com/',
          claude: 'https://claude.ai/',
          perplexity: 'https://www.perplexity.ai/',
          whatsapp: 'https://wa.me/',
          telegram: 'https://t.me/',
          maps: 'https://maps.google.com/',
          mappe: 'https://maps.google.com/',
          youtube: 'https://www.youtube.com/',
          spotify: 'https://open.spotify.com/',
          calendario: 'https://calendar.google.com/',
          drive: 'https://drive.google.com/',
          instagram: 'https://www.instagram.com/',
        };
        if (webFallbacks[target]) {
          openDeepLink(webFallbacks[target]);
          return { handled: true, reply: `L'app nativa ${target} non è installata; apro la versione web.` };
        }
        return { handled: true, reply: `Non trovo l'app "${target}" installata sul telefono.` };
      }

      if (plat === 'android' || plat === 'ios') {
        const appMap = {
          whatsapp: 'https://wa.me/',
          telegram: 'https://t.me/',
          instagram: 'https://www.instagram.com/',
          youtube: 'https://www.youtube.com/',
          spotify: 'https://open.spotify.com/',
          maps: 'https://maps.google.com/',
          mappe: 'https://maps.google.com/',
          gmail: 'https://mail.google.com/',
          mail: 'https://mail.google.com/',
          posta: 'https://mail.google.com/',
          chatgpt: 'https://chatgpt.com/',
          gemini: 'https://gemini.google.com/',
          claude: 'https://claude.ai/',
          calendario: 'https://calendar.google.com/',
          drive: 'https://drive.google.com/',
        };
        if (appMap[target]) {
          openDeepLink(appMap[target]);
          return { handled: true, reply: `Apro ${target} sul tuo dispositivo.` };
        }
      }
    }

    // 15. Camera Vision AI ("guarda con la fotocamera" / "cosa vedi")
    if (/^(guarda\s+con\s+la\s+fotocamera|cosa\s+vedi|scansiona\s+con\s+la\s+fotocamera|apri\s+visione)/i.test(low)) {
      const vr = await captureCameraVision({ apiFetch, isLocal, prompt: 'Descrivi chiaramente in 2 frasi in italiano cosa vedi in questa foto.' });
      return { handled: true, reply: vr.reply };
    }

    // 16. Share & Clipboard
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
    hasNative,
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
