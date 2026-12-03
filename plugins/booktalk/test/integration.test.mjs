import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupBook } from '../app/books.mjs';
import { continuationNote } from '../public/handoff.mjs';

const listing = { url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=123', label: '알라딘' };
const title = '종이 연못';
const author = '가람';
const book = {
  title, author, isbn: '9780306406157', publisher: '예시 출판사', genre: 'fiction', sources: [listing],
};

test('저자와 제목으로 서점에서 찾은 단일 판본도 승인 전에는 확정하지 않는다', async () => {
  const calls = [];
  const provider = { ready: true, search: async (url, seed) => {
    calls.push({ url, title: seed.title, author: seed.author });
    return [book];
  } };
  const result = await lookupBook({ hint: { author, title } }, provider);
  assert.deepEqual(calls, [{ url: '', title, author }]);
  assert.equal(result.confirmed, false);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].publisher, book.publisher);
  assert.deepEqual(result.candidates[0].sources, [listing]);
  assert.deepEqual(await lookupBook({ hint: { title } }, provider), { candidates: [], confirmed: false });
  assert.equal(calls.length, 1);
});

test('판본 후보를 모두 보여 주고 서점 근거 없는 검색 결과는 제외한다', async () => {
  const secondEdition = { ...book, isbn: '9780306406164' };
  const unsupported = { ...book, sources: [{ url: 'https://example.org/blog', label: '블로그' }] };
  const result = await lookupBook({ hint: { author, title } }, {
    ready: true, search: async () => [book, secondEdition, unsupported],
  });
  assert.deepEqual(result.candidates.map(({ isbn }) => isbn), [book.isbn, secondEdition.isbn]);
  assert.equal(result.confirmed, false);
});

test('이어 쓰기 메모에는 확인한 책 정보와 직접 선택한 메모만 담는다', () => {
  const note = continuationNote({
    book: { ...book, sources: [{ ...listing, token: '샘플 키' }], description: '사용하지 않은 책 소개' },
    briefing: '편지 한 통으로 이야기가 시작된다.',
    notes: ' 다시 읽고 싶었던 장면을 적었다. ',
    turns: ['개인 녹취'], audio: 'audio.wav', draft: '서평 초안',
  });
  const result = JSON.parse(JSON.stringify(note));
  assert.deepEqual(result, {
    format: 'booktalk-review/v1',
    book,
    briefing: '편지 한 통으로 이야기가 시작된다.',
    readerNotes: '다시 읽고 싶었던 장면을 적었다.',
  });
});
