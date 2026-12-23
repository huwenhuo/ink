import { apiUrl } from './core/doc/FileLink';
import { App } from './app/App';

// Custom fonts (public/fonts/*) get @font-face rules from the file API.
const fontCss = document.createElement('link');
fontCss.rel = 'stylesheet';
fontCss.href = apiUrl('fonts.css');
document.head.append(fontCss);

document.title = `Ink · build ${__BUILD__}`;

const host = document.getElementById('stage-host');
if (!host) throw new Error('#stage-host missing');

new App(host);
