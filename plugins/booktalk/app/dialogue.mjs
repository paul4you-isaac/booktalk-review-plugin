export const firstQuestion = '책을 덮고 어떤 느낌이 가장 오래 남았어요?';

export function directDraft(text) {
  const normal = text.normalize('NFKC').replace(/[.!?。！？~]+$/g, '').trim();
  const request = /^(?:그럼\s*|이제\s*|네\s*[,，]?\s*)*(?:지금\s*)?(?:바로\s*)?(?:서평|서편|리뷰|독후감|초안)(?:을|은|부터)?\s*(?:좀\s*)?(?:(?:써\s*|작성해\s*|만들어\s*)(?:주(?:세요|실래요)|줘(?:요)?|주시겠어요)|(?:쇼죠|써\s*봐(?:요)?))$/u;
  return request.test(normal);
}

export function briefText(book, description) {
  return [
    book.title ? '오늘 이야기할 책은 『' + book.title + '』입니다.' : '',
    book.author ? '저자는 ' + book.author + '입니다.' : '',
    description || (book.title ? '확인된 책 정보부터 짚어봤어요.' : '기억에 남은 이야기부터 시작해 볼게요.'),
  ].filter(Boolean).join(' ');
}

export function emptyReview(book) {
  const line = [book.title && '『' + book.title + '』', book.author && book.author + ' 지음'].filter(Boolean).join(' · ');
  return [line, '[내 감상과 가장 오래 남은 장면을 여기에 적어 주세요.]'].filter(Boolean).join('\n\n');
}
