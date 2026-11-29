import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  Search,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type { BibleBook, BibleIllustration, ReadingHistoryItem } from '../types.ts';
import { getBookChapterCount } from '../data/bibleChapters.ts';

interface BookGridProps {
  books: BibleBook[];
  illustrations: BibleIllustration[];
  downloadedBookIds: Set<string>;
  unlockedBookIds: Set<string>;
  history?: ReadingHistoryItem[];
  hbqTotalCount?: number;
  isOnline: boolean;
  fontSize?: number;
  showHero?: boolean;
  onSelectBook: (book: BibleBook) => void;
  onOpenAiAssistant: () => void;
  onOpenSearch: () => void;
  onOpenHbq?: () => void;
}

export const BookGrid: React.FC<BookGridProps> = ({
  books,
  illustrations,
  downloadedBookIds,
  unlockedBookIds,
  history = [],
  hbqTotalCount = 0,
  isOnline,
  fontSize = 18,
  showHero = true,
  onSelectBook,
  onOpenAiAssistant,
  onOpenSearch,
  onOpenHbq,
}) => {
  const [filterText, setFilterText] = useState('');
  const [testamentFilter, setTestamentFilter] = useState<'ALL' | 'OT' | 'NT'>('ALL');

  const historyMap = useMemo(
    () => new Map(history.map((h) => [h.book_id, h])),
    [history]
  );

  const genesisBook = useMemo(() => books.find((b) => b.book_id === 'genesis'), [books]);
  const heroIllustration = useMemo(
    () =>
      illustrations.find((i) => i.illustration_id === genesisBook?.illustration_id) ||
      illustrations[0],
    [illustrations, genesisBook]
  );

  const filteredBooks = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return books.filter((b) => {
      if (testamentFilter !== 'ALL' && b.testament !== testamentFilter) return false;
      if (!q) return true;
      return (
        b.nepali_name.toLowerCase().includes(q) ||
        b.english_name.toLowerCase().includes(q) ||
        String(b.book_order).includes(q)
      );
    });
  }, [books, filterText, testamentFilter]);

  const otBooks = useMemo(
    () => filteredBooks.filter((b) => b.testament === 'OT'),
    [filteredBooks]
  );
  const ntBooks = useMemo(
    () => filteredBooks.filter((b) => b.testament === 'NT'),
    [filteredBooks]
  );

  const renderBookCard = (book: BibleBook) => {
    const isDownloaded = book.is_free || downloadedBookIds.has(book.book_id);
    const isUnlocked = book.is_free || book.unlocked || unlockedBookIds.has(book.book_id);
    const viqCount = book.published_viq_count ?? 0;
    const dqCount = book.published_dq_count ?? 0;
    const hbqCount = book.published_hbq_count ?? 0;
    const totalCount = viqCount + dqCount + hbqCount;

    const totalChapters = getBookChapterCount(book.book_id);
    const historyEntry = historyMap.get(book.book_id);
    const readChapters = historyEntry
      ? historyEntry.completed_chapters && historyEntry.completed_chapters.length > 0
        ? Math.min(totalChapters, historyEntry.completed_chapters.length)
        : 1
      : 0;
    const progressPct = Math.round((readChapters / totalChapters) * 100);

    return (
      <button
        key={book.book_id}
        type="button"
        onClick={() => onSelectBook(book)}
        className="group w-full text-left bg-[#FFFEFB] dark:bg-slate-900 border border-[#EAE0D5] dark:border-slate-800 hover:border-[#8D3B24]/50 dark:hover:border-amber-500/60 rounded-2xl px-4 py-3.5 shadow-[0_1px_3px_rgba(90,30,21,0.04)] hover:shadow-sm transition-all flex flex-col gap-2.5 min-h-[84px]"
      >
        <div className="w-full flex items-center justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0">
            {/* Rounded Number Badge */}
            <div className="w-11 h-11 rounded-xl bg-[#F5EBDC] dark:bg-slate-800 text-[#6B3B2B] dark:text-amber-300 font-semibold text-sm flex items-center justify-center shrink-0 tabular-nums">
              {book.book_order}
            </div>

            {/* Nepali Book Title + English Name & Question Count */}
            <div className="min-w-0">
              <h3
                className="font-bold text-[#231712] dark:text-slate-100 font-nepali leading-snug group-hover:text-[#7A2D1E] dark:group-hover:text-amber-400 transition-colors break-words"
                style={{ fontSize: `${Math.min(35, Math.max(14, fontSize))}px` }}
              >
                {book.nepali_name}
              </h3>
              <div className="text-xs sm:text-sm text-[#786860] dark:text-slate-400 tabular-nums truncate">
                {book.english_name} · {totalCount} {totalCount === 1 ? 'question' : 'questions'}
              </div>
            </div>
          </div>

          {/* Right Status Indicator (Free / Offline / Download / Premium) */}
          <div className="shrink-0 flex items-center gap-2">
            {book.is_free ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F7E8CC] dark:bg-amber-950/70 text-[#855210] dark:text-amber-300 text-xs font-semibold whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Free</span>
              </span>
            ) : isDownloaded ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Offline</span>
              </span>
            ) : isUnlocked ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-[#7A2D1E] dark:text-amber-300 text-xs font-semibold whitespace-nowrap">
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Download</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F7F3ED] dark:bg-slate-800/90 border border-[#E5DBD0] dark:border-slate-700 text-[#6D5F58] dark:text-slate-300 text-xs font-medium whitespace-nowrap">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Premium</span>
              </span>
            )}
          </div>
        </div>

        {/* Chapter Reading Progress Bar */}
        <div className="w-full space-y-1 pt-0.5">
          <div className="flex items-center justify-between text-[11px] text-[#786860] dark:text-slate-400 tabular-nums">
            <span>
              {readChapters > 0
                ? `${readChapters} / ${totalChapters} ${totalChapters === 1 ? 'chapter' : 'chapters'} read`
                : `${totalChapters} ${totalChapters === 1 ? 'chapter' : 'chapters'}`}
            </span>
            {readChapters > 0 && (
              <span className="font-semibold text-[#7A2D1E] dark:text-amber-400">
                {progressPct}%
              </span>
            )}
          </div>
          <div
            className="w-full h-1.5 rounded-full bg-[#EFE6D8] dark:bg-slate-800 overflow-hidden"
            role="progressbar"
            aria-valuenow={readChapters}
            aria-valuemin={0}
            aria-valuemax={totalChapters}
            aria-label={`${book.english_name} chapter progress: ${readChapters} of ${totalChapters} chapters read`}
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progressPct >= 100
                  ? 'bg-emerald-600 dark:bg-emerald-500'
                  : 'bg-[#8D3B24] dark:bg-amber-500'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-7">
      {!isOnline && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-sm">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline mode active. Genesis and your downloaded books remain fully readable.</span>
        </div>
      )}

      {showHero && (
        <section className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#4D170F] via-[#7A2D1E] to-[#A14528] text-white shadow-md shadow-[#5A1E15]/15 p-6 sm:p-8 lg:p-10">
          {/* Subtle Cross Illustration on the Right */}
          <svg
            aria-hidden="true"
            viewBox="0 0 120 160"
            className="pointer-events-none absolute right-4 sm:right-10 top-1/2 -translate-y-1/2 h-[86%] w-auto text-white/[0.10]"
            fill="currentColor"
          >
            <rect x="46" y="6" width="28" height="148" rx="4" />
            <rect x="10" y="42" width="100" height="26" rx="4" />
          </svg>

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-4 max-w-2xl">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden shrink-0 shadow-lg border-2 border-amber-300/70 bg-[#4D170F]">
                  <img
                    src="/src/assets/images/nepali_bible_logo_1795804772428.jpg"
                    alt="Nepali Bible Quiz Logo"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-110"
                  />
                </div>
                <div>
                  <div className="text-[11px] sm:text-xs font-semibold tracking-[0.14em] uppercase text-amber-100/85">
                    CLASSIC ROYAL · BIBLE Q&amp;A LIBRARY
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-bold font-nepali tracking-tight text-white [text-wrap:balance]">
                    बाइबल प्रश्नोत्तर
                  </h1>
                </div>
              </div>
              <p
                className="text-amber-50/95 leading-relaxed max-w-xl font-nepali"
                style={{ fontSize: `${Math.min(35, Math.max(14, Math.round(fontSize * 0.9)))}px` }}
              >
                सबै ६६ पुस्तकका सरल बाइबल प्रश्न र उत्तर — नानीहरू र सबैका लागि। Start with Genesis — free, easy, and works offline.
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-3">
                {genesisBook && (
                  <button
                    type="button"
                    onClick={() => onSelectBook(genesisBook)}
                    className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#FFFDF9] hover:bg-amber-50 text-[#6D2418] text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0 font-nepali"
                  >
                    <span>Read उत्पत्ति (Start Free)</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenSearch}
                  className="min-h-[44px] px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/30 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <Search className="w-4 h-4 shrink-0" />
                  <span>Search</span>
                </button>

                {onOpenHbq && (
                  <button
                    type="button"
                    onClick={onOpenHbq}
                    className="min-h-[44px] px-5 py-2.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/30 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Whole Bible (HBQ · {hbqTotalCount})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenAiAssistant}
                  className="min-h-[44px] px-4 py-2.5 rounded-full bg-black/15 hover:bg-black/25 border border-white/20 text-amber-50 text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4 text-amber-200 shrink-0" />
                  <span>Bible AI</span>
                </button>
              </div>
            </div>

            {/* Subtle Desktop Illustration Accent */}
            {heroIllustration && (
              <div className="hidden lg:block w-56 xl:w-64 shrink-0 rounded-2xl overflow-hidden border border-white/20 bg-black/20 shadow-sm">
                <img
                  src={heroIllustration.url}
                  alt={heroIllustration.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-36 object-cover opacity-95"
                />
                <div className="px-3 py-2 bg-black/45 text-[11px] font-nepali text-amber-50/90 truncate">
                  {heroIllustration.nepali_caption}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Filter & Search Toolbar */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#8C7A70] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter books in Nepali or English (e.g., उत्पत्ति, Genesis, Matthew)..."
            className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl bg-[#FFFEFB] dark:bg-slate-900 border border-[#EAE0D5] dark:border-slate-800 text-sm text-[#231712] dark:text-slate-100 placeholder:text-[#9A8980] focus:outline-none focus:ring-2 focus:ring-[#7A2D1E]/30"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center p-1 rounded-xl bg-[#EFE6D8] dark:bg-slate-800">
            {(['ALL', 'OT', 'NT'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setTestamentFilter(tab)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  testamentFilter === tab
                    ? 'bg-[#FFFEFB] dark:bg-slate-900 text-[#231712] dark:text-slate-100 shadow-xs'
                    : 'text-[#6B5A50] dark:text-slate-400 hover:text-[#231712] dark:hover:text-slate-100'
                }`}
              >
                {tab === 'ALL' ? 'All 66 Books' : tab === 'OT' ? 'Old Testament (39)' : 'New Testament (27)'}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Old Testament Section */}
      {otBooks.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl sm:text-2xl font-bold text-[#231712] dark:text-slate-100 tracking-tight">
              Old Testament
            </h2>
            <span className="text-xs sm:text-sm font-nepali text-[#786860] dark:text-slate-400 tabular-nums whitespace-nowrap">
              पुरानो करार · {otBooks.length} Books
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {otBooks.map(renderBookCard)}
          </div>
        </section>
      )}

      {/* New Testament Section */}
      {ntBooks.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl sm:text-2xl font-bold text-[#231712] dark:text-slate-100 tracking-tight">
              New Testament
            </h2>
            <span className="text-xs sm:text-sm font-nepali text-[#786860] dark:text-slate-400 tabular-nums whitespace-nowrap">
              नयाँ करार · {ntBooks.length} Books
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {ntBooks.map(renderBookCard)}
          </div>
        </section>
      )}

      {filteredBooks.length === 0 && (
        <div className="text-center py-12 bg-[#FFFEFB] dark:bg-slate-900 border border-[#EAE0D5] dark:border-slate-800 rounded-2xl">
          <p className="text-sm text-[#786860] dark:text-slate-400">
            No Bible books matched &ldquo;{filterText}&rdquo;. Try searching in Nepali or English.
          </p>
        </div>
      )}
    </div>
  );
};
