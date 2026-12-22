import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { paths } from "./env.js";

const zip = join(paths.clips, "ghostfeed.zip");
if (!existsSync(zip)) {
  console.error("Falta clips/ghostfeed.zip. Bájalo de https://ghostfeed.ai/blog/free-ugc-reaction-video-library");
  process.exit(1);
}
console.log("Descomprimiendo…");
execFileSync("unzip", ["-o", "-q", zip, "-d", paths.clips], { stdio: "inherit" });

const found = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(mp4|mov|webm|m4v)$/i.test(e.name)) found.push(p);
  }
};
walk(paths.clips);
console.log(`Listo: ${found.length} clips en clips/`);
