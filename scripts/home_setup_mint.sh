#!/usr/bin/env bash
# Ink on a Linux Mint laptop as the always-on family server.
# Run ON THE LAPTOP:  bash home_setup_mint.sh
# Safe to re-run — every step skips what is already installed.
# Needs sudo (pandoc .deb, tailscale, sleep-mask) and an internet connection.
set -euo pipefail

INK_DIR="$HOME/ink"          # where the app goes
INK_CONTENT="$HOME/inkwell"  # the only folder the app can see — put docs here
INK_PORT=5173

say() { echo; echo "=== $* ==="; }

# ---------------------------------------------------------------- node 20
if ! command -v node >/dev/null || [ "$(node -v | cut -c2-3)" -lt 20 ]; then
  say "Installing Node 20 (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt install -y nodejs
fi
node -v

# ---------------------------------------------------------------- pandoc 3.x
# Mint's apt pandoc is 2.x; grab the latest official 3.x .deb.
if ! pandoc -v 2>/dev/null | head -1 | grep -q ' 3\.'; then
  say "Installing pandoc 3.x"
  # the deb asset is pandoc-<ver>-1-amd64.deb (no "linux" in the name)
  DEB=$(curl -s https://api.github.com/repos/jgm/pandoc/releases/latest \
        | grep -o 'https://[^"]*amd64\.deb' | head -1)
  if [ -z "$DEB" ]; then
    echo "GitHub API gave nothing (rate limit?) — pinned fallback:"
    DEB="https://github.com/jgm/pandoc/releases/download/3.6.3/pandoc-3.6.3-1-amd64.deb"
  fi
  curl -L -o /tmp/pandoc.deb "$DEB"
  sudo dpkg -i /tmp/pandoc.deb || { sudo apt -f install -y; sudo dpkg -i /tmp/pandoc.deb; }
fi
pandoc -v | head -1

# ---------------------------------------------------------------- typst 0.15.1
mkdir -p "$HOME/tools"
if [ ! -x "$HOME/tools/typst" ]; then
  say "Installing typst 0.15.1 (static binary)"
  cd "$HOME/tools"
  curl -LO https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-unknown-linux-musl.tar.xz
  tar xf typst-x86_64-unknown-linux-musl.tar.xz
  ln -sf typst-x86_64-unknown-linux-musl/typst typst
  rm -f typst-*.tar.xz
fi
"$HOME/tools/typst" --version

# ---------------------------------------------------------------- python venv
if [ ! -x "$HOME/ink-venv/bin/python" ]; then
  say "Creating python venv (pymupdf + python-pptx)"
  sudo apt install -y python3-venv
  python3 -m venv "$HOME/ink-venv"
  "$HOME/ink-venv/bin/pip" install --quiet pymupdf python-pptx
fi

# ---------------------------------------------------------------- tailscale
if ! command -v tailscale >/dev/null; then
  say "Installing Tailscale"
  curl -fsSL https://tailscale.com/install.sh | sh
fi
if tailscale ip -4 2>/dev/null; then
  echo "already logged in"
else
  say "Log in to your tailnet (browser opens)"
  sudo tailscale up
  tailscale ip -4
fi

# ---------------------------------------------------------------- never sleep
say "Masking suspend (this machine is a server now)"
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

# ---------------------------------------------------------------- ink itself
if [ ! -d "$INK_DIR" ]; then
  say "Cloning Ink"
  git clone https://github.com/huwenhuo/ink.git "$INK_DIR"
fi
say "npm install (a minute)"
cd "$INK_DIR" && npm install

mkdir -p "$INK_CONTENT"

say "Installing fonts for typst"
mkdir -p "$HOME/.local/share/fonts"
cp "$INK_DIR"/public/fonts/*.otf "$HOME/.local/share/fonts/" 2>/dev/null || true
fc-cache -f >/dev/null

# ---------------------------------------------------------------- systemd service
say "Installing the ink service (starts on boot, restarts on crash)"
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/ink.service" <<EOF
[Unit]
Description=Ink server
After=network-online.target

[Service]
WorkingDirectory=$INK_DIR
Environment=INK_ROOTS_ONLY=$INK_CONTENT
Environment=INK_INKWELL=$INK_CONTENT
Environment=INK_PANDOC=/usr/bin/pandoc
Environment=INK_TYPST=$HOME/tools/typst/typst
Environment=INK_PY=$HOME/ink-venv/bin/python
ExecStart=/usr/bin/npm run dev -- --host --port $INK_PORT
Restart=on-failure

[Install]
WantedBy=default.target
EOF
loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now ink
sleep 3
systemctl --user status ink --no-pager | head -6

# ---------------------------------------------------------------- done
TS_IP=$(tailscale ip -4 | head -1)
TS_NAME=$(tailscale status --json 2>/dev/null | grep -o '"DNSName": *"[^"]*"' | head -1 | cut -d'"' -f4)
echo
echo "=================================================================="
echo " Done. The family URL is:"
echo
echo "   http://${TS_NAME:-<laptop-name>.<tailnet>.ts.net}:$INK_PORT"
echo "   (or just  http://$TS_IP:$INK_PORT  from any tailnet device)"
echo
echo " Put documents in        $INK_CONTENT   (only that folder is visible)"
echo " Check on it:            systemctl --user status ink"
echo " Watch its log:          journalctl --user -u ink -f"
echo " After editing files:    systemctl --user restart ink"
echo "=================================================================="
