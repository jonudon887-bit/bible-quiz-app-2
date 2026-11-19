import type { QuizQuestion } from '../types.ts';

export const BIBLE_BOOK_CHAPTER_COUNTS: Record<string, number> = {
  // Old Testament (39 books)
  genesis: 50,
  exodus: 40,
  leviticus: 27,
  numbers: 36,
  deuteronomy: 34,
  joshua: 24,
  judges: 21,
  ruth: 4,
  '1_samuel': 31,
  '2_samuel': 24,
  '1_kings': 22,
  '2_kings': 25,
  '1_chronicles': 29,
  '2_chronicles': 36,
  ezra: 10,
  nehemiah: 13,
  esther: 10,
  job: 42,
  psalms: 150,
  proverbs: 31,
  ecclesiastes: 12,
  song_of_solomon: 8,
  isaiah: 66,
  jeremiah: 52,
  lamentations: 5,
  ezekiel: 48,
  daniel: 12,
  hosea: 14,
  joel: 3,
  amos: 9,
  obadiah: 1,
  jonah: 4,
  micah: 7,
  nahum: 3,
  habakkuk: 3,
  zephaniah: 3,
  haggai: 2,
  zechariah: 14,
  malachi: 4,
  // New Testament (27 books)
  matthew: 28,
  mark: 16,
  luke: 24,
  john: 21,
  acts: 28,
  romans: 16,
  '1_corinthians': 16,
  '2_corinthians': 13,
  galatians: 6,
  ephesians: 6,
  philippians: 4,
  colossians: 4,
  '1_thessalonians': 5,
  '2_thessalonians': 3,
  '1_timothy': 6,
  '2_timothy': 4,
  titus: 3,
  philemon: 1,
  hebrews: 13,
  james: 5,
  '1_peter': 5,
  '2_peter': 3,
  '1_john': 5,
  '2_john': 1,
  '3_john': 1,
  jude: 1,
  revelation: 22,
};

export function getBookChapterCount(bookId: string): number {
  return BIBLE_BOOK_CHAPTER_COUNTS[bookId] ?? 1;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function normalizeDigits(input: string): string {
  return input.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

export function extractChapterFromRef(chapterRef: string | undefined, maxChapters: number): number | null {
  if (!chapterRef) return null;
  const normalized = normalizeDigits(chapterRef);
  // Strip leading numbered book prefixes like "1 Samuel" / "2 Kings" before finding chapter number
  const withoutBookPrefix = normalized.replace(/^\s*[1-3]\s+[^\d]+/, '');
  const match = withoutBookPrefix.match(/(\d{1,3})/);
  if (!match) return null;
  const ch = Number.parseInt(match[1], 10);
  if (!Number.isFinite(ch) || ch < 1 || ch > maxChapters) return null;
  return ch;
}

export function extractChaptersFromQuestions(
  questions: QuizQuestion[],
  maxChapters: number
): number[] {
  const found = new Set<number>();
  for (const q of questions) {
    const ch = extractChapterFromRef(q.chapter_ref, maxChapters);
    if (ch !== null) found.add(ch);
  }
  return Array.from(found).sort((a, b) => a - b);
}
