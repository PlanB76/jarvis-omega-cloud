/**
 * AI-BRAIN x NCM-SWARM APEX v10.0 — Full E2E Verification Suite
 * ZERO secrets/PINs printed. Reads owner PIN strictly in memory from local SQLite.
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
  // 1. Direct local Swarm :4000 NVIDIA NIM test
  const s40 = await (await fetch('http://127.0.0.1:4000/status', { signal: AbortSignal.timeout(5000) })).json();
  console.log('1_SWARM_4000_STATUS:', JSON.stringify({
    nvidia: s40.providers?.nvidia?.totalKeys,
    groq: `${s40.providers?.groq?.verifiedKeys}/${s40.providers?.groq?.totalKeys}`,
    gemini: s40.providers?.gemini?.totalKeys,
    openai: s40.providers?.openai?.totalKeys,
    openrouter: s40.providers?.openrouter?.totalKeys,
    hf: s40.providers?.huggingface?.totalKeys,
  }));
  const nv40 = await fetch('http://127.0.0.1:4000/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer swarm-local-gateway' },
    body: JSON.stringify({ model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', messages: [{ role: 'user', content: 'Rispondi solo: OK-SWARM4000-NVIDIA' }], max_tokens: 64 }),
    signal: AbortSignal.timeout(20000),
  });
  const nv40d = await nv40.json().catch(() => ({}));
  console.log('1_SWARM_4000_NVIDIA:', JSON.stringify({ http: nv40.status, model: nv40d.model, reply: String(nv40d?.choices?.[0]?.message?.content || '').slice(0, 80) }));

  // 2. Direct AI-BRAIN :4100 /api/swarm/matrix + NVIDIA test (non-blocking)
  try {
    const mx = await (await fetch('http://127.0.0.1:4100/api/swarm/matrix', { signal: AbortSignal.timeout(5000) })).json();
    console.log('2_AIBRAIN_4100_MATRIX:', JSON.stringify({
      version: mx.version,
      orchestrators: mx.orchestrators,
      ncmTripartite: mx.ncmTripartite,
      aiBrain4100Pools: mx.llmSwarm?.aiBrain4100?.providers,
      ollamaCount: (mx.llmSwarm?.aiBrain4100?.ollamaModels || []).length,
    }));
  } catch (e) {
    console.log('2_AIBRAIN_4100_MATRIX_BUSY:', e.message);
  }
  try {
    const nv41 = await fetch('http://127.0.0.1:4100/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ai-brain-local' },
      body: JSON.stringify({ model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', messages: [{ role: 'user', content: 'Rispondi solo: OK-AIBRAIN4100-NVIDIA' }], max_tokens: 64 }),
      signal: AbortSignal.timeout(8000),
    });
    const nv41d = await nv41.json().catch(() => ({}));
    console.log('2_AIBRAIN_4100_NVIDIA:', JSON.stringify({ http: nv41.status, model: nv41d.model, reply: String(nv41d?.choices?.[0]?.message?.content || '').slice(0, 80) }));
  } catch (e) {
    console.log('2_AIBRAIN_4100_NVIDIA_BUSY:', e.message);
  }

  // 3. 4-Node Cloud Health
  const [hp, hm, hstJarvis, hstPhone, hstRoot, ghPages] = await Promise.all([
    fetch(`${PRIMARY}/api/health`).then((r) => r.json()),
    fetch(`${MIRROR}/api/health`).then((r) => r.json()),
    checkHttp('https://mircopregnolato.it/jarvis/'),
    checkHttp('https://mircopregnolato.it/jarvis/telefono.html'),
    checkHttp('https://mircopregnolato.it/'),
    checkHttp('https://planb76.github.io/jarvis-omega-cloud/'),
  ]);
  console.log('3_CLOUD_HEALTH:', JSON.stringify({ primary: hp.version, mirror: hm.version, hstJarvis: hstJarvis.status, hstPhone: hstPhone.status, hstRoot: hstRoot.status, ghPages: ghPages.status }));

  // Login strictly in memory
  const db = new DatabaseSync('B:\\ai-brain-core\\jarvis\\jarvis_memory.db', { readOnly: true });
  const pin = db.prepare('SELECT value FROM settings WHERE key=?').get('omni_pin')?.value || '';
  db.close();
  const lData = await (await fetch(`${PRIMARY}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) })).json();
  const hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${lData.token}` };

  // 4. Cloud Bridge Status (incl. all 5 encrypted pool counts)
  const bd = await (await fetch(`${PRIMARY}/api/bridge/status`, { headers: hdr })).json();
  console.log('4_BRIDGE_STATUS:', JSON.stringify({
    version: bd.version,
    pcOnline: bd.pcOnline,
    pcVersion: bd.pcStats?.version,
    mausbotBots: bd.pcStats?.mausbotBots,
    ssotFiles: bd.pcStats?.aiBrain?.ssotFiles,
    cortexSynapses: bd.pcStats?.aiBrain?.cortexSynapses,
    busOnline: bd.pcStats?.bus?.online,
    cloudPoolCounts: bd.cloudPoolCounts,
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

  // 5..11 Cloud -> PC Bridge & Multi-LLM Tests
  await chatTest('5_NVIDIA_120B', 'Rispondi in una frase: conferma che NVIDIA Nemotron 120B è nello swarm di Mirco.', 'nvidia');
  await chatTest('6_JURY_4LLM', 'Qual è la sinergia chiave tra Neuralog, Cortex e Mycelium? Una frase secca.', 'jury');
  await chatTest('7_GEMINI', 'Rispondi in una frase: ruolo di Gemini nel mio AI-BRAIN.', 'gemini');
  await chatTest('8_QWEN', 'Scrivi solo un arrow function JS che calcola la media di un array.', 'qwen');
  await chatTest('9_SWARM_MATRIX_CHAT', 'Stato Swarm', 'auto');
  await chatTest('10_MAUSBOT', 'Stato bot OpenMausBot', 'auto');
  await chatTest('11_ANTIGRAVITY', 'Stato Antigravity', 'auto');
  await chatTest('12_CLOUD_FALLBACK', 'Quanti anni ho e di che provincia sono? Una frase.', 'workers-ai');
}

main().catch((e) => { console.error('V10_ERR:', e.message); process.exit(1); });
