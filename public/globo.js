// MARK II: il globo dorato di Jarvis (globo_dati.json: solo geometria, punti e linee).
// Uso: const g = GloboDorato(tela); g.stato = "riposo" | "ascolto" | "elabora" | "parla"; g.nasci(2500) = i punti arrivano
// da lontano e si assemblano. Si trascina col dito (gira) e, lanciato, continua a girare e rallenta.
"use strict";
window.GloboDorato = function (c) {
  const G = {dati: null, giro: 0, t: 0, v: 0, nato: null, sp: null, stato: "riposo"};
  fetch("./globo_dati.json").then(r => r.json()).then(d => {
    let seme = 3; const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
    G.sp = Float32Array.from(d.g, () => .6 + caso() * 3.4);
    G.dati = d;
  }).catch(() => {});
  const TINTE = {riposo: ["170,70,10", "214,128,45", "240,170,70", "255,220,150"],
                 elabora: ["170,70,10", "214,128,45", "240,170,70", "255,220,150"],
                 ascolto: ["30,90,160", "80,160,230", "150,214,255", "225,245,255"],
                 parla: ["190,60,5", "235,115,30", "255,160,50", "255,225,170"]};

  function disegna(dt) {
    const d = G.dati; if (!d) return;
    const L = 460; if (c.width !== L) { c.width = L; c.height = L; }
    const g = c.getContext("2d"), stato = G.stato, voce = stato === "parla" ? .5 + .4 * Math.sin(G.t * 7) ** 2 : 0;
    const VEL = {riposo: .55, ascolto: .8, elabora: 1.9, parla: 1.0}[stato] || .55, attivo = stato !== "riposo";
    G.t += dt; G.giro += dt * (VEL * .6 + G.v); G.v *= Math.exp(-dt * .9);
    const nasce = G.nato ? Math.max(0, Math.min(1, (performance.now() - G.nato.da) / G.nato.durata)) : 1;
    const kn = 1 - Math.pow(1 - nasce, 3), corsa = Math.min(1, Math.abs(G.v) / 14);
    if (corsa > .12) { g.globalCompositeOperation = "destination-out"; g.fillStyle = `rgba(0,0,0,${.55 - .35 * corsa})`; g.fillRect(0, 0, L, L); }
    else g.clearRect(0, 0, L, L);
    if (nasce <= 0) return;
    g.globalAlpha = Math.min(1, nasce * 1.6); g.globalCompositeOperation = "lighter";
    const R = L / 2.9, cx = L / 2, cy = L / 2, t = G.t, rr = R * (1 + .05 * voce * Math.sin(t * 9) + .015 * Math.sin(t * 1.7));
    const tinta = TINTE[stato] || TINTE.riposo;
    const alone = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.45); alone.addColorStop(0, `rgba(${tinta[2]},.18)`); alone.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = alone; g.fillRect(0, 0, L, L);
    const GV = [1, -1.7, 2.3, 1.4], GI = [.32, .9, -.4, .15], cs = [], sn = [], ci = [], si = [];
    for (let k = 0; k < 4; k++) { const a = G.giro * GV[k] + k, inc = GI[k] + .06 * Math.sin(t * .3); cs[k] = Math.cos(a); sn[k] = Math.sin(a); ci[k] = Math.cos(inc); si[k] = Math.sin(inc); }
    const n = d.g.length, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), p = d.p;
    for (let i = 0; i < n; i++) {
      const k = d.g[i], x0 = p[3 * i] / 1000, y0 = p[3 * i + 1] / 1000, z0 = p[3 * i + 2] / 1000, x = x0 * cs[k] - z0 * sn[k], z = x0 * sn[k] + z0 * cs[k];
      const f = kn < 1 && G.sp ? 1 + (1 - kn) * G.sp[i] : 1;
      X[i] = cx + x * rr * f; Y[i] = cy + (y0 * ci[k] - z * si[k]) * rr * f; Z[i] = y0 * si[k] + z * ci[k];
    }
    const bande = [new Path2D(), new Path2D(), new Path2D(), new Path2D()], spesse = new Path2D(), vt = attivo ? 2.5 : 1.2;
    for (let s = 0; s < d.s.length; s++) {
      const i = d.s[s], j = i + 1, prof = (Z[i] + Z[j]) / 2, trem = .8 + .2 * Math.sin(t * vt + d.f[s] / 40.6);
      const bordo = Math.min(1, Math.hypot(X[i] - cx, Y[i] - cy) / rr);
      const luce = d.l[s] / 255 * (.3 + .55 * (prof + 1.1) / 2.1 + .25 * bordo) * trem * (.85 + .4 * voce + .5 * corsa);
      const b = luce < .35 ? 0 : luce < .55 ? 1 : luce < .75 ? 2 : 3, pa = d.k[s] ? spesse : bande[b];
      pa.moveTo(X[i], Y[i]); pa.lineTo(X[j], Y[j]);
    }
    bande.forEach((pa, b) => { g.strokeStyle = `rgba(${tinta[b]},${.38 + .17 * b})`; g.lineWidth = .8 + .25 * b; g.stroke(pa); });
    g.strokeStyle = `rgba(${tinta[3]},.75)`; g.lineWidth = 1.6; g.stroke(spesse);
    g.fillStyle = `rgba(${tinta[3]},.9)`;
    for (const i of d.n) if (Z[i] > -.2) g.fillRect(X[i] - 1, Y[i] - 1, 2.4, 2.4);
    const cg = Math.cos(G.giro), sg = Math.sin(G.giro);
    for (let s = 0; s < d.scf.length; s++) {
      const u = (t * d.scv[s] / 255 * (attivo ? 2.2 : 1) + d.scf[s] / 255) % 1, dx = d.sc[3 * s] / 1000, dy = d.sc[3 * s + 1] / 1000, dz = d.sc[3 * s + 2] / 1000;
      g.globalAlpha = (1 - u) * Math.min(1, nasce * 1.6); g.fillRect(cx + (dx * cg - dz * sg) * (1 + u * .6) * R - 1, cy + dy * (1 + u * .25) * R - 1, 2, 2);
    }
    g.globalAlpha = 1;
    const forte = .7 + .4 * voce, cuore = g.createRadialGradient(cx, cy, 0, cx, cy, R * .22);
    cuore.addColorStop(0, `rgba(255,245,215,${Math.min(1, .8 * forte)})`); cuore.addColorStop(.35, `rgba(${tinta[2]},${.45 * forte})`); cuore.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = cuore; g.beginPath(); g.arc(cx, cy, R * .22, 0, 7); g.fill();
    g.strokeStyle = `rgba(${tinta[3]},${.8 * forte})`; g.lineWidth = 1.4; g.beginPath();
    g.ellipse(cx, cy, R * .11, R * .11 * (.55 + .45 * Math.abs(Math.cos(G.giro * 1.4))), 0, 0, 7); g.stroke();
    if (stato === "parla") for (let w = 0; w < 3; w++) {
      g.beginPath();
      for (let a = 0; a <= 360; a += 6) { const ar = a * Math.PI / 180, r2 = R * (1.2 + w * .09) + Math.sin(ar * 9 + w + t * 4) * 7 * voce * Math.sin(ar * 3 + t);
        const xx = cx + Math.cos(ar) * r2, yy = cy + Math.sin(ar) * r2; a ? g.lineTo(xx, yy) : g.moveTo(xx, yy); }
      g.strokeStyle = `rgba(${tinta[2]},${(.55 - w * .15) * voce})`; g.lineWidth = 1.4 - w * .3; g.stroke();
    }
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
  }
  let prima = performance.now();
  (function ciclo(ora) { disegna(Math.min(.1, (ora - prima) / 1000)); prima = ora; requestAnimationFrame(ciclo); })(prima);

  let tr = null;                                       // trascinato: gira; lanciato: continua e rallenta
  c.addEventListener("pointerdown", e => { tr = {x: e.clientX, t: performance.now(), v: 0, mosso: false}; });
  addEventListener("pointermove", e => {
    if (!tr) return;
    const ora = performance.now(), dx = e.clientX - tr.x, dt = Math.max(8, ora - tr.t);
    if (!tr.mosso && Math.abs(dx) < 10) return;
    tr.mosso = true; G.giro += dx * .012; G.v = 0;
    tr.v = tr.v * .5 + (dx * .012 / (dt / 1000)) * .5; tr.x = e.clientX; tr.t = ora;
  });
  addEventListener("pointerup", () => { if (tr && tr.mosso) G.v = Math.max(-22, Math.min(22, tr.v * .9)); G.trascinato = tr && tr.mosso; tr = null; });
  return {
    get stato() { return G.stato; }, set stato(s) { G.stato = s; },
    nasci(durata) { G.nato = {da: performance.now(), durata: durata || 2500}; },
    get trascinato() { const x = G.trascinato; G.trascinato = false; return x; },
  };
};
