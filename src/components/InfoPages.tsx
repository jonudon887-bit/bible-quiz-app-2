import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  CheckCircle2,
  Download,
  History,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  isPrivacyOptionsEntryAvailable,
  openPrivacyOptionsForm,
} from '../services/admobService.ts';
import type {
  AppSettings,
  BibleBook,
  BookmarkItem,
  OfflineBookBundle,
  QuestionCategory,
  ReadingHistoryItem,
  ReadingMode,
  ThemeMode,
  UserAccount,
  UserPreferences,
} from '../types.ts';
import {
  deleteOfflineBook,
  listOfflineBooks,
  saveOfflineBook,
} from '../utils/offlineDb.ts';
import { apiRequest } from '../utils/api.ts';

interface DownloadsPageProps {
  books: BibleBook[];
  unlockedBookIds: Set<string>;
  onSelectBook: (book: BibleBook) => void;
  onRefreshOffline: () => void;
}

export const DownloadedBooksView: React.FC<DownloadsPageProps> = ({
  books,
  unlockedBookIds,
  onSelectBook,
  onRefreshOffline,
}) => {
  const [bundles, setBundles] = useState<OfflineBookBundle[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');

  const bookMap = new Map(books.map((b) => [b.book_id, b]));

  const loadBundles = async () => {
    const list = await listOfflineBooks();
    setBundles(list);
  };

  useEffect(() => {
    loadBundles();
  }, []);

  const handleDeleteLocal = async (bookId: string) => {
    await deleteOfflineBook(bookId);
    await loadBundles();
    onRefreshOffline();
    setSyncMessage('Local copy removed. Your unlock entitlement remains saved.');
  };

  const handleSyncUpdates = async () => {
    setSyncing(true);
    setSyncMessage('');
    try {
      const versions: Record<string, number> = {};
      for (const b of bundles) {
        versions[b.book_id] = b.content_version;
      }
      const res = await apiRequest<{
        updated_count: number;
        updates: Array<{
          book_id: string;
          content_version: number;
          file_checksum: string;
          viq_questions: any[];
          dq_questions: any[];
          hbq_questions?: any[];
        }>;
      }>('/api/sync/check', {
        method: 'POST',
        body: JSON.stringify({ versions }),
      });
      for (const upd of res.updates) {
        await saveOfflineBook({
          book_id: upd.book_id,
          content_version: upd.content_version,
          file_checksum: upd.file_checksum,
          downloaded_at: new Date().toISOString(),
          viq_questions: upd.viq_questions,
          dq_questions: upd.dq_questions,
          hbq_questions: upd.hbq_questions || [],
        });
      }
      await loadBundles();
      onRefreshOffline();
      setSyncMessage(
        res.updated_count > 0
          ? `Updated ${res.updated_count} downloaded book(s) safely.`
          : 'All downloaded books are up to date.'
      );
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Unable to check updates while offline.');
    } finally {
      setSyncing(false);
    }
  };

  const unlockedNotDownloaded = books.filter(
    (b) =>
      !b.is_free &&
      (b.unlocked || unlockedBookIds.has(b.book_id)) &&
      !bundles.some((d) => d.book_id === b.book_id)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
            Downloaded Books &amp; Offline Sync
          </h1>
          <p className="text-sm text-stone-600 dark:text-slate-400">
            Genesis is included offline automatically. Unlocked books can be removed locally and re-downloaded anytime without another ad.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncUpdates}
          disabled={syncing}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          <span>{syncing ? 'Checking Updates...' : 'Sync Downloaded Books'}</span>
        </button>
      </div>

      {syncMessage && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          {syncMessage}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {bundles.map((bundle) => {
          const book = bookMap.get(bundle.book_id);
          if (!book) return null;
          return (
            <div
              key={bundle.book_id}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 flex items-start justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Stored Offline · v{bundle.content_version}</span>
                </div>
                <h3 className="font-nepali text-lg font-semibold text-stone-900 dark:text-slate-100">
                  {book.nepali_name} ({book.english_name})
                </h3>
                <p className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
                  VIQ {bundle.viq_questions.length} · DQ {bundle.dq_questions.length} · HBQ {bundle.hbq_questions?.length || 0} · Checksum {bundle.file_checksum.slice(0, 10)}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectBook(book)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-100 dark:bg-slate-800 text-xs font-medium text-stone-800 dark:text-slate-200 hover:bg-stone-200 dark:hover:bg-slate-700"
                >
                  Open
                </button>
                {!book.is_free && (
                  <button
                    type="button"
                    onClick={() => handleDeleteLocal(book.book_id)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    aria-label={`Remove local copy of ${book.english_name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {unlockedNotDownloaded.length > 0 && (
        <div className="space-y-3 pt-4 border-t border-stone-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-stone-900 dark:text-slate-100">
            Previously Unlocked (Ready to Re-download Free)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {unlockedNotDownloaded.map((book) => (
              <button
                key={book.book_id}
                type="button"
                onClick={() => onSelectBook(book)}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 text-left flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                    {book.nepali_name}
                  </div>
                  <div className="text-xs text-stone-500 dark:text-slate-400">
                    {book.english_name} · Entitlement Saved
                  </div>
                </div>
                <Download className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

interface BookmarksViewProps {
  bookmarks: BookmarkItem[];
  books: BibleBook[];
  onSelectBook: (book: BibleBook) => void;
  onRemoveBookmark: (questionId: string) => void;
}

export const BookmarksView: React.FC<BookmarksViewProps> = ({
  bookmarks,
  books,
  onSelectBook,
  onRemoveBookmark,
}) => {
  const bookMap = new Map(books.map((b) => [b.book_id, b]));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
          Bookmarked Questions
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-400">
          Your saved Nepali Bible questions across VIQ, DQ, and HBQ study tracks.
        </p>
      </div>

      {bookmarks.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-2">
          <Bookmark className="w-8 h-8 text-stone-400 mx-auto" />
          <p className="text-sm text-stone-600 dark:text-slate-400">
            No bookmarks yet. Tap the bookmark icon on any question while reading.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {bookmarks.map((bm) => {
            const book = bookMap.get(bm.book_id);
            return (
              <div
                key={bm.question_id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
                  <span className="font-nepali">
                    {bm.book_id === 'whole_bible'
                      ? 'सम्पूर्ण बाइबल (Whole Bible)'
                      : `${book?.nepali_name || bm.book_id} (${book?.english_name || ''})`}{' '}
                    · {bm.category} #{bm.question_number}
                  </span>
                  <div className="flex items-center gap-2">
                    {book && (
                      <button
                        type="button"
                        onClick={() => onSelectBook(book)}
                        className="text-amber-700 dark:text-amber-400 font-medium hover:underline"
                      >
                        Open Book
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveBookmark(bm.question_id)}
                      className="text-red-600 dark:text-red-400 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <p className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                  {bm.question_text}
                </p>
                <p className="font-nepali text-sm text-stone-600 dark:text-slate-300">
                  {bm.answer_text}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface HistoryViewProps {
  history: ReadingHistoryItem[];
  books: BibleBook[];
  onSelectBook: (book: BibleBook) => void;
}

export const ReadingHistoryView: React.FC<HistoryViewProps> = ({
  history,
  books,
  onSelectBook,
}) => {
  const bookMap = new Map(books.map((b) => [b.book_id, b]));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
          Reading History
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-400">
          Recently opened Bible books and categories.
        </p>
      </div>

      {history.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-2">
          <History className="w-8 h-8 text-stone-400 mx-auto" />
          <p className="text-sm text-stone-600 dark:text-slate-400">
            Books you open will appear here for quick continuation.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {history.map((item) => {
            const book = bookMap.get(item.book_id);
            if (!book) return null;
            return (
              <button
                key={item.book_id}
                type="button"
                onClick={() => onSelectBook(book)}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 text-left flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                    {item.nepali_name}
                  </div>
                  <div className="text-xs text-stone-500 dark:text-slate-400">
                    {item.english_name} · Last: {item.last_category}
                  </div>
                  <div className="text-[11px] text-stone-400 mt-1 tabular-nums">
                    {new Date(item.last_opened_at).toLocaleString()}
                  </div>
                </div>
                <BookOpen className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface SettingsViewProps {
  preferences: UserPreferences;
  user: UserAccount | null;
  onUpdatePreferences: (next: Partial<UserPreferences>) => void;
  onNavigate: (route: any) => void;
  onLogout: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  user,
  onUpdatePreferences,
  onNavigate,
  onLogout,
}) => {
  const [privacyStatusMsg, setPrivacyStatusMsg] = useState('');

  const handleOpenAdPrivacy = async () => {
    const res = await openPrivacyOptionsForm();
    setPrivacyStatusMsg(res.message);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
          Application Settings
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-400">
          Preferences are saved automatically and restored whenever you reopen the app.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-100 dark:divide-slate-800">
        {/* Reading Mode */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
              Answer Display Mode
            </div>
            <div className="text-xs text-stone-500 dark:text-slate-400">
              Direct Mode shows answers immediately; Indirect Mode lets you tap Show Answer.
            </div>
          </div>
          <div className="inline-flex p-1 rounded-lg bg-stone-100 dark:bg-slate-800 shrink-0">
            {(['direct', 'indirect'] as ReadingMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onUpdatePreferences({ reading_mode: mode })}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium capitalize ${
                  preferences.reading_mode === mode
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                {mode} Mode
              </button>
            ))}
          </div>
        </div>

        {/* Theme */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
              Appearance Theme
            </div>
            <div className="text-xs text-stone-500 dark:text-slate-400">
              Switch between Light Paper and Dark Slate reading modes.
            </div>
          </div>
          <div className="inline-flex p-1 rounded-lg bg-stone-100 dark:bg-slate-800 shrink-0">
            {(['light', 'dark'] as ThemeMode[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onUpdatePreferences({ theme: t })}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 capitalize ${
                  preferences.theme === t
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                {t === 'light' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{t}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Font Size */}
        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                Nepali Unicode Text Size
              </div>
              <div className="text-xs text-stone-500 dark:text-slate-400">
                Adjust comfortable reading font size ({preferences.font_size}px).
              </div>
            </div>
            <span className="text-sm font-mono-tabular text-stone-700 dark:text-slate-300">
              {preferences.font_size}px
            </span>
          </div>
          <input
            type="range"
            min={14}
            max={28}
            step={1}
            value={preferences.font_size}
            onChange={(e) => onUpdatePreferences({ font_size: Number(e.target.value) })}
            className="w-full accent-amber-700"
          />
          <div
            className="p-3 rounded-lg bg-stone-50 dark:bg-slate-950 font-nepali text-stone-800 dark:text-slate-200"
            style={{ fontSize: `${preferences.font_size}px` }}
          >
            आदिमा परमेश्वरले आकाश र पृथ्वी सृष्टि गर्नुभयो।
          </div>
        </div>

        {/* Default Search Category */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
              Default Search Category
            </div>
            <div className="text-xs text-stone-500 dark:text-slate-400">
              Choose default filter when searching Bible questions.
            </div>
          </div>
          <div className="inline-flex p-1 rounded-lg bg-stone-100 dark:bg-slate-800 shrink-0">
            {(['ALL', 'VIQ', 'DQ', 'HBQ'] as Array<'ALL' | QuestionCategory>).map((pref) => (
              <button
                key={pref}
                type="button"
                onClick={() => onUpdatePreferences({ search_category_pref: pref })}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium ${
                  preferences.search_category_pref === pref
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                {pref === 'ALL' ? 'All' : pref}
              </button>
            ))}
          </div>
        </div>

        {/* AdMob UMP Consent & Privacy Options */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
              Ad Privacy &amp; Consent (Google UMP)
            </div>
            <div className="text-xs text-stone-500 dark:text-slate-400">
              Review or update ad personalization consent choices. Genesis remains ad-free.
            </div>
            {privacyStatusMsg && (
              <div className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                {privacyStatusMsg}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleOpenAdPrivacy}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 shrink-0"
          >
            <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <span>
              {isPrivacyOptionsEntryAvailable()
                ? 'Manage Ad Privacy & Consent'
                : 'Ad Privacy Info'}
            </span>
          </button>
        </div>

        {/* Quick Links */}
        <div className="p-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('downloads')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Download Manager
          </button>
          <button
            type="button"
            onClick={() => onNavigate('bookmarks')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Bookmarks
          </button>
          <button
            type="button"
            onClick={() => onNavigate('privacy')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => onNavigate('terms')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Terms &amp; Conditions
          </button>
          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Account Settings
          </button>
          {user && (
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              Sign Out
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface LegalInfoViewProps {
  mode: 'about' | 'privacy' | 'terms' | 'support';
  appSettings: AppSettings;
}

export const LegalInfoView: React.FC<LegalInfoViewProps> = ({ mode, appSettings }) => {
  const titles: Record<LegalInfoViewProps['mode'], string> = {
    about: 'About Nepali Bible Quiz App',
    privacy: 'Privacy Policy & Data Disclosure',
    terms: 'Terms and Conditions',
    support: 'Contact Support',
  };

  return (
    <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
      <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
        {titles[mode]}
      </h1>
      {mode === 'about' && (
        <div className="space-y-3 text-sm text-stone-700 dark:text-slate-300 leading-relaxed">
          <p>{appSettings.about_text}</p>
          <p>
            All 66 Protestant Bible books are arranged in traditional order from Genesis (उत्पत्ति) to Revelation (प्रकाश), supporting offline reading, Nepali Unicode fonts, and separated VIQ, DQ, and HBQ quiz tracks.
          </p>
        </div>
      )}
      {mode === 'privacy' && (
        <div className="space-y-4 text-sm text-stone-700 dark:text-slate-300 leading-relaxed">
          <div className="whitespace-pre-wrap">{appSettings.privacy_policy_text}</div>
          <div className="p-4 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs space-y-1">
            <div className="font-semibold text-stone-900 dark:text-slate-100">
              Google AdMob &amp; UMP Consent Notice
            </div>
            <p className="text-stone-600 dark:text-slate-400">
              Google may use Advertising IDs and device signals to serve or measure advertisements in accordance with your consent selection. Genesis (उत्पत्ति) is always ad-free.
            </p>
          </div>
        </div>
      )}
      {mode === 'terms' && (
        <div className="space-y-3 text-sm text-stone-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
          {appSettings.terms_text}
        </div>
      )}
      {mode === 'support' && (
        <div className="space-y-4 text-sm text-stone-700 dark:text-slate-300">
          <p>
            For question corrections, church quiz partnerships, account deletion requests, or technical help, reach our team directly:
          </p>
          <a
            href={`mailto:${appSettings.support_email}`}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Mail className="w-4 h-4" />
            <span>{appSettings.support_email}</span>
          </a>
        </div>
      )}
    </div>
  );
};
