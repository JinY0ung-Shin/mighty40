import { App } from './app.js';
const app = new App(document.getElementById('app'));
globalThis.mighty = app;       // 디버깅용
app.start();
