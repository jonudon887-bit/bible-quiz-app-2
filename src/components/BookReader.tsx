import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Flag,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BibleBook,
  BibleIllustration,
  CorrectionIssueType,
  QuestionCategory,
  QuizQuestion,
  ReadingHistoryItem,
  ReadingMode,
} from '../types.ts';
import { QuestionCorrectionModal } from './QuestionCorrectionModal.tsx';
import { apiRequest } from '../utils/api.ts';
import {
  getOfflineBook,
  saveOfflineBook,
  verifyBundleChecksum,
} from '../utils/offlineDb.ts';
import { speakWithJonuFemaleVoice, stopJonuVoice } from '../utils/jonuVoice.ts';
import {
  extractChapterFromRef,
  extractChaptersFromQuestions,
  getBookChapterCount,
} from '../data/bibleChapters.ts';

interface BookReaderProps {
  book: BibleBook;
  illustrations: BibleIllustration[];
  readingMode: ReadingMode;
  fontSize: number;
  bannerHeightPx?: number;
  bookmarkedIds: Set<string>;
  historyItem?: ReadingHistoryItem;
  isOnline: boolean;
  onChangeReadingMode: (mode: ReadingMode) => void;
  onChangeFontSize: (size: number) => void;
  onToggleBookmark: (q: QuizQuestion) => void;
  onBack: () => void;
  onRequestUnlock: (book: BibleBook) => void;
  onRequestQuestion: (bookId: string, category: QuestionCategory) => void;
  onAskAiAboutBook: (book: BibleBook, category: QuestionCategory) => void;
  onRecordHistory: (book: BibleBook, category: QuestionCategory, chaptersRead?: number[]) => void;
}

export const BookReader: React.FC<BookReaderProps> = ({
  book,
  illustrations,
  readingMode,
  fontSize,
  bannerHeightPx = 0,
  bookmarkedIds,
  historyItem,
  isOnline,
  onChangeReadingMode,
  onChangeFontSize,
  onToggleBookmark,
  onBack,
  onRequestUnlock,
  onRequestQuestion,
  onAskAiAboutBook,
  onRecordHistory,
}) => {
  // VIQ, DQ, and HBQ remain strictly separated
  const [activeCategory, setActiveCategory] = useState<QuestionCategory>('VIQ');
  const [viqQuestions, setViqQuestions] = useState<QuizQuestion[]>([]);
  const [dqQuestions, setDqQuestions] = useState<QuizQuestion[]>([]);
  const [hbqQuestions, setHbqQuestions] = useState<QuizQuestion[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [offlineSource, setOfflineSource] = useState(false);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [error, setError] = useState('');
  const [voiceQuizEnabled, setVoiceQuizEnabled] = useState(false);
  const [speakingQuestionId, setSpeakingQuestionId] = useState<string | null>(null);
  const [correctionTarget, setCorrectionTarget] = useState<{
    question: QuizQuestion;
    issueType: CorrectionIssueType;
  } | null>(null);

  const stopSpeech = () => {
    stopJonuVoice();
    setSpeakingQuestionId(null);
  };

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const handleSpeakQuestion = async (q: QuizQuestion) => {
    if (speakingQuestionId === q.question_id) {
      stopSpeech();
      return;
    }
    stopSpeech();
    setSpeakingQuestionId(q.question_id);

    const isRevealed = readingMode === 'direct' || revealedIds.has(q.question_id);
    const textToSpeak = `प्रश्न ${q.question_number}। ${q.question_text} ${
      isRevealed && q.answer_text ? `उत्तर। ${q.answer_text}` : ''
    }`;

    try {
      await speakWithJonuFemaleVoice(textToSpeak, {
        onStart: () => setSpeakingQuestionId(q.question_id),
        onEnd: () => setSpeakingQuestionId(null),
        onError: () => setSpeakingQuestionId(null),
      });
    } catch {
      setSpeakingQuestionId(null);
    }
  };

  const illustration = useMemo(
    () =>
      illustrations.find((i) => i.illustration_id === book.illustration_id) ||
      illustrations[0],
    [illustrations, book.illustration_id]
  );

  useEffect(() => {
    let cancelled = false;
    setRevealedIds(new Set());
    setError('');
    setNeedsUnlock(false);

    async function loadBook() {
      setLoading(true);
      const localBundle = await getOfflineBook(book.book_id);
      if (localBundle && !cancelled) {
        setViqQuestions(Array.isArray(localBundle.viq_questions) ? localBundle.viq_questions : []);
        setDqQuestions(Array.isArray(localBundle.dq_questions) ? localBundle.dq_questions : []);
        setHbqQuestions(Array.isArray(localBundle.hbq_questions) ? localBundle.hbq_questions : []);
        setOfflineSource(true);
        setLoading(false);
      }

      if (isOnline) {
        try {
          const data = await apiRequest<{
            viq_questions?: QuizQuestion[];
            dq_questions?: QuizQuestion[];
            hbq_questions?: QuizQuestion[];
            content_version: number;
            file_checksum: string;
          }>(`/api/books/${book.book_id}/questions`);
          if (cancelled) return;
          const viqList = Array.isArray(data?.viq_questions) ? data.viq_questions : [];
          const dqList = Array.isArray(data?.dq_questions) ? data.dq_questions : [];
          const hbqList = Array.isArray(data?.hbq_questions) ? data.hbq_questions : [];
          const valid = await verifyBundleChecksum(
            book.book_id,
            viqList,
            dqList,
            hbqList,
            data.file_checksum
          );
          if (valid) {
            await saveOfflineBook({
              book_id: book.book_id,
              content_version: data.content_version,
              file_checksum: data.file_checksum,
              downloaded_at: new Date().toISOString(),
              viq_questions: viqList,
              dq_questions: dqList,
              hbq_questions: hbqList,
            });
          }
          setViqQuestions(viqList);
          setDqQuestions(dqList);
          setHbqQuestions(hbqList);
          setOfflineSource(false);
          setNeedsUnlock(false);
        } catch (err) {
          if (cancelled) return;
          if (!localBundle) {
            const msg = err instanceof Error ? err.message : 'Unable to load book';
            if (msg.toLowerCase().includes('unlock') || msg.toLowerCase().includes('download')) {
              setNeedsUnlock(true);
            } else {
              setError(msg);
            }
          }
        }
      } else if (!localBundle) {
        setError('You are offline and this book has not been downloaded yet.');
      }

      if (!cancelled) {
        setLoading(false);
        const totalChapters = getBookChapterCount(book.book_id);
        const loadedQuestions = [
          ...(Array.isArray(localBundle?.viq_questions) ? localBundle.viq_questions : []),
          ...(Array.isArray(localBundle?.dq_questions) ? localBundle.dq_questions : []),
          ...(Array.isArray(localBundle?.hbq_questions) ? localBundle.hbq_questions : []),
        ];
        const autoChapters =
          readingMode === 'direct'
            ? extractChaptersFromQuestions(loadedQuestions, totalChapters)
            : [];
        onRecordHistory(book, activeCategory, autoChapters.length > 0 ? autoChapters : undefined);
      }
    }

    loadBook();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.book_id, book.unlocked, book.content_version]);

  const totalChapters = getBookChapterCount(book.book_id);
  const completedChapters = Array.isArray(historyItem?.completed_chapters)
    ? historyItem.completed_chapters
    : [];
  const completedSet = useMemo(() => new Set(completedChapters), [completedChapters]);
  const nextUnreadChapter = useMemo(() => {
    for (let c = 1; c <= totalChapters; c++) {
      if (!completedSet.has(c)) return c;
    }
    return null;
  }, [completedSet, totalChapters]);

  const rawActiveQuestions =
    activeCategory === 'VIQ'
      ? viqQuestions
      : activeCategory === 'DQ'
      ? dqQuestions
      : hbqQuestions;
  const activeQuestions = Array.isArray(rawActiveQuestions) ? rawActiveQuestions : [];

  const toggleReveal = (q: QuizQuestion) => {
    const willReveal = !revealedIds.has(q.question_id);
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(q.question_id)) next.delete(q.question_id);
      else next.add(q.question_id);
      return next;
    });
    if (willReveal) {
      const ch = extractChapterFromRef(q.chapter_ref, totalChapters);
      if (ch !== null) {
        onRecordHistory(book, activeCategory, [ch]);
      }
    }
  };

  const readerBottomPadding = !book.is_free && bannerHeightPx > 0 ? bannerHeightPx + 24 : 32;

  return (
    <div className="space-y-6" style={{ paddingBottom: `${readerBottomPadding}px` }}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>All Bible Books</span>
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onRequestQuestion(book.book_id, activeCategory)}
            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <span>Request {activeCategory} Question</span>
          </button>

          <button
            type="button"
            onClick={() => onAskAiAboutBook(book, activeCategory)}
            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-900 dark:bg-amber-700 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            <span>Ask Bible AI</span>
          </button>
        </div>
      </div>

      {/* Book Title & Illustration Banner */}
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch">
        <div className="md:col-span-8 p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
              {book.testament === 'OT' ? 'Old Testament' : 'New Testament'} · Book {book.book_order} · Version v{book.content_version} · {offlineSource ? 'Offline Cache' : 'Synced'}
            </div>
            <h1 className="mt-2 text-2xl sm:text-3xl font-bold text-stone-900 dark:text-slate-100 font-nepali">
              {book.nepali_name}{' '}
              <span className="font-sans text-lg sm:text-xl font-medium text-stone-500 dark:text-slate-400">
                ({book.english_name})
              </span>
            </h1>
          </div>

          {/* Reading Mode + Font Size Controls */}
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-stone-100 dark:border-slate-800">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onChangeReadingMode('direct')}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  readingMode === 'direct'
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                Direct Mode
              </button>
              <button
                type="button"
                onClick={() => onChangeReadingMode('indirect')}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  readingMode === 'indirect'
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                Indirect Mode
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (voiceQuizEnabled) {
                    stopSpeech();
                    setVoiceQuizEnabled(false);
                  } else {
                    setVoiceQuizEnabled(true);
                  }
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  voiceQuizEnabled
                    ? 'bg-amber-700 text-white shadow-xs'
                    : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
                }`}
                title="Toggle Voice Quiz text-to-speech narration"
              >
                <Volume2 className={`w-3.5 h-3.5 ${voiceQuizEnabled ? 'animate-pulse' : ''}`} />
                <span>Voice Quiz {voiceQuizEnabled ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs text-stone-600 dark:text-slate-300">
              <span>Text Size</span>
              <button
                type="button"
                onClick={() => onChangeFontSize(Math.max(14, fontSize - 2))}
                className="min-h-[36px] min-w-[36px] rounded-md border border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-800 font-semibold"
                aria-label="Decrease text size"
              >
                A-
              </button>
              <span className="tabular-nums w-8 text-center">{fontSize}</span>
              <button
                type="button"
                onClick={() => onChangeFontSize(Math.min(35, fontSize + 2))}
                className="min-h-[36px] min-w-[36px] rounded-md border border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-800 font-semibold"
                aria-label="Increase text size"
              >
                A+
              </button>
            </div>

            {nextUnreadChapter !== null ? (
              <button
                type="button"
                onClick={() => onRecordHistory(book, activeCategory, [nextUnreadChapter])}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-colors tabular-nums"
              >
                Mark Ch {nextUnreadChapter} Read ({completedChapters.length}/{totalChapters})
              </button>
            ) : (
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                All {totalChapters} Chapters Completed
              </span>
            )}
          </div>
        </div>

        {illustration && (
          <div className="md:col-span-4 relative min-h-[160px] bg-stone-200 dark:bg-slate-800">
            <img
              src={illustration.url}
              alt={illustration.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/80 via-black/35 to-transparent text-white">
              <div className="text-[11px] font-nepali line-clamp-2">
                {illustration.nepali_caption}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* STRICT SEPARATION: VIQ vs DQ vs HBQ Category Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => {
            setActiveCategory('VIQ');
            onRecordHistory(book, 'VIQ');
          }}
          className={`p-4 rounded-xl border text-left transition-colors ${
            activeCategory === 'VIQ'
              ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-600 text-stone-900 dark:text-slate-100'
              : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300 hover:border-stone-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-amber-800 dark:text-amber-300">
              Very Important (VIQ)
            </span>
            <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400 shrink-0">
              {viqQuestions.length} Qs
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
            High-priority, frequently discussed &amp; church-quiz questions.
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveCategory('DQ');
            onRecordHistory(book, 'DQ');
          }}
          className={`p-4 rounded-xl border text-left transition-colors ${
            activeCategory === 'DQ'
              ? 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-600 text-stone-900 dark:text-slate-100'
              : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300 hover:border-stone-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-sky-800 dark:text-sky-300">
              Detailed Questions (DQ)
            </span>
            <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400 shrink-0">
              {dqQuestions.length} Qs
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
            Detailed Bible story questions covering events, people &amp; context.
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveCategory('HBQ');
            onRecordHistory(book, 'HBQ');
          }}
          className={`p-4 rounded-xl border text-left transition-colors ${
            activeCategory === 'HBQ'
              ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-600 text-stone-900 dark:text-slate-100'
              : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300 hover:border-stone-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              Whole Bible (HBQ)
            </span>
            <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400 shrink-0">
              {hbqQuestions.length} Qs
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
            Whole Bible study questions connected to {book.english_name}.
          </p>
        </button>
      </div>

      {/* Main Question Content Area */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-stone-500 dark:text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-amber-700" />
          <span className="text-sm">Loading {book.english_name} questions...</span>
        </div>
      ) : needsUnlock ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto">
            <Download className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-lg font-semibold text-stone-900 dark:text-slate-100">
              Unlock &amp; Download {book.english_name} ({book.nepali_name})
            </h2>
            <p className="text-sm text-stone-600 dark:text-slate-300">
              Genesis is free immediately. Premium books unlock permanently after completing one rewarded advertisement and become available offline.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRequestUnlock(book)}
            className="min-h-[44px] px-6 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Unlock &amp; Download Book</span>
          </button>
        </div>
      ) : error ? (
        <div className="p-6 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm">
          {error}
        </div>
      ) : activeQuestions.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-3">
          <CheckCircle2 className="w-8 h-8 text-stone-400 mx-auto" />
          <div className="text-base font-medium text-stone-900 dark:text-slate-100">
            No published{' '}
            {activeCategory === 'VIQ'
              ? 'Very Important Questions'
              : activeCategory === 'DQ'
              ? 'Detailed Questions'
              : 'Whole Bible Questions (HBQ)'}{' '}
            yet for {book.english_name}
          </div>
          <p className="text-sm text-stone-500 dark:text-slate-400 max-w-md mx-auto">
            Administrators can add or import {activeCategory} questions in the CMS, or anyone can submit a question request for review.
          </p>
          <button
            type="button"
            onClick={() => onRequestQuestion(book.book_id, activeCategory)}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700 text-sm font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            Submit a {activeCategory} Question Request
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {activeQuestions.map((q) => {
            const isRevealed = readingMode === 'direct' || revealedIds.has(q.question_id);
            const isBookmarked = bookmarkedIds.has(q.question_id);
            return (
              <article
                key={q.question_id}
                className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
                      {q.category === 'VIQ'
                        ? 'VIQ · Very Important'
                        : q.category === 'DQ'
                        ? 'DQ · Detailed Story'
                        : 'HBQ · Whole Bible'}{' '}
                      · #{q.question_number}
                      {q.chapter_ref ? ` · ${q.chapter_ref}` : ''}
                    </div>
                    <h3
                      className="font-nepali font-semibold text-stone-900 dark:text-slate-100"
                      style={{ fontSize: `${fontSize}px` }}
                    >
                      {q.question_number}. {q.question_text}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleSpeakQuestion(q)}
                      className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg transition-colors shrink-0 ${
                        speakingQuestionId === q.question_id
                          ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 animate-pulse'
                          : 'text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-stone-100 dark:hover:bg-slate-800'
                      }`}
                      aria-label="Listen to question"
                      title="Listen to question (Web Speech API)"
                    >
                      {speakingQuestionId === q.question_id ? (
                        <VolumeX className="w-5 h-5 text-amber-700 dark:text-amber-400" />
                      ) : (
                        <Volume2 className="w-5 h-5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleBookmark(q)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                      aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark question'}
                    >
                      {isBookmarked ? (
                        <BookmarkCheck className="w-5 h-5 text-amber-700 dark:text-amber-400" />
                      ) : (
                        <Bookmark className="w-5 h-5" />
                      )}
                    </button>
                  </div>
                </div>

                {readingMode === 'indirect' && (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleReveal(q)}
                      className="min-h-[40px] px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-100 dark:hover:bg-slate-700 inline-flex items-center gap-2 transition-colors"
                    >
                      {isRevealed ? (
                        <>
                          <EyeOff className="w-4 h-4" />
                          <span>Hide Answer</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-4 h-4" />
                          <span>Show Answer</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {isRevealed && (
                  <div className="pt-3 border-t border-stone-100 dark:border-slate-800 space-y-2.5">
                    <div>
                      <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                        उत्तर (Answer)
                      </div>
                      <p
                        className="font-nepali text-stone-800 dark:text-slate-200 leading-relaxed"
                        style={{ fontSize: `${Math.max(15, fontSize - 1)}px` }}
                      >
                        {q.answer_text}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCorrectionTarget({ question: q, issueType: 'wrong_answer' })
                        }
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 inline-flex items-center gap-1 transition-colors"
                      >
                        <Flag className="w-3 h-3" />
                        <span>Wrong Ans ?</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCorrectionTarget({ question: q, issueType: 'wrong_question' })
                        }
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 inline-flex items-center gap-1 transition-colors"
                      >
                        <HelpCircle className="w-3 h-3" />
                        <span>Wrong Question</span>
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <QuestionCorrectionModal
        question={correctionTarget?.question || null}
        initialIssueType={correctionTarget?.issueType || 'wrong_answer'}
        bookLabel={`${book.nepali_name} (${book.english_name})`}
        onClose={() => setCorrectionTarget(null)}
      />
    </div>
  );
};
