(() => {
  const h = (typeof location !== 'undefined' && location.hostname) ? location.hostname : '';
  const p = (typeof location !== 'undefined' && location.port) ? location.port : '';
  const isLocal = h === '127.0.0.1' || h === 'localhost' || p === '4200' || /^(192\.168\.|10\.)/.test(h);
  if (isLocal) return;
  window.JARVIS_CLOUD_CONFIG = {
    version: '31.0-hostinger-sovereign',
    endpoints: [
      { id: 'hostinger', label: 'Hostinger Sovereign H24', url: 'https://mircopregnolato.it/jarvis' },
    ],
    nodes: [
      { id: 'hostinger', label: 'Hostinger Sovereign H24', url: 'https://mircopregnolato.it/jarvis/', check: 'https://mircopregnolato.it/jarvis/api/health' },
    ],
    localFallback: 'http://127.0.0.1:4200',
  };
})();
