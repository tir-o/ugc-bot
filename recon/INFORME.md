# Informe: viralmason.com (reconocimiento público)

Fecha: 21 de diciembre de 2026. Todo se obtuvo sin cuenta y sin tocar zonas privadas.

## 1. Qué es

SaaS de "UGC". Promete tres cosas:

1. Leer tu web y sacar un brief de marca.
2. Generar vídeos cortos verticales en lotes.
3. Publicarlos solos en Instagram Reels (y en la página de precios también TikTok y YouTube Shorts).
4. Aprender de las métricas de cada lote.

Precio: 20 $/mes. Los 4 primeros vídeos son gratis, sin tarjeta.

## 2. Mapa público

- `/` página de venta (marketing).
- `/pricing` precio y preguntas.
- `/login`, `/signup` acceso.
- `/analyze?url=...` analizador de webs. Es público.
- `/dashboard`, `/onboarding`, `/welcome` piden login. Responden 200 pero pintan la pantalla de login.
- `/start` devuelve la portada.
- `robots.txt` bloquea `/dashboard /welcome /start /login /signup /onboarding /analyze /api`.
- `sitemap.xml` solo tiene `/` y `/pricing`.
- DNS: 216.239.32/34/36/38.21 (Firebase Hosting). `www` va a `ghs.googlehosted.com`.

## 3. Stack observado

- Next.js con Turbopack (`x-powered-by: Next.js`), App Router y Server Actions.
- Servidor: Google Frontend / Cloud Run (`x-cloud-trace-context` en las respuestas de API).
- Login: Firebase Auth (cliente web, `signInWithIdp`, `signInWithPassword`, `signInWithEmailLink`, reCAPTCHA). Hay una clave web pública de Firebase dentro del JS.
- Sesión propia: `POST /api/auth/session` recibe un `token` y devuelve cookie. Sin token: `400 {"error":"Missing token."}`. `GET` da 405.
- Analítica: píxel de Facebook `id=1137271172002876` (eventos `PageView` y `CompleteRegistration`).
- Los vídeos de ejemplo se sirven desde `/videos/*.mp4` (720x1280, H.264 + AAC, etiqueta `Lavc62.11.100 libx264`, es decir, montados con ffmpeg).

## 4. Motor de análisis (público y verificable)

`POST /api/analyze` con `{"url":"..."}`. Responde NDJSON en streaming. Eventos:

```
{"type":"reached","domain","siteName","logoUrl"}   sitio localizado, favicon
{"type":"read","words":2001,"pages":1,"rendered":false}  texto leído
{"type":"writing"}                                 empieza el modelo
{"type":"draft","brief":{...}}                     borrador parcial, crece palabra a palabra
{"type":"done","result":{domain,siteName,sourceUrl,brief}}
{"type":"error","error":"..."}                     fallo
```

Campos del brief: `overview`, `keyFeatures[]`, `valuePropositions[]`, `howItWorks[]`, `targetAudience`, `brandTone{descriptors[],summary}`.

Tiempos medidos con profscout.com: 4,5 s. Lectura: 2001 palabras, 1 página, sin renderizar JS. El logo sale del favicon o de `google.com/s2/favicons`.

Validación y errores vistos:

- URL inválida (`nope`, `ftp://`, JSON roto) → `400 {"error":"Enter a valid website URL, like yourwebsite.com"}`.
- Web con poco texto (example.com) → `{"type":"error","error":"That site didn't give us enough ..."}`.
- `http://localhost:3000` también dio 400: hay filtro de destinos.
- Sin login funciona. Es el gancho de la portada.

La pantalla de progreso muestra tres pasos: "Checking your site", "Reading your product", "Writing your brief".

## 5. Generación y publicación (solo parcial)

- `POST /api/generate` (con `url` y `timeZone`) sin sesión → `401 {"error":"Sign in to generate videos."}`.
- Con sesión, la misma página `/analyze` llama a `/api/generate` después del análisis y enseña otro estado.
- Hay una Server Action `adoptAnalyzedSite`. Probablemente guarda el análisis en la cuenta.
- `/api/auth/*`, `/api/checkout`, `/api/publish`, `/api/posts`, `/api/cron`, `/api/webhook/*` dan 404. Los nombres reales no son públicos.

El código que genera vídeos y publica no llega al navegador. Solo se ve el cliente. No se puede sacar de fuera sin una cuenta y sin acceso al servidor.

Lo que sí se puede decir de los vídeos de muestra:

- Misma actriz en clips distintos, cámara en mano, texto grande tipo TikTok encima, y un clip de grabación de pantalla del producto. Es montaje por plantilla: clip de persona + subtítulos + voz + pantalla del producto.
- 720x1280, 6 a 13 s, H.264 con libx264. Encaja con un montaje propio con ffmpeg y voz TTS.
- Para publicar solo en Reels de forma automática, el camino normal es la API de Instagram (cuenta profesional + token de Meta). No se puede comprobar desde fuera, y el sitio también promete TikTok y YouTube Shorts, que necesitan sus propias APIs.

## 6. Detalles del JavaScript (revisión de recon/js)

Chunks con código propio de la app: `2wl13cbj52sss.js` (analizador), `39f6_fn61_rle.js` (portada), `041f6p-qnh19e.js` (formulario de acceso), `0wmyia6vixeti.js` (Firebase). Los demás son React, Next y polyfills.

### Acceso

`AuthForm` hace esto:

1. Google: `signInWithPopup`.
2. Email: `signInWithEmailAndPassword` o `createUserWithEmailAndPassword`.
3. Recuperar clave: `sendPasswordResetEmail`. Mensaje: "If an account exists for X, ...".
4. Pide `user.getIdToken()`.
5. `POST /api/auth/session` con `{idToken, websiteUrl}`.
6. La respuesta trae `{onboarded}`.
7. Si el usuario es nuevo, lanza el evento Meta `CompleteRegistration`.
8. Redirige a `/analyze?url=...&next=dashboard` si hay web y no está onboarded. Si no, a `/dashboard`.

Errores mapeados uno a uno: `auth/email-already-in-use`, `auth/invalid-credential`, `auth/user-not-found`, `auth/wrong-password`, `auth/weak-password`, `auth/too-many-requests`, `auth/network-request-failed`, `auth/operation-not-allowed`, `auth/account-exists-with-different-credential`, `auth/popup-blocked`.

### Portada

- El campo de web valida con `validateWebsiteUrl` y manda a `/start?url=...`.
- Con `?deleted=1` enseña "Your account has been deleted. Thanks for trying Viral Mason." Hay borrado de cuenta.

### Analizador

- Con sesión, tras el análisis llama a `/api/generate` y luego a la Server Action `adoptAnalyzedSite`.
- La pantalla de resultado tiene botón para continuar al panel (`?next=dashboard`).

### Panel

El código del panel (`/dashboard`) no se descarga sin sesión. El servidor redirige al login antes de enviar esos chunks.

Sí se pudo bajar el chunk de `/onboarding`: `43sx9-cy_sxz1.js`. Contiene el formulario `WebsiteForm`:

- Campo `websiteUrl` y botón "Continue" ("Saving…" mientras guarda).
- Llama a la Server Action `saveWebsite`, id `608af2c037154c14d434aa8be968a663ca006781da`.
- Valida la URL así: quita espacios, añade `https://` si falta, exige un punto en el dominio. Ejemplo: `yourwebsite.com`.

De una sesión real del usuario se vio que `/analyze` lanza `POST /api/generate` y que el cliente prefetcha `/dashboard` (`?_rsc=...`). Los archivos `elephant.js` y `nj.css` de esa lista no son del sitio: dan 404. Son de una extensión del navegador.

### La puerta de pago (`/subscribe`)

Con cuenta gratis, `/dashboard` responde 307 y manda a `/subscribe`. Esa página no abre sin login. Su código sí es público: `0cha2pj31rxpn.js`.

- `SubscribeCard({configured})`: 20 $ al mes. Si `configured` es falso, el botón queda apagado y sale "Payments aren't set up yet.". Si es verdadero: "Cancel anytime. Have a code? Enter it on the next screen." (hay códigos de descuento).
- Compra: acción de servidor `startCheckout`, id `608d5cbf78771498ff777775f580e4eda40f73d5d8`. Dispara el evento Meta `InitiateCheckout` (20 USD).
- Textos: "One flat price for everything. Your first four videos are already made."
- Lista de lo que promete: vídeos por lotes desde tu web, publicación automática en Instagram Reels, TikTok y YouTube Shorts, prueba A/B de ganchos en cada lote, analítica con bucle de aprendizaje, y revisar cada vídeo antes de publicar o ir sin manos.
- Salir: `DELETE /api/auth/session` y `signOut` de Firebase.
- Borrar cuenta: acción `deleteAccount`, id `6093422367454acdb88c5e585fe1a42cc1ca0702b0`. Hay que escribir tu correo. Avisa de los posts que quedan en el calendario y dice "There is no undo.".

Sin sesión no se puede ver el panel. Con cuenta gratis tampoco: el panel está detrás del pago.

Rutas bajo `/dashboard`: con sesión se vio `/dashboard` y `/dashboard/schedule`. Las dos cargan el mismo trozo de `/subscribe`, así que las dos mandan al pago. Desde fuera, cualquier `/dashboard/...` responde 307 a `/login`; no se puede saber cuáles existen sin cuenta.

Todo lo que enseña el panel va detrás de 20 $/mes. Lo único gratis es: analizar tu web y 4 vídeos. No se puede sacar más código del panel sin pagar.

## 7. Archivos guardados

- `recon/html/` páginas guardadas.
- `recon/js/` todos los chunks públicos de JavaScript.
- `recon/api/analyze.ndjson` respuesta completa de `/api/analyze`.
- `recon/frames/` fotogramas de los vídeos de ejemplo.

## 8. Límites

- No hay cuenta ni credenciales. Las zonas privadas no se tocaron.
- El servicio de navegador remoto falló al intentar abrir la pantalla de login (`Session not found`).
- No pido contraseñas por el chat.
- El "bot" real (guion, voz, montaje, calendario, publicación, métricas) no se puede extraer: vive en el servidor.
