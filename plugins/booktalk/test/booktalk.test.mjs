import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { lookupBook, parseBook, publicUrl, sameBook } from '../app/books.mjs';
import { directDraft } from '../app/dialogue.mjs';
import { openAI } from '../app/provider.mjs';
import { startServer } from '../app/server.mjs';

const source = { url: 'https://www.yes24.com/product/goods/123', label: '예스24' };
const book = { title: '샘플 소설', author: '가나다', isbn: '9780306406157', genre: 'fiction',
  description: '주인공은 편지를 받고 과거의 친구를 찾아 나선다.', sources: [source] };

test('서점 JSON-LD와 ISBN을 읽고 다른 판본을 구분한다', () => {
  const html = '<script type="application/ld+json">' + JSON.stringify({ '@graph': [{
    '@type': 'Book', name: book.title, author: { name: book.author }, isbn: '0-306-40615-2', description: book.description,
  }] }) + '</script>';
  const parsed = parseBook(html, source.url);
  assert.equal(parsed.author, book.author);
  assert.equal(parsed.isbn, book.isbn);
  assert.equal(sameBook(parsed, book), true);
  assert.equal(sameBook(parsed, { ...book, isbn: '9780306406164' }), false);
  assert.equal(publicUrl('http://127.0.0.1'), null);
  const used = '<meta property="og:title" content="[중고] 달의 바다"><a href="/" class="Ere_sub2_title">정한아</a>&nbsp;(지은이)';
  const aladin = parseBook(used, 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=269590512');
  assert.equal(aladin.title, '달의 바다');
  assert.equal(aladin.author, '정한아');
});

test('짧은 서점 소개에 대체 출처를 더하고 불확실한 후보는 확인을 받는다', async () => {
  const additional = { ...book, sources: [{ url: 'https://www.aladin.co.kr/shop/item/123', label: '알라딘' }] };
  const available = { ready: true, search: async () => [additional] };
  const fetched = async () => ({ ...book, description: '' });
  const matched = await lookupBook({ url: source.url }, available, fetched);
  assert.equal(matched.confirmed, true);
  assert.equal(matched.candidates[0].sources.length, 2);
  const uncertain = await lookupBook({ url: source.url }, { ...available, search: async () => [
    { ...additional, author: '다른 저자', isbn: '9780306406164' }, additional,
  ] }, async () => null);
  assert.equal(uncertain.confirmed, false);
  assert.equal(uncertain.candidates.length, 2);
  const partial = await lookupBook({ url: source.url }, { ready: false }, fetched);
  assert.equal(partial.confirmed, true);
});

test('교보문고 오류 페이지에서도 요청한 상품의 데이터만 읽는다', () => {
  const url = 'https://product.kyobobook.co.kr/detail/S000000000001';
  const payload = { data: {
    top: { saleCmdtId: 'S000000000001', title: '부엌 이야기', category: [{ label: '한국에세이' }],
      authors: [{ role: { roleCodeName: '저자(글)' }, info: [{ chrcName: '샘플 저자' }] }] },
    summary: { basicInfo: { isbn: '9780306406157' }, intro: { explanation: [{ content: '집밥 이야기' }] } },
  } };
  const fragment = '5:' + JSON.stringify([payload]) + '\n';
  const html = '<script>self.__next_f.push([1,' + JSON.stringify(fragment) + '])</script>';
  const result = parseBook(html, url, { requireProductData: true });
  assert.equal(result.title, '부엌 이야기');
  assert.equal(result.author, '샘플 저자');
  assert.equal(result.isbn, '9780306406157');
  assert.equal(result.genre, 'nonfiction');
  assert.equal(parseBook(html, url.replace(/1$/, '2'), { requireProductData: true }), null);
  assert.equal(parseBook('<meta property="og:title" content="상품상세 - 교보문고">', url, { requireProductData: true }), null);
});

test('명확한 음성 요청을 인용과 부정에서 구분한다', () => {
  for (const phrase of ['이제 서평 써줘!', '그럼 바로 서평을 작성해 주세요.', '이제 서편 쇼죠']) {
    assert.equal(directDraft(phrase), true, phrase);
  }
  for (const phrase of ['나중에 서평 써줘', '서평 써주지 마', '주인공이 “이제 서평 써줘”라고 말했어요']) {
    assert.equal(directDraft(phrase), false, phrase);
  }
});

test('음성 API 요청과 오디오 청크 처리', async () => {
  const pcm = Buffer.from([1, 2, 3, 4]);
  const calls = [];
  class Socket extends EventTarget {
    constructor(url, options) {
      super();
      assert.match(url, /gpt-realtime-2.1-mini$/);
      assert.equal(options.headers.Authorization, 'Bearer fake');
      queueMicrotask(() => this.event({ type: 'session.created' }));
    }
    event(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
    send(value) {
      const event = JSON.parse(value);
      calls.push(event);
      if (event.type === 'session.update') this.event({ type: 'session.updated' });
      else {
        this.event({ type: 'response.output_audio.delta', delta: pcm.toString('base64') });
        this.event({ type: 'response.done', response: { status: 'completed' } });
      }
    }
    close() {}
  }
  const provider = openAI({ OPENAI_API_KEY: 'fake' }, async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(init.body.get('language'), 'ko');
    assert.equal(Buffer.from(await init.body.get('file').arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
    return Response.json({ text: '이제 서평 써줘' });
  }, Socket);
  assert.equal(await provider.transcribe(pcm), '이제 서평 써줘');
  assert.deepEqual(await provider.speak('안녕하세요'), pcm);
  assert.match(calls[1].response.instructions, /안녕하세요/);
});

test('세션 생성부터 브리핑, 전사, 질문, 초안, 저장과 복구까지', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'booktalk-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const pcm = Buffer.from([1, 2, 3, 4]);
  let decided = 0;
  const provider = { ready: true, search: async () => [], briefing: async (input) => input.description,
    speak: async () => pcm, transcribe: async () => '마음이 불편했어요.',
    decide: async () => { decided++; return { action: 'ask', reply: '어떤 느낌의 불편함이었나요?' }; },
    review: async () => '마음이 불편했어요.\n\n가나다의 『샘플 소설』.' };
  const server = await startServer({ workspace, provider, token: 'test-token', fetchBook: async () => book });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const send = (path, method = 'GET', data, auth = true) => fetch(base + path, {
    method, headers: { ...(auth ? { Authorization: 'Bearer test-token' } : {}),
      ...(data != null && !Buffer.isBuffer(data) && typeof data !== 'string' ? { 'Content-Type': 'application/json' } : {}) },
    body: data == null || typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data),
  });
  const create = async () => {
    const id = randomUUID();
    const response = await send('/sessions', 'POST', { id, book });
    assert.equal(response.status, 201);
    return '/sessions/' + id;
  };
  assert.equal((await send('/sessions', 'GET', undefined, false)).status, 401);
  assert.equal((await (await send('/books', 'POST', { url: source.url })).json()).candidates[0].title, book.title);
  const session = await create();
  const { text: brief } = await (await send(session + '/brief', 'POST', {})).json();
  assert.match(brief, /샘플 소설.*가나다.*친구/);
  assert.match(brief, /어떤 느낌이 가장 오래/);
  const { text: impression } = await (await send(session + '/transcribe', 'POST', pcm)).json();
  const turns = [{ role: 'user', text: impression }];
  assert.match((await (await send(session + '/next', 'POST', { turns })).json()).reply, /불편함/);
  turns.push({ role: 'user', text: '이제 서평 써줘' });
  assert.equal((await (await send(session + '/next', 'POST', { turns })).json()).action, 'draft');
  assert.equal(decided, 1);
  const { text } = await (await send(session + '/draft', 'POST', { turns })).json();
  assert.match(text, /^마음이 불편했어요/);
  assert.equal((await send(session + '/review', 'PUT', text)).status, 200);
  await send(session + '/review', 'PUT', '재시도는 저장된 초안을 덮지 않는다');
  assert.equal(await (await send(session + '/review')).text(), text);
  assert.equal((await send(session + '/part?index=0', 'PUT', pcm)).status, 200);
  assert.equal((await send(session + '/part?index=0', 'PUT', pcm)).status, 200);
  assert.equal((await send(session + '/finalize', 'POST', { expected: 2 })).status, 409);
  const host = Buffer.from(await (await send(session + '/speak', 'POST', { text: brief })).arrayBuffer());
  await send(session + '/part?index=1', 'PUT', host);
  const result = await (await send(session + '/finalize', 'POST', { expected: 2 })).json();
  const audio = Buffer.from(await (await send(session + '/audio')).arrayBuffer());
  assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
  assert.deepEqual(audio.subarray(44), Buffer.concat([pcm, pcm]));
  assert.deepEqual(await readFile(join(workspace, result.path)), audio);
  const secondSession = await create();
  await send(secondSession + '/part?index=0', 'PUT', pcm);
  assert.equal((await send(secondSession + '/finalize', 'POST', {})).status, 200);
  const sessions = await (await send('/sessions')).json();
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter((entry) => entry.audio).length, 2);
  assert.equal(sessions.filter((entry) => entry.review).length, 1);
  assert.equal(sessions.filter((entry) => entry.parts).length, 0);
});
