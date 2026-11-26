import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_BIBLE_BOOKS } from '../src/data/bibleBooksData.ts';
import type { BibleBook } from '../src/types.ts';
import {
  BIBLICA_NPIONCB_ATTRIBUTION,
  detectBookMention,
  expandQueryToNepaliTokens,
  extractScriptureReferences,
  normalizeNepaliSearchString,
  toNepaliDigits,
} from '../src/utils/bibleReferenceParser.ts';

interface RawVerseItem {
  b: string;
  c: number;
  v: number;
  t: string;
}

interface IndexedVerseItem extends RawVerseItem {
  norm: string;
}

interface BibleVersesDatasetJson {
  translation_id: string;
  title_ne: string;
  title_en: string;
  license: string;
  attribution: string;
  source_url: string;
  imported_at: string;
  total_books: number;
  total_chapters: number;
  total_verses: number;
  verses: RawVerseItem[];
}

export interface ScripturePassageMatch {
  book_id: string;
  book_nepali: string;
  book_english: string;
  chapter: number;
  verse: number;
  reference_ne: string;
  reference_en: string;
  text: string;
  match_type: 'exact_reference' | 'chapter_excerpt' | 'keyword_match';
}

interface BibleVerseIndexState {
  ready: boolean;
  meta: Omit<BibleVersesDatasetJson, 'verses'>;
  allVerses: IndexedVerseItem[];
  byBookChapter: Map<string, IndexedVerseItem[]>;
  chaptersByBook: Map<string, number[]>;
}

let cachedIndex: BibleVerseIndexState | null = null;

function loadBibleIndex(): BibleVerseIndexState {
  if (cachedIndex) return cachedIndex;

  const filePath = path.resolve(process.cwd(), 'data', 'nepali_bible_verses.json');
  if (!fs.existsSync(filePath)) {
    cachedIndex = {
      ready: false,
      meta: {
        translation_id: 'npioncb',
        title_ne: 'Biblica® नेपाली समकालीन सर्वसुलभ संस्करण™',
        title_en: 'Biblica® Open Nepali Contemporary Version™',
        license: 'CC BY-SA 4.0',
        attribution: BIBLICA_NPIONCB_ATTRIBUTION,
        source_url: 'https://ebible.org/find/details.php?id=npioncb',
        imported_at: '',
        total_books: 0,
        total_chapters: 0,
        total_verses: 0,
      },
      allVerses: [],
      byBookChapter: new Map(),
      chaptersByBook: new Map(),
    };
    return cachedIndex;
  }

  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BibleVersesDatasetJson;
  const byBookChapter = new Map<string, IndexedVerseItem[]>();
  const chaptersByBookSets = new Map<string, Set<number>>();
  const allVerses: IndexedVerseItem[] = [];

  for (const row of parsed.verses || []) {
    const item: IndexedVerseItem = {
      b: row.b,
      c: row.c,
      v: row.v,
      t: row.t,
      norm: normalizeNepaliSearchString(row.t),
    };
    allVerses.push(item);
    const key = `${row.b}:${row.c}`;
    let list = byBookChapter.get(key);
    if (!list) {
      list = [];
      byBookChapter.set(key, list);
    }
    list.push(item);

    let cSet = chaptersByBookSets.get(row.b);
    if (!cSet) {
      cSet = new Set<number>();
      chaptersByBookSets.set(row.b, cSet);
    }
    cSet.add(row.c);
  }

  const chaptersByBook = new Map<string, number[]>();
  for (const [bookId, set] of chaptersByBookSets.entries()) {
    chaptersByBook.set(
      bookId,
      Array.from(set).sort((a, b) => a - b)
    );
  }

  cachedIndex = {
    ready: allVerses.length > 0,
    meta: {
      translation_id: parsed.translation_id,
      title_ne: parsed.title_ne,
      title_en: parsed.title_en,
      license: parsed.license,
      attribution: parsed.attribution || BIBLICA_NPIONCB_ATTRIBUTION,
      source_url: parsed.source_url,
      imported_at: parsed.imported_at,
      total_books: parsed.total_books,
      total_chapters: parsed.total_chapters,
      total_verses: parsed.total_verses,
    },
    allVerses,
    byBookChapter,
    chaptersByBook,
  };
  return cachedIndex;
}

export function getBibleVersesStatus() {
  const idx = loadBibleIndex();
  const chaptersCountByBook: Record<string, number> = {};
  for (const [bId, chaps] of idx.chaptersByBook.entries()) {
    chaptersCountByBook[bId] = chaps.length;
  }
  return {
    ready: idx.ready,
    ...idx.meta,
    chaptersCountByBook,
  };
}

export function getChapterVerses(
  bookId: string,
  chapter: number,
  books: BibleBook[] = INITIAL_BIBLE_BOOKS
) {
  const idx = loadBibleIndex();
  const book = books.find((b) => b.book_id === bookId);
  const verses = idx.byBookChapter.get(`${bookId}:${chapter}`) || [];
  return {
    book_id: bookId,
    book_nepali: book?.nepali_name || bookId,
    book_english: book?.english_name || bookId,
    chapter,
    total_chapters: (idx.chaptersByBook.get(bookId) || []).length,
    attribution: idx.meta.attribution,
    verses: verses.map((v) => ({
      verse: v.v,
      text: v.t,
    })),
  };
}

export function lookupScripturePassages(
  query: string,
  books: BibleBook[] = INITIAL_BIBLE_BOOKS,
  preferredBookId?: string,
  limit = 10
): ScripturePassageMatch[] {
  const idx = loadBibleIndex();
  if (!idx.ready) return [];

  const bookMap = new Map(books.map((b) => [b.book_id, b]));
  const results: ScripturePassageMatch[] = [];
  const seenKeys = new Set<string>();

  const pushVerse = (
    item: IndexedVerseItem,
    matchType: ScripturePassageMatch['match_type']
  ) => {
    const key = `${item.b}:${item.c}:${item.v}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const b = bookMap.get(item.b);
    const bNe = b?.nepali_name || item.b;
    const bEn = b?.english_name || item.b;
    results.push({
      book_id: item.b,
      book_nepali: bNe,
      book_english: bEn,
      chapter: item.c,
      verse: item.v,
      reference_ne: `${bNe} ${toNepaliDigits(item.c)}:${toNepaliDigits(item.v)}`,
      reference_en: `${bEn} ${item.c}:${item.v}`,
      text: item.t,
      match_type: matchType,
    });
  };

  // 1. Exact Scripture Reference Detection across all 66 books (Nepali & English)
  const effectivePreferred =
    preferredBookId && preferredBookId !== 'ALL' && preferredBookId !== 'whole_bible'
      ? preferredBookId
      : undefined;
  const refs = extractScriptureReferences(query, books, effectivePreferred);

  for (const ref of refs) {
    const chapVerses = idx.byBookChapter.get(`${ref.book_id}:${ref.chapter}`) || [];
    if (chapVerses.length === 0) continue;

    if (ref.verseStart !== undefined) {
      const endV = Math.min(ref.verseEnd ?? ref.verseStart, ref.verseStart + 11);
      for (const item of chapVerses) {
        if (item.v >= ref.verseStart && item.v <= endV) {
          pushVerse(item, 'exact_reference');
        }
      }
    } else {
      // Whole chapter asked (e.g. "भजनसंग्रह २३" or "Genesis 1")
      const maxChapterVerses = chapVerses.length <= 18 ? chapVerses.length : 12;
      for (const item of chapVerses.slice(0, maxChapterVerses)) {
        pushVerse(item, 'chapter_excerpt');
      }
    }
  }

  if (results.length >= limit) {
    return results.slice(0, limit);
  }

  // 2. Bilingual Keyword Search across all 31,094 verses
  const tokens = expandQueryToNepaliTokens(query);
  if (tokens.length === 0) {
    return results.slice(0, limit);
  }

  const mentionedBook = detectBookMention(query, books) || effectivePreferred;
  const scored: Array<{ item: IndexedVerseItem; score: number }> = [];

  for (const item of idx.allVerses) {
    if (seenKeys.has(`${item.b}:${item.c}:${item.v}`)) continue;
    let matchedCount = 0;
    let score = 0;
    for (const tok of tokens) {
      if (item.norm.includes(tok)) {
        matchedCount += 1;
        score += tok.length >= 4 ? 4 : 2;
      }
    }
    if (matchedCount === 0) continue;
    if (mentionedBook && item.b === mentionedBook) {
      score += 5;
    }
    // Bonus for hitting multiple distinct query concepts in a single verse
    if (matchedCount >= 2) {
      score += matchedCount * 3;
    }
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const remainingSlots = Math.max(0, limit - results.length);
  for (const { item } of scored.slice(0, remainingSlots)) {
    pushVerse(item, 'keyword_match');
  }

  return results;
}
