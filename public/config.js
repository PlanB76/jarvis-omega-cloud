window.JARVIS_CLOUD_CONFIG = {
  version: '6.0-cloud',
  endpoints: [
    { id: 'cf-primary', label: 'Cloudflare Primary', url: 'https://jarvis-omega.crabbyeco.workers.dev' },
    { id: 'cf-mirror', label: 'Cloudflare Mirror', url: 'https://jarvis-omega-mirror.crabbyeco.workers.dev' },
  ],
  nodes: [
    { id: 'hostinger', label: 'Hostinger Hub', url: 'https://mircopregnolato.it/jarvis/', check: 'https://mircopregnolato.it/jarvis/config.js' },
    { id: 'cf-primary', label: 'Cloudflare Primary', url: 'https://jarvis-omega.crabbyeco.workers.dev/', check: 'https://jarvis-omega.crabbyeco.workers.dev/api/health' },
    { id: 'cf-mirror', label: 'Cloudflare Mirror', url: 'https://jarvis-omega-mirror.crabbyeco.workers.dev/', check: 'https://jarvis-omega-mirror.crabbyeco.workers.dev/api/health' },
    { id: 'gh-pages', label: 'GitHub Pages Mirror', url: 'https://planb76.github.io/jarvis-omega-cloud/', check: 'https://planb76.github.io/jarvis-omega-cloud/config.js' },
  ],
  localFallback: 'http://127.0.0.1:4200',
};
