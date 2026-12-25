// MARK II.1: nome e colore del TUO assistente (NOME_ASSISTENTE e COLORE nel .env, da /config).
// Il colore va in uno stile a parte: gli stati "attivo" (arancione) e "allarme" (rosso) restano com'erano.
window.applicaPersonale = function (c) {
  if (!c) return;
  const nome = c.assistente || 'Jarvis', sigla = c.sigla || 'J.A.R.V.I.S.';
  document.title = nome;
  document.querySelectorAll('[data-sigla]').forEach(e => e.firstChild.nodeValue = sigla);
  document.querySelectorAll('[data-nome]').forEach(e => e.textContent = e.textContent.replace(/jarvis/gi, m => m === m.toUpperCase() ? nome.toUpperCase() : nome));
  document.querySelectorAll('[data-nome-segnaposto]').forEach(e => e.placeholder = e.placeholder.replace(/Jarvis/g, nome));
  const h = (c.colore || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h) || h.toLowerCase() === '2ea8ff') return;     // blu di base: niente da cambiare
  const rgb = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16));
  const mix = (k, f) => rgb.map((v, i) => Math.round(v * k + [2, 6, 12][i] * (1 - k)));   // verso il fondo scuro
  const hex = a => '#' + a.map(v => v.toString(16).padStart(2, '0')).join('');
  const c2 = rgb.map(v => Math.round(v * .82)), dim = mix(.28), bg2 = mix(.1);
  // --dim: nella pagina principale è un colore scuro (si tinge), in quella del telefono è il grigio dei testi (resta)
  const dimOra = getComputedStyle(document.documentElement).getPropertyValue('--dim').trim().replace('#', '');
  const scuro = /^[0-9a-f]{6}$/i.test(dimOra) && [0, 2, 4].reduce((s, i) => s + parseInt(dimOra.substr(i, 2), 16), 0) < 240;
  const s = document.createElement('style');
  s.textContent = `:root:not(.attivo):not(.allarme){--c1:#${h};--rgb1:${rgb};--c2:${hex(c2)};--rgb2:${c2};` +
    (scuro ? `--dim:${hex(dim)};--rgbdim:${dim};` : '') + `--bg2:${hex(bg2)};--bordo:rgba(${rgb},.28)}`;
  document.head.appendChild(s);
};
