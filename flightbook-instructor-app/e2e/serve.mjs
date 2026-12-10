// Minimal static server with SPA fallback for a built app.
// Usage: node serve.mjs <dir> <port> <api-url>
// Like entryPoint.sh in the Docker image, it fills the build's REPLACE_API_URL
// placeholder (environment.prod.ts) with the API URL — on the fly, so the
// build itself stays untouched. A development build has the dev API's URL
// (environment.ts) instead: it is replaced the same way.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [dir, port, apiUrl] = process.argv.slice(2);
if (!apiUrl) throw new Error('usage: node serve.mjs <dir> <port> <api-url>');
const root = path.resolve(dir);
const types = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

http
  .createServer((req, res) => {
    let file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(root, 'index.html');
    }
    const ext = path.extname(file);
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    if (ext === '.js') res.end(fs.readFileSync(file, 'utf8').replaceAll('REPLACE_API_URL', apiUrl).replaceAll('http://localhost:8282', apiUrl));
    else fs.createReadStream(file).pipe(res);
  })
  .listen(Number(port), () => console.log(`serving ${root} on :${port}`));
