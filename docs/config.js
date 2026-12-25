(() => {
  const h = (typeof location !== 'undefined' && location.hostname) ? location.hostname : '';
  const p = (typeof location !== 'undefined' && location.port) ? location.port : '';
  const isLocal = h === '127.0.0.1' || h === 'localhost' || p === '4200' || /^(192\.168\.|10\.)/.test(h);
  if (isLocal) return;
  window.JARVIS_CLOUD_CONFIG = {
    version: '29.1-cloud',
    endpoints: [
      { id: 'cf-primary', label: 'Cloudflare Primary', url: 'https://jarvis-omega.crabbyeco.workers.dev' },
      { id: 'cf-mirror', label: 'Cloudflare Mirror', url: 'https://jarvis-omega-mirror.crabbyeco.workers.dev' },
    ],
    nodes: [
      { id: 'hostinger', label: 'Hostinger Hub', url: 'https://mircopregnolato.it/jarvis/', check: 'https://mircopregnolato.it/jarvis/config.js?v=29.1' },
      { id: 'cf-primary', label: 'Cloudflare Primary', url: 'https://jarvis-omega.crabbyeco.workers.dev/', check: 'https://jarvis-omega.crabbyeco.workers.dev/api/health' },
      { id: 'cf-mirror', label: 'Cloudflare Mirror', url: 'https://jarvis-omega-mirror.crabbyeco.workers.dev/', check: 'https://jarvis-omega-mirror.crabbyeco.workers.dev/api/health' },
      { id: 'gh-pages', label: 'GitHub Pages Mirror', url: 'https://planb76.github.io/jarvis-omega-cloud/', check: 'https://planb76.github.io/jarvis-omega-cloud/config.js?v=29.1' },
    ],
    localFallback: 'http://127.0.0.1:4200',
  };
})();
