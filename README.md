# Bot UGC local (sin IA)

Hace vídeos verticales con clips de reacción + una frase de `frases.txt`, y los sube a Buffer. Sin IA, sin servicios de pago. Solo ffmpeg, Node y la API de Buffer.

## Qué hace

1. Monta 5 vídeos con clips de `clips/` y frases de `frases.txt`. Los sube a Buffer en el momento.
2. Los deja en Buffer **programados** a las 11:00, 13:30, 16:00, 18:30 y 21:00. Buffer los publica solo, aunque el PC esté apagado.
3. Si sobra algún hueco del día, lo pone en los huecos de mañana. Así nunca se pierde un vídeo porque apagues el PC.
4. Cada 6 horas lee las métricas de Buffer (vistas, retención, engagement) y aprende qué frases, clips y horas funcionan mejor.
5. Se limpia solo: borra los vídeos de `out/` con más de 2 días.

## Puesta en marcha

```bash
npm run clips          # descomprime el ZIP (una vez)
npm run make           # monta 5 vídeos en out/ sin publicar
npm run status         # vistas de hoy, programados, cola y notas aprendidas
npm run learn          # leer métricas de Buffer ahora
npm start              # modo diario: monta lo que falta y lo programa en Buffer
```

Para que arranque solo al encender el PC y se reinicie si se cae:

```bash
./install-autostart.sh
```

Usa systemd de usuario (o cron `@reboot` si no hay systemd). Con la sesión cerrada sigue vivo.

## GitHub Actions (sin PC)

El bot entero corre en GitHub (`.github/workflows/bot.yml`): cada hora monta lo que falta, lo programa en Buffer y aprende de las métricas. Buffer publica a su hora. El PC puede estar apagado.

1. Sube el proyecto a un repo de GitHub (no subas `.env` ni `clips/`; ya están en `.gitignore`).
2. Sube los clips una vez como release del repo:

   ```bash
   gh release create clips-v1 clips/ghostfeed.zip -R TU_USUARIO/TU_REPO -t "Clips ghostfeed"
   ```

   El workflow baja ese ZIP y lo descomprime en cada ejecución.
3. En el repo, Settings → Secrets and variables → Actions:
   - Secrets: `BUFFER_API_KEY` y `ORGANIZATION_ID`. Opcional: `CLIPS_URL` si prefieres otra URL para el ZIP.
   - Variables (opcional): `CHANNEL_SERVICE`, `VIDEOS_PER_DAY`, `SLOTS`, `SECONDS`, `PUBLISH`, `TEXT_SUFFIX`, `WEB_URL`, `CAPTION_WEB`, `KEEP_DAYS`, `LEARN`, `MIN_LEAD_MIN`. Si faltan, usa los valores de arriba.
4. Prueba con Actions → Bot UGC → Run workflow.

El workflow guarda `state.json` en el repo después de cada pasada. Desactiva el arranque local si no quieres dos bots a la vez:

```bash
systemctl --user disable --now ugc-bot.service
```

## Configuración (`.env`)

| Clave | Para qué |
| --- | --- |
| `BUFFER_API_KEY` | Clave de API de Buffer |
| `ORGANIZATION_ID` | Tu organización en Buffer |
| `CHANNEL_SERVICE` | `instagram`, `tiktok`, `youtube`, o varias separadas por coma |
| `VIDEOS_PER_DAY` | Cuántos vídeos al día (5) |
| `MAKE_AT` | Ya no se usa. El bot monta en cuanto arranca |
| `SLOTS` | Horas de publicación (`11:00,13:30,16:00,18:30,21:00`) |
| `SECONDS` | Duración de cada vídeo (12) |
| `PUBLISH` | `false` = solo monta, no sube |
| `TEXT_SUFFIX` | Texto extra al final del pie, por ejemplo hashtags |
| `WEB_URL` | Web que sale abajo en los últimos 3 segundos y en el pie (`https://phdscout.vercel.app`) |
| `CAPTION_WEB` | `true` = pone la web también en el texto del post |
| `LEARN` | `true` = aprende de las métricas de Buffer |
| `LEARN_AFTER_H` | Horas que espera para medir un post (3) |
| `KEEP_DAYS` | Días que guarda los vídeos de `out/` (2) |
| `MIN_LEAD_MIN` | Minutos mínimos de antelación para usar un hueco (10) |

Canales de tu cuenta: Instagram `becascout`, TikTok `becasscout`, YouTube `Carlos O`.

## Cómo aprende (sin IA)

`src/learn.js` guarda notas de 0 a 1 en `state.json`:

- **Frase**: nota de las vistas que consigue cada frase.
- **Clip**: nota de las vistas que consigue cada clip.
- **Hora**: nota de cada hora de subida.
- **Fallo técnico**: si un clip o un canal falla 2 o 3 veces, se deja de usar.

La nota mezcla 40 % resultado técnico y 60 % métricas reales. Una nota alta hace que vuelva a salir antes. 1 de cada 10 elige al azar para seguir probando cosas nuevas. Las métricas se miran 3 horas después de publicar y se guardan una sola vez por post.

## Frases

`frases.txt`, una por línea. Las líneas con `#` se ignoran. No repite frase hasta gastar todas. Lo mismo con los clips. Las frases están en inglés y dicen claro qué hace PhDScout.

## Archivos

- `clips/` clips de reacción (108).
- `out/` vídeos montados (se borran solos a los 2 días).
- `state.json` frases y clips usados, cola, posts, huecos y notas de aprendizaje.
- `src/buffer.js` subida, publicación y métricas.
- `src/render.js` montaje con ffmpeg.
- `src/learn.js` aprendizaje.
- `src/run.js` el bucle diario y los comandos.
- `install-autostart.sh` arranque automático.

## Límites

- El vídeo no lleva voz. Lleva el audio del clip.
- La frase va arriba, fija, todo el vídeo. En los últimos 3 segundos sale abajo `web: phdscout.vercel.app`.
- Los vídeos van programados a Buffer. Si apagas el PC a mediodía, Buffer publica igual los de la tarde y la noche.
- Al encender el PC, el bot monta los vídeos que faltan y los pone en los huecos libres de hoy y de mañana.
- Solo corre un bot a la vez (cerrojo `bot.lock`).
- Si un horario o un canal falla, el vídeo se queda en la cola para el siguiente hueco. Tras 3 fallos, se descarta.
- Buffer tiene límites por canal y por plan. Si un canal rechaza un vídeo, el error sale en la consola y sigue con los demás.
- La clave de API se compartió por chat. Cámbiala en Buffer cuando termines las pruebas.
