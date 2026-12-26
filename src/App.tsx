import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Library,
  Moon,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {
  AdSettings,
  AppSettings,
  BibleBook,
  BibleIllustration,
  BookmarkItem,
  QuestionCategory,
  QuizQuestion,
  ReadingHistoryItem,
  UserPreferences,
} from './types.ts';
import {
  BUILTIN_ILLUSTRATIONS,
  INITIAL_BIBLE_BOOKS,
} from './data/bibleBooksData.ts';
import { apiRequest } from './utils/api.ts';
import {
  getOfflineBook,
  listOfflineBooks,
  loadLocalBookmarks,
  loadLocalHistory,
  loadLocalUnlocks,
  loadPreferences,
  markLocalUnlocked,
  saveLocalBookmarks,
  saveLocalHistory,
  saveOfflineBook,
  savePreferences,
} from './utils/offlineDb.ts';
import { DrawerNav, type AppRoute } from './components/DrawerNav.tsx';
import { BookGrid } from './components/BookGrid.tsx';
import { BookReader } from './components/BookReader.tsx';
import { RewardedAdModal } from './components/RewardedAdModal.tsx';
import { SearchView } from './components/SearchView.tsx';
import { QuestionRequestView } from './components/QuestionRequestView.tsx';
import { AiAssistantView } from './components/AiAssistantView.tsx';
import {
  BookmarksView,
  DownloadedBooksView,
  LegalInfoView,
  ReadingHistoryView,
  SettingsView,
} from './components/InfoPages.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AdMobBanner } from './components/AdMobBanner.tsx';
import { JonuFloatingOrb } from './components/JonuFloatingOrb.tsx';
import { HollBibleView } from './components/HollBibleView.tsx';
import { ADMOB_TEST_IDS } from './config/admobConfig.ts';
import { initializeAdMobAndConsent } from './services/admobService.ts';
import { validateFirestoreConnection } from './firebase.ts';
import {
  fetchFirestoreSnapshot,
  pushFullSnapshotToFirestore,
  subscribeToFirestoreCmsChanges,
} from './services/firestoreCmsSync.ts';
import { AS } from './config/adminSwitch.ts';

const DEFAULT_AD_SETTINGS: AdSettings = {
  ads_enabled: true,
  test_mode: true,
  banner_enabled: true,
  rewarded_enabled: true,
  app_id: ADMOB_TEST_IDS.APP_ID,
  banner_ad_unit_id: ADMOB_TEST_IDS.BANNER_AD_UNIT_ID,
  rewarded_ad_unit_id: ADMOB_TEST_IDS.REWARDED_AD_UNIT_ID,
  child_directed_treatment: false,
  under_age_of_consent: false,
  strict_ssv_required: false,
};

const DEFAULT_APP_SETTINGS: AppSettings = {
  app_name: 'Nepali Bible Quiz App',
  admin_dashboard_enabled: AS(),
  ai_assistant_enabled: true,
  ai_provider: 'gemini',
  freellmapi_model: 'auto',
  gemini_model: 'gemini-3.1-flash-lite',
  openrouter_model: 'openrouter/free',
  openrouter_free_models: [
    'openrouter/free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'nvidia/nemotron-3.5-super-vl:free',
  ],
  support_email: 'support@nepalibiblequiz.org',
  privacy_policy_text: '',
  terms_text: '',
  about_text: '',
  global_font_size: 18,
};

const LAST_ADMIN_FONT_KEY = 'nbq_last_admin_font_size_v1';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('home');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [books, setBooks] = useState<BibleBook[]>(INITIAL_BIBLE_BOOKS);
  const [hbqTotalPublished, setHbqTotalPublished] = useState<number>(0);
  const [illustrations, setIllustrations] =
    useState<BibleIllustration[]>(BUILTIN_ILLUSTRATIONS);
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const [preferences, setPreferences] = useState<UserPreferences>(() => loadPreferences());
  const [downloadedBookIds, setDownloadedBookIds] = useState<Set<string>>(
    () => new Set(['genesis'])
  );
  const [unlockedBookIds, setUnlockedBookIds] = useState<Set<string>>(
    () => new Set(loadLocalUnlocks())
  );
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>(() => loadLocalBookmarks());
  const [history, setHistory] = useState<ReadingHistoryItem[]>(() => loadLocalHistory());

  const [activeBook, setActiveBook] = useState<BibleBook | null>(null);
  const [unlockModalBook, setUnlockModalBook] = useState<BibleBook | null>(null);
  const [bannerHeightPx, setBannerHeightPx] = useState(0);
  const [requestPreset, setRequestPreset] = useState<{
    bookId: string;
    category: QuestionCategory;
  }>({ bookId: 'genesis', category: 'VIQ' });
  const [aiContext, setAiContext] = useState<{
    book: BibleBook | null;
    category?: QuestionCategory;
  }>({ book: null });

  // Sync theme and global font size CSS variable to <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', preferences.theme === 'dark');
  }, [preferences.theme]);

  useEffect(() => {
    const clamped = Math.min(35, Math.max(14, Math.round(Number(preferences.font_size) || 18)));
    document.documentElement.style.setProperty('--app-font-size', `${clamped}px`);
  }, [preferences.font_size]);

  const isAdminActive = AS() && Boolean(appSettings.admin_dashboard_enabled);

  useEffect(() => {
    if (!isAdminActive && route === 'admin') {
      setRoute('home');
    }
  }, [isAdminActive, route]);

  // Monitor online/offline status
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshOfflineState = async () => {
    // Ensure Genesis is pre-seeded offline on initial launch
    await getOfflineBook('genesis');
    const bundles = await listOfflineBooks();
    setDownloadedBookIds(new Set(bundles.map((b) => b.book_id)));
  };

  const runOfflineDeltaSync = async () => {
    const localBundles = await listOfflineBooks();
    if (localBundles.length === 0) return;
    const versions: Record<string, number> = {};
    const checksums: Record<string, string> = {};
    for (const b of localBundles) {
      versions[b.book_id] = b.content_version;
      checksums[b.book_id] = b.file_checksum;
    }
    const syncRes = await apiRequest<{
      updates: Array<{
        book_id: string;
        content_version: number;
        file_checksum: string;
        viq_questions: QuizQuestion[];
        dq_questions: QuizQuestion[];
        hbq_questions?: QuizQuestion[];
      }>;
    }>('/api/sync/check', {
      method: 'POST',
      body: JSON.stringify({ versions, checksums }),
    });
    for (const upd of syncRes.updates) {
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
  };

  const applyBootstrapPayload = (bootRes: {
    books: BibleBook[];
    hbqTotalPublished?: number;
    illustrations: BibleIllustration[];
    adSettings: AdSettings;
    appSettings: AppSettings;
    bookmarks: BookmarkItem[];
    history: ReadingHistoryItem[];
  }) => {
    setBooks(bootRes.books);
    setActiveBook((prev) =>
      prev ? bootRes.books.find((b) => b.book_id === prev.book_id) || prev : null
    );
    if (typeof bootRes.hbqTotalPublished === 'number') {
      setHbqTotalPublished(bootRes.hbqTotalPublished);
    }
    setIllustrations(bootRes.illustrations);
    setAdSettings(bootRes.adSettings);
    setAppSettings(bootRes.appSettings);
    const remoteAdminFont = Number(bootRes.appSettings?.global_font_size);
    if (Number.isFinite(remoteAdminFont) && remoteAdminFont >= 14 && remoteAdminFont <= 35) {
      const clampedFont = Math.round(remoteAdminFont);
      const lastApplied = localStorage.getItem(LAST_ADMIN_FONT_KEY);
      if (lastApplied !== String(clampedFont)) {
        localStorage.setItem(LAST_ADMIN_FONT_KEY, String(clampedFont));
        setPreferences((prev) => {
          if (prev.font_size === clampedFont) return prev;
          const next = { ...prev, font_size: clampedFont };
          savePreferences(next);
          return next;
        });
      }
    }
    if (!AS() || !bootRes.appSettings.admin_dashboard_enabled) {
      setRoute((prev) => (prev === 'admin' ? 'home' : prev));
    }
    void initializeAdMobAndConsent(bootRes.adSettings);

    const serverUnlocked = bootRes.books
      .filter((b) => b.is_free || b.unlocked)
      .map((b) => b.book_id);
    setUnlockedBookIds((prev) => new Set([...prev, ...serverUnlocked]));

    if (Array.isArray(bootRes.bookmarks) && bootRes.bookmarks.length > 0) {
      setBookmarks(bootRes.bookmarks);
      saveLocalBookmarks(bootRes.bookmarks);
    }
    if (Array.isArray(bootRes.history) && bootRes.history.length > 0) {
      setHistory(bootRes.history);
      saveLocalHistory(bootRes.history);
    }
  };

  const syncWithFirestore = async () => {
    try {
      await validateFirestoreConnection();
      const fsSnapshot = await fetchFirestoreSnapshot();
      if (fsSnapshot.initialized) {
        await apiRequest('/api/sync/firestore-hydrate', {
          method: 'POST',
          body: JSON.stringify({
            books: fsSnapshot.books,
            questions: fsSnapshot.questions,
            illustrations: fsSnapshot.illustrations,
            requests: fsSnapshot.requests,
            corrections: fsSnapshot.corrections,
            app_settings: fsSnapshot.app_settings,
            ad_settings: fsSnapshot.ad_settings,
          }),
        });
        const refreshedBoot = await apiRequest<{
          books: BibleBook[];
          hbqTotalPublished?: number;
          illustrations: BibleIllustration[];
          adSettings: AdSettings;
          appSettings: AppSettings;
          bookmarks: BookmarkItem[];
          history: ReadingHistoryItem[];
        }>('/api/bootstrap');
        applyBootstrapPayload(refreshedBoot);
        await runOfflineDeltaSync();
      } else {
        // Initial one-time seed from existing backend state into Firestore
        const serverSyncState = await apiRequest<{
          books: BibleBook[];
          questions: QuizQuestion[];
          illustrations: BibleIllustration[];
          requests: unknown[];
          corrections?: unknown[];
          ad_settings: AdSettings;
          app_settings: AppSettings;
        }>('/api/admin/sync/state').catch(() => null);
        if (serverSyncState) {
          await pushFullSnapshotToFirestore(
            {
              books: serverSyncState.books,
              questions: serverSyncState.questions,
              illustrations: serverSyncState.illustrations,
              requests: serverSyncState.requests as never,
              corrections: serverSyncState.corrections as never,
              app_settings: serverSyncState.app_settings,
              ad_settings: serverSyncState.ad_settings,
            },
            { replaceExistingQuestions: false }
          );
        }
      }
    } catch {
      // Non-fatal offline or rule fallback
    }
  };

  const loadBootstrapData = async () => {
    await refreshOfflineState();
    try {
      const bootRes = await apiRequest<{
        books: BibleBook[];
        hbqTotalPublished?: number;
        illustrations: BibleIllustration[];
        adSettings: AdSettings;
        appSettings: AppSettings;
        bookmarks: BookmarkItem[];
        history: ReadingHistoryItem[];
      }>('/api/bootstrap');

      applyBootstrapPayload(bootRes);
      await runOfflineDeltaSync();
    } catch {
      // Offline mode: local IndexedDB & seed books remain active
    }
  };

  useEffect(() => {
    let unsubFirestore: (() => void) | undefined;
    let active = true;
    const init = async () => {
      await loadBootstrapData();
      if (isOnline && active) {
        await syncWithFirestore();
        if (active) {
          unsubFirestore = subscribeToFirestoreCmsChanges(() => {
            void syncWithFirestore();
          });
        }
      }
    };
    void init();
    return () => {
      active = false;
      if (unsubFirestore) unsubFirestore();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const updatePreferences = (patch: Partial<UserPreferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    savePreferences(next);
  };

  const handleSelectBook = (book: BibleBook) => {
    const isLocallyAvailable = book.is_free || downloadedBookIds.has(book.book_id);
    if (!isLocallyAvailable && !(book.unlocked || unlockedBookIds.has(book.book_id))) {
      setUnlockModalBook(book);
      return;
    }
    if (!isLocallyAvailable && (book.unlocked || unlockedBookIds.has(book.book_id))) {
      setUnlockModalBook(book);
      return;
    }
    setActiveBook(book);
    setRoute('reader');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleBookmark = async (q: QuizQuestion) => {
    const exists = bookmarks.some((b) => b.question_id === q.question_id);
    if (exists) {
      const next = bookmarks.filter((b) => b.question_id !== q.question_id);
      setBookmarks(next);
      saveLocalBookmarks(next);
      if (isOnline) {
        apiRequest(`/api/bookmarks/${q.question_id}`, { method: 'DELETE' }).catch(() => {});
      }
    } else {
      const item: BookmarkItem = {
        bookmark_id: `bm_${q.question_id}`,
        question_id: q.question_id,
        book_id: q.book_id,
        category: q.category,
        question_number: q.question_number,
        question_text: q.question_text,
        answer_text: q.answer_text,
        created_at: new Date().toISOString(),
      };
      const next = [item, ...bookmarks];
      setBookmarks(next);
      saveLocalBookmarks(next);
      if (isOnline) {
        apiRequest('/api/bookmarks', {
          method: 'POST',
          body: JSON.stringify({ question_id: q.question_id }),
        }).catch(() => {});
      }
    }
  };

  const handleRecordHistory = (
    book: BibleBook,
    category: QuestionCategory,
    chaptersRead?: number[]
  ) => {
    setHistory((prev) => {
      const existing = prev.find((h) => h.book_id === book.book_id);
      const mergedChapters = Array.from(
        new Set([...(existing?.completed_chapters || []), ...(chaptersRead || [])])
      ).sort((a, b) => a - b);
      const item: ReadingHistoryItem = {
        book_id: book.book_id,
        nepali_name: book.nepali_name,
        english_name: book.english_name,
        last_category: category,
        last_opened_at: new Date().toISOString(),
        completed_chapters: mergedChapters,
      };
      const next = [item, ...prev.filter((h) => h.book_id !== book.book_id)].slice(0, 30);
      saveLocalHistory(next);
      if (isOnline) {
        apiRequest('/api/history', {
          method: 'POST',
          body: JSON.stringify({
            book_id: book.book_id,
            category,
            completed_chapters: mergedChapters,
          }),
        }).catch(() => {});
      }
      return next;
    });
  };

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((b) => b.question_id)),
    [bookmarks]
  );

  const handleDownloadModalComplete = async (bookId: string) => {
    markLocalUnlocked(bookId);
    setUnlockedBookIds((prev) => new Set([...prev, bookId]));
    await refreshOfflineState();
    await loadBootstrapData();
  };

  return (
    <div className="min-h-screen bg-[#FBF7F0] text-[#231712] dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      {/* Top Bar (Strict 3-Zone Contract + Two-Line Hamburger Menu) */}
      <header className="sticky top-0 z-40 h-14 bg-[#FBF7F0]/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-[#EAE0D5] dark:border-slate-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Two-line Hamburger + Classic Royal Logo + Brand Title */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="min-h-[44px] min-w-[44px] -ml-2 flex flex-col items-center justify-center gap-1.5 rounded-lg hover:bg-[#EFE6D8] dark:hover:bg-slate-800 transition-colors"
              aria-label="Open navigation menu"
            >
              <span className="w-5 h-0.5 bg-[#2B1D16] dark:bg-slate-200 rounded-full" />
              <span className="w-5 h-0.5 bg-[#2B1D16] dark:bg-slate-200 rounded-full" />
            </button>
            <button
              type="button"
              onClick={() => setRoute('home')}
              className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-[#231712] dark:text-slate-100 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
              title="Nepali Bible Quiz AG"
            >
              <span className="w-10 h-10 rounded-xl overflow-hidden shrink-0 border border-amber-500/60 bg-[#4D170F] shadow-xs">
                <img
                  src="/src/assets/images/nepali_bible_logo_1795804772428.jpg"
                  alt="Nepali Bible Quiz Logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-110"
                />
              </span>
              <span>Nepali Bible Quiz AG</span>
            </button>
          </div>

          {/* Zone 2: Concise Desktop Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#6B5A50] dark:text-slate-300">
            <button
              type="button"
              onClick={() => setRoute('home')}
              className={`hover:text-[#231712] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route === 'home' || route === 'books' ? 'text-[#7A2D1E] dark:text-amber-400 font-semibold' : ''
              }`}
            >
              All Books
            </button>
            <button
              type="button"
              onClick={() => setRoute('search')}
              className={`hover:text-[#231712] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route === 'search' ? 'text-[#7A2D1E] dark:text-amber-400 font-semibold' : ''
              }`}
            >
              Search
            </button>
            <button
              type="button"
              onClick={() => setRoute('downloads')}
              className={`hover:text-[#231712] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route === 'downloads' ? 'text-[#7A2D1E] dark:text-amber-400 font-semibold' : ''
              }`}
            >
              Downloads
            </button>
            <button
              type="button"
              onClick={() => setRoute('holl-bible')}
              className={`hover:text-[#231712] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route === 'holl-bible' ? 'text-[#7A2D1E] dark:text-amber-400 font-semibold' : ''
              }`}
            >
              Whole Bible (HBQ)
            </button>
            <button
              type="button"
              onClick={() => setRoute('ai-assistant')}
              className={`hover:text-[#231712] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route === 'ai-assistant' ? 'text-[#7A2D1E] dark:text-amber-400 font-semibold' : ''
              }`}
            >
              Jonu AI
            </button>
          </nav>

          {/* Zone 3: Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                updatePreferences({ theme: preferences.theme === 'dark' ? 'light' : 'dark' })
              }
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#4A352A] dark:text-slate-200 hover:bg-[#EFE6D8] dark:hover:bg-slate-800 transition-colors"
              aria-label={preferences.theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
              title={preferences.theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
            >
              {preferences.theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Hamburger Drawer */}
      <DrawerNav
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeRoute={route}
        adminDashboardEnabled={isAdminActive}
        onNavigate={(next) => {
          if (next === 'admin' && !isAdminActive) {
            return;
          }
          setRoute(next);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      {/* Main Content */}
      <main
        className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 md:pb-12"
        style={
          bannerHeightPx > 0
            ? { paddingBottom: `${bannerHeightPx + 88}px` }
            : undefined
        }
      >
        {(route === 'home' || route === 'books') && (
          <BookGrid
            books={books}
            illustrations={illustrations}
            downloadedBookIds={downloadedBookIds}
            unlockedBookIds={unlockedBookIds}
            history={history}
            hbqTotalCount={hbqTotalPublished}
            isOnline={isOnline}
            fontSize={preferences.font_size}
            showHero={route === 'home'}
            onSelectBook={handleSelectBook}
            onOpenAiAssistant={() => setRoute('ai-assistant')}
            onOpenSearch={() => setRoute('search')}
            onOpenHbq={() => setRoute('holl-bible')}
          />
        )}

        {route === 'reader' && activeBook && (
          <BookReader
            book={activeBook}
            illustrations={illustrations}
            readingMode={preferences.reading_mode}
            fontSize={preferences.font_size}
            bannerHeightPx={bannerHeightPx}
            bookmarkedIds={bookmarkedIds}
            historyItem={history.find((h) => h.book_id === activeBook.book_id)}
            isOnline={isOnline}
            onChangeReadingMode={(mode) => updatePreferences({ reading_mode: mode })}
            onChangeFontSize={(size) => updatePreferences({ font_size: size })}
            onToggleBookmark={handleToggleBookmark}
            onBack={() => setRoute('books')}
            onRequestUnlock={(b) => setUnlockModalBook(b)}
            onRequestQuestion={(bookId, category) => {
              setRequestPreset({ bookId, category });
              setRoute('request-question');
            }}
            onAskAiAboutBook={(book, category) => {
              setAiContext({ book, category });
              setRoute('ai-assistant');
            }}
            onRecordHistory={handleRecordHistory}
          />
        )}

        {route === 'search' && (
          <SearchView
            books={books}
            initialCategoryPref={preferences.search_category_pref}
            fontSize={preferences.font_size}
            onSelectBook={handleSelectBook}
          />
        )}

        {route === 'downloads' && (
          <DownloadedBooksView
            books={books}
            unlockedBookIds={unlockedBookIds}
            onSelectBook={handleSelectBook}
            onRefreshOffline={refreshOfflineState}
          />
        )}

        {route === 'bookmarks' && (
          <BookmarksView
            bookmarks={bookmarks}
            books={books}
            fontSize={preferences.font_size}
            onSelectBook={handleSelectBook}
            onRemoveBookmark={(qId) => {
              const next = bookmarks.filter((b) => b.question_id !== qId);
              setBookmarks(next);
              saveLocalBookmarks(next);
              if (isOnline) {
                apiRequest(`/api/bookmarks/${qId}`, { method: 'DELETE' }).catch(() => {});
              }
            }}
          />
        )}

        {route === 'history' && (
          <ReadingHistoryView
            history={history}
            books={books}
            onSelectBook={handleSelectBook}
          />
        )}

        {route === 'settings' && (
          <SettingsView
            preferences={preferences}
            onUpdatePreferences={updatePreferences}
            onNavigate={setRoute}
          />
        )}

        {(route === 'about' ||
          route === 'privacy' ||
          route === 'terms' ||
          route === 'support') && (
          <LegalInfoView mode={route} appSettings={appSettings} fontSize={preferences.font_size} />
        )}

        {route === 'request-question' && (
          <QuestionRequestView
            books={books}
            initialBookId={requestPreset.bookId}
            initialCategory={requestPreset.category}
          />
        )}

        {route === 'holl-bible' && (
          <HollBibleView
            books={books}
            readingMode={preferences.reading_mode}
            fontSize={preferences.font_size}
            bookmarkedIds={bookmarkedIds}
            isOnline={isOnline}
            onChangeReadingMode={(mode) => updatePreferences({ reading_mode: mode })}
            onToggleBookmark={handleToggleBookmark}
            onSelectBook={handleSelectBook}
          />
        )}

        {route === 'ai-assistant' && (
          <AiAssistantView
            books={books}
            contextBook={aiContext.book}
            contextCategory={aiContext.category}
            isOnline={isOnline}
            onNavigateRoute={setRoute}
            onToggleTheme={() =>
              updatePreferences({ theme: preferences.theme === 'dark' ? 'light' : 'dark' })
            }
            onToggleReadingMode={() =>
              updatePreferences({
                reading_mode: preferences.reading_mode === 'direct' ? 'indirect' : 'direct',
              })
            }
          />
        )}

        {route === 'admin' && isAdminActive && (
          <AdminDashboard
            books={books}
            illustrations={illustrations}
            adSettings={adSettings}
            appSettings={appSettings}
            onDataChanged={loadBootstrapData}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Tab Bar (keeps mobile sticky total compact) */}
      {route !== 'reader' && (
        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-[#FBF7F0]/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-[#EAE0D5] dark:border-slate-800 grid grid-cols-4 items-center"
          aria-label="Mobile quick navigation"
        >
          <button
            type="button"
            onClick={() => setRoute('home')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              route === 'home' || route === 'books'
                ? 'text-[#7A2D1E] dark:text-amber-400'
                : 'text-[#786860] dark:text-slate-400'
            }`}
          >
            <Library className="w-5 h-5" />
            <span>Books</span>
          </button>
          <button
            type="button"
            onClick={() => setRoute('search')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              route === 'search'
                ? 'text-[#7A2D1E] dark:text-amber-400'
                : 'text-[#786860] dark:text-slate-400'
            }`}
          >
            <Search className="w-5 h-5" />
            <span>Search</span>
          </button>
          <button
            type="button"
            onClick={() => setRoute('downloads')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              route === 'downloads'
                ? 'text-[#7A2D1E] dark:text-amber-400'
                : 'text-[#786860] dark:text-slate-400'
            }`}
          >
            <Download className="w-5 h-5" />
            <span>Offline</span>
          </button>
          <button
            type="button"
            onClick={() => setRoute('ai-assistant')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              route === 'ai-assistant'
                ? 'text-[#7A2D1E] dark:text-amber-400'
                : 'text-[#786860] dark:text-slate-400'
            }`}
          >
            <Sparkles className="w-5 h-5" />
            <span>Bible AI</span>
          </button>
        </nav>
      )}

      {/* Rewarded Ad & Offline Book Download Modal */}
      <RewardedAdModal
        book={unlockModalBook}
        adSettings={adSettings}
        isAdminActive={isAdminActive}
        isAlreadyUnlocked={
          unlockModalBook
            ? Boolean(
                unlockModalBook.is_free ||
                  unlockModalBook.unlocked ||
                  unlockedBookIds.has(unlockModalBook.book_id)
              )
            : false
        }
        onClose={() => {
          const target = unlockModalBook;
          setUnlockModalBook(null);
          if (target && downloadedBookIds.has(target.book_id)) {
            setActiveBook(target);
            setRoute('reader');
          }
        }}
        onDownloadComplete={handleDownloadModalComplete}
      />

      {/* Anchored Adaptive AdMob Banner Controller (never on Genesis or inside dialogs) */}
      <AdMobBanner
        route={route}
        activeBook={activeBook}
        adSettings={adSettings}
        isOnline={isOnline}
        hasBlockingModal={Boolean(unlockModalBook || drawerOpen)}
        onBannerHeightChange={setBannerHeightPx}
      />

      {/* JONU Jarvis-Style Floating Assistant Orb */}
      <JonuFloatingOrb
        state="idle"
        onClick={() => setRoute('ai-assistant')}
      />
    </div>
  );
}
