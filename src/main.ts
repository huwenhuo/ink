import { App } from './app/App';

const host = document.getElementById('stage-host');
if (!host) throw new Error('#stage-host missing');

new App(host);
