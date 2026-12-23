# Reaching Ink through JupyterLab's port proxy (no SSH key needed)

Your py310 env already has `jupyterlab` + `jupyter-server-proxy` (verified
2026-12-23), and Ink now supports being served under a subpath. This route
needs no SSH tunnel — everything happens in the browser.

## Steps

1. **Start JupyterLab** the way you normally do (Open OnDemand →
   Interactive Apps → Jupyter, or your usual job). If the app form asks for
   a Python environment, pick `py310`.

2. **Find your prefix**: in the JupyterLab browser URL, everything before
   `/lab` (or `/tree`) is the prefix. On Bouchet OOD it looks like
   `/node/<node>.mghpcc.ycrc.yale.edu/<jupyter-port>`, e.g.
   `https://ood-bouchet.ycrc.yale.edu/node/c1102u09n01.mghpcc.ycrc.yale.edu/63566/lab`
   → prefix `/node/c1102u09n01.mghpcc.ycrc.yale.edu/63566`.

2b. **Try the direct route first**: OOD may proxy any port on the node —
   just swap the Jupyter port for 5173 in that URL. If it opens, you need
   no Jupyter proxy at all (serve with
   `INK_BASE=/node/<node>.mghpcc.ycrc.yale.edu/5173`).

3. **In a terminal on the same node** (JupyterLab Terminal, or OOD shell):

   ```bash
   cd ~/repos/ink
   INK_BASE=/node/c1102u09n01.mghpcc.ycrc.yale.edu/5173 bash scripts/run-ink.sh
   ```

   (direct route; for the Jupyter-proxy route use
   `INK_BASE=<prefix-from-step-2>/proxy/5173` instead)

4. **Open Ink in a new browser tab**:

   ```
   https://ood-bouchet.ycrc.yale.edu/node/c1102u09n01.mghpcc.ycrc.yale.edu/5173/
   ```

   (Jupyter-proxy route: `<prefix>/proxy/5173/` — keep the JupyterLab tab
   open, that proxy dies with the Jupyter job.)

## Notes / troubleshooting

- The Jupyter terminal and Ink run on the same node, which is what
  server-proxy's localhost proxy requires (allowed by default).
- **404 on /proxy/5173/** → that Jupyter lacks `jupyter-server-proxy`.
  In its terminal: `pip install jupyter-server-proxy`, then restart the
  Jupyter session (or pick py310 in the app form).
- Vite's HMR websocket may not traverse the proxy — harmless; refresh the
  tab after code changes. Live reload of your *document* (the file watcher)
  is polling-based and works fine.
- Save-back writes only where the job can write (repo + your project dirs).

## Other routes (for reference)

- **Direct** (only if your laptop's network can route to the compute node):
  just open `http://<node>:5173/` — try it first, it's free.
- **SSH tunnel** (`ssh -L 5173:<node>:5173 bouchet.ycrc.yale.edu`) — needs
  your public key registered: log into the OOD portal → *My Settings →
  SSH Keys* → paste `id_ed25519_new.pub`. Then the tunnel works and
  `INK_BASE` is not needed.
