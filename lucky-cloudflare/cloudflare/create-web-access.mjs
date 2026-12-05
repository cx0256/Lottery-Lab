import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const origin = new URL(process.argv[2] || 'https://happy-eight-pocket-pages.pages.dev');
if (origin.protocol !== 'https:') throw Error('启用网址必须使用 HTTPS');
const wrangler = process.env.POCKET_WRANGLER_PATH ??
  fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const token = randomBytes(32).toString('hex');
const hash = createHash('sha256').update(token).digest('hex');
const now = Date.now();
const expiry = now + 30 * 60 * 1000;
const sql = `INSERT INTO ai_state (key,value,updated_at) VALUES ('activation:${hash}','${expiry}',${now})`;

execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--remote', '--command', sql, '--json'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true
});

const directory = new URL('./private/', import.meta.url);
mkdirSync(directory, { recursive: true });
const file = new URL('网页版免密启用.html', directory);
const link = new URL('/activate', origin);
link.hash = token;
writeFileSync(file, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>启用快乐8选号簿</title><h1>启用快乐8选号簿</h1><p>链接仅可使用一次，生成后 30 分钟内有效。</p><a href="${link.href}" rel="noreferrer">在当前浏览器启用</a></html>\n`, { mode: 0o600 });
console.log(fileURLToPath(file));
