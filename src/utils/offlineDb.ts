import type {
  BookmarkItem,
  OfflineBookBundle,
  ReadingHistoryItem,
  UserPreferences,
} from '../types.ts';
import { INITIAL_QUESTIONS } from '../data/bibleBooksData.ts';

const DB_NAME = 'nepali_bible_quiz_offline_v1';
const DB_VERSION = 1;
const STORE_BOOKS = 'downloaded_books';

const PREFS_KEY = 'nbq_preferences_v1';
const INSTALL_ID_KEY = 'nbq_installation_id_v1';
const LOCAL_BOOKMARKS_KEY = 'nbq_local_bookmarks_v1';
const LOCAL_HISTORY_KEY = 'nbq_local_history_v1';
const LOCAL_UNLOCKS_KEY = 'nbq_local_unlocks_v1';

export const DEFAULT_PREFERENCES: UserPreferences = {
  reading_mode: 'indirect',
  theme: 'light',
  font_size: 18,
  search_category_pref: 'ALL',
};

export function getInstallationId(): string {
  let id = localStorage.getItem(INSTALL_ID_KEY);
  if (!id) {
    id = `inst_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    localStorage.setItem(INSTALL_ID_KEY, id);
  }
  return id;
}

export function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<UserPreferences>) };
    parsed.font_size = Math.min(35, Math.max(14, Math.round(Number(parsed.font_size) || 18)));
    return parsed;
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: UserPreferences) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

export function loadLocalUnlocks(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_UNLOCKS_KEY);
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    return Array.from(new Set(['genesis', ...arr]));
  } catch {
    return ['genesis'];
  }
}

export function markLocalUnlocked(bookId: string) {
  const list = loadLocalUnlocks();
  if (!list.includes(bookId)) {
    list.push(bookId);
    localStorage.setItem(LOCAL_UNLOCKS_KEY, JSON.stringify(list));
  }
}

export function loadLocalBookmarks(): BookmarkItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_BOOKMARKS_KEY);
    return raw ? (JSON.parse(raw) as BookmarkItem[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalBookmarks(items: BookmarkItem[]) {
  localStorage.setItem(LOCAL_BOOKMARKS_KEY, JSON.stringify(items));
}

export function loadLocalHistory(): ReadingHistoryItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    return raw ? (JSON.parse(raw) as ReadingHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalHistory(items: ReadingHistoryItem[]) {
  localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(items));
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'book_id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineBook(bundle: OfflineBookBundle): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      tx.objectStore(STORE_BOOKS).put(bundle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.setItem(`nbq_offline_${bundle.book_id}`, JSON.stringify(bundle));
  }
  // Keep Jonu's offline SQLite database synchronized with downloaded Bible books
  void import('../services/jonuOfflineSync.ts')
    .then(({ syncBookBundleToJonuSqlite }) => syncBookBundleToJonuSqlite(bundle))
    .catch(() => {
      // non-fatal if SQLite wasm is initializing
    });
}

export async function getOfflineBook(bookId: string): Promise<OfflineBookBundle | null> {
  try {
    const db = await openIdb();
    const res = await new Promise<OfflineBookBundle | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readonly');
      const req = tx.objectStore(STORE_BOOKS).get(bookId);
      req.onsuccess = () => resolve(req.result as OfflineBookBundle | undefined);
      req.onerror = () => reject(req.error);
    });
    if (res) {
      return {
        ...res,
        viq_questions: Array.isArray(res.viq_questions) ? res.viq_questions : [],
        dq_questions: Array.isArray(res.dq_questions) ? res.dq_questions : [],
        hbq_questions: Array.isArray(res.hbq_questions) ? res.hbq_questions : [],
      };
    }
  } catch {
    const raw = localStorage.getItem(`nbq_offline_${bookId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as OfflineBookBundle;
      return {
        ...parsed,
        viq_questions: Array.isArray(parsed.viq_questions) ? parsed.viq_questions : [],
        dq_questions: Array.isArray(parsed.dq_questions) ? parsed.dq_questions : [],
        hbq_questions: Array.isArray(parsed.hbq_questions) ? parsed.hbq_questions : [],
      };
    }
  }

  // Genesis is always bundled offline immediately on first install
  if (bookId === 'genesis') {
    const genViq = INITIAL_QUESTIONS.filter(
      (q) => q.book_id === 'genesis' && q.category === 'VIQ' && q.publication_status === 'Published'
    );
    const genDq = INITIAL_QUESTIONS.filter(
      (q) => q.book_id === 'genesis' && q.category === 'DQ' && q.publication_status === 'Published'
    );
    const genHbq = INITIAL_QUESTIONS.filter(
      (q) => q.book_id === 'genesis' && q.category === 'HBQ' && q.publication_status === 'Published'
    );
    const bundle: OfflineBookBundle = {
      book_id: 'genesis',
      content_version: 1,
      file_checksum: 'bundled_genesis_v1',
      downloaded_at: new Date().toISOString(),
      viq_questions: genViq,
      dq_questions: genDq,
      hbq_questions: genHbq,
    };
    await saveOfflineBook(bundle);
    return bundle;
  }
  return null;
}

export async function listOfflineBooks(): Promise<OfflineBookBundle[]> {
  try {
    const db = await openIdb();
    const items = await new Promise<OfflineBookBundle[]>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readonly');
      const req = tx.objectStore(STORE_BOOKS).getAll();
      req.onsuccess = () => resolve((req.result as OfflineBookBundle[]) || []);
      req.onerror = () => reject(req.error);
    });
    const normalized = items.map((b) => ({
      ...b,
      viq_questions: Array.isArray(b.viq_questions) ? b.viq_questions : [],
      dq_questions: Array.isArray(b.dq_questions) ? b.dq_questions : [],
      hbq_questions: Array.isArray(b.hbq_questions) ? b.hbq_questions : [],
    }));
    if (!normalized.some((b) => b.book_id === 'genesis')) {
      const gen = await getOfflineBook('genesis');
      if (gen) return [gen, ...normalized];
    }
    return normalized;
  } catch {
    const gen = await getOfflineBook('genesis');
    return gen ? [gen] : [];
  }
}

export async function deleteOfflineBook(bookId: string): Promise<void> {
  if (bookId === 'genesis') return; // Genesis remains available offline
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      tx.objectStore(STORE_BOOKS).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.removeItem(`nbq_offline_${bookId}`);
  }
}

export async function verifyBundleChecksum(
  bookId: string,
  viq: OfflineBookBundle['viq_questions'],
  dq: OfflineBookBundle['dq_questions'],
  hbq: OfflineBookBundle['hbq_questions'] = [],
  expectedChecksum: string
): Promise<boolean> {
  if (!expectedChecksum || !crypto?.subtle) return true;
  try {
    const payload = JSON.stringify({
      book_id: bookId,
      viq: (viq || []).map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      dq: (dq || []).map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      hbq: (hbq || []).map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
    });
    const encoded = new TextEncoder().encode(payload);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return hex === expectedChecksum;
  } catch {
    return true;
  }
}
