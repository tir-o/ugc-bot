import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, renameSync, readdirSync, statSync } from "node:fs";
import { join, basename, relative, resolve, isAbsolute } from "node:path";
import { loadEnv, paths } from "./env.js";
import { listClips, render } from "./render.js";
import { getAccount, getChannels, getPosts, uploadVideo, createVideoPost } from "./buffer.js";
import { choose, record, reward, isBad, table } from "./learn.js";

loadEnv();

const cfg = {
  perDay: Number(process.env.VIDEOS_PER_DAY || 4),
  makeAt: (process.env.MAKE_AT || "09:00").trim(),
  slots: (process.env.SLOTS || "12:00,15:00,18:00,21:00").split(",").map((s) => s.trim()).filter(Boolean),
  seconds: Number(process.env.SECONDS || 12),
  services: (process.env.CHANNEL_SERVICE || "instagram").split(",").map((s) => s.trim()).filter(Boolean),
  publish: String(process.env.PUBLISH || "true") !== "false",
  suffix: process.env.TEXT_SUFFIX || "",
  org: process.env.ORGANIZATION_ID || "",
  web: (process.env.WEB_URL || "").trim(),
  captionWeb: String(process.env.CAPTION_WEB || "true") !== "false",
  learn: String(process.env.LEARN || "true") !== "false",
  learnAfterH: Number(process.env.LEARN_AFTER_H || 3),
  catchup: Number(process.env.CATCHUP_MIN || 45),
  minLeadMin: Number(process.env.MIN_LEAD_MIN || 10),
  maxTries: Number(process.env.MAX_TRIES || 3),
  keepDays: Number(process.env.KEEP_DAYS || 2),
};

const args = new Set(process.argv.slice(2));
const ONCE = args.has("--once");
const MAKE_ONLY = args.has("--make");
const PUBLISH_ONE = args.has("--publish");
const STATUS = args.has("--status");
const STATS = args.has("--stats");
const LEARN_ONLY = args.has("--learn");
const CLEAN_ONLY = args.has("--clean");

// ---------- rutas portables ----------

// En state.json se guardan rutas relativas (clips/x.mp4, out/y.mp4)
// para que el bot funcione igual en este PC y en GitHub Actions.
function relPath(p) {
  return isAbsolute(p) ? relative(paths.root, p) : p;
}

function absPath(p) {
  return isAbsolute(p) ? p : resolve(paths.root, p);
}

function oldPath(p) {
  if (typeof p !== "string") return p;
  const s = p.replace(/\\/g, "/");
  const i = s.lastIndexOf("/clips/");
  if (i >= 0) return "clips/" + s.slice(i + 7);
  const j = s.lastIndexOf("/out/");
  if (j >= 0) return "out/" + s.slice(j + 5);
  return p;
}

// Pasa las rutas absolutas viejas (/home/tirso/...) a relativas.
function migratePaths(state) {
  state.usedClips = state.usedClips.map(oldPath);
  for (const h of state.history) if (h.clip) h.clip = oldPath(h.clip);
  for (const p of state.posts) {
    if (p.clip) p.clip = oldPath(p.clip);
    if (p.file) p.file = oldPath(p.file);
  }
  for (const q of state.queue) if (q.clip) q.clip = oldPath(q.clip);
  const clips = state.learn?.clip;
  if (clips && typeof clips === "object") {
    const fixed = {};
    for (const [k, v] of Object.entries(clips)) {
      const nk = oldPath(k);
      if (!fixed[nk] || (v.uses || 0) > (fixed[nk].uses || 0)) fixed[nk] = v;
    }
    state.learn.clip = fixed;
  }
  return state;
}

// ---------- estado ----------

function emptyState() {
  return {
    usedPhrases: [],
    usedClips: [],
    day: "",
    made: 0,
    queue: [],
    posts: [],
    history: [],
    learn: {},
    slots: {},
    learnedAt: "",
  };
}

function loadState() {
  if (!existsSync(paths.state)) return emptyState();
  let s;
  try {
    s = JSON.parse(readFileSync(paths.state, "utf8"));
  } catch {
    console.error("[estado] state.json roto. Empiezo de cero.");
    return emptyState();
  }
  const base = emptyState();
  for (const k of Object.keys(base)) if (s[k] === undefined) s[k] = base[k];
  if (!Array.isArray(s.queue)) s.queue = [];
  if (!Array.isArray(s.posts)) s.posts = [];
  if (!Array.isArray(s.history)) s.history = [];
  if (!Array.isArray(s.usedClips)) s.usedClips = [];
  if (!s.slots || typeof s.slots !== "object") s.slots = {};
  return migratePaths(s);
}

function saveState(s) {
  const tmp = paths.state + ".tmp";
  writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  renameSync(tmp, paths.state);
}

function prune(state) {
  state.posts = state.posts.slice(-300);
  state.history = state.history.slice(-200);
}

// ---------- cerrojo: solo un bot a la vez ----------

const lockFile = join(paths.root, "bot.lock");

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function takeLock() {
  if (existsSync(lockFile)) {
    const pid = Number(readFileSync(lockFile, "utf8").trim());
    if (pid && pid !== process.pid && pidAlive(pid)) {
      console.error(`[cerrojo] Ya hay un bot corriendo (pid ${pid}). Salgo.`);
      process.exit(0);
    }
  }
  writeFileSync(lockFile, String(process.pid));
}

function dropLock() {
  try {
    if (existsSync(lockFile) && Number(readFileSync(lockFile, "utf8").trim()) === process.pid) {
      unlinkSync(lockFile);
    }
  } catch {
    /* nada */
  }
}

// ---------- tiempo ----------

function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function today() {
  return dayKey(new Date());
}

function tomorrow() {
  return dayKey(new Date(Date.now() + 86400000));
}

function hhmmNow() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function toMin(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function nowMin() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

// Fecha real (ISO con zona) de un hueco, por ejemplo {day:"2026-12-22", hhmm:"11:00"}.
function dueAtOf({ day, hhmm }) {
  const [h, m] = String(hhmm).split(":").map(Number);
  const [y, mo, da] = String(day).split("-").map(Number);
  return new Date(y, mo - 1, da, h, m, 0, 0).toISOString();
}

function hhmmLocal(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${dayKey(d)}`;
}

// Primer hueco libre: resto de hoy y luego mañana.
// Los huecos usados se apuntan en state.slots[día].
function nextFreeSlot(state) {
  for (const day of [today(), tomorrow()]) {
    const taken = state.slots[day] || [];
    for (const hhmm of cfg.slots.slice().sort()) {
      if (taken.includes(hhmm)) continue;
      if (Date.parse(dueAtOf({ day, hhmm })) - Date.now() < cfg.minLeadMin * 60000) continue;
      return { day, hhmm };
    }
  }
  return null;
}

// ---------- frases y clips ----------

function phrases() {
  const raw = existsSync(paths.frases) ? readFileSync(paths.frases, "utf8") : "";
  const list = raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  return [...new Set(list)];
}

function nextPhrase(state) {
  const all = phrases();
  if (!all.length) throw new Error(`No hay frases. Escribe una por línea en ${paths.frases}`);
  let pool = all.filter((p) => !state.usedPhrases.includes(p));
  if (!pool.length) {
    state.usedPhrases = [];
    pool = all;
  }
  const recent = state.history.map((h) => h.text);
  const pick = choose(state, "phrase", pool, { avoid: Math.min(10, all.length - 1), recent });
  state.usedPhrases.push(pick);
  return pick;
}

function nextClip(state) {
  const all = listClips().map(relPath);
  if (!all.length) throw new Error("No hay clips. Ejecuta `npm run clips` para descomprimir el ZIP.");
  let pool = all.filter((c) => !state.usedClips.includes(c));
  if (!pool.length) {
    state.usedClips = [];
    pool = all;
  }
  const recent = state.history.map((h) => h.clip);
  const pick = choose(state, "clip", pool, { avoid: Math.min(8, all.length - 1), recent });
  state.usedClips.push(pick);
  return pick;
}

// ---------- Buffer ----------

async function setup() {
  const account = await getAccount();
  const org = cfg.org || account.organizations[0].id;
  const channels = await getChannels(org);
  const chosen = cfg.services.map((s) => channels.find((c) => c.service === s)).filter(Boolean);
  if (!chosen.length) {
    throw new Error(
      "No hay canales de " + cfg.services.join("/") + ". Canales: " +
      channels.map((c) => `${c.service}:${c.name}`).join(", ")
    );
  }
  return { org, channels, chosen };
}

function captionOf(item) {
  const parts = [item.text];
  if (cfg.captionWeb && cfg.web) parts.push(cfg.web);
  if (cfg.suffix) parts.push(cfg.suffix);
  return parts.join("\n\n");
}

// ---------- montar ----------

async function makeOne(state) {
  const text = nextPhrase(state);
  if (!existsSync(paths.out)) mkdirSync(paths.out, { recursive: true });
  let lastErr = null;

  for (let i = 0; i < 3; i++) {
    const clip = nextClip(state);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = join(paths.out, `video-${stamp}-${i}.mp4`);
    console.log(`[montar] «${text}» con ${basename(clip)}`);
    try {
      await render({ clip: absPath(clip), text, outFile: file, seconds: cfg.seconds, web: cfg.web });
      record(state, "clip", clip, true);
      const item = { text, clip, file: relPath(file), madeAt: new Date().toISOString(), attempts: 0 };
      state.queue.push(item);
      state.history.push({ at: item.madeAt, text, clip });
      prune(state);
      saveState(state);
      console.log(`[montar] Listo: ${file} (en cola)`);
      return item;
    } catch (err) {
      lastErr = err;
      record(state, "clip", clip, false);
      console.error(`[montar] Falló ${basename(clip)}: ${err.message}`);
      try {
        if (existsSync(file)) unlinkSync(file);
      } catch {
        /* nada */
      }
      saveState(state);
    }
  }
  throw new Error("No pude montar el vídeo: " + (lastErr?.message || "sin clip bueno"));
}

async function makeBatch(state, n) {
  const done = [];
  for (let i = 0; i < n; i++) {
    try {
      const item = await makeOne(state);
      state.made += 1;
      done.push(item);
      saveState(state);
      if (i < n - 1) {
        // Un momento entre vídeos para no tumbar la máquina.
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (err) {
      console.error("[montar] Error:", err.message);
      break;
    }
  }
  return done;
}

// ---------- publicar ----------

async function publishNext({ org, chosen, state, slot, slotDate }) {
  if (!state.queue.length) {
    console.log("[subir] No hay vídeos en la cola.");
    return [];
  }
  if (!cfg.publish) {
    console.log("[subir] PUBLISH=false: no subo nada.");
    return [];
  }

  const item = state.queue[0];
  if (!existsSync(absPath(item.file))) {
    console.error(`[subir] Falta el archivo ${item.file}. Lo quito de la cola.`);
    state.queue.shift();
    saveState(state);
    return [];
  }

  const dueAt = slotDate && slot ? dueAtOf({ day: slotDate, hhmm: slot }) : null;
  item.attempts = (item.attempts || 0) + 1;
  console.log(
    `[subir] «${item.text}» (intento ${item.attempts})` +
      (dueAt ? ` → Buffer a las ${hhmmLocal(dueAt)}` : " → ahora")
  );

  let assetId;
  try {
    assetId = await uploadVideo(absPath(item.file), org);
  } catch (err) {
    console.error("[subir] No pude subir el archivo:", err.message);
    if (item.attempts >= cfg.maxTries) {
      state.queue.shift();
      state.posts.push({ ...item, results: [], ok: false, reward: null });
      saveState(state);
      console.error(`[subir] Falló ${item.attempts} veces. Lo quito de la cola.`);
    }
    return [];
  }

  const results = [];
  for (const channel of chosen) {
    if (isBad(state, "channel", channel.id, 3)) {
      console.log(`[subir] Salto ${channel.service}: falló varias veces.`);
      continue;
    }
    try {
      const post = await createVideoPost({
        channelId: channel.id,
        service: channel.service,
        text: captionOf(item),
        assetId,
        dueAt,
      });
      record(state, "channel", channel.id, true);
      results.push({ id: post?.id, service: channel.service });
      console.log(`[subir] OK ${channel.service} (${channel.name}): ${post?.id || "ok"}`);
    } catch (err) {
      record(state, "channel", channel.id, false);
      console.error(`[subir] Fallo en ${channel.service}: ${err.message}`);
    }
  }

  if (results.length) {
    state.queue.shift();
    state.posts.push({
      ...item,
      slot: slot || hhmmNow(),
      slotDate: slotDate || today(),
      dueAt,
      publishedAt: new Date().toISOString(),
      results,
      ok: true,
      reward: null,
    });
    if (slot && slotDate) {
      const list = state.slots[slotDate] || [];
      if (!list.includes(slot)) state.slots[slotDate] = [...list, slot];
    }
    record(state, "phrase", item.text, true);
    prune(state);
    saveState(state);
    return results;
  }

  if (item.attempts >= cfg.maxTries) {
    state.queue.shift();
    state.posts.push({ ...item, results: [], ok: false, reward: null });
    console.error(`[subir] Falló ${item.attempts} veces. Lo quito de la cola.`);
  } else {
    console.log("[subir] Lo dejo en la cola para el siguiente hueco.");
  }
  saveState(state);
  return [];
}

// ---------- aprender de las métricas reales ----------

// Nota de 0 a 1 con lo que da Buffer: vistas, retención y engagement.
function rewardOf(metrics, seconds) {
  const val = (t) => metrics.find((m) => m.type === t)?.value || 0;
  const views = Math.max(val("views"), val("reach"));
  const watch = val("averageTimeWatched");
  const eng = val("engagementRate");
  const v = Math.min(1, Math.log10(1 + views) / 3);
  const w = seconds > 0 ? Math.min(1, watch / seconds) : 0;
  const e = Math.min(1, eng / 10);
  return 0.45 * v + 0.35 * w + 0.2 * e;
}

// Mira los posts ya publicados y apunta su nota. Cada post se mide una vez.
async function learnFromMetrics(state, org) {
  if (!cfg.learn) return 0;
  const posts = await getPosts(org);
  const byId = new Map(posts.map((p) => [p.id, p]));
  const minAge = cfg.learnAfterH * 3600 * 1000;
  const now = Date.now();
  let n = 0;

  for (const rec of state.posts) {
    if (rec.reward !== null && rec.reward !== undefined) continue;
    if (!rec.results?.length) continue;

    const ages = rec.results
      .map((r) => byId.get(r.id)?.sentAt)
      .filter(Boolean)
      .map((s) => now - Date.parse(s));
    if (!ages.length || Math.min(...ages) < minAge) continue;

    let best = 0;
    for (const r of rec.results) {
      const p = byId.get(r.id);
      if (p) best = Math.max(best, rewardOf(p.metrics || [], cfg.seconds));
    }
    rec.reward = Number(best.toFixed(3));
    reward(state, "phrase", rec.text, rec.reward);
    if (rec.clip) reward(state, "clip", rec.clip, rec.reward);
    if (rec.slot) reward(state, "slot", rec.slot, rec.reward);
    n += 1;
  }

  state.learnedAt = new Date().toISOString();
  saveState(state);
  return n;
}

// ---------- informe ----------

function short(key) {
  const s = String(key);
  if (s.includes("/")) return basename(s);
  return s.length > 48 ? "…" + s.slice(-46) : s;
}

function fmtDate(iso) {
  if (!iso) return "?";
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function metric(p, type) {
  return (p.metrics || []).find((m) => m.type === type)?.value ?? 0;
}

// ---------- visualizaciones y métricas de Buffer ----------

const METRIC_NAMES = [
  ["views", "vistas"],
  ["reach", "alcance"],
  ["impressions", "impresiones"],
  ["averageTimeWatched", "retención"],
  ["totalTimeWatched", "tiempo visto"],
  ["engagementRate", "interacción"],
  ["reactions", "reacciones"],
  ["likes", "me gusta"],
  ["comments", "comentarios"],
  ["shares", "compartidos"],
  ["saves", "guardados"],
  ["clicks", "clics"],
  ["follows", "seguidores"],
  ["newFollowers", "seguidores"],
];

function fmtMetric(type, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (type === "averageTimeWatched") return `${n.toFixed(2)} s`;
  if (type === "engagementRate") return `${n.toFixed(2)} %`;
  if (type === "totalTimeWatched") return `${n.toFixed(2)} s`;
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

async function printStats(org) {
  const posts = await getPosts(org);
  const sent = posts.filter((p) => p.status === "sent" || p.sentAt);
  const planned = posts.filter((p) => p.status !== "sent" && !p.sentAt);
  const label = (t) => METRIC_NAMES.find(([k]) => k === t)?.[1] || t;
  const order = METRIC_NAMES.map(([k]) => k);
  const services = [...new Set([...sent, ...planned].map((p) => p.channelService || "?"))];

  console.log(`Buffer: ${sent.length} publicado(s), ${planned.length} programado(s)\n`);
  if (!posts.length) return console.log("No hay posts en Buffer.");

  for (const svc of services) {
    const list = sent
      .filter((p) => (p.channelService || "?") === svc)
      .sort((a, b) => Date.parse(a.sentAt || 0) - Date.parse(b.sentAt || 0));
    console.log(`== ${svc.toUpperCase()} (${list.length} publicado(s)) ==`);

    // Totales de todos los tipos que aparezcan en esta red.
    const totals = new Map();
    for (const p of list) for (const m of p.metrics || []) {
      totals.set(m.type, (totals.get(m.type) || 0) + Number(m.value || 0));
    }
    const types = [...totals.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));

    for (const p of list) {
      const texto = (p.text || "").split("\n")[0].slice(0, 42);
      const own = [...new Set((p.metrics || []).map((m) => m.type))].sort(
        (a, b) => order.indexOf(a) - order.indexOf(b)
      );
      const parts = own.map((t) => `${label(t)}: ${fmtMetric(t, metric(p, t))}`);
      console.log(`  ${fmtDate(p.sentAt)} «${texto}»${parts.length ? " | " + parts.join(" | ") : " | sin métricas aún"}`);
    }
    if (totals.size) {
      const avg = new Set(["averageTimeWatched", "engagementRate", "totalTimeWatched"]);
      const parts = types.map((t) => {
        const value = avg.has(t) ? totals.get(t) / list.length : totals.get(t);
        return `${label(t)}${avg.has(t) ? " media" : ""}: ${fmtMetric(t, value)}`;
      });
      console.log(`  TOTAL: ${parts.join(" | ")}`);
    }

    const next = planned
      .filter((p) => (p.channelService || "?") === svc)
      .sort((a, b) => Date.parse(a.dueAt || 0) - Date.parse(b.dueAt || 0))
      .slice(0, 8);
    if (next.length) {
      console.log("  Programados:");
      for (const p of next) console.log(`    ${fmtDate(p.dueAt)} «${(p.text || "").split("\n")[0].slice(0, 42)}»`);
    }
    console.log("");
  }
}

async function printStatus(state, org) {
  console.log(`Día ${state.day || "-"} | montados ${state.made}/${cfg.perDay} | en cola ${state.queue.length}`);
  const hoy = state.slots[today()] || [];
  const man = state.slots[tomorrow()] || [];
  console.log(`Huecos de hoy (${cfg.slots.join(", ")}): ${hoy.length ? hoy.join(", ") : "ninguno"}`);
  if (man.length) console.log(`Huecos de mañana puestos en Buffer: ${man.join(", ")}`);

  for (const q of state.queue) console.log(`  en cola: «${q.text}» ${basename(q.file)}`);

  // Datos reales de Buffer.
  if (org) {
    try {
      const posts = await getPosts(org);
      const t = today();
      const hoyPosts = posts.filter((p) => p.sentAt && dayKey(new Date(p.sentAt)) === t);
      const prox = posts
        .filter((p) => p.status !== "sent" && p.dueAt)
        .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
        .slice(0, 6);

      const sum = (type) => hoyPosts.reduce((a, p) => a + Number(metric(p, type) || 0), 0);
      const vistas = Math.max(sum("views"), sum("reach"));
      const reten = hoyPosts.map((p) => Number(metric(p, "averageTimeWatched"))).filter(Boolean);
      const retenMedia = reten.length ? reten.reduce((a, b) => a + b, 0) / reten.length : 0;

      console.log(`\nHOY: ${hoyPosts.length} vídeo(s) publicado(s) | ${vistas} vistas | retención media ${retenMedia.toFixed(2)} s`);
      for (const p of hoyPosts.sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))) {
        const texto = (p.text || "").split("\n")[0].slice(0, 40);
        console.log(
          `  ${fmtDate(p.sentAt)} ${p.channelService || ""} «${texto}» → ${metric(p, "views")} vistas, ` +
            `${metric(p, "reach")} alcance, ${Number(metric(p, "averageTimeWatched")).toFixed(2)} s, ` +
            `interacción ${Number(metric(p, "engagementRate")).toFixed(2)} %`
        );
      }
      if (prox.length) {
        console.log("Programados en Buffer:");
        for (const p of prox) console.log(`  ${fmtDate(p.dueAt)} ${p.channelService || ""} «${(p.text || "").split("\n")[0].slice(0, 40)}»`);
      }
    } catch (err) {
      console.error("[estado] No pude leer Buffer:", err.message);
    }
  }

  for (const [kind, label] of [["phrase", "Frases"], ["clip", "Clips"], ["slot", "Horas"], ["channel", "Canales"]]) {
    const t = table(state, kind, 2);
    if (!t.all.length) continue;
    console.log(`${label}:`);
    for (const r of t.best) {
      const datos = r.n ? `${r.n} con datos` : "sin datos";
      console.log(`  mejor: ${short(r.key)} — nota ${r.s.toFixed(2)} (${r.uses} usos, ${datos})`);
    }
    if (t.worst.length && t.worst[0].key !== t.best[0].key) {
      const w = t.worst[0];
      console.log(`  peor: ${short(w.key)} — nota ${w.s.toFixed(2)}`);
    }
  }

  if (state.learnedAt) console.log(`Último repaso de métricas: ${state.learnedAt}`);
  else console.log("Aún no hay métricas aprendidas. Se aprenden 3 h después de cada post.");
}

// ---------- limpieza de vídeos viejos ----------

function cleanOld(state) {
  if (!cfg.keepDays || !existsSync(paths.out)) return 0;
  const keep = new Set(state.queue.map((q) => absPath(q.file)));
  const limit = Date.now() - cfg.keepDays * 86400000;
  let n = 0;
  for (const name of readdirSync(paths.out)) {
    const file = join(paths.out, name);
    if (keep.has(file) || !/\.(mp4|jpg|jpeg|png|ass)$/i.test(name)) continue;
    try {
      if (statSync(file).mtimeMs < limit) {
        unlinkSync(file);
        n += 1;
      }
    } catch {
      /* nada */
    }
  }
  if (n) console.log(`[limpieza] Borré ${n} archivo(s) con más de ${cfg.keepDays} días.`);
  return n;
}

// ---------- día nuevo ----------

function rollDay(state) {
  const t = today();
  if (state.day === t) return false;
  state.day = t;
  state.made = 0;
  // Borra los huecos de días pasados; deja los de hoy y mañana.
  for (const k of Object.keys(state.slots)) if (k < t) delete state.slots[k];
  saveState(state);
  return true;
}

// ---------- una pasada del bucle ----------

// Mete en Buffer los vídeos que faltan, cada uno en su hora.
// Buffer los publica solo, aunque este PC esté apagado.
async function fillSlots({ state, org, chosen }) {
  let guard = 0;
  while (guard++ < cfg.perDay * 2 + 4) {
    if (!cfg.publish) {
      console.log("[subir] PUBLISH=false: no pongo nada en Buffer.");
      return;
    }
    const slot = nextFreeSlot(state);
    if (!slot) return;

    if (!state.queue.length) {
      if (state.made >= cfg.perDay) return;
      const made = await makeBatch(state, 1);
      if (!made.length) return;
    }

    const out = await publishNext({ state, org, chosen, slot: slot.hhmm, slotDate: slot.day });
    if (!out.length) return;
  }
}

async function tick({ state, org, chosen }) {
  if (rollDay(state)) cleanOld(state);

  // Aprender de lo publicado (cada 6 h como mucho).
  if (cfg.learn) {
    const last = Date.parse(state.learnedAt || "") || 0;
    if (Date.now() - last > 6 * 3600 * 1000) {
      try {
        const n = await learnFromMetrics(state, org);
        if (n) console.log(`[aprender] ${n} post(s) nuevos con métricas.`);
      } catch (err) {
        console.error("[aprender] No pude leer las métricas:", err.message);
        state.learnedAt = new Date().toISOString();
        saveState(state);
      }
      return;
    }
  }

  // Montar lo que falte y dejarlo programado en Buffer.
  await fillSlots({ state, org, chosen });
}

// ---------- arranque ----------

async function main() {
  const state = loadState();

  if (STATS) {
    const org = cfg.org || (await getAccount()).organizations[0].id;
    await printStats(org);
    return;
  }

  if (STATUS) {
    let org = cfg.org;
    try {
      org = cfg.org || (await getAccount()).organizations[0].id;
    } catch (err) {
      console.error("[estado] Sin conexión con Buffer:", err.message);
    }
    await printStatus(state, org);
    return;
  }

  takeLock();
  process.on("exit", dropLock);
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      dropLock();
      process.exit(0);
    });
  }

  if (CLEAN_ONLY) {
    cleanOld(state);
    return;
  }

  const { org, channels, chosen } = await setup();
  console.log(`Canales: ${chosen.map((c) => `${c.service}(${c.name})`).join(", ")} | ${cfg.perDay} al día`);
  console.log(`Preparo ${cfg.perDay} vídeos y los dejo en Buffer a las ${cfg.slots.join(", ")}.`);
  console.log("Buffer publica solo, aunque este PC esté apagado.");
  console.log(`Aprender: ${cfg.learn ? `sí (métricas a las ${cfg.learnAfterH} h)` : "no"}`);
  if (cfg.slots.length !== cfg.perDay) {
    console.log(`[aviso] ${cfg.perDay} vídeos al día pero ${cfg.slots.length} horas de subida.`);
  }
  cleanOld(state);

  if (LEARN_ONLY) {
    const n = await learnFromMetrics(state, org);
    console.log(`[aprender] ${n} post(s) con métricas nuevas.`);
    await printStatus(state, org);
    return;
  }

  if (MAKE_ONLY) {
    const n = Number(process.env.ONCE_COUNT || Math.max(1, cfg.perDay - state.made));
    await makeBatch(state, n);
    return;
  }

  // Monta lo que falte y lo deja programado en Buffer (hoy y mañana).
  if (ONCE) {
    await fillSlots({ state, org, chosen });
    await printStatus(state, org);
    return;
  }

  // Sube un vídeo ya montado, ahora mismo.
  if (PUBLISH_ONE) {
    if (!state.queue.length) await makeBatch(state, 1);
    await publishNext({ state, org, chosen, slot: hhmmNow(), slotDate: today() });
    return;
  }

  console.log("Modo diario. Vigilando…");
  const ctx = { state, org, channels, chosen };
  let busy = false;

  await tick(ctx).catch((e) => console.error("Error:", e.message));

  setInterval(() => {
    if (busy) return;
    busy = true;
    tick(ctx)
      .catch((e) => console.error("Error:", e.message))
      .finally(() => {
        busy = false;
      });
  }, 20_000);
}

// El bot no debe morir por un fallo suelto.
process.on("uncaughtException", (err) => {
  console.error("Error no controlado:", err?.message || err);
});
process.on("unhandledRejection", (err) => {
  console.error("Promesa sin control:", err?.message || err);
});

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
