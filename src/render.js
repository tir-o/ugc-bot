import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readdirSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { paths } from "./env.js";

const run = promisify(execFile);

export function listClips(dir = paths.clips) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if ([".mp4", ".mov", ".m4v", ".webm"].includes(extname(e.name).toLowerCase())) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

async function info(file) {
  const { stdout } = await run("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_format", "-show_streams", file,
  ]);
  const j = JSON.parse(stdout);
  return {
    duration: Number(j.format?.duration || 0),
    hasAudio: j.streams.some((s) => s.codec_type === "audio"),
  };
}

function wrap(text, max = 24) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (!line) line = w;
    else if ((line + " " + w).length <= max) line += " " + w;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

function clean(text) {
  return text.replace(/[{}\\]/g, " ").trim();
}

function assTime(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(2).padStart(5, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
}

function assFile({ text, web, seconds, file }) {
  const hook = wrap(text).map(clean).join("\\N");
  const webLine = web ? "web: " + web.replace(/^https?:\/\//, "").replace(/\/+$/, "") : "";

  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,Inter Display,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,7,0,8,70,70,190,1
Style: Web,Inter Display,56,&H00FFFFFF,&H00FFFFFF,&H00000000,&H99000000,0,0,0,0,100,100,1,0,3,26,0,2,50,50,240,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${assTime(seconds)},Hook,,0,0,0,,${hook}
`;
  const webStart = Math.max(0, seconds - 3);
  const webEvent = webLine
    ? `Dialogue: 0,${assTime(webStart)},${assTime(seconds)},Web,,0,0,0,,${clean(webLine)}\n`
    : "";

  writeFileSync(file, head + webEvent, "utf8");
}

export async function render({ clip, text, outFile, seconds = 12, web = "" }) {
  const meta = await info(clip);
  const dir = mkdtempSync(join(tmpdir(), "ugc-"));
  const subs = join(dir, "hook.ass");
  assFile({ text, web, seconds, file: subs });

  const size = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920";
  const args = ["-y", "-v", "error", "-stream_loop", "-1", "-i", clip];
  if (!meta.hasAudio) {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
    args.push("-map", "0:v:0", "-map", "1:a:0");
  }
  args.push(
    "-t", String(seconds),
    "-vf", `${size},ass=${subs}`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", "30",
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
    outFile
  );

  try {
    await run("ffmpeg", args, { maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    throw new Error("ffmpeg: " + (err.stderr?.toString().trim() || err.message));
  }
  if (!existsSync(outFile)) throw new Error("ffmpeg no creó el vídeo");
  return outFile;
}
