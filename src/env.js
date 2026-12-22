import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

export function loadEnv(file = resolve(root, ".env")) {
  if (!existsSync(file)) return process.env;
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
  return process.env;
}

export const paths = {
  root,
  clips: resolve(root, "clips"),
  out: resolve(root, "out"),
  frases: resolve(root, process.env.FRASES_FILE || "frases.txt"),
  state: resolve(root, "state.json"),
};
