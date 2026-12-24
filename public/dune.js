// Background worker: turns a day's readings into a picture: a dune, a city, a mountain. See dune/dune.c.
let ready;
const load = () => ready ??= fetch('/dune.wasm').then(r => { if (!r.ok) throw new Error('dune ' + r.status); return r.arrayBuffer(); }).then(b => WebAssembly.instantiate(b, {})).then(x => x.instance.exports);
// The newest request for each picture wins; older ones are dropped.
const want = new Map(); let running = false;
onmessage = e => { want.delete(e.data.at); want.set(e.data.at, e.data); if (!running) run(); };
async function run() {
  running = true;
  while (want.size) {
    const [at, j] = [...want].at(-1); want.delete(at);
    try {
      const m = await load();
      // A quick rough pass first, then the sharp one, unless something newer was asked for meanwhile.
      for (const s of j.scales) {
        if (want.has(at)) break;
        const k = Math.min(s, Math.sqrt(m.maxpx() / (j.w * j.h)) * .99, 2190 / j.w), W = Math.round(j.w * k), H = Math.round(j.h * k), P = new Float32Array(m.memory.buffer, m.params(), 512);
        P.fill(0); P.set([W, H, j.w, j.yh, j.sun, j.layers.length, ...j.shade, j.sky || 0, j.h]);
        let i = 12; for (const l of j.layers) { const a = [l.haze || 0, l.spur, l.drop || 0, l.pts.length, l.peak, ...l.pts.flat()]; if (i + a.length > 499) throw new Error('too many points'); P.set(a, i); i += a.length; }
        P[500] = j.front || 0; new Float32Array(m.memory.buffer, m.colors(), 31).set(j.pal);
        const t = performance.now(); P[509] = j.rk || 0; P[508] = j.stars || 0; if (!m[j.fn || 'render']()) throw new Error('too big');
        const px = new Uint8ClampedArray(m.memory.buffer, m.pixels(), W * H * 4).slice();
        postMessage({at, id: j.id, W, H, px, sharp: s === j.scales.at(-1), ms: performance.now() - t}, [px.buffer]);
        await new Promise(r => setTimeout(r));
      }
    } catch (err) { postMessage({at, id: j.id, error: String(err?.message ?? err)}); }
  }
  running = false;
}
