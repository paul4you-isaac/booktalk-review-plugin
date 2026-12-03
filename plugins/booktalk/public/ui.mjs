import { audioContext, capture, play } from './capture.mjs';
import { continuationNote } from './handoff.mjs';

const $ = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
const token = fragment.get('key') || sessionStorage.getItem('booktalk-key') || '';
if (token) sessionStorage.setItem('booktalk-key', token);
if (location.hash) history.replaceState(null, '', location.pathname);

let ready = false;
let current;
let context;
let busy = false;
let recording;
let recordingTimer;
let retryTurn;
let revision = 0;
let archiveUrls = [];

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, handler, className = 'quiet') {
  const element = node('button', text, className);
  element.type = 'button';
  element.addEventListener('click', handler);
  return element;
}

async function request(path, { method = 'GET', data, raw, response = 'json' } = {}) {
  const result = await fetch('/api' + path, {
    method, headers: { Authorization: 'Bearer ' + token,
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? raw : JSON.stringify(data),
  }).catch(() => { throw new Error('서비스 연결이 끊겼습니다. 저장된 녹음은 책별 기록에서 복구할 수 있습니다. 연결 후 다시 시도해 주세요.'); });
  if (!result.ok) {
    const failure = await result.json().catch(() => ({}));
    throw new Error(failure.error || '요청에 실패했습니다. 다시 시도해 주세요.');
  }
  return result[response]();
}

const post = (path, data = {}, response) => request(path, { method: 'POST', data, response });
const put = (path, raw) => request(path, { method: 'PUT', raw });
const endpoint = (entry, action = '') => '/sessions/' + entry.id + (action ? '/' + action : '');
const sourceList = (sources) => (sources ?? []).map(({ url, label }) => {
  const link = node('a', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const item = node('li');
  item.append(link);
  return item;
});

function setState(text) { $('state').textContent = text; }

async function run(action) {
  if (busy || recording) return;
  busy = true;
  renderControls();
  try { await action(); } catch (error) { setState(error.message); }
  finally { busy = false; renderControls(); }
}

function renderControls() {
  if (!current) return;
  const active = current.phase === 'talk';
  $('start').hidden = current.phase !== 'ready';
  $('start').disabled = busy || !ready;
  $('start').textContent = busy && current.phase === 'ready' ? '브리핑 준비 중…' : '브리핑 듣기';
  $('speak').hidden = !active || !!recording;
  $('speak').disabled = busy;
  $('end-turn').hidden = !recording;
  $('draft').hidden = !active || !!recording;
  $('draft').disabled = busy;
  $('retry-turn').hidden = !retryTurn || !!recording;
  $('retry-turn').disabled = busy;
  $('new-book').disabled = busy || !!recording;
  $('type-turn').hidden = !active || !!recording;
  $('typed').disabled = busy;
  $('turn-form').querySelector('button').disabled = busy;
}

async function lookup(criteria) {
  const version = ++revision;
  const status = $('lookup-status');
  const triggers = [$('lookup'), $('book-search')].map((form) => form.querySelector('button'));
  status.hidden = false;
  status.textContent = '책 소개를 확인하고 있어요…';
  for (const trigger of triggers) trigger.disabled = true;
  $('candidates').replaceChildren();
  try {
    const { candidates, confirmed } = await post('/books', criteria);
    if (version !== revision) return;
    if (criteria.url && confirmed && candidates[0]) {
      selectBook(candidates[0]);
      status.hidden = true;
      return;
    }
    if (candidates.length) {
      status.textContent = '책 정보를 확인한 뒤 해당 책을 골라 주세요.';
      for (const book of candidates) {
        const label = [book.title, book.author, book.publisher, book.isbn && 'ISBN ' + book.isbn].filter(Boolean).join(' · ');
        const candidate = node('div');
        const sources = node('ul', null, 'sources');
        sources.append(...sourceList(book.sources));
        candidate.append(button(label, () => selectBook(book), 'outline candidate'));
        if (!criteria.url && book.description) candidate.append(node('p', book.description, 'status'));
        candidate.append(sources);
        $('candidates').append(candidate);
      }
      if (candidates.length === 1 && !candidates[0].author) {
        $('manual-form').elements.title.value = candidates[0].title;
        $('manual-form').elements.description.value = candidates[0].description;
        $('manual').open = true;
        status.textContent = '저자를 확인하기 어려웠어요. 아는 정보를 채우거나 확인된 제목으로 계속해 주세요.';
      }
    } else if (criteria.url) {
      status.textContent = '링크에서 제목과 저자를 확인하기 어려웠어요. 책 정보를 직접 입력해 주세요.';
      $('manual').open = true;
    } else {
      status.textContent = ready ? '확인할 수 있는 서점 상품을 찾지 못했어요. 저자와 제목을 확인하거나 서점 링크를 넣어 주세요.'
        : '서점 검색을 사용하려면 음성 서비스에 OPENAI_API_KEY를 설정해 주세요.';
    }
  } catch (error) {
    if (version === revision) status.textContent = error.message;
  } finally { for (const trigger of triggers) trigger.disabled = false; }
}

function selectBook(book) {
  revision++;
  $('candidates').replaceChildren();
  $('lookup-status').hidden = true;
  current = { id: crypto.randomUUID(), book, phase: 'ready', turns: [], offered: false,
    nextPart: 0, unsavedParts: new Map(), reviewText: '', briefing: '', audioDone: false };
  retryTurn = null;
  $('setup').hidden = true;
  $('discussion').hidden = false;
  $('book-title').textContent = book.title;
  $('book-author').textContent = book.author || '저자 미확인';
  $('sources').replaceChildren(...sourceList(book.sources));
  $('key-note').hidden = ready;
  $('transcript').replaceChildren();
  $('review').hidden = true;
  $('type-turn').open = false;
  $('typed').value = '';
  $('saving').hidden = true;
  $('retry-audio').hidden = true;
  $('retry-review').hidden = true;
  $('handoff').open = false;
  $('handoff-notes').value = '';
  clearHandoffPreview();
  setState('');
  renderControls();
  $('book-title').tabIndex = -1;
  $('book-title').focus();
}

function clearHandoffPreview() {
  $('handoff-preview').value = '';
  $('handoff-preview').hidden = true;
  $('handoff-preview-label').hidden = true;
  $('copy-handoff').hidden = true;
  $('handoff-status').textContent = '';
}

function addTurn(entry, role, text) {
  entry.turns.push({ role, text });
  const turn = node('div', null, 'turn ' + role);
  turn.append(node('b', role === 'host' ? '진행자' : '나'), node('p', text));
  $('transcript').append(turn);
}

async function syncParts(entry) {
  for (const [index, bytes] of entry.unsavedParts) {
    await put(endpoint(entry, 'part') + '?index=' + index, bytes);
    entry.unsavedParts.delete(index);
  }
}

async function addPart(entry, bytes) {
  if (!bytes.size) return;
  entry.unsavedParts.set(entry.nextPart++, bytes);
  $('saving').hidden = false;
  $('audio-status').textContent = '대화 녹음 저장 중…';
  try {
    await syncParts(entry);
    $('audio-status').textContent = '이전 발화까지 임시 저장됨';
  } catch {
    $('audio-status').textContent = '일부 녹음이 이 탭에만 남아 있습니다. 연결을 확인해 주세요.';
  }
}

async function say(entry, text) {
  retryTurn = null;
  const speak = async () => {
    setState('진행자 음성을 준비하고 있어요…');
    try {
      const bytes = await post(endpoint(entry, 'speak'), { text }, 'arrayBuffer');
      const checkpoint = addPart(entry, new Blob([bytes]));
      await play(context, bytes).catch(() => setState('음성이 재생되지 않았습니다. 화면에서 진행자의 말을 읽을 수 있어요.'));
      await checkpoint;
      if ($('state').textContent.startsWith('진행자 음성')) setState('준비되면 말하기를 눌러 주세요.');
    } catch (error) {
      retryTurn = speak;
      setState(error.message + ' 화면에서 진행자의 말을 읽고 이어갈 수 있어요.');
    }
  };
  addTurn(entry, 'host', text);
  await speak();
}

async function startDiscussion() {
  const entry = current;
  setState('책 브리핑을 준비하고 있어요…');
  context ??= await audioContext();
  const session = await post('/sessions', { id: entry.id, book: entry.book });
  entry.book = session.book;
  const { text, briefing } = await post(endpoint(entry, 'brief'));
  entry.briefing = briefing ?? '';
  clearHandoffPreview();
  entry.phase = 'talk';
  await say(entry, text);
  void refreshLibrary();
}

async function startTurn() {
  retryTurn = null;
  try {
    recording = await capture(context);
    setState('● 녹음 중입니다. 다 말하면 말하기 끝내기를 눌러 주세요.');
    recordingTimer = setTimeout(endTurn, (5 * 60 - 3) * 1000);
  } catch {
    setState('마이크를 열 수 없습니다. 주소창에서 권한과 입력 장치를 확인하거나 텍스트로 답해 주세요.');
  }
}

function endTurn() {
  if (!recording) return;
  clearTimeout(recordingTimer);
  const mic = recording;
  recording = null;
  void run(async () => {
    setState('말씀하신 내용을 확인하고 있어요…');
    const speech = await mic.stop();
    if (speech.size < 4800) { setState('목소리가 너무 짧게 녹음됐어요. 다시 말해 주세요.'); return; }
    const entry = current;
    const readSpeech = async () => {
      setState('말씀하신 내용을 확인하고 있어요…');
      let text;
      try { ({ text } = await request(endpoint(entry, 'transcribe'), { method: 'POST', raw: speech })); }
      catch (error) { retryTurn = readSpeech; setState(error.message); return; }
      retryTurn = null;
      if (text) await submit(entry, text);
      else setState('말씀을 알아듣지 못했어요. 다시 말해 주세요.');
    };
    await addPart(entry, speech);
    await readSpeech();
  });
}

async function submit(entry, text) {
  retryTurn = null;
  addTurn(entry, 'user', text);
  const advance = async () => {
    setState('답을 듣고 다음 이야기를 준비하고 있어요…');
    let step;
    try {
      step = await post(endpoint(entry, 'next'), { turns: entry.turns, offered: entry.offered });
    } catch (error) { retryTurn = advance; setState(error.message); return; }
    retryTurn = null;
    if (step.action === 'draft') return finish(entry);
    entry.offered ||= step.action === 'offer';
    if (step.reply?.trim()) await say(entry, step.reply.trim());
    else setState('준비되면 말을 이어가 주세요.');
  };
  await advance();
}

async function saveAudio(entry) {
  if (entry.audioDone) return;
  if (!entry.nextPart) {
    $('saving').hidden = false;
    $('audio-status').textContent = '이 세션에 저장할 음성 녹음이 없습니다.';
    return;
  }
  const status = $('audio-status');
  const retry = $('retry-audio');
  $('saving').hidden = false;
  retry.hidden = true;
  status.textContent = '녹음 파일 저장 중…';
  try {
    await syncParts(entry);
    const { path } = await post(endpoint(entry, 'finalize'), { expected: entry.nextPart });
    entry.audioDone = true;
    status.textContent = '녹음 저장 완료 · ' + path;
  } catch (error) {
    status.textContent = '녹음 저장 실패 · ' + error.message;
    retry.hidden = false;
  }
}

async function saveReview(entry) {
  const status = $('review-status');
  const retry = $('retry-review');
  retry.hidden = true;
  status.textContent = entry.reviewText ? '서평 저장 중…' : '서평 작성 중…';
  try {
    if (!entry.reviewText) {
      ({ text: entry.reviewText } = await post(endpoint(entry, 'draft'), { turns: entry.turns }));
      $('review-text').textContent = entry.reviewText;
      $('copy').disabled = false;
    }
    const { path } = await put(endpoint(entry, 'review'), entry.reviewText);
    status.textContent = '서평 저장 완료 · ' + path;
  } catch (error) {
    status.textContent = (entry.reviewText ? '서평 저장 실패 · ' : '서평 작성 실패 · ') + error.message;
    retry.textContent = entry.reviewText ? '서평 저장 재시도' : '서평 작성 재시도';
    retry.hidden = false;
  }
}

async function finish(entry) {
  retryTurn = null;
  entry.phase = 'review';
  $('review').hidden = false;
  $('review-text').textContent = '';
  $('copy').disabled = true;
  setState('');
  renderControls();
  await Promise.all([saveAudio(entry), saveReview(entry)]);
  void refreshLibrary();
}

function bookKey(book) {
  return [book.title, book.author].map((value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).join('|');
}

async function refreshLibrary() {
  try {
    const entries = await request('/sessions');
    const library = $('library');
    const openGroups = new Set(Array.from(library.querySelectorAll('details[open]'), (element) => element.dataset.key));
    const groups = new Map();
    for (const entry of entries) {
      if (!entry.audio && !entry.review && !entry.parts) continue;
      const key = bookKey(entry.book);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    archiveUrls.forEach(URL.revokeObjectURL);
    archiveUrls = [];
    library.replaceChildren();
    $('archive-status').textContent = groups.size ? '' : '저장된 북토크가 없습니다.';
    for (const [key, list] of groups) {
      const group = node('details');
      group.dataset.key = key;
      group.open = openGroups.has(key);
      group.append(node('summary', list[0].book.title || '제목 미확인'));
      if (list[0].book.author) group.append(node('div', list[0].book.author, 'status'));
      for (const entry of list) group.append(archiveSession(entry));
      library.append(group);
    }
  } catch (error) { $('archive-status').textContent = error.message; }
}

function archiveSession(entry) {
  const session = node('div', null, 'session');
  const result = node('div');
  const isActive = current?.id === entry.id && current.phase === 'talk';
  const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt));
  session.append(node('div', date));
  async function load(trigger, action) {
    trigger.disabled = true;
    try { await action(); } catch (error) { result.textContent = error.message; }
    finally { trigger.disabled = false; }
  }
  if (entry.audio) session.append(button('녹음 듣기', (event) => load(event.currentTarget, async () => {
    const blob = await request(endpoint(entry, 'audio'), { response: 'blob' });
    if (!session.isConnected) return;
    const url = URL.createObjectURL(blob);
    archiveUrls.push(url);
    const player = node('audio');
    player.controls = true;
    player.src = url;
    result.replaceChildren(player);
    await player.play().catch(() => {});
  })));
  else if (entry.parts && !isActive) session.append(button('저장된 녹음 복구', (event) => load(event.currentTarget, async () => {
    await post(endpoint(entry, 'finalize'));
    await refreshLibrary();
  })));
  if (entry.review) session.append(button('서평 보기', (event) => load(event.currentTarget, async () => {
    result.replaceChildren(node('p', await request(endpoint(entry, 'review'), { response: 'text' }), 'old-review'));
  })));
  const sources = node('ul', null, 'sources');
  sources.append(...sourceList(entry.book.sources));
  session.append(result, sources);
  return session;
}

$('lookup').addEventListener('submit', (event) => { event.preventDefault(); void lookup({ url: $('book-url').value }); });
$('book-search').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const title = form.get('title').trim();
  const author = form.get('author').trim();
  if (title && author) void lookup({ hint: { title, author } });
});
$('manual-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const book = Object.fromEntries(new FormData(event.currentTarget));
  const hint = { title: book.title.trim(), author: book.author.trim() };
  if (!hint.title || !hint.author) return;
  if (book.description.trim()) selectBook({ ...book, ...hint, sources: [] });
  else void lookup({ hint });
});
$('start').addEventListener('click', () => run(startDiscussion));
$('speak').addEventListener('click', () => run(startTurn));
$('end-turn').addEventListener('click', endTurn);
$('draft').addEventListener('click', () => run(() => finish(current)));
$('retry-turn').addEventListener('click', () => { if (retryTurn) void run(retryTurn); });
$('retry-audio').addEventListener('click', () => run(async () => { await saveAudio(current); await refreshLibrary(); }));
$('retry-review').addEventListener('click', () => run(async () => { await saveReview(current); await refreshLibrary(); }));
$('new-book').addEventListener('click', () => run(async () => {
  if (current.nextPart && !current.audioDone) {
    await saveAudio(current);
    if (!current.audioDone) return;
  }
  current = null;
  $('setup').hidden = false;
  $('discussion').hidden = true;
  $('book-url').focus();
  await refreshLibrary();
}));
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(current.reviewText);
    $('copy').textContent = '복사됨';
    setTimeout(() => { $('copy').textContent = '글 복사'; }, 2300);
  } catch { $('review-status').textContent = '복사할 수 없습니다. 화면의 서평을 선택해 복사해 주세요.'; }
});
$('handoff-notes').addEventListener('input', clearHandoffPreview);
$('prepare-handoff').addEventListener('click', () => {
  $('handoff-preview').value = JSON.stringify(continuationNote({
    book: current.book, briefing: current.briefing, notes: $('handoff-notes').value,
  }), null, 2);
  $('handoff-preview').hidden = false;
  $('handoff-preview-label').hidden = false;
  $('copy-handoff').hidden = false;
  $('handoff-status').textContent = '내용을 확인한 뒤 ChatGPT의 북토크 서평 대화에 붙여 넣으세요.';
});
$('copy-handoff').addEventListener('click', async () => {
  const preview = $('handoff-preview');
  try {
    await navigator.clipboard.writeText(preview.value);
    $('handoff-status').textContent = '복사했습니다. 북토크 서평 대화에 붙여 넣으세요.';
  } catch {
    preview.select();
    $('handoff-status').textContent = '선택한 내용을 직접 복사해 주세요.';
  }
});
$('turn-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('typed').value.trim();
  if (!text) return;
  $('typed').value = '';
  void run(() => submit(current, text));
});
window.addEventListener('beforeunload', (event) => {
  if (recording || current?.unsavedParts.size || (current?.reviewText && !$('retry-review').hidden)) event.preventDefault();
});

try {
  ({ ready } = await request('/status'));
  void refreshLibrary();
  if (fragment.has('book')) {
    $('book-url').value = fragment.get('book');
    void lookup({ url: $('book-url').value });
  }
} catch (error) {
  $('archive-status').textContent = error.message;
}
