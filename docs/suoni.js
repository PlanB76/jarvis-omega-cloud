// MARK II: il suono dell'UPGRADE, il "martello di Thor" scelto da Andrea il 10/11 (dal suo pannello): una carica che
// sale e si taglia di colpo, il boato nel petto, la crepa del fulmine, il tuono che rotola con l'eco e le scariche.
// Tutto generato dal browser (Web Audio): nessun file da scaricare. Uso: martelloDiThor(audioContext) → colpo a +3 s.
"use strict";
function uscita(c, volume) {
  const comp = c.createDynamicsCompressor(), g = c.createGain();
  g.gain.value = volume; g.connect(comp); comp.connect(c.destination); return g;
}
function rumore(c, durata) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * durata), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const n = c.createBufferSource(); n.buffer = b; return n;
}
function inviluppo(c, nodo, dest, t, attacco, picco, fine) {
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(picco, t + attacco); g.gain.exponentialRampToValueAtTime(0.0001, t + fine);
  nodo.connect(g); g.connect(dest); return g;
}
// martello di Thor (la carica si taglia di colpo) e depressurizzazione della cabina, scelti da Andrea il 10/11
function carica(c, t0, out) {
  const tc = t0 + 3.0;
  { const n = rumore(c, 1.1), f = c.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 6;
    f.frequency.setValueAtTime(180, t0); f.frequency.exponentialRampToValueAtTime(1100, t0 + 1);
    n.connect(f); inviluppo(c, f, out, t0, .25, .25, 1.05); n.start(t0); n.stop(t0 + 1.1); }
  { const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(); o.type = "sawtooth";
    o.frequency.setValueAtTime(38, t0); o.frequency.exponentialRampToValueAtTime(165, tc);
    f.type = "lowpass"; f.Q.value = 3; f.frequency.setValueAtTime(140, t0); f.frequency.exponentialRampToValueAtTime(1300, tc);
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(.05, t0 + .4); g.gain.linearRampToValueAtTime(.16, tc - .01);
    g.gain.linearRampToValueAtTime(0, tc + .012);
    o.connect(f); f.connect(g); g.connect(out); o.start(t0); o.stop(tc + .05); }
  { const o = c.createOscillator(), g = c.createGain(); o.type = "sine";
    o.frequency.setValueAtTime(32, t0); o.frequency.linearRampToValueAtTime(58, tc);
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(.35, tc - .01); g.gain.linearRampToValueAtTime(0, tc + .012);
    o.connect(g); g.connect(out); o.start(t0); o.stop(tc + .05); }
  return tc;
}
function marrone(c, durata) {          // rumore "marrone": cupo, come il rombo lontano
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * durata), c.sampleRate), d = b.getChannelData(0); let u = 0;
  for (let i = 0; i < d.length; i++) { u = (u + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = u * 3.5; }
  const n = c.createBufferSource(); n.buffer = b; return n;
}
function distorsore(c, quanto) {
  const w = c.createWaveShaper(), k = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; k[i] = Math.tanh(x * quanto) / Math.tanh(quanto); }
  w.curve = k; return w;
}
function boato(c, t, out, forza, durata, distorto) {   // il colpo nel petto
  const o = c.createOscillator(); o.type = "sine"; o.frequency.setValueAtTime(62, t); o.frequency.exponentialRampToValueAtTime(24, t + durata * .8);
  let nodo = o; if (distorto) { const w = distorsore(c, 3); o.connect(w); nodo = w; }
  inviluppo(c, nodo, out, t, .003, forza, durata); o.start(t); o.stop(t + durata + .05);
}
function schiocco(c, t, out, forza) {      // la crepa del fulmine
  const n = rumore(c, .12), f = c.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 1200;
  n.connect(f); inviluppo(c, f, out, t, .001, forza, .11); n.start(t); n.stop(t + .12);
}
function rimbombo(c, t, out, forza, durata) {   // il tuono che rotola via, a ondate
  const n = marrone(c, durata + .1), f = c.createBiquadFilter(), g = c.createGain(); f.type = "lowpass"; f.Q.value = .7;
  f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(140, t + durata * .6);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(forza, t + .03);
  let v = forza, tt = t + .03;
  while (tt < t + durata - .3) { const passo = .18 + Math.random() * .25; tt += passo; v *= .72;
    g.gain.exponentialRampToValueAtTime(Math.max(v * (.6 + Math.random() * .6), .0002), tt); }
  g.gain.exponentialRampToValueAtTime(0.0001, t + durata);
  n.connect(f); f.connect(g); g.connect(out); n.start(t); n.stop(t + durata + .1);
}
function scariche(c, t, out, quante, durata) {   // crepitio elettrico
  for (let i = 0; i < quante; i++) { const tt = t + Math.pow(Math.random(), 1.6) * durata, n = rumore(c, .015), f = c.createBiquadFilter();
    f.type = "bandpass"; f.Q.value = 2; f.frequency.value = 2500 + Math.random() * 4000;
    n.connect(f); inviluppo(c, f, out, tt, .0008, .15 + Math.random() * .25, .012); n.start(tt); n.stop(tt + .015); }
}
function eco(c, out) {                     // valle: ripetizioni sempre più cupe
  const d = c.createDelay(1), fb = c.createGain(), f = c.createBiquadFilter(), ing = c.createGain();
  d.delayTime.value = .32; fb.gain.value = .38; f.type = "lowpass"; f.frequency.value = 700;
  ing.connect(out); ing.connect(d); d.connect(f); f.connect(fb); fb.connect(d); f.connect(out); return ing;
}
function sfiato(c, t, out, forza, durata, da, a) {   // aria che esce di colpo
  const n = rumore(c, durata + .05), h = c.createBiquadFilter(), f = c.createBiquadFilter(), g = c.createGain();
  h.type = "highpass"; h.frequency.value = 900;
  f.type = "bandpass"; f.Q.value = .8; f.frequency.setValueAtTime(da, t); f.frequency.exponentialRampToValueAtTime(a, t + durata);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(forza, t + .025);
  g.gain.exponentialRampToValueAtTime(forza * .55, t + durata * .35); g.gain.exponentialRampToValueAtTime(0.0001, t + durata);
  n.connect(h); h.connect(f); f.connect(g); g.connect(out); n.start(t); n.stop(t + durata + .05);
}
function sgancio(c, t, out) {             // il portello che si sblocca: clac metallico + tonfo
  const n = rumore(c, .04), f = c.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 4; f.frequency.value = 1700;
  n.connect(f); inviluppo(c, f, out, t, .001, .6, .035); n.start(t); n.stop(t + .04);
  [[180, .15, .2], [410, .08, .12]].forEach(([fr, v, d]) => { const o = c.createOscillator(); o.frequency.value = fr;
    inviluppo(c, o, out, t, .001, v, d); o.start(t); o.stop(t + d + .03); });
  const o = c.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(35, t + .2);
  inviluppo(c, o, out, t, .003, .5, .25); o.start(t); o.stop(t + .3);
}
window.martelloDiThor = function (c) {
  if (!c) return;
  const t0 = c.currentTime + .03, out = uscita(c, .8), tc = carica(c, t0, out), e = eco(c, out);
  boato(c, tc, e, 1, 1.6, true); schiocco(c, tc, e, .8); rimbombo(c, tc, e, .6, 3.2); scariche(c, tc, out, 25, .6); }
