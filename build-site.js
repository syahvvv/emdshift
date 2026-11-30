// Inline engine, data, fonts and images into one page. Usage: node build-site.js
const fs = require('fs');
const path = require('path');
const j = o => JSON.stringify(o).replace(/</g, '\\u003c');
const read = f => fs.readFileSync(path.join(__dirname, f));
let html = read('site.src.html').toString('utf8');

const font = (fam, file, w) => `@font-face{font-family:"${fam}";font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${read('fonts/' + file).toString('base64')}) format("woff2")}`;
html = html.replace('/*FONTS*/', () => [
  font('Barlow Semi Condensed', 'barlow-sc-400.woff2', 400), font('Barlow Semi Condensed', 'barlow-sc-500.woff2', 500),
  font('Barlow Semi Condensed', 'barlow-sc-600.woff2', 600), font('Barlow Semi Condensed', 'barlow-sc-700.woff2', 700),
  font('JetBrains Mono', 'jetbrains-mono.woff2', '500 700')
].join('\n'));

const MIME = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
html = html.replace(/\/\*IMG:([\w.-]+)\*\//g, (m, f) => `data:${MIME[path.extname(f)]};base64,` + read('img/' + f).toString('base64'));

let apiCfg = null;
try { apiCfg = JSON.parse(fs.readFileSync(process.env.API_CONFIG || path.join(__dirname, 'config.json'), 'utf8')); } catch (e) {}
html = html.replace('/*API*/', () => JSON.stringify(apiCfg && apiCfg.url ? { url: apiCfg.url, key: apiCfg.key } : null));
html = html.replace('/*ENGINE*/', () => read('engine.js').toString('utf8'))
  .replace('/*STAFF*/', () => j(JSON.parse(read('staff.json'))))
  .replace('/*ROSTER*/', () => j(JSON.parse(read('roster2027.json'))));
if (/\/\*(FONTS|IMG:|API|ENGINE|STAFF|ROSTER)/.test(html)) throw new Error('A build placeholder was not replaced');
const out = process.env.OUT || path.join(__dirname, 'docs/index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(path.relative(__dirname, out), (html.length / 1024).toFixed(1) + ' KB', apiCfg && apiCfg.url ? '(LIVE: ' + apiCfg.url + ')' : '(preview mode)');
