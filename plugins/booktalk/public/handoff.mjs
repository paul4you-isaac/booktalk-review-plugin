export function continuationNote({ book, briefing = '', notes = '' }) {
  const { title, author, isbn, publisher, genre, sources } = book;
  return {
    format: 'booktalk-review/v1',
    book: {
      title, author, isbn, publisher, genre,
      sources: (sources ?? []).map(({ url, label }) => ({ url, label })),
    },
    briefing,
    readerNotes: notes.trim(),
  };
}
