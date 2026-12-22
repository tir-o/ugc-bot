# AGENTS.md — Bot UGC local (sin IA)

Notas para agentes que trabajen en este proyecto.

## Qué es

Bot que monta vídeos verticales (clip de `clips/` + frase de `frases.txt` con ffmpeg) y los publica solo con la API de Buffer. Sin IA y sin servicios de pago. 5 vídeos al día.

- Web del proyecto: https://phdscout.vercel.app
- Web del proyecto en `.env`: `WEB_URL=https://phdscout.vercel.app`
- Referencia de la idea (solo pública): https://viralmason.com — informe en `recon/INFORME.md`
- Clips: https://ghostfeed.ai/blog/free-ugc-reaction-video-library

## Estructura

- `src/env.js` — lee `.env` sin dependencias y define rutas (`clips/`, `out/`, `state.json`).
- `src/render.js` — ffmpeg: escala y recorta a 1080x1920, quema el texto con el filtro `ass` (el ffmpeg del sistema no tiene `drawtext`).
- `src/buffer.js` — GraphQL de Buffer: subida tus, `createVideoPost`, `getPosts` con métricas, metadatos por red (Instagram Reel, TikTok, YouTube Short).
- `src/learn.js` — aprendizaje sin IA: notas por frase, clip, hora y canal.
- `src/run.js` — bucle diario, cola, huecos, limpieza y comandos `--make`, `--once`, `--publish`, `--status`, `--learn`, `--clean`. Los vídeos se suben a Buffer programados (`dueAt`), así Buffer publica con el PC apagado.
- `src/setup-clips.js` — descomprime `clips/ghostfeed.zip`.
- `frases.txt` — una frase por línea, en inglés y pensadas para PhDScout; `#` es comentario.
- `install-autostart.sh` — arranque automático con systemd de usuario o cron.

## Reglas

- No añadir IA. Las frases y los clips salen de archivos locales. El aprendizaje son cuentas, no modelos.
- No publicar nada público sin permiso del usuario (usar `PUBLISH=false`).
- Los huecos se apuntan en `state.slots[día]`; no se puede usar el mismo hueco dos veces.
- No escribir claves reales en git ni en el chat. Las claves van solo en `.env`.
- Cambiar el código antes de crear archivos nuevos.
- Probar con `npm run make` (monta sin subir) antes de `npm run once`.
- El bot debe seguir solo si falla algo: nada de `process.exit` por errores de red o de un canal.
