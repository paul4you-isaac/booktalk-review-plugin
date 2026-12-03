import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile, link, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { cleanBook, lookupBook } from './books.mjs';
import { briefText, directDraft, emptyReview, firstQuestion } from './dialogue.mjs';
import { maxPcm, wav } from './audio.mjs';

const assets = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/ui.mjs': ['ui.mjs', 'text/javascript'], '/capture.mjs': ['capture.mjs', 'text/javascript'],
  '/handoff.mjs': ['handoff.mjs', 'text/javascript'],
  '/pcm-worklet.js': ['pcm-worklet.js', 'text/javascript'] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const files = { review: 'review.md', audio: 'booktalk.wav' };

class ClientError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readBody(req, max) {
  if (Number(req.headers['content-length']) > max) throw new ClientError(413, '보낼 수 있는 파일 크기를 초과했습니다.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > max) throw new ClientError(413, '보낼 수 있는 파일 크기를 초과했습니다.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function bodyJson(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new ClientError(415, 'JSON 요청이 필요합니다.');
  try {
    const value = JSON.parse(await readBody(req, 256_000));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError();
    return value;
  } catch (error) {
    if (error instanceof ClientError) throw error;
    throw new ClientError(400, '요청 형식을 확인해 주세요.');
  }
}

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function exists(file) {
  return stat(file).then((result) => result.isFile(), (error) => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
}

async function saveOnce(path, content) {
  const temp = path + '.' + randomUUID();
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
    await link(temp, path).catch((error) => { if (error.code !== 'EEXIST') throw error; });
  } finally {
    await unlink(temp).catch(() => {});
  }
}

function authorized(req, token) {
  const supplied = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function turnsFrom(input) {
  return (Array.isArray(input) ? input : []).slice(-100).flatMap((turn) => {
    if (!['user', 'host'].includes(turn?.role) || typeof turn.text !== 'string' || !turn.text.trim()) return [];
    return [{ role: turn.role, text: turn.text.trim().slice(0, 5000) }];
  });
}

export async function startServer({ workspace, provider, token, port = 0, fetchBook }) {
  const base = join(workspace, 'booktalk-sessions');
  await mkdir(base, { recursive: true, mode: 0o700 });
  const mutations = new Map();

  async function serialize(id, work) {
    const task = (mutations.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    mutations.set(id, task);
    try { return await task; } finally { if (mutations.get(id) === task) mutations.delete(id); }
  }

  async function partNames(directory) {
    return (await readdir(directory)).filter((name) => /^part-\d{4}\.pcm$/.test(name)).sort();
  }

  async function session(id) {
    if (!uuid.test(id)) throw new ClientError(404, '세션을 찾을 수 없습니다.');
    const directory = join(base, id);
    const meta = await readFile(join(directory, 'session.json'), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') throw new ClientError(404, '세션을 찾을 수 없습니다.');
      throw error;
    });
    return { directory, ...JSON.parse(meta) };
  }

  async function summary(entry) {
    const { directory, ...publicEntry } = entry;
    return { ...publicEntry,
      review: await exists(join(directory, files.review)),
      audio: await exists(join(directory, files.audio)),
      parts: (await partNames(directory)).length };
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host = '127.0.0.1:' + server.address().port;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        throw new ClientError(403, '로컬 북토크에서만 열 수 있습니다.');
      }
      const target = new URL(req.url, 'http://' + host);
      const path = target.pathname;
      const asset = Object.hasOwn(assets, path) && assets[path];
      if (asset && req.method === 'GET') {
        const [name, type] = asset;
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return res.end(await readFile(new URL('../public/' + name, import.meta.url)));
      }
      if (!authorized(req, token)) throw new ClientError(401, 'Codex에서 북토크 링크를 다시 열어 주세요.');
      if (req.method === 'GET' && path === '/api/status') return json(res, { ready: provider.ready });
      if (req.method === 'POST' && path === '/api/books') return json(res, await lookupBook(await bodyJson(req), provider, fetchBook));
      if (path === '/api/sessions' && req.method === 'GET') {
        const ids = (await readdir(base)).filter((id) => uuid.test(id));
        const results = await Promise.allSettled(ids.map(async (id) => summary(await session(id))));
        const entries = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
        return json(res, entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      }
      if (path === '/api/sessions' && req.method === 'POST') {
        const { id, book } = await bodyJson(req);
        if (typeof id !== 'string' || !uuid.test(id)) throw new ClientError(400, '세션 ID를 확인해 주세요.');
        const directory = join(base, id);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const entry = { id, book: cleanBook(book ?? {}), createdAt: new Date().toISOString() };
        await saveOnce(join(directory, 'session.json'), JSON.stringify(entry, null, 2));
        return json(res, await summary(await session(id)), 201);
      }
      const match = path.match(/^\/api\/sessions\/([^/]+)(?:\/([a-z]+))?$/);
      if (!match) throw new ClientError(404, '페이지를 찾을 수 없습니다.');
      const [, id, action] = match;
      const entry = await session(id);
      const { book, directory } = entry;
      if (!action && req.method === 'GET') return json(res, await summary(entry));
      if (action && Object.hasOwn(files, action)) {
        const file = join(directory, files[action]);
        if (req.method === 'GET' && await exists(file)) {
          const isAudio = action === 'audio';
          res.writeHead(200, { 'Content-Type': isAudio ? 'audio/wav' : 'text/plain; charset=utf-8',
            'Content-Length': (await stat(file)).size });
          return createReadStream(file).on('error', () => res.destroy()).pipe(res);
        }
        if (req.method === 'PUT' && action === 'review') {
          const bytes = await readBody(req, 256_000);
          if (!bytes.length) throw new ClientError(400, '저장할 내용이 올바르지 않습니다.');
          await saveOnce(file, bytes);
          return json(res, { saved: true, path: 'booktalk-sessions/' + id + '/' + files[action] });
        }
      }
      if (req.method === 'PUT' && action === 'part') {
        const index = target.searchParams.get('index') ?? '';
        if (!/^\d{1,4}$/.test(index)) throw new ClientError(400, '녹음 순서를 확인해 주세요.');
        const bytes = await readBody(req, 24_000 * 2 * 60 * 5);
        if (!bytes.length || bytes.length % 2) throw new ClientError(400, '녹음 데이터가 올바르지 않습니다.');
        await serialize(id, async () => {
          if (await exists(join(directory, files.audio))) return;
          await saveOnce(join(directory, 'part-' + index.padStart(4, '0') + '.pcm'), bytes);
        });
        return json(res, { saved: true });
      }
      if (req.method === 'POST' && action === 'finalize') {
        const { expected } = await bodyJson(req);
        await serialize(id, async () => {
          const file = join(directory, files.audio);
          if (await exists(file)) return;
          const parts = await partNames(directory);
          const incomplete = parts.some((name, index) => name !== 'part-' + String(index).padStart(4, '0') + '.pcm');
          if (!parts.length || incomplete || (expected != null && expected !== parts.length)) {
            throw new ClientError(409, '녹음 일부가 아직 저장되지 않았습니다.');
          }
          const paths = parts.map((part) => join(directory, part));
          const sizes = await Promise.all(paths.map(async (item) => (await stat(item)).size));
          if (sizes.reduce((total, size) => total + size, 0) > maxPcm) throw new ClientError(413, '녹음 저장 한도를 초과했습니다.');
          await saveOnce(file, wav(Buffer.concat(await Promise.all(paths.map((item) => readFile(item))))));
          await Promise.allSettled(paths.map((item) => unlink(item)));
        });
        return json(res, { saved: true, path: 'booktalk-sessions/' + id + '/' + files.audio });
      }
      if (req.method === 'POST' && action === 'brief') {
        const description = await provider.briefing(book).catch(() => '');
        const briefing = briefText(book, description);
        return json(res, { briefing, text: briefing + '\n\n' + firstQuestion });
      }
      if (req.method === 'POST' && action === 'transcribe') {
        const bytes = await readBody(req, 24_000 * 2 * 60 * 5);
        if (!bytes.length || bytes.length % 2) throw new ClientError(400, '녹음된 발화가 없습니다.');
        return json(res, { text: await provider.transcribe(bytes) });
      }
      if (req.method === 'POST' && action === 'speak') {
        const { text } = await bodyJson(req);
        if (typeof text !== 'string' || !text.trim() || text.length > 2500) throw new ClientError(400, '읽을 문장을 확인해 주세요.');
        const pcm = await provider.speak(text);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(pcm);
      }
      if (req.method === 'POST' && action === 'next') {
        const input = await bodyJson(req);
        const turns = turnsFrom(input.turns);
        const last = turns.at(-1);
        if (last?.role !== 'user') throw new ClientError(400, '마지막 발화를 확인해 주세요.');
        if (directDraft(last.text)) return json(res, { action: 'draft', reply: '' });
        return json(res, await provider.decide(book, turns, input.offered === true));
      }
      if (req.method === 'POST' && action === 'draft') {
        const { turns: input } = await bodyJson(req);
        const turns = turnsFrom(input);
        const hasImpressions = turns.some((turn) => turn.role === 'user' && !directDraft(turn.text));
        const text = hasImpressions ? await provider.review(book, turns) : emptyReview(book);
        if (!text) throw new Error('빈 초안을 받았습니다. 다시 시도해 주세요.');
        return json(res, { text });
      }
      throw new ClientError(404, '요청한 결과를 찾을 수 없습니다.');
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const status = error.status ?? (error.code ? 500 : 502);
      const message = error.code && !error.status ? '작업 폴더의 파일을 읽거나 저장하지 못했습니다.' : error.message;
      json(res, { error: message }, status);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}
