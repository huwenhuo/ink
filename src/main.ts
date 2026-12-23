import { apiUrl } from './core/doc/FileLink';
import { App } from './app/App';

// Custom fonts (public/fonts/*) get @font-face rules from the file API.
const fontCss = document.createElement('link');
fontCss.rel = 'stylesheet';
fontCss.href = apiUrl('fonts.css');
document.head.append(fontCss);

document.title = `Ink · build ${__BUILD__}`;

// OOD's proxy hands out cached index.html for a while after a deploy (it
// forwards the request but answers from its own copy, ignoring no-store).
// Ask for the page under a unique ?v= (a fresh cache key), and if it names
// a different bundle than the one running, offer a one-click escape.
function checkForUpdate(): void {
  const running = document.querySelector<HTMLScriptElement>('script[src*="/assets/"]')?.src ?? '';
  void (async () => {
    try {
      const html = await (await fetch(`${location.pathname}?v=${Date.now()}`, { cache: 'no-store' })).text();
      const m = /assets\/(index-[\w-]+\.js)/.exec(html);
      if (!m || !running || running.includes(m[1])) return;
      if (document.getElementById('ink-update-bar')) return;
      const bar = document.createElement('div');
      bar.id = 'ink-update-bar';
      bar.innerHTML = `<span>Ink was updated on the server (new build) — this tab has the old one.</span>
        <button type="button">Reload (bypasses proxy cache)</button>`;
      bar.querySelector('button')?.addEventListener('click', () => {
        location.href = `${location.pathname}?v=${Date.now()}`;
      });
      document.body.append(bar);
    } catch {
      /* offline or proxy hiccup — stay quiet */
    }
  })();
}
setTimeout(checkForUpdate, 4000);
setInterval(checkForUpdate, 120_000);

const host = document.getElementById('stage-host');
if (!host) throw new Error('#stage-host missing');

new App(host);
