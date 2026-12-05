import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
async function command(args, { input, quiet = false } = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [wrangler, ...args], { windowsHide: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; if (!quiet) process.stdout.write(chunk); });
    child.stderr.on('data', chunk => { if (!quiet) process.stderr.write(chunk); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output) : reject(Error('部署步骤未完成：' + args.slice(0, 2).join(' '))));
    child.stdin.end(input);
  });
}
const identity = await command(['whoami'], { quiet: true });
if (identity.includes('not authenticated')) {
  console.error('请先运行 npm exec wrangler login，在 Cloudflare 官方页面登录并允许授权，再重新运行 npm run setup。');
  process.exit(1);
}
const configPath = 'wrangler.jsonc';
const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const databases = JSON.parse(await command(['d1', 'list', '--json'], { quiet: true }));
let database = databases.find(item => item.name === 'happy-eight-pocket');
if (!database) {
  await command(['d1', 'create', 'happy-eight-pocket', '--location', 'apac']);
  database = JSON.parse(await command(['d1', 'list', '--json'], { quiet: true })).find(item => item.name === 'happy-eight-pocket');
}
if (!database?.uuid) throw Error('数据库创建结果尚未确认，请检查控制台后重试');
config.d1_databases[0].database_id = database.uuid;
await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
const queues = await command(['queues', 'list'], { quiet: true });
if (!queues.includes('happy-eight-research')) await command(['queues', 'create', 'happy-eight-research']);
await command(['d1', 'migrations', 'apply', 'DB', '--remote']);
// These are newly generated app secrets. Existing model-provider keys are never read or copied.
await fs.mkdir('cloudflare/private', { recursive: true });
const secretPath = 'cloudflare/private/app-secrets.json';
let secrets;
try { secrets = JSON.parse(await fs.readFile(secretPath, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  secrets = { APP_PASSWORD: randomBytes(18).toString('base64url'), APP_SESSION_SECRET: randomBytes(48).toString('base64url'), AI_CONFIG_SECRET: randomBytes(48).toString('base64url') };
  await fs.writeFile(secretPath, JSON.stringify(secrets, null, 2), { mode: 0o600, flag: 'wx' });
}
await fs.writeFile('cloudflare/private/访问密码.txt', '我的选号簿访问密码：\n' + secrets.APP_PASSWORD + '\n\n请勿分享此文件。API Key 请在站点模型设置中自行填写。\n', { mode: 0o600 });
// Create a fail-closed deployment first, then apply secrets and publish once more.
await command(['deploy']);
await command(['secret', 'bulk'], { input: JSON.stringify(secrets), quiet: true });
await command(['deploy']);
console.log('部署完成。访问密码已保存在 cloudflare/private/访问密码.txt；没有迁移任何现有 API Key。');
