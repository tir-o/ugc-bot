#!/usr/bin/env bash
# Arranca el bot solo al encender el PC y lo reinicia si se cae.
# Uso: ./install-autostart.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  echo "No encuentro node. Instala Node o abre una terminal donde funcione 'node'."
  exit 1
fi
NODE_DIR="$(dirname "$NODE")"

if systemctl --user list-units >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/ugc-bot.service" <<EOF
[Unit]
Description=Bot UGC local (sin IA)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$DIR
ExecStart=$NODE $DIR/src/run.js
Restart=always
RestartSec=30
Environment=PATH=$NODE_DIR:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now ugc-bot.service
  loginctl enable-linger "$USER" 2>/dev/null || true
  echo "Listo con systemd. El bot arranca solo y se reinicia si se cae."
  systemctl --user --no-pager --lines=5 status ugc-bot.service || true
else
  LINE="@reboot cd '$DIR' && '$NODE' '$DIR/src/run.js' >> '$DIR/bot.log' 2>&1 &"
  (crontab -l 2>/dev/null | grep -v 'src/run.js' || true; echo "$LINE") | crontab -
  echo "Listo con cron (@reboot). Arranca el bot en el próximo encendido."
  (cd "$DIR" && nohup "$NODE" src/run.js >> bot.log 2>&1 &)
fi

echo "Ver el estado: npm run status"
