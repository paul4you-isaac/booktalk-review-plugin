import { mkdir, readFile, writeFile, rename, unlink, open, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import * as http from 'node:http';
import { startServer } from './server.mjs';
import { openAI } from './provider.mjs';
import { publicUrl } from './books.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  workspace: { type: 'string' }, 'book-url': { type: 'string' }, open: { type: 'boolean' },
} });
const command = positionals[0] ?? 'launch';
const workspace = resolve(values.workspace ?? process.cwd());
const local = join(workspace, '.booktalk');
const stateFile = join(local, 'service.json');

async function serviceState() {
  try {
    const state = JSON.parse(await readFile(stateFile, 'utf8'));
    if (!Number.isInteger(state.port) || state.port < 1024 || state.port > 65535
      || !Number.isInteger(state.pid) || !/^[0-9a-f]{64}$/.test(state.token)) return null;
    return state;
  } catch { return null; }
}

async function service() {
  try {
    const state = await serviceState();
    if (!state) return null;
    const check = await fetch('http://127.0.0.1:' + state.port + '/api/status', {
      headers: { Authorization: 'Bearer ' + state.token }, signal: AbortSignal.timeout(700),
    });
    return check.ok ? { ...state, ...await check.json() } : null;
  } catch { return null; }
}

async function launch() {
  const running = await service();
  if (running) return running;
  const hold = join(local, 'starting');
  const lastAttempt = await stat(hold).catch(() => null);
  if (lastAttempt && Date.now() - lastAttempt.mtimeMs > 60_000) await unlink(hold).catch(() => {});
  let lock;
  try { lock = await open(hold, 'wx', 0o600); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (lock) {
    try {
      const existing = await service();
      if (existing) return existing;
      const log = await open(join(local, 'service.log'), 'a', 0o600);
      try {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', '--workspace', workspace], {
          detached: true, stdio: ['ignore', log.fd, log.fd], windowsHide: true,
        });
        child.unref();
      } finally { await log.close(); }
      return await waitForService();
    } finally {
      await lock.close();
      await unlink(hold).catch(() => {});
    }
  }
  return waitForService();
}

async function waitForService() {
  for (let attempt = 0; attempt < 35; attempt++) {
    const running = await service();
    if (running) return running;
    await wait(120);
  }
  throw new Error('북토크 서비스를 시작하지 못했습니다. .booktalk/service.log를 확인해 주세요.');
}

async function main() {
  if (!['serve', 'launch', 'stop'].includes(command)) throw new Error('launch, serve, stop 중 하나를 사용해 주세요.');
  if (command === 'stop') {
    const running = await service();
    if (running) process.kill(running.pid, 'SIGTERM');
    return;
  }
  await mkdir(local, { recursive: true, mode: 0o700 });
  if (command === 'serve') {
    if (await service()) return;
    http.setGlobalProxyFromEnv?.();
    const previous = await serviceState();
    const token = previous?.token ?? randomBytes(32).toString('hex');
    const settings = { workspace, provider: openAI(), token };
    const server = await startServer({ ...settings, port: previous?.port ?? 0 }).catch((error) => {
      if (error.code !== 'EADDRINUSE') throw error;
      return startServer(settings);
    });
    const temporary = stateFile + '.' + process.pid;
    await writeFile(temporary, JSON.stringify({ port: server.address().port, token, pid: process.pid }), { mode: 0o600 });
    await rename(temporary, stateFile);
    console.log('북토크 서비스 실행 중. 포트 ' + server.address().port);
    return;
  }
  const destination = values['book-url'] && publicUrl(values['book-url']);
  if (values['book-url'] && !destination) throw new Error('공개 인터넷 서점 URL을 넣어 주세요.');
  const running = await launch();
  if (process.env.OPENAI_API_KEY && !running.ready) console.error('실행 중인 서비스가 키를 읽지 못했습니다. stop 후 다시 launch 하세요.');
  const params = new URLSearchParams({ key: running.token });
  if (destination) params.set('book', destination.href);
  const url = 'http://127.0.0.1:' + running.port + '/#' + params;
  console.log(url);
  if (values.open) {
    const [program, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
    const opener = spawn(program, args, { stdio: 'ignore', windowsHide: true });
    opener.on('error', () => console.error('기본 브라우저를 열지 못했습니다. 위 로컬 주소를 사용해 주세요.'));
    opener.on('exit', (code) => {
      if (code) console.error('기본 브라우저를 열지 못했습니다. 위 로컬 주소를 사용해 주세요.');
    });
    opener.unref();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
