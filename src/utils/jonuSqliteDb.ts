import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import type { BibleBook, QuestionCategory, QuizQuestion } from '../types.ts';

const DB_NAME = 'jonu_bible_offline';
const IDB_NAME = 'jonu_sqlite_storage_v1';
const IDB_STORE = 'sqlite_files';
const IDB_KEY = 'jonu_bible_offline_db';

export interface JonuSqliteBookRow {
  book_id: string;
  book_order: number;
  nepali_name: string;
  english_name: string;
  testament: string;
  is_free: number;
  downloaded: number;
  content_version: number;
  updated_at: string;
}

export interface JonuSqliteQuestionRow {
  question_id: string;
  book_id: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref: string;
  question_text: string;
  answer_text: string;
  normalized_text: string;
  normalized_answer: string;
  publication_status: string;
  updated_at: string;
}

export interface JonuSqliteConversationRow {
  session_id: string;
  title: string;
  book_id: string;
  language: 'ne' | 'en' | 'auto';
  updated_at: string;
}

export interface JonuSqliteMessageRow {
  message_id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: string;
  source_type: string;
  matches_json: string;
  created_at: string;
}

export interface JonuQuizProgressRow {
  question_id: string;
  book_id: string;
  category: QuestionCategory;
  attempts: number;
  correct_count: number;
  partial_count: number;
  best_score: number;
  mastered: number;
  needs_revision: number;
  revision_count: number;
  last_verdict: string;
  last_practiced_at: string;
}

export interface JonuQuizSessionRow {
  quiz_session_id: string;
  book_id: string;
  category: string;
  difficulty: string;
  language: 'ne' | 'en';
  total_questions: number;
  correct_count: number;
  partial_count: number;
  score: number;
  completed_at: string;
}

export interface JonuRevisionItem extends JonuSqliteQuestionRow {
  attempts: number;
  partial_count: number;
  best_score: number;
  revision_count: number;
  last_verdict: string;
  last_practiced_at: string;
}

export interface JonuSqliteVerseRow {
  verse_id: string;
  book_id: string;
  chapter: number;
  verse: number;
  text: string;
  normalized_text: string;
}

export interface JonuLearningSummary {
  engine: 'capacitor-sqlite-android' | 'sqljs-wasm-sqlite';
  totalBooks: number;
  offlineQuestionCount: number;
  offlineVerseCount: number;
  countsByCategory: Record<QuestionCategory, number>;
  downloadedBookIds: string[];
  practicedQuestionsCount: number;
  masteredQuestionsCount: number;
  revisionNeededCount: number;
  revisionItems: JonuRevisionItem[];
  totalQuizSessions: number;
  averageQuizScore: number;
  recentSessions: JonuQuizSessionRow[];
  bookProgress: Array<{
    book_id: string;
    total_questions: number;
    practiced: number;
    mastered: number;
  }>;
}

export function normalizeSqliteSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[\u200c\u200d]/g, '')
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .replace(/[।.,!?;:"'“”‘’()[\]{}\-–—/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS books (
    book_id TEXT PRIMARY KEY,
    book_order INTEGER NOT NULL,
    nepali_name TEXT NOT NULL,
    english_name TEXT NOT NULL,
    testament TEXT NOT NULL,
    is_free INTEGER NOT NULL DEFAULT 0,
    downloaded INTEGER NOT NULL DEFAULT 0,
    content_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS questions (
    question_id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    category TEXT NOT NULL,
    question_number INTEGER NOT NULL,
    chapter_ref TEXT NOT NULL DEFAULT '',
    question_text TEXT NOT NULL,
    answer_text TEXT NOT NULL,
    normalized_text TEXT NOT NULL,
    normalized_answer TEXT NOT NULL,
    publication_status TEXT NOT NULL DEFAULT 'Published',
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_questions_book_cat ON questions (book_id, category, question_number);`,
  `CREATE TABLE IF NOT EXISTS jonu_conversations (
    session_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    book_id TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'auto',
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS jonu_messages (
    message_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT 'database_verified',
    matches_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_jonu_messages_session ON jonu_messages (session_id, created_at);`,
  `CREATE TABLE IF NOT EXISTS jonu_quiz_progress (
    question_id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    category TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    partial_count INTEGER NOT NULL DEFAULT 0,
    best_score INTEGER NOT NULL DEFAULT 0,
    mastered INTEGER NOT NULL DEFAULT 0,
    needs_revision INTEGER NOT NULL DEFAULT 0,
    revision_count INTEGER NOT NULL DEFAULT 0,
    last_verdict TEXT NOT NULL DEFAULT '',
    last_practiced_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS jonu_quiz_sessions (
    quiz_session_id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    category TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'all',
    language TEXT NOT NULL,
    total_questions INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    partial_count INTEGER NOT NULL,
    score INTEGER NOT NULL,
    completed_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS bible_verses (
    verse_id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    chapter INTEGER NOT NULL,
    verse INTEGER NOT NULL,
    text TEXT NOT NULL,
    normalized_text TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_bible_verses_book_chap ON bible_verses (book_id, chapter, verse);`,
];

const MIGRATION_STATEMENTS = [
  `ALTER TABLE jonu_quiz_progress ADD COLUMN needs_revision INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE jonu_quiz_progress ADD COLUMN revision_count INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE jonu_quiz_progress ADD COLUMN last_verdict TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE jonu_quiz_sessions ADD COLUMN difficulty TEXT NOT NULL DEFAULT 'all';`,
];

function openSnapshotIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadWebSqliteBytes(): Promise<Uint8Array | null> {
  try {
    const db = await openSnapshotIdb();
    const res = await new Promise<Uint8Array | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result as Uint8Array | undefined);
      req.onerror = () => reject(req.error);
    });
    return res instanceof Uint8Array ? res : null;
  } catch {
    return null;
  }
}

async function saveWebSqliteBytes(bytes: Uint8Array): Promise<void> {
  try {
    const db = await openSnapshotIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // non-fatal if storage quota exceeded
  }
}

class JonuSqliteRepository {
  private initPromise: Promise<void> | null = null;
  private isNative = false;
  private nativeConn: SQLiteDBConnection | null = null;
  private webDb: SqlJsDatabase | null = null;
  private persistTimer: number | null = null;

  getEngineName(): 'capacitor-sqlite-android' | 'sqljs-wasm-sqlite' {
    return this.isNative ? 'capacitor-sqlite-android' : 'sqljs-wasm-sqlite';
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._doInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  private async _doInit(): Promise<void> {
    this.isNative = Capacitor.isNativePlatform();
    if (this.isNative) {
      const sqlite = new SQLiteConnection(CapacitorSQLite);
      const ret = await sqlite.checkConnectionsConsistency();
      const isConn = (await sqlite.isConnection(DB_NAME, false)).result;
      if (ret.result && isConn) {
        this.nativeConn = await sqlite.retrieveConnection(DB_NAME, false);
      } else {
        this.nativeConn = await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
      }
      await this.nativeConn.open();
      for (const stmt of SCHEMA_STATEMENTS) {
        await this.nativeConn.execute(stmt);
      }
      for (const mig of MIGRATION_STATEMENTS) {
        try {
          await this.nativeConn.execute(mig);
        } catch {
          // Column already exists on fresh or migrated DB
        }
      }
      return;
    }

    let wasmBinary: ArrayBuffer | undefined = undefined;
    try {
      const resp = await fetch('/sql-wasm.wasm');
      if (resp.ok) {
        wasmBinary = await resp.arrayBuffer();
      }
    } catch {
      // non-fatal fallback
    }

    const SQL = await initSqlJs(
      wasmBinary
        ? { wasmBinary }
        : {
            locateFile: (filename) => `/${filename}`,
          }
    );
    const existingBytes = await loadWebSqliteBytes();
    this.webDb = existingBytes ? new SQL.Database(existingBytes) : new SQL.Database();
    for (const stmt of SCHEMA_STATEMENTS) {
      this.webDb.run(stmt);
    }
    for (const mig of MIGRATION_STATEMENTS) {
      try {
        this.webDb.run(mig);
      } catch {
        // Column already exists on fresh or migrated DB
      }
    }
    await this.persistWebSnapshotImmediate();
  }

  private schedulePersistWebSnapshot() {
    if (this.isNative || !this.webDb || typeof window === 'undefined') return;
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
    }
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      void this.persistWebSnapshotImmediate();
    }, 150);
  }

  async persistWebSnapshotImmediate(): Promise<void> {
    if (this.isNative || !this.webDb) return;
    const data = this.webDb.export();
    await saveWebSqliteBytes(data);
  }

  private async run(sql: string, params: SqlValue[] = []): Promise<void> {
    await this.init();
    if (this.isNative && this.nativeConn) {
      await this.nativeConn.run(sql, params);
      return;
    }
    if (this.webDb) {
      this.webDb.run(sql, params);
      this.schedulePersistWebSnapshot();
    }
  }

  private async queryAll<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    await this.init();
    if (this.isNative && this.nativeConn) {
      const res = await this.nativeConn.query(sql, params);
      return (res.values || []) as T[];
    }
    if (this.webDb) {
      const stmt = this.webDb.prepare(sql);
      try {
        stmt.bind(params);
        const rows: T[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    }
    return [];
  }

  async upsertBooks(books: BibleBook[], downloadedIds: Set<string>): Promise<void> {
    await this.init();
    const allBooks: Array<{
      book_id: string;
      book_order: number;
      nepali_name: string;
      english_name: string;
      testament: string;
      is_free: number;
      downloaded: number;
      content_version: number;
      updated_at: string;
    }> = books.map((b) => ({
      book_id: b.book_id,
      book_order: b.book_order,
      nepali_name: b.nepali_name,
      english_name: b.english_name,
      testament: b.testament,
      is_free: b.is_free ? 1 : 0,
      downloaded: b.is_free || downloadedIds.has(b.book_id) ? 1 : 0,
      content_version: b.content_version || 1,
      updated_at: b.updated_at || new Date().toISOString(),
    }));

    if (!allBooks.some((b) => b.book_id === 'whole_bible')) {
      allBooks.push({
        book_id: 'whole_bible',
        book_order: 67,
        nepali_name: 'सम्पूर्ण बाइबल',
        english_name: 'Whole Bible',
        testament: 'HBQ',
        is_free: 1,
        downloaded: 1,
        content_version: 1,
        updated_at: new Date().toISOString(),
      });
    }

    const sql = `INSERT INTO books (book_id, book_order, nepali_name, english_name, testament, is_free, downloaded, content_version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(book_id) DO UPDATE SET
        book_order = excluded.book_order,
        nepali_name = excluded.nepali_name,
        english_name = excluded.english_name,
        testament = excluded.testament,
        is_free = excluded.is_free,
        downloaded = MAX(books.downloaded, excluded.downloaded),
        content_version = excluded.content_version,
        updated_at = excluded.updated_at;`;

    if (this.webDb && !this.isNative) {
      this.webDb.run('BEGIN TRANSACTION;');
      try {
        for (const b of allBooks) {
          this.webDb.run(sql, [
            b.book_id,
            b.book_order,
            b.nepali_name,
            b.english_name,
            b.testament,
            b.is_free,
            b.downloaded,
            b.content_version,
            b.updated_at,
          ]);
        }
        this.webDb.run('COMMIT;');
        await this.persistWebSnapshotImmediate();
      } catch (e) {
        this.webDb.run('ROLLBACK;');
        throw e;
      }
      return;
    }

    if (this.isNative && this.nativeConn) {
      const set = allBooks.map((b) => ({
        statement: sql,
        values: [
          b.book_id,
          b.book_order,
          b.nepali_name,
          b.english_name,
          b.testament,
          b.is_free,
          b.downloaded,
          b.content_version,
          b.updated_at,
        ],
      }));
      await this.nativeConn.executeSet(set);
    }
  }

  async upsertQuestions(questions: QuizQuestion[]): Promise<void> {
    if (questions.length === 0) return;
    await this.init();
    const published = questions.filter((q) => q.publication_status === 'Published');
    if (published.length === 0) return;

    const sql = `INSERT INTO questions (question_id, book_id, category, question_number, chapter_ref, question_text, answer_text, normalized_text, normalized_answer, publication_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(question_id) DO UPDATE SET
        book_id = excluded.book_id,
        category = excluded.category,
        question_number = excluded.question_number,
        chapter_ref = excluded.chapter_ref,
        question_text = excluded.question_text,
        answer_text = excluded.answer_text,
        normalized_text = excluded.normalized_text,
        normalized_answer = excluded.normalized_answer,
        publication_status = excluded.publication_status,
        updated_at = excluded.updated_at;`;

    if (this.webDb && !this.isNative) {
      this.webDb.run('BEGIN TRANSACTION;');
      try {
        for (const q of published) {
          this.webDb.run(sql, [
            q.question_id,
            q.book_id,
            q.category,
            q.question_number,
            q.chapter_ref || '',
            q.question_text,
            q.answer_text,
            normalizeSqliteSearchText(`${q.question_text} ${q.chapter_ref || ''}`),
            normalizeSqliteSearchText(q.answer_text),
            q.publication_status,
            q.updated_at || new Date().toISOString(),
          ]);
        }
        this.webDb.run('COMMIT;');
        await this.persistWebSnapshotImmediate();
      } catch (e) {
        this.webDb.run('ROLLBACK;');
        throw e;
      }
      return;
    }

    if (this.isNative && this.nativeConn) {
      const set = published.map((q) => ({
        statement: sql,
        values: [
          q.question_id,
          q.book_id,
          q.category,
          q.question_number,
          q.chapter_ref || '',
          q.question_text,
          q.answer_text,
          normalizeSqliteSearchText(`${q.question_text} ${q.chapter_ref || ''}`),
          normalizeSqliteSearchText(q.answer_text),
          q.publication_status,
          q.updated_at || new Date().toISOString(),
        ],
      }));
      await this.nativeConn.executeSet(set);
    }
  }

  async getAllBooks(): Promise<JonuSqliteBookRow[]> {
    return this.queryAll<JonuSqliteBookRow>(
      `SELECT * FROM books ORDER BY book_order ASC;`
    );
  }

  async getQuestions(filters?: {
    bookId?: string;
    category?: 'ALL' | QuestionCategory;
  }): Promise<JonuSqliteQuestionRow[]> {
    const clauses = [`publication_status = 'Published'`];
    const params: SqlValue[] = [];
    if (filters?.bookId && filters.bookId !== 'ALL') {
      clauses.push('book_id = ?');
      params.push(filters.bookId);
    }
    if (filters?.category && filters.category !== 'ALL') {
      clauses.push('category = ?');
      params.push(filters.category);
    }
    return this.queryAll<JonuSqliteQuestionRow>(
      `SELECT * FROM questions WHERE ${clauses.join(' AND ')} ORDER BY book_id ASC, category ASC, question_number ASC;`,
      params
    );
  }

  async searchQuestionsByLike(
    terms: string[],
    filters?: { bookId?: string; category?: 'ALL' | QuestionCategory; limit?: number }
  ): Promise<JonuSqliteQuestionRow[]> {
    const clauses = [`publication_status = 'Published'`];
    const params: SqlValue[] = [];

    if (filters?.bookId && filters.bookId !== 'ALL') {
      clauses.push('book_id = ?');
      params.push(filters.bookId);
    }
    if (filters?.category && filters.category !== 'ALL') {
      clauses.push('category = ?');
      params.push(filters.category);
    }

    const cleanTerms = terms
      .map((t) => normalizeSqliteSearchText(t))
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    if (cleanTerms.length > 0) {
      const orParts = cleanTerms.map(
        () => `(normalized_text LIKE ? OR normalized_answer LIKE ? OR chapter_ref LIKE ?)`
      );
      for (const term of cleanTerms) {
        const pattern = `%${term}%`;
        params.push(pattern, pattern, pattern);
      }
      clauses.push(`(${orParts.join(' OR ')})`);
    }

    const limitVal = Math.max(1, Math.min(200, filters?.limit ?? 80));
    params.push(limitVal);

    return this.queryAll<JonuSqliteQuestionRow>(
      `SELECT * FROM questions WHERE ${clauses.join(' AND ')} LIMIT ?;`,
      params
    );
  }

  async getRandomQuizPool(filters: {
    bookId?: string;
    category?: 'ALL' | QuestionCategory;
    revisionOnly?: boolean;
  }): Promise<Array<JonuSqliteQuestionRow & { attempts: number; mastered: number; needs_revision: number; last_verdict: string }>> {
    const clauses = [`q.publication_status = 'Published'`];
    const params: SqlValue[] = [];
    if (filters.bookId && filters.bookId !== 'ALL') {
      clauses.push('q.book_id = ?');
      params.push(filters.bookId);
    }
    if (filters.category && filters.category !== 'ALL') {
      clauses.push('q.category = ?');
      params.push(filters.category);
    }
    if (filters.revisionOnly) {
      clauses.push('COALESCE(p.needs_revision, 0) = 1');
    }
    return this.queryAll<JonuSqliteQuestionRow & { attempts: number; mastered: number; needs_revision: number; last_verdict: string }>(
      `SELECT q.*,
              COALESCE(p.attempts, 0) AS attempts,
              COALESCE(p.mastered, 0) AS mastered,
              COALESCE(p.needs_revision, 0) AS needs_revision,
              COALESCE(p.last_verdict, '') AS last_verdict
       FROM questions q
       LEFT JOIN jonu_quiz_progress p ON q.question_id = p.question_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY COALESCE(p.needs_revision, 0) DESC, COALESCE(p.mastered, 0) ASC, COALESCE(p.attempts, 0) ASC, RANDOM();`,
      params
    );
  }

  async getBibleVersesCount(): Promise<number> {
    const rows = await this.queryAll<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM bible_verses;`);
    return Number(rows[0]?.cnt || 0);
  }

  async upsertBibleVersesBatch(
    rows: Array<{ book_id: string; chapter: number; verse: number; text: string }>
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.init();
    const sql = `INSERT OR REPLACE INTO bible_verses (verse_id, book_id, chapter, verse, text, normalized_text) VALUES (?, ?, ?, ?, ?, ?);`;

    if (this.webDb && !this.isNative) {
      this.webDb.run('BEGIN TRANSACTION;');
      const stmt = this.webDb.prepare(sql);
      try {
        for (const r of rows) {
          const id = `${r.book_id}_${r.chapter}_${r.verse}`;
          stmt.run([id, r.book_id, r.chapter, r.verse, r.text, normalizeSqliteSearchText(r.text)]);
        }
        this.webDb.run('COMMIT;');
      } catch (err) {
        this.webDb.run('ROLLBACK;');
        throw err;
      } finally {
        stmt.free();
      }
      await this.persistWebSnapshotImmediate();
      return;
    }

    if (this.isNative && this.nativeConn) {
      const CHUNK = 1500;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const set = slice.map((r) => ({
          statement: sql,
          values: [
            `${r.book_id}_${r.chapter}_${r.verse}`,
            r.book_id,
            r.chapter,
            r.verse,
            r.text,
            normalizeSqliteSearchText(r.text),
          ],
        }));
        await this.nativeConn.executeSet(set);
      }
    }
  }

  async getVersesByReference(
    bookId: string,
    chapter: number,
    verseStart?: number,
    verseEnd?: number
  ): Promise<JonuSqliteVerseRow[]> {
    if (verseStart !== undefined) {
      const endV = Math.min(verseEnd ?? verseStart, verseStart + 14);
      return this.queryAll<JonuSqliteVerseRow>(
        `SELECT * FROM bible_verses WHERE book_id = ? AND chapter = ? AND verse >= ? AND verse <= ? ORDER BY verse ASC;`,
        [bookId, chapter, verseStart, endV]
      );
    }
    return this.queryAll<JonuSqliteVerseRow>(
      `SELECT * FROM bible_verses WHERE book_id = ? AND chapter = ? ORDER BY verse ASC LIMIT 20;`,
      [bookId, chapter]
    );
  }

  async searchBibleVersesByTerms(
    terms: string[],
    filters?: { bookId?: string; limit?: number }
  ): Promise<JonuSqliteVerseRow[]> {
    const cleanTerms = terms
      .map((t) => normalizeSqliteSearchText(t))
      .filter((t) => t.length >= 2)
      .slice(0, 8);
    if (cleanTerms.length === 0) return [];

    const clauses: string[] = [];
    const params: SqlValue[] = [];

    if (filters?.bookId && filters.bookId !== 'ALL' && filters.bookId !== 'whole_bible') {
      clauses.push('book_id = ?');
      params.push(filters.bookId);
    }

    const orParts = cleanTerms.map(() => `normalized_text LIKE ?`);
    const hitSumExpr = cleanTerms
      .map(() => `(CASE WHEN normalized_text LIKE ? THEN 1 ELSE 0 END)`)
      .join(' + ');

    for (const term of cleanTerms) {
      params.push(`%${term}%`);
    }
    clauses.push(`(${orParts.join(' OR ')})`);

    const allParams: SqlValue[] = [
      ...params,
      ...cleanTerms.map((term) => `%${term}%`),
      Math.max(1, Math.min(250, filters?.limit ?? 120)),
    ];

    return this.queryAll<JonuSqliteVerseRow>(
      `SELECT verse_id, book_id, chapter, verse, text, normalized_text
       FROM bible_verses
       WHERE ${clauses.join(' AND ')}
       ORDER BY (${hitSumExpr}) DESC, chapter ASC, verse ASC
       LIMIT ?;`,
      allParams
    );
  }

  async saveConversationMessage(params: {
    sessionId: string;
    title: string;
    bookId: string;
    language: 'ne' | 'en' | 'auto';
    message: {
      id: string;
      role: 'user' | 'assistant';
      content: string;
      meta?: string;
      sourceType?: string;
      matches?: unknown[];
      createdAt: string;
    };
  }): Promise<void> {
    const now = params.message.createdAt || new Date().toISOString();
    await this.run(
      `INSERT INTO jonu_conversations (session_id, title, book_id, language, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         title = excluded.title,
         book_id = excluded.book_id,
         language = excluded.language,
         updated_at = excluded.updated_at;`,
      [params.sessionId, params.title.slice(0, 120), params.bookId || '', params.language, now]
    );
    await this.run(
      `INSERT OR REPLACE INTO jonu_messages (message_id, session_id, role, content, meta, source_type, matches_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        params.message.id,
        params.sessionId,
        params.message.role,
        params.message.content,
        params.message.meta || '',
        params.message.sourceType || 'database_verified',
        JSON.stringify(params.message.matches || []),
        now,
      ]
    );
  }

  async listConversations(): Promise<JonuSqliteConversationRow[]> {
    return this.queryAll<JonuSqliteConversationRow>(
      `SELECT * FROM jonu_conversations ORDER BY updated_at DESC LIMIT 30;`
    );
  }

  async getConversationMessages(sessionId: string): Promise<JonuSqliteMessageRow[]> {
    return this.queryAll<JonuSqliteMessageRow>(
      `SELECT * FROM jonu_messages WHERE session_id = ? ORDER BY created_at ASC;`,
      [sessionId]
    );
  }

  async deleteConversation(sessionId: string): Promise<void> {
    await this.run(`DELETE FROM jonu_messages WHERE session_id = ?;`, [sessionId]);
    await this.run(`DELETE FROM jonu_conversations WHERE session_id = ?;`, [sessionId]);
  }

  async clearAllConversations(): Promise<void> {
    await this.run(`DELETE FROM jonu_messages;`);
    await this.run(`DELETE FROM jonu_conversations;`);
  }

  async recordQuizAttempt(params: {
    questionId: string;
    bookId: string;
    category: QuestionCategory;
    verdict: 'correct' | 'partially_correct' | 'incorrect';
    score: number;
  }): Promise<void> {
    const existing = await this.queryAll<JonuQuizProgressRow>(
      `SELECT * FROM jonu_quiz_progress WHERE question_id = ?;`,
      [params.questionId]
    );
    const prev = existing[0];
    const attempts = (prev?.attempts || 0) + 1;
    const correctCount = (prev?.correct_count || 0) + (params.verdict === 'correct' ? 1 : 0);
    const partialCount = (prev?.partial_count || 0) + (params.verdict === 'partially_correct' ? 1 : 0);
    const bestScore = Math.max(prev?.best_score || 0, Math.round(params.score));
    const needsRevision = params.verdict === 'correct' ? 0 : 1;
    const revisionCount = (prev?.revision_count || 0) + (params.verdict === 'correct' ? 0 : 1);
    const mastered = params.verdict === 'correct' ? 1 : 0;
    const now = new Date().toISOString();

    await this.run(
      `INSERT INTO jonu_quiz_progress (question_id, book_id, category, attempts, correct_count, partial_count, best_score, mastered, needs_revision, revision_count, last_verdict, last_practiced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(question_id) DO UPDATE SET
         attempts = excluded.attempts,
         correct_count = excluded.correct_count,
         partial_count = excluded.partial_count,
         best_score = excluded.best_score,
         mastered = excluded.mastered,
         needs_revision = excluded.needs_revision,
         revision_count = excluded.revision_count,
         last_verdict = excluded.last_verdict,
         last_practiced_at = excluded.last_practiced_at;`,
      [
        params.questionId,
        params.bookId,
        params.category,
        attempts,
        correctCount,
        partialCount,
        bestScore,
        mastered,
        needsRevision,
        revisionCount,
        params.verdict,
        now,
      ]
    );
  }

  async saveQuizSession(params: {
    quizSessionId?: string;
    bookId: string;
    category: string;
    difficulty?: string;
    language: 'ne' | 'en';
    totalQuestions: number;
    correctCount: number;
    partialCount: number;
    score: number;
  }): Promise<void> {
    const sessionId = params.quizSessionId || `quiz_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await this.run(
      `INSERT OR REPLACE INTO jonu_quiz_sessions (quiz_session_id, book_id, category, difficulty, language, total_questions, correct_count, partial_count, score, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        sessionId,
        params.bookId || 'ALL',
        params.category || 'ALL',
        params.difficulty || 'all',
        params.language,
        params.totalQuestions,
        params.correctCount,
        params.partialCount,
        Math.round(params.score),
        new Date().toISOString(),
      ]
    );
  }

  async getLearningSummary(): Promise<JonuLearningSummary> {
    await this.init();
    const bookRows = await this.queryAll<JonuSqliteBookRow>(`SELECT * FROM books ORDER BY book_order ASC;`);
    const catRows = await this.queryAll<{ category: QuestionCategory; cnt: number }>(
      `SELECT category, COUNT(*) AS cnt FROM questions WHERE publication_status = 'Published' GROUP BY category;`
    );
    const progRows = await this.queryAll<{ practiced: number; mastered: number; needs_revision: number }>(
      `SELECT COUNT(*) AS practiced,
              COALESCE(SUM(mastered), 0) AS mastered,
              COALESCE(SUM(needs_revision), 0) AS needs_revision
       FROM jonu_quiz_progress;`
    );
    const revisionRows = await this.queryAll<JonuRevisionItem>(
      `SELECT q.*,
              COALESCE(p.attempts, 0) AS attempts,
              COALESCE(p.partial_count, 0) AS partial_count,
              COALESCE(p.best_score, 0) AS best_score,
              COALESCE(p.revision_count, 0) AS revision_count,
              COALESCE(p.last_verdict, '') AS last_verdict,
              COALESCE(p.last_practiced_at, '') AS last_practiced_at
       FROM jonu_quiz_progress p
       INNER JOIN questions q ON q.question_id = p.question_id
       WHERE p.needs_revision = 1 AND q.publication_status = 'Published'
       ORDER BY p.revision_count DESC, p.last_practiced_at DESC
       LIMIT 30;`
    );
    const sessRows = await this.queryAll<JonuQuizSessionRow>(
      `SELECT * FROM jonu_quiz_sessions ORDER BY completed_at DESC LIMIT 10;`
    );
    const sessStats = await this.queryAll<{ total: number; avg_score: number }>(
      `SELECT COUNT(*) AS total, COALESCE(AVG(score), 0) AS avg_score FROM jonu_quiz_sessions;`
    );
    const byBookRows = await this.queryAll<{
      book_id: string;
      total_questions: number;
      practiced: number;
      mastered: number;
    }>(
      `SELECT q.book_id AS book_id,
              COUNT(q.question_id) AS total_questions,
              COUNT(p.question_id) AS practiced,
              COALESCE(SUM(p.mastered), 0) AS mastered
       FROM questions q
       LEFT JOIN jonu_quiz_progress p ON q.question_id = p.question_id
       WHERE q.publication_status = 'Published'
       GROUP BY q.book_id;`
    );

    const countsByCategory: Record<QuestionCategory, number> = { VIQ: 0, DQ: 0, HBQ: 0 };
    for (const r of catRows) {
      if (r.category === 'VIQ' || r.category === 'DQ' || r.category === 'HBQ') {
        countsByCategory[r.category] = Number(r.cnt || 0);
      }
    }

    const offlineQuestionCount = countsByCategory.VIQ + countsByCategory.DQ + countsByCategory.HBQ;

    const verseCountRows = await this.queryAll<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM bible_verses;`);
    const offlineVerseCount = Number(verseCountRows[0]?.cnt || 0);

    return {
      engine: this.getEngineName(),
      totalBooks: bookRows.filter((b) => b.book_id !== 'whole_bible').length,
      offlineQuestionCount,
      offlineVerseCount,
      countsByCategory,
      downloadedBookIds: bookRows.filter((b) => b.downloaded === 1).map((b) => b.book_id),
      practicedQuestionsCount: Number(progRows[0]?.practiced || 0),
      masteredQuestionsCount: Number(progRows[0]?.mastered || 0),
      revisionNeededCount: Number(progRows[0]?.needs_revision || 0),
      revisionItems: revisionRows,
      totalQuizSessions: Number(sessStats[0]?.total || 0),
      averageQuizScore: Math.round(Number(sessStats[0]?.avg_score || 0)),
      recentSessions: sessRows,
      bookProgress: byBookRows.map((r) => ({
        book_id: r.book_id,
        total_questions: Number(r.total_questions || 0),
        practiced: Number(r.practiced || 0),
        mastered: Number(r.mastered || 0),
      })),
    };
  }
}

export const jonuSqliteDb = new JonuSqliteRepository();
