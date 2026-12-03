export const stores = ['aladin.co.kr', 'yes24.com', 'kyobobook.co.kr'];
const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function decode(value) {
  return tidy(value?.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, key) => {
    if (!key.startsWith('#')) return entities[key] ?? all;
    const number = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : all;
  }));
}

export function publicUrl(input) {
  try {
    const url = new URL(input);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!url.hostname.includes('.') || /^(?:\d+\.){3}\d+$/.test(url.hostname)
      || /\.(?:localhost|local|internal|test|invalid)$/i.test(url.hostname)) return null;
    url.hash = '';
    return url;
  } catch { return null; }
}

function storeUrl(input) {
  const url = publicUrl(input);
  if (!url || !stores.some((store) => url.hostname === store || url.hostname.endsWith('.' + store))) return null;
  url.protocol = 'https:';
  return url;
}

function bookNodes(value) {
  if (Array.isArray(value)) return value.flatMap(bookNodes);
  if (!value || typeof value !== 'object') return [];
  return [...([value['@type']].flat().includes('Book') ? [value] : []), ...bookNodes(value['@graph']), ...bookNodes(value.mainEntity)];
}

function kyoboProductId(url) {
  const link = new URL(url);
  return link.hostname === 'product.kyobobook.co.kr' ? link.pathname.match(/^\/detail\/([\w-]+)\/?$/)?.[1] : undefined;
}

function kyoboProduct(html, id) {
  const payload = Array.from(html.matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g), ([, chunk]) => {
    try { return JSON.parse(chunk); } catch { return ''; }
  }).join('');
  function find(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.top?.saleCmdtId === id) return node;
    for (const child of Object.values(node)) {
      const item = find(child);
      if (item) return item;
    }
    return null;
  }
  for (const line of payload.split('\n')) {
    if (!line.includes('"saleCmdtId":"' + id + '"')) continue;
    try {
      const product = find(JSON.parse(line.slice(line.indexOf(':') + 1)));
      if (product?.top.title) return product;
    } catch { /* Some React Flight rows are module references, without JSON data. */ }
  }
  return null;
}

export function parseBook(html, url, { requireProductData = false } = {}) {
  const meta = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries(Array.from(tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g),
      ([, name, double, single, naked]) => [name.toLowerCase(), double ?? single ?? naked]));
    const name = attrs.property ?? attrs.name;
    if (name && attrs.content) meta[name.toLowerCase()] = decode(attrs.content);
  }
  const nodes = [];
  for (const [, body] of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { nodes.push(...bookNodes(JSON.parse(body))); } catch { /* Sites may include invalid JSON-LD. */ }
  }
  const book = nodes[0] ?? {};
  const kyoboId = kyoboProductId(url);
  const kyobo = kyoboId ? kyoboProduct(html, kyoboId) : null;
  if (requireProductData && !kyobo) return null;
  const ogTitle = (meta['og:title'] ?? '').replace(/\s*[|–-]\s*(?:예스24|YES24|알라딘|교보문고)(?:\s.*)?$/i, '');
  const title = tidy(kyobo?.top.title || book.name || ogTitle).replace(/^\[(?:중고|전자책|eBook)\]\s*/i, '');
  const aladinAuthors = new URL(url).hostname.endsWith('.aladin.co.kr')
    ? Array.from(html.matchAll(/<a\b[^>]*class=["'][^"']*\bEre_sub2_title\b[^"']*["'][^>]*>([^<]+)<\/a>\s*(?:&nbsp;\s*)*\(지은이\)/g))
      .map(([, name]) => decode(name)).join(', ')
    : '';
  const kyoboAuthors = (kyobo?.top.authors ?? []).filter((item) => /^저자/.test(item.role?.roleCodeName ?? ''))
    .flatMap((item) => (item.info ?? []).map((person) => person.chrcName)).filter(Boolean).join(', ');
  const author = kyoboAuthors || [book.author].flat().map((item) => typeof item === 'string' ? item : item?.name).filter(Boolean).join(', ')
    || meta['book:author'] || meta.author || aladinAuthors;
  const kyoboIntro = (kyobo?.summary?.intro?.explanation ?? []).map((item) => item.content).filter(Boolean).join(' ');
  const description = decode(String(kyoboIntro || book.description || meta['og:description'] || meta.description || '').replace(/<[^>]*>/g, ' '));
  const isbn = isbnKey(kyobo?.summary?.basicInfo?.isbn || book.isbn || meta['book:isbn']);
  const publisher = (typeof book.publisher === 'string' ? book.publisher : book.publisher?.name)
    || meta['book:publisher'];
  const kyoboCategories = (kyobo?.top.category ?? []).map((item) => item.label);
  const categories = [book.genre, meta['article:section'], meta.keywords, ...kyoboCategories].flat().join(' ');
  const genre = /비소설|논픽션|non[- ]?fiction/i.test(categories) ? 'nonfiction'
    : /소설|fiction/i.test(categories) ? 'fiction' : /에세이|essays?/i.test(categories) ? 'nonfiction' : 'unknown';
  if (!title || /^(알라딘|예스24|YES24|교보문고|상품\s*상세)$/.test(title)) return null;
  return cleanBook({ title, author, publisher, description, isbn, genre, sources: [{ url, label: '입력한 서점' }] });
}

async function directLookup(input) {
  let url = storeUrl(input);
  for (let redirects = 0; url && redirects < 3; redirects++) {
    const result = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(6500) });
    if (result.status >= 300 && result.status < 400) {
      const location = result.headers.get('location');
      url = location ? storeUrl(new URL(location, url)) : null;
      continue;
    }
    const requireProductData = !result.ok && result.status === 500 && !!kyoboProductId(url);
    if ((!result.ok && !requireProductData) || !result.headers.get('content-type')?.includes('text/html')) return null;
    const chunks = [];
    let bytes = 0;
    const reader = result.body.getReader();
    while (bytes < 800_000) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      chunks.push(Buffer.from(value));
    }
    await reader.cancel().catch(() => {});
    return parseBook(Buffer.concat(chunks).toString('utf8'), url.href, { requireProductData });
  }
  return null;
}

function isbnKey(value) {
  const digits = tidy(value).replace(/[^\dX]/gi, '').toUpperCase();
  if (digits.length === 13) return digits;
  if (!/^\d{9}[\dX]$/.test(digits)) return '';
  const prefix = '978' + digits.slice(0, 9);
  const sum = [...prefix].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return prefix + ((10 - sum % 10) % 10);
}

const identity = (value) => tidy(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function sameBook(left, right) {
  const match = !!left.title && !!right.title && identity(left.title) === identity(right.title)
    && !!left.author && !!right.author && identity(left.author) === identity(right.author);
  if (left.isbn && right.isbn) return left.isbn === right.isbn && (!left.author || !right.author || match);
  return match;
}

export function cleanBook(value = {}) {
  return {
    title: tidy(value.title).slice(0, 200),
    author: tidy(value.author).slice(0, 200),
    publisher: tidy(value.publisher).slice(0, 200),
    description: tidy(value.description).slice(0, 2600),
    genre: ['fiction', 'nonfiction'].includes(value.genre) ? value.genre : 'unknown',
    isbn: isbnKey(value.isbn),
    sources: (Array.isArray(value.sources) ? value.sources : []).slice(0, 8).flatMap((item) => {
      const url = publicUrl(item?.url);
      return url ? [{ url: url.href, label: tidy(item.label).slice(0, 120) || url.hostname }] : [];
    }),
  };
}

export async function lookupBook({ url, hint = {} }, provider, fetchBook = directLookup) {
  const input = publicUrl(url);
  const primary = input ? await fetchBook(input.href).catch(() => null) : null;
  if (primary?.title && primary.author && primary.description.length >= 140) return { candidates: [primary], confirmed: true };
  const seed = cleanBook({ ...primary, title: primary?.title || hint.title, author: primary?.author || hint.author });
  let found = [];
  if (provider.ready && (input || (seed.title && seed.author))) {
    found = await provider.search(input?.href ?? '', seed).catch(() => []);
  }
  const candidates = found.map(cleanBook).filter((book) => book.title && book.author && book.sources.length);
  if (!input) {
    const retailerCandidates = candidates.filter((book) => book.sources.some(({ url }) => storeUrl(url)));
    const matching = retailerCandidates.filter((book) => sameBook(seed, book));
    return { candidates: matching.length ? matching : retailerCandidates, confirmed: false };
  }
  if (primary?.title && primary.author) {
    const matches = candidates.filter((book) => sameBook(primary, book));
    if (matches.length === 1) {
      const match = matches[0];
      const sources = [...new Map([...primary.sources, ...match.sources].map((source) => [source.url, source])).values()];
      return { candidates: [{ ...match, ...primary, genre: match.genre, isbn: primary.isbn || match.isbn,
        publisher: primary.publisher || match.publisher,
        description: match.description || primary.description, sources }], confirmed: true };
    }
    if (!matches.length && !candidates.length) return { candidates: [primary], confirmed: true };
    return { candidates: [primary, ...candidates], confirmed: false };
  }
  const exact = seed.title && seed.author ? candidates.filter((book) => sameBook(seed, book)) : [];
  if (exact.length === 1) return { candidates: exact, confirmed: true };
  if (input && candidates.length === 1 && candidates[0].sources.some(({ url }) => url === input.href)) {
    return { candidates, confirmed: true };
  }
  return { candidates: candidates.length ? candidates : seed.title ? [seed] : [], confirmed: false };
}
