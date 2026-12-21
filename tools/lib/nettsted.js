// Shared helpers for the Chanel (design) and Murphy (function) checks.
// Serves the static site from the repo root and blocks all other traffic,
// so results are stable and cost nothing.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain',
};

// The pages of the site. Add new pages here so both checks cover them.
const PAGES = [
  { file: 'index.html', path: '/', name: 'forside' },
  { file: 'support.html', path: '/support.html', name: 'hjelp' },
  { file: 'personvern.html', path: '/personvern.html', name: 'personvern' },
  { file: '404.html', path: '/finnes-ikke', name: 'fant-ikke-siden', status: 404 },
];

const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'nb-NO' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, path.normalize(p));
      if (!file.startsWith(ROOT) || file.includes(`${path.sep}.git`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        // Like GitHub Pages: unknown paths get 404.html with status 404.
        const notFound = path.join(ROOT, '404.html');
        res.writeHead(404, { 'content-type': TYPES['.html'] });
        return fs.existsSync(notFound) ? fs.createReadStream(notFound).pipe(res) : res.end('404');
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

// Allow only the local server; record anything else that was attempted.
async function blockNetwork(context, base, blocked = []) {
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('data:')) return route.continue();
    blocked.push(url);
    return route.abort();
  });
  return blocked;
}

function today() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
}

module.exports = { ROOT, PAGES, MOBILE, startServer, blockNetwork, today };
