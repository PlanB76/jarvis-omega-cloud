import { DatabaseSync } from 'node:sqlite';

const PRIMARY = 'https://jarvis-omega.crabbyeco.workers.dev';

async function main() {
  const db = new DatabaseSync('B:\\ai-brain-core\\jarvis\\jarvis_memory.db', { readOnly: true });
  const pin = db.prepare('SELECT value FROM settings WHERE key=?').get('omni_pin')?.value || '';
  db.close();
  const l = await (await fetch(`${PRIMARY}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  })).json();
  const hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${l.token}` };

  // 1. OSINT endpoint (Web 5-src + Google Drive + SSOT)
  const osRes = await fetch(`${PRIMARY}/api/osint?q=neuralog`, { headers: hdr });
  const osData = await osRes.json();
  console.log('1_OSINT_ENDPOINT:', osRes.status, JSON.stringify({
    pcLinked: osData.pcLinked,
    webArticles: (osData.web?.articles || []).length,
    driveTotal: osData.drive?.total,
    driveHits: (osData.drive?.items || []).slice(0, 3).map((x) => x.name),
    ssotTotal: osData.ssotFiles?.total,
  }));

  // 2. Voice-Only mode (NO markdown, spoken Italian)
  const vRes = await fetch(`${PRIMARY}/api/chat`, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({
      message: 'Presentati in modo sintetico e dimmi se sei connesso al mio Drive e al web OSINT.',
      engine: 'auto',
      voiceOnly: true,
    }),
  });
  const vData = await vRes.json();
  console.log('2_VOICE_ONLY:', vRes.status, JSON.stringify({
    pcLinked: vData.pcLinked,
    model: vData.model,
    hasMarkdown: /[*#`]/.test(vData.reply || ''),
    reply: String(vData.reply || '').slice(0, 280),
  }));

  // 3. OSINT + Drive combined query
  const oRes = await fetch(`${PRIMARY}/api/chat`, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({
      message: 'Fai una ricerca OSINT su Neuralog nel mio Google Drive e sulle ultime novità AI sul web oggi.',
      engine: 'auto',
      voiceOnly: false,
    }),
  });
  const oData = await oRes.json();
  console.log('3_OSINT_DRIVE_CHAT:', oRes.status, JSON.stringify({
    pcLinked: oData.pcLinked,
    model: oData.model,
    sourcesCount: (oData.sources || []).length,
    sourcesSample: (oData.sources || []).slice(0, 5).map((s) => `${s.source}:${String(s.title).slice(0, 34)}`),
    reply: String(oData.reply || '').replace(/\s+/g, ' ').slice(0, 280),
  }));

  // 4. All URLs HTTP 200 check
  const urls = [
    'http://127.0.0.1:4200/',
    'http://127.0.0.1:4200/console.html',
    'https://mircopregnolato.it/jarvis/',
    'https://mircopregnolato.it/jarvis/console.html',
    'https://mircopregnolato.it/jarvis/neuralog_core3d.js',
    'https://mircopregnolato.it/',
    'https://jarvis-omega.crabbyeco.workers.dev/',
    'https://jarvis-omega-mirror.crabbyeco.workers.dev/',
    'https://planb76.github.io/jarvis-omega-cloud/',
  ];
  for (const u of urls) {
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
    console.log('URL_CHECK:', r.status, u);
  }
}

main().catch((e) => { console.error('V11_ERR:', e.message); process.exit(1); });
