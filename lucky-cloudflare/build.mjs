import crypto from 'node:crypto';
import fs from 'node:fs';

const assetList = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/football.html', 'football.html', 'text/html; charset=utf-8'],
  ['/ai.html', 'ai.html', 'text/html; charset=utf-8'],
  ['/ai-settings.html', 'ai-settings.html', 'text/html; charset=utf-8'],
  ['/football-plan.html', 'football-plan.html', 'text/html; charset=utf-8'],
  ['/football-review.html', 'football-review.html', 'text/html; charset=utf-8'],
  ['/happy8-prizes.js', 'happy8-prizes.js', 'application/javascript; charset=utf-8'],
  ['/happy8-jackpot.js', 'happy8-jackpot.js', 'application/javascript; charset=utf-8'],
  ['/happy8-share.js', 'happy8-share.js', 'application/javascript; charset=utf-8'],
  ['/records-analytics.js', 'records-analytics.js', 'application/javascript; charset=utf-8'],
  ['/football-client.js', 'football-client.js', 'application/javascript; charset=utf-8'],
  ['/session.js', 'session.js', 'application/javascript; charset=utf-8'],
  ['/theme.js', 'theme.js', 'application/javascript; charset=utf-8'],
  ['/app-shell.js', 'app-shell.js', 'application/javascript; charset=utf-8'],
  ['/app-ui.css', 'app-ui.css', 'text/css; charset=utf-8'],
  ['/manifest.webmanifest', 'manifest.webmanifest', 'application/manifest+json'],
  ...['192', '512'].map(size => ['/icon' + size + '.png', 'icon' + size + '.png', 'image/png'])
];

const hasher = crypto.createHash('sha256');
const files = {};
for (const [path, name, type] of assetList) {
  const buf = fs.readFileSync('src/' + name);
  hasher.update(path).update(buf);
  files[path] = { type, data: buf.toString('base64') };
}
const versionHash = hasher.digest('hex').slice(0, 12);
const swSource = fs.readFileSync('src/sw.js', 'utf8')
  .replace('__BUILD_CACHE_NAME__', 'happy-eight-shell-' + versionHash);
files['/sw.js'] = {
  type: 'application/javascript; charset=utf-8',
  data: Buffer.from(swSource, 'utf8').toString('base64')
};

fs.mkdirSync('dist/server', { recursive: true });
const portableSources = ['gb2312.mjs', 'third-party-feed.mjs', 'ai-domain.mjs', 'api-providers.mjs', 'football-ledger.mjs', 'football-records.mjs', 'api-service.mjs'].map(name =>
  fs.readFileSync(name, 'utf8').replace(/^import .* from .*;\r?\n/gm, '').replace(/^export /gm, '')).join('\n');
fs.writeFileSync('dist/server/index.js',
  'const files = ' + JSON.stringify(files) + ';\n' +
  'const PREDICTION_METHOD = ' + JSON.stringify(fs.readFileSync('prediction-method.md', 'utf8')) + ';\n' +
  portableSources + '\n' + fs.readFileSync('server.mjs', 'utf8').replace(/^import .* from .*;\r?\n/gm, ''));
