import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const size = 1080;
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

function escape(value) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function line(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\r\n]/.test(value);
}

async function readPlan(path, reviewSeries) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  const cards = raw?.cards;
  const start = raw?.start ?? 1;
  const total = raw?.total ?? start + (Array.isArray(cards) ? cards.length : 0) - 1;
  if (!line(raw?.series, 80) || !Array.isArray(cards) || !cards.length || cards.length > 30
      || !Number.isInteger(start) || !Number.isInteger(total) || start < 1 || total > 99
      || start + cards.length - 1 > total) throw Error('계획의 시리즈 이름, 카드 배열 또는 번호 범위를 확인해 주세요.');
  if (reviewSeries && (start !== 1 || total !== 10 || cards.length !== 10 || !cards[0]?.cover
      || cards.slice(1).some((card) => card?.cover != null))) {
    throw Error('서평 카드뉴스는 1~10번 카드와 1번 카드의 책표지가 필요합니다.');
  }
  const assets = new Map();
  async function asset(relative, target) {
    if (typeof relative !== 'string' || !relative.trim()) throw Error('삽화와 표지에 파일 경로를 지정해 주세요.');
    const file = resolve(dirname(path), relative);
    const extension = extname(file).toLowerCase();
    const type = Object.hasOwn(imageTypes, extension) ? imageTypes[extension] : null;
    const info = await stat(file);
    if (!type || !info.isFile() || info.size > 32_000_000 || !info.size) {
      throw Error('PNG, JPEG, WebP 이미지 파일을 지정해 주세요. ' + file);
    }
    assets.set(target, { file, type });
    return target;
  }
  const result = await Promise.all(cards.map(async (card, index) => {
    if (!line(card?.title, 65) || !Array.isArray(card?.lines) || card.lines.length > 2
        || !card.lines.every((text) => line(text, 85))) throw Error('카드 제목과 0~2줄의 문구를 확인해 주세요.');
    const number = start + index;
    const art = await asset(card.art, '/art-' + number);
    const cover = card.cover == null ? null : await asset(card.cover, '/cover-' + number);
    if (!card.lines.length && !cover) throw Error('표지가 없는 카드에는 문구가 필요합니다.');
    return { ...card, number, art, cover };
  }));
  if (reviewSeries) {
    const hashes = new Set();
    for (const { file } of assets.values()) {
      const hash = createHash('sha256').update(await readFile(file)).digest('hex');
      if (hashes.has(hash)) throw Error('책표지와 10장의 삽화는 서로 다른 파일을 사용해 주세요.');
      hashes.add(hash);
    }
  }
  return { series: raw.series, total, cards: result, assets };
}

const style = `
*{box-sizing:border-box}html,body{margin:0;background:#f5f2e9;overflow:hidden}
main{position:relative;width:1080px;height:1080px;color:#253641;font-family:"Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif}
.series{position:absolute;top:61px;left:72px;right:72px;border-top:1px solid #b3bfbc;padding-top:21px;color:#41595e;font-size:21px;font-weight:700;letter-spacing:.03em}
h1{position:absolute;top:137px;left:69px;right:65px;margin:0;font-family:"Noto Serif CJK KR","AppleMyungjo",Batang,serif;font-size:63px;line-height:1.22;letter-spacing:-.054em;word-break:keep-all}
p{position:absolute;top:249px;left:74px;right:70px;margin:0;font-size:35px;line-height:1.52;letter-spacing:-.044em}
p span{display:block;white-space:nowrap}
.art{position:absolute;top:407px;left:72px;width:936px;height:606px;overflow:hidden;border:1px solid #41697133;background:#e4e9e6}
.art img:first-child{display:block;width:100%;height:100%;object-fit:cover}
.cover-only .art{top:266px;height:747px}
.art img.book-cover{position:absolute;top:8%;left:7%;height:84%;max-width:43%;object-fit:contain;filter:drop-shadow(0 8px 12px #25364180)}
.no-cover .art{top:407px}
.number{position:absolute;right:73px;bottom:28px;font-size:21px;font-weight:700;color:#895339;font-variant-numeric:tabular-nums}
`;

function html(card, plan) {
  const body = card.lines.length ? '<p>' + card.lines.map((text) => '<span>' + escape(text) + '</span>').join('') + '</p>' : '';
  const cover = card.cover ? '<img class="book-cover" src="' + card.cover + '" alt="책표지">' : '';
  const appearance = card.cover && !card.lines.length ? 'cover-only' : '';
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><title>' + escape(card.title)
    + '</title><style>' + style + '</style><main class="' + appearance + '" data-card="' + card.number
    + '"><div class="series">' + escape(plan.series) + '</div><h1>' + escape(card.title) + '</h1>' + body
    + '<div class="art"><img src="' + card.art + '" alt="">' + cover + '</div>'
    + '<span class="number">' + card.number + '/' + plan.total + '</span></main></html>';
}

async function browserCommand(explicit) {
  if (explicit || process.env.BOOKTALK_CHROMIUM) return explicit || process.env.BOOKTALK_CHROMIUM;
  const local = process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ] : process.platform === 'win32' ? [
    join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  ] : ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'];
  for (const path of local) {
    if (await access(path, constants.X_OK).then(() => true, () => false)) return path;
  }
  throw Error('Chromium 계열 브라우저 위치를 --browser로 지정해 주세요.');
}

function connect(browser) {
  let buffer = '';
  let nextId = 0;
  const pending = new Map();
  const settle = (id, error, result) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timeout);
    if (error) request.reject(error);
    else request.resolve(result);
  };
  const close = (error) => {
    for (const id of pending.keys()) settle(id, error);
  };
  browser.on('error', close);
  browser.on('exit', () => close(Error('브라우저가 종료됐습니다.')));
  browser.stdio[3].on('error', close);
  browser.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const event = JSON.parse(part);
      if (event.id) settle(event.id, event.error && Error(event.error.message), event.result);
    }
  });
  return (method, params, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => settle(id, Error('브라우저 응답 대기 시간이 초과되었습니다.')), 12_000);
    pending.set(id, { resolve, reject, timeout });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function capture(page, origin, card) {
  const navigation = await page('Page.navigate', { url: origin + '/card-' + card.number });
  if (navigation.errorText) throw Error(navigation.errorText);
  for (let attempt = 0; attempt < 80; attempt++) {
    const response = await page('Runtime.evaluate', {
      expression: 'document.querySelector("main")?.dataset.card === ' + JSON.stringify(String(card.number)),
    });
    if (response.result?.value) break;
    await sleep(50);
  }
  const rendered = await page('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `
    (async () => {
      await document.fonts.ready;
      if (document.querySelector("main")?.dataset.card !== "${card.number}") return false;
      await Promise.all(Array.from(document.images, (img) => img.decode()));
      return [...document.querySelectorAll("h1, p span")].every(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = range.getBoundingClientRect();
        const limit = element.tagName === "H1" ? 246 : 402;
        return box.left >= 60 && box.right <= 1020 && box.bottom < limit;
      });
    })()
  ` });
  if (rendered.exceptionDetails || rendered.result?.value !== true) throw Error('카드 ' + card.number + '의 이미지 또는 글자 길이를 확인해 주세요.');
  const shot = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
  const bytes = Buffer.from(shot.data, 'base64');
  if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) throw Error('PNG 크기를 확인해 주세요.');
  return bytes;
}

async function render(plan, output, executable, noSandbox, reviewSeries) {
  const profile = await mkdtemp(join(tmpdir(), 'booktalk-cards-'));
  const generated = [];
  const cards = new Map(plan.cards.map((card) => ['/card-' + card.number, card]));
  const server = createServer((req, res) => {
    const asset = plan.assets.get(req.url);
    if (asset) {
      res.writeHead(200, { 'Content-Type': asset.type, 'X-Content-Type-Options': 'nosniff' });
      createReadStream(asset.file).on('error', () => res.destroy()).pipe(res);
      return;
    }
    const card = cards.get(req.url);
    res.writeHead(card ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(card ? html(card, plan) : '');
  });
  let browser;
  let createdSeries = false;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    browser = spawn(executable, ['--headless', '--disable-dev-shm-usage', '--disable-background-networking', '--no-first-run',
      '--remote-debugging-pipe', '--user-data-dir=' + profile, ...(noSandbox ? ['--no-sandbox'] : []), 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const send = connect(browser);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    await page('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await mkdir(output, { recursive: !reviewSeries });
    createdSeries = reviewSeries;
    for (const card of plan.cards) {
      const file = join(output, 'card-' + String(card.number).padStart(2, '0') + '.png');
      const bytes = await capture(page, origin, card);
      await writeFile(file, bytes, { flag: 'wx' });
      generated.push(file);
    }
    return generated;
  } catch (error) {
    await Promise.allSettled(generated.map((file) => rm(file)));
    if (createdSeries) await rmdir(output).catch(() => {});
    throw error;
  } finally {
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      await Promise.race([new Promise((resolve) => {
        browser.once('exit', resolve);
        browser.kill();
      }), sleep(1250)]);
    }
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

try {
  const { values } = parseArgs({ options: {
    plan: { type: 'string' }, out: { type: 'string' }, browser: { type: 'string' }, 'no-sandbox': { type: 'boolean' },
    'review-series': { type: 'boolean' },
  } });
  if (!values.plan || !values.out) throw Error('--plan과 --out 경로를 지정해 주세요.');
  const plan = await readPlan(resolve(values.plan), values['review-series']);
  const files = await render(plan, resolve(values.out), await browserCommand(values.browser),
    values['no-sandbox'], values['review-series']);
  console.log(JSON.stringify({ files }, null, 2));
} catch (error) {
  console.error('카드뉴스 생성 실패. ' + error.message);
  process.exitCode = 1;
}
