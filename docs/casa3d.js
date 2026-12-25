// MARK II: la casa 3D di chi ha Home Assistant, fatta da sola con le sue AREE (niente piantina da disegnare).
// Una stanza per area con un sensore: pavimento e muri a filo luminoso, gira piano, si trascina col dito.
// Colore della stanza dalla temperatura (blu freddo → oro → arancione caldo); CO₂ alta = punto rosso che pulsa.
// Uso: const c = Casa3D(tela); c.stanze = [{nome, temp, co2}, ...]
"use strict";
window.Casa3D = function (tela) {
  const g = tela.getContext("2d");
  let stanze = [], giro = .6, vel = .12, trasc = null, W = 0, H = 0;
  function colore(t) {                       // °C → "r,g,b"
    if (t == null) return "120,150,180";
    const tappe = [[15, [60, 140, 255]], [18, [80, 200, 255]], [20, [240, 200, 110]], [22, [255, 160, 60]], [25, [255, 90, 40]]];
    if (t <= tappe[0][0]) return tappe[0][1].join(",");
    for (let i = 1; i < tappe.length; i++) if (t <= tappe[i][0]) {
      const [t0, a] = tappe[i - 1], [t1, b] = tappe[i], k = (t - t0) / (t1 - t0);
      return a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(",");
    }
    return tappe[tappe.length - 1][1].join(",");
  }
  function pianta() {                        // stanze in una griglia quasi quadrata, centrata in (0,0)
    const n = stanze.length, col = Math.max(1, Math.ceil(Math.sqrt(n * 1.4))), righe = Math.ceil(n / col), L = 1, P = .9;
    return stanze.map((s, i) => { const c = i % col, r = Math.floor(i / col), ultimi = n - r * col < col && r === righe - 1;
      const sp = ultimi ? (col - (n - r * col)) * L / 2 : 0;
      return {s, x0: c * L - col * L / 2 + sp, z0: r * P - righe * P / 2, x1: (c + 1) * L - col * L / 2 + sp, z1: (r + 1) * P - righe * P / 2}; });
  }
  function disegna(ora) {
    const w = tela.clientWidth, h = tela.clientHeight, R = Math.min(devicePixelRatio || 1, 2);
    if (w && (W !== w || H !== h)) { W = w; H = h; tela.width = w * R; tela.height = h * R; g.setTransform(R, 0, 0, R, 0, 0); }
    g.clearRect(0, 0, W, H);
    if (!stanze.length || !W) { requestAnimationFrame(disegna); return; }
    if (!trasc) giro += vel / 60;
    const p = pianta(), larg = Math.max(...p.map(q => Math.max(Math.abs(q.x0), Math.abs(q.x1), Math.abs(q.z0), Math.abs(q.z1))));
    const scala = Math.min(W / (2.2 * larg), H / (1.55 * larg)), cx = W / 2, cy = H * .56, tilt = .62, alto = .32;
    const ca = Math.cos(giro), sa = Math.sin(giro), ct = Math.cos(tilt), st = Math.sin(tilt);
    const proietta = (x, y, z) => { const xr = x * ca - z * sa, zr = x * sa + z * ca; return [cx + xr * scala, cy + (zr * st - y * ct) * scala, zr]; };
    const linea = (a, b, col, alfa, spess) => { g.strokeStyle = `rgba(${col},${alfa})`; g.lineWidth = spess; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); };
    g.globalCompositeOperation = "lighter";
    const t = (ora || 0) / 1000, etichette = [];
    for (const q of p) {
      const col = colore(q.s.temp), ang = [[q.x0, q.z0], [q.x1, q.z0], [q.x1, q.z1], [q.x0, q.z1]];
      const basso = ang.map(([x, z]) => proietta(x, 0, z)), su = ang.map(([x, z]) => proietta(x, alto, z));
      g.fillStyle = `rgba(${col},.08)`; g.beginPath(); basso.forEach((v, i) => i ? g.lineTo(v[0], v[1]) : g.moveTo(v[0], v[1])); g.closePath(); g.fill();
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, dietro = (basso[i][2] + basso[j][2]) / 2 > 0;
        linea(basso[i], basso[j], col, .75, 1.2); linea(su[i], su[j], col, dietro ? .25 : .55, 1); linea(basso[i], su[i], col, .35, .8);
      }
      const centro = proietta((q.x0 + q.x1) / 2, alto * 1.25, (q.z0 + q.z1) / 2);
      etichette.push({centro, s: q.s, col});
      if (q.s.co2 >= 1200) { const r = 3 + 2 * Math.sin(t * 4); g.fillStyle = "rgba(255,70,50,.9)"; g.beginPath(); g.arc(centro[0], centro[1] + 22, r, 0, 7); g.fill(); }
    }
    g.globalCompositeOperation = "source-over";
    etichette.sort((a, b) => a.centro[2] - b.centro[2]).forEach(({centro, s, col}) => {
      g.textAlign = "center"; g.fillStyle = "rgba(200,220,240,.85)"; g.font = "600 9px Orbitron, Menlo, monospace";
      g.fillText(String(s.nome).toUpperCase().slice(0, 14), centro[0], centro[1] - 2);
      if (s.temp != null) { g.fillStyle = `rgb(${col})`; g.font = "700 14px Orbitron, Menlo, monospace"; g.fillText(String(s.temp).replace(".", ",") + "°", centro[0], centro[1] + 13); }
    });
    requestAnimationFrame(disegna);
  }
  requestAnimationFrame(disegna);
  tela.addEventListener("pointerdown", e => { trasc = {x: e.clientX}; tela.setPointerCapture(e.pointerId); });
  tela.addEventListener("pointermove", e => { if (!trasc) return; giro += (e.clientX - trasc.x) * .01; trasc.x = e.clientX; });
  tela.addEventListener("pointerup", () => { trasc = null; });
  return {tela, get stanze() { return stanze; }, set stanze(v) { stanze = (v || []).filter(s => s && s.nome); }};
};
