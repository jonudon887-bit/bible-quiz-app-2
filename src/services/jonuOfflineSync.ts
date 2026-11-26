import { INITIAL_BIBLE_BOOKS, INITIAL_QUESTIONS } from '../data/bibleBooksData.ts';
import type { BibleBook, OfflineBookBundle, QuizQuestion } from '../types.ts';
import { apiRequest } from '../utils/api.ts';
import { jonuSqliteDb, type JonuLearningSummary } from '../utils/jonuSqliteDb.ts';
import { getOfflineBook, listOfflineBooks, saveOfflineBook } from '../utils/offlineDb.ts';

let syncInFlight: Promise<JonuLearningSummary> | null = null;
let versesSyncInFlight: Promise<void> | null = null;

async function decodeGzipOrPlainBytes(rawBytes: Uint8Array): Promise<string> {
  const isGzip = rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
  if (!isGzip) {
    return new TextDecoder('utf-8').decode(rawBytes);
  }
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([rawBytes as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  throw new Error('Gzip DecompressionStream is unavailable on this runtime.');
}

export async function ensureOfflineBibleVersesLoaded(): Promise<number> {
  const existingCount = await jonuSqliteDb.getBibleVersesCount();
  if (existingCount >= 30000) return existingCount;

  if (!versesSyncInFlight) {
    versesSyncInFlight = (async () => {
      try {
        let tsvText = '';
        if (typeof window === 'undefined') {
          const fs = await import('node:fs');
          const zlib = await import('node:zlib');
          const gzBytes = fs.readFileSync('public/data/nepali_bible_npioncb.tsv.gz');
          tsvText = zlib.gunzipSync(gzBytes).toString('utf8');
        } else {
          const res = await fetch('/data/nepali_bible_npioncb.tsv.gz');
          if (!res.ok) return;
          const buf = new Uint8Array(await res.arrayBuffer());
          tsvText = await decodeGzipOrPlainBytes(buf);
        }

        const parsedRows: Array<{ book_id: string; chapter: number; verse: number; text: string }> = [];
        for (const line of tsvText.split('\n')) {
          if (!line || line.startsWith('#')) continue;
          const parts = line.split('\t');
          if (parts.length < 4) continue;
          const book_id = parts[0].trim();
          const chapter = Number(parts[1]);
          const verse = Number(parts[2]);
          const text = parts.slice(3).join('\t').trim();
          if (book_id && chapter > 0 && verse > 0 && text) {
            parsedRows.push({ book_id, chapter, verse, text });
          }
        }
        if (parsedRows.length > 0) {
          await jonuSqliteDb.upsertBibleVersesBatch(parsedRows);
        }
      } catch {
        // Non-fatal: keep existing offline SQLite data intact if asset cannot be read
      }
    })().finally(() => {
      versesSyncInFlight = null;
    });
  }

  await versesSyncInFlight;
  return jonuSqliteDb.getBibleVersesCount();
}

export async function syncBookBundleToJonuSqlite(bundle: OfflineBookBundle): Promise<void> {
  const combined: QuizQuestion[] = [
    ...(bundle.viq_questions || []),
    ...(bundle.dq_questions || []),
    ...(bundle.hbq_questions || []),
  ];
  await jonuSqliteDb.upsertBooks(INITIAL_BIBLE_BOOKS, new Set([bundle.book_id]));
  if (combined.length > 0) {
    await jonuSqliteDb.upsertQuestions(combined);
  }
}

export async function syncJonuOfflineDatabase(options?: {
  books?: BibleBook[];
  isOnline?: boolean;
}): Promise<JonuLearningSummary> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    await jonuSqliteDb.init();

    // Load all 66-book Nepali Bible verses (31,094 verses) into SQLite if not yet cached
    await ensureOfflineBibleVersesLoaded();

    // Ensure Genesis default bundle exists locally
    await getOfflineBook('genesis');

    const localBundles = await listOfflineBooks();
    const downloadedIds = new Set<string>(['genesis', ...localBundles.map((b) => b.book_id)]);

    const bookList = options?.books && options.books.length > 0 ? options.books : INITIAL_BIBLE_BOOKS;
    await jonuSqliteDb.upsertBooks(bookList, downloadedIds);

    // Seed all locally downloaded book bundles (Genesis + any user-downloaded books)
    const collectedQuestions: QuizQuestion[] = [];
    for (const bundle of localBundles) {
      collectedQuestions.push(
        ...(bundle.viq_questions || []),
        ...(bundle.dq_questions || []),
        ...(bundle.hbq_questions || [])
      );
    }

    // Include free bundled Whole Bible HBQ & Genesis initial questions (and any free/unlocked initial seed items)
    for (const q of INITIAL_QUESTIONS) {
      if (q.publication_status !== 'Published') continue;
      if (q.book_id === 'genesis' || q.book_id === 'whole_bible' || downloadedIds.has(q.book_id)) {
        collectedQuestions.push(q);
      }
    }

    // Deduplicate by question_id
    const dedupMap = new Map<string, QuizQuestion>();
    for (const q of collectedQuestions) {
      dedupMap.set(q.question_id, q);
    }
    await jonuSqliteDb.upsertQuestions(Array.from(dedupMap.values()));

    // When online, refresh read-only Genesis & HBQ published questions safely (never exposes locked books or auth data)
    if (options?.isOnline) {
      try {
        const genRes = await apiRequest<{
          book: BibleBook;
          viq_questions: QuizQuestion[];
          dq_questions: QuizQuestion[];
          hbq_questions?: QuizQuestion[];
        }>('/api/books/genesis/questions');
        const freshBundle: OfflineBookBundle = {
          book_id: 'genesis',
          content_version: genRes.book?.content_version || 1,
          file_checksum: genRes.book?.file_checksum || 'genesis_synced',
          downloaded_at: new Date().toISOString(),
          viq_questions: genRes.viq_questions || [],
          dq_questions: genRes.dq_questions || [],
          hbq_questions: genRes.hbq_questions || [],
        };
        await saveOfflineBook(freshBundle);
        await jonuSqliteDb.upsertQuestions([
          ...freshBundle.viq_questions,
          ...freshBundle.dq_questions,
          ...(freshBundle.hbq_questions || []),
        ]);
      } catch {
        // Offline or network hiccup: keep existing SQLite data untouched
      }

      try {
        const hbqRes = await apiRequest<{ questions: QuizQuestion[] }>('/api/questions/hbq');
        const allowedHbq = (hbqRes.questions || []).filter(
          (q) => q.book_id === 'whole_bible' || q.book_id === 'genesis' || downloadedIds.has(q.book_id)
        );
        if (allowedHbq.length > 0) {
          await jonuSqliteDb.upsertQuestions(allowedHbq);
        }
      } catch {
        // Offline or unreachable: keep local HBQ questions
      }
    }

    return jonuSqliteDb.getLearningSummary();
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}
