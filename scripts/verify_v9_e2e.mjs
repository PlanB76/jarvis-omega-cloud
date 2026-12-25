/**
 * JARVIS OMNISCIENT SWARM v9.0 — Complete E2E Verification Suite
 * Zero secrets/PINs printed. Reads owner PIN strictly in memory from local SQLite.
 */
import { DatabaseSync } from 'node:sqlite';

const PRIMARY = 'https://jarvis-omega.crabbyeco.workers.dev';
const MIRROR = 'https://jarvis-omega-mirror.crabbyeco.workers.dev';

async function checkHttp(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    return { url, status: r.status, ok: r.ok };
  } catch (e) {
    return { url, status: 0, ok: false, err: e.message };
  }
}

async function main() {
  const db = new DatabaseSync('B:\\ai-brain-core\\jarvis\\jarvis_memory.db', { readOnly: true });
  const pin = db.prepare('SELECT value FROM settings WHERE key=?').get('omni_pin')?.value || '';
  db.close();
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN locale non trovato');

  // 1. Health checks across all 4 nodes
  const [hp, hm, hstJarvis, hstPhone, hstRoot, ghPages] = await Promise.all([
    fetch(`${PRIMARY}/api/health`).then((r) => r.json()),
    fetch(`${MIRROR}/api/health`).then((r) => r.json()),
    checkHttp('https://mircopregnolato.it/jarvis/'),
    checkHttp('https://mircopregnolato.it/jarvis/telefono.html'),
    checkHttp('https://mircopregnolato.it/'),
    checkHttp('https://planb76.github.io/jarvis-omega-cloud/'),
  ]);
  console.log('1_HEALTH_PRIMARY:', JSON.stringify(hp));
  console.log('1_HEALTH_MIRROR:', JSON.stringify(hm));
  console.log('1_URLS:', JSON.stringify({ hstJarvis, hstPhone, hstRoot, ghPages }));

  // Login (strictly in memory)
  const lRes = await fetch(`${PRIMARY}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  const lData = await lRes.json();
  if (!lRes.ok || !lData.token) throw new Error(`Login HTTP ${lRes.status}`);
  const hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${lData.token}` };

  // 2. Bridge Status
  const bRes = await fetch(`${PRIMARY}/api/bridge/status`, { headers: hdr });
  const bd = await bRes.json();
  console.log('2_BRIDGE_STATUS:', bRes.status, JSON.stringify({
    version: bd.version,
    pcOnline: bd.pcOnline,
    swarmOnline: bd.pcStats?.swarmOnline,
    mausbotOnline: bd.pcStats?.mausbotOnline,
    mausbotBots: bd.pcStats?.mausbotBots,
    skillsIndexed: bd.pcStats?.skillsIndexed,
    ssotFiles: bd.pcStats?.aiBrain?.ssotFiles,
    busOnline: bd.pcStats?.bus?.online,
    cloudPoolCounts: bd.cloudPoolCounts,
    bridgeUpdatedAt: bd.bridgeUpdatedAt,
  }));

  async function chatTest(label, message, engine = 'auto') {
    const t0 = Date.now();
    const r = await fetch(`${PRIMARY}/api/chat`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ message, engine }),
      signal: AbortSignal.timeout(30000),
    });
    const d = await r.json().catch(() => ({}));
    console.log(`${label}:`, JSON.stringify({
      http: r.status,
      ms: Date.now() - t0,
      pcLinked: d.pcLinked,
      node: d.node,
      model: d.model,
      intent: d.intent,
      reply: String(d.reply || d.error || '').replace(/\s+/g, ' ').slice(0, 260),
    }));
  }

  // 3..9 Core E2E Swarm Tests
  await chatTest('3_AUTO_DOSSIER', 'Quanti anni ho, dove sono nato e quali sono i miei 3 progetti top 2026?', 'auto');
  await chatTest('4_GEMINI', 'Rispondi in una frase: cosa significa SWARM AI per me?', 'gemini');
  await chatTest('4_QWEN', 'Rispondi in una frase: scrivi un one-liner JS che somma un array.', 'qwen');
  await chatTest('4_CHATGPT', 'Rispondi in una frase: cos è un Knowledge Graph?', 'chatgpt');
  await chatTest('4_JURY', 'Qual è la leva migliore tra libri KDP e SaaS AI nel 2026? Una frase secca.', 'jury');
  await chatTest('5_MAUSBOT', 'Stato bot OpenMausBot', 'auto');
  await chatTest('6_SSOT_FILES', 'Cerca file DELTA su AI-BRAIN', 'auto');
  await chatTest('7_ANTIGRAVITY_BUS', 'Stato Antigravity', 'auto');
  await chatTest('8_WEB_NEWS', 'Ultime notizie AI oggi', 'auto');
  await chatTest('9_CLOUD_FALLBACK', 'Quanti anni ho e di che città sono originario? Rispondi in una frase.', 'workers-ai');
}

main().catch((e) => {
  console.error('E2E_ERR:', e.message);
  process.exit(1);
});
