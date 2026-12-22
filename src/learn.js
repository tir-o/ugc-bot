// Aprendizaje del bot. Sin IA y sin pagar nada.
// Dos fuentes:
//   1. Resultados técnicos: si un montaje o una subida falló.
//   2. Resultados reales: vistas y retención que da Buffer para cada post.
// Todo son números en state.json. Cuanto mejor la nota, antes vuelve a salir.

const MAX_FAILS = 2; // fallos seguidos para dejar de usar algo
const LR = 0.3; // velocidad de aprendizaje de las métricas reales
const EPS = 0.1; // 1 de cada 10 elige al azar, para no quedarse atascado

function box(state) {
  if (!state.learn || typeof state.learn !== "object") state.learn = {};
  for (const kind of ["phrase", "clip", "channel", "slot"]) {
    if (!state.learn[kind] || typeof state.learn[kind] !== "object") state.learn[kind] = {};
  }
  return state.learn;
}

function cell(state, kind, key) {
  const b = box(state)[kind];
  if (!b[key]) b[key] = { uses: 0, ok: 0, fail: 0, n: 0, perf: 0 };
  return b[key];
}

// Apunta un resultado técnico. Un acierto borra los fallos viejos.
export function record(state, kind, key, ok) {
  if (!key) return;
  const c = cell(state, kind, key);
  c.uses += 1;
  if (ok) {
    c.ok += 1;
    c.fail = 0;
  } else {
    c.fail += 1;
  }
}

// Apunta una métrica real (0 a 1). Media móvil.
export function reward(state, kind, key, value) {
  if (!key) return;
  const c = cell(state, kind, key);
  c.n += 1;
  c.perf = c.n === 1 ? value : c.perf + LR * (value - c.perf);
}

// ¿Falla siempre? Entonces no se usa más.
export function isBad(state, kind, key, limit = MAX_FAILS) {
  const b = box(state)[kind][key];
  return !!b && b.fail >= limit;
}

// Nota de 0 a 1. 40% técnico, 60% lo que dicen las vistas.
export function score(state, kind, key) {
  const c = box(state)[kind][key];
  if (!c) return 0.5;
  const tech = (c.ok + 1) / (c.uses + 2);
  const perf = c.n ? c.perf : 0.5;
  return 0.4 * tech + 0.6 * perf;
}

export function hasData(state, kind, key) {
  const c = box(state)[kind][key];
  return !!c && c.n > 0;
}

// Elige uno de la lista. Salta los malos y los últimos usados.
// A veces explora al azar para aprender cosas nuevas.
export function choose(state, kind, list, { avoid = 0, recent = [] } = {}) {
  if (!list.length) return null;
  const good = list.filter((x) => !isBad(state, kind, x));
  const base = good.length ? good : list.slice();
  const skip = new Set(avoid > 0 ? recent.slice(-avoid) : []);
  let pool = base.filter((x) => !skip.has(x));
  if (!pool.length) pool = base;
  if (pool.length === 1) return pool[0];

  if (Math.random() < EPS) return pool[Math.floor(Math.random() * pool.length)];

  const weights = pool.map((x) => 0.1 + score(state, kind, x) ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// Tabla ordenada, para --status y --learn.
export function table(state, kind, limit = 3) {
  const b = box(state)[kind];
  const rows = Object.entries(b)
    .map(([key, v]) => ({ key, uses: v.uses, ok: v.ok, fail: v.fail, n: v.n, perf: v.perf, s: score(state, kind, key) }))
    .filter((r) => r.uses > 0 || r.n > 0)
    .sort((a, b2) => b2.s - a.s);
  return { best: rows.slice(0, limit), worst: rows.slice(-limit).reverse(), all: rows };
}
