/**
 * Declarative Cloudflare configuration reference for JARVIS OMEGA Cloud v6.0.
 * Deployed via Cloudflare API / MCP (Workers KV + Workers AI + Observability enabled).
 * Never commit API keys, PINs, or secrets in this file.
 */
export default {
  name: 'jarvis-omega',
  main: 'worker/src/index.js',
  compatibilityDate: '2026-12-25',
  observability: {
    enabled: true,
    headSamplingRate: 1,
    traces: {
      enabled: true,
      headSamplingRate: 1,
    },
  },
  ai: {
    binding: 'AI',
  },
  kvNamespaces: [
    {
      binding: 'KV',
      title: 'jarvis-omega-cloud-kv',
    },
  ],
  vars: {
    NODE_NAME: 'CF-PRIMARY',
  },
};
