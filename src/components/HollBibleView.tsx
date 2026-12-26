import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  CheckCircle,
  Clock,
  Eye,
  EyeOff,
  Flag,
  HelpCircle,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BibleBook,
  CorrectionIssueType,
  QuestionCategory,
  QuestionRequest,
  QuizQuestion,
  ReadingMode,
} from '../types.ts';
import { apiRequest } from '../utils/api.ts';
import { fsSaveQuestionRequest } from '../services/firestoreCmsSync.ts';
import { QuestionCorrectionModal } from './QuestionCorrectionModal.tsx';
import { speakWithJonuFemaleVoice, stopJonuVoice } from '../utils/jonuVoice.ts';

interface HollBibleViewProps {
  books: BibleBook[];
  readingMode?: ReadingMode;
  fontSize?: number;
  bookmarkedIds?: Set<string>;
  isOnline?: boolean;
  onChangeReadingMode?: (mode: ReadingMode) => void;
  onToggleBookmark?: (q: QuizQuestion) => void;
  onSelectBook?: (book: BibleBook) => void;
}

interface RequestItemInput {
  bookId: string;
  category: QuestionCategory;
  chapterRef: string;
  questionText: string;
  answerText: string;
}

export const HollBibleView: React.FC<HollBibleViewProps> = ({
  books,
  readingMode = 'direct',
  fontSize = 18,
  bookmarkedIds = new Set<string>(),
  isOnline = true,
  onChangeReadingMode,
  onToggleBookmark,
  onSelectBook,
}) => {
  const [activeTab, setActiveTab] = useState<'read' | 'request'>('read');

  // Read HBQ state
  const [hbqQuestions, setHbqQuestions] = useState<QuizQuestion[]>([]);
  const [hbqLoading, setHbqLoading] = useState(true);
  const [hbqError, setHbqError] = useState('');
  const [hbqFilterBook, setHbqFilterBook] = useState('ALL');
  const [hbqSearch, setHbqSearch] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [speakingQuestionId, setSpeakingQuestionId] = useState<string | null>(null);
  const [correctionTarget, setCorrectionTarget] = useState<{
    question: QuizQuestion;
    issueType: CorrectionIssueType;
  } | null>(null);

  // Request submission state
  const [requestMode, setRequestMode] = useState<'specific' | 'general'>('specific');
  const [requestTitle, setRequestTitle] = useState('');
  const [generalDescription, setGeneralDescription] = useState('');
  const [additionalInstructions, setAdditionalInstructions] = useState('');
  const [items, setItems] = useState<RequestItemInput[]>([
    {
      bookId: 'whole_bible',
      category: 'HBQ',
      chapterRef: '',
      questionText: '',
      answerText: '',
    },
  ]);

  const [myRequests, setMyRequests] = useState<QuestionRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [error, setError] = useState('');

  const bookMap = useMemo(() => new Map(books.map((b) => [b.book_id, b])), [books]);

  const stopSpeech = () => {
    stopJonuVoice();
    setSpeakingQuestionId(null);
  };

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const fetchHbqQuestions = async () => {
    if (!isOnline) {
      setHbqLoading(false);
      return;
    }
    setHbqLoading(true);
    setHbqError('');
    try {
      const res = await apiRequest<{ questions: QuizQuestion[] }>('/api/questions/hbq');
      setHbqQuestions(res.questions || []);
    } catch (err) {
      setHbqError(err instanceof Error ? err.message : 'Unable to load HBQ questions.');
    } finally {
      setHbqLoading(false);
    }
  };

  const fetchMyRequests = async () => {
    setRequestsLoading(true);
    try {
      const res = await apiRequest<{ requests: QuestionRequest[] }>('/api/requests/mine');
      setMyRequests(res.requests || []);
    } catch {
      // ignore if offline
    } finally {
      setRequestsLoading(false);
    }
  };

  useEffect(() => {
    void fetchHbqQuestions();
  }, [isOnline]);

  useEffect(() => {
    void fetchMyRequests();
  }, []);

  const filteredHbqQuestions = useMemo(() => {
    const q = hbqSearch.trim().toLowerCase();
    return hbqQuestions.filter((item) => {
      if (hbqFilterBook !== 'ALL' && item.book_id !== hbqFilterBook) return false;
      if (!q) return true;
      const book = bookMap.get(item.book_id);
      return (
        item.question_text.toLowerCase().includes(q) ||
        item.answer_text.toLowerCase().includes(q) ||
        (item.chapter_ref || '').toLowerCase().includes(q) ||
        (book?.nepali_name || '').toLowerCase().includes(q) ||
        (book?.english_name || '').toLowerCase().includes(q)
      );
    });
  }, [hbqQuestions, hbqFilterBook, hbqSearch, bookMap]);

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

  const toggleReveal = (questionId: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        bookId: 'whole_bible',
        category: 'HBQ',
        chapterRef: '',
        questionText: '',
        answerText: '',
      },
    ]);
  };

  const handleRemoveItem = (index: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleUpdateItem = (index: number, field: keyof RequestItemInput, val: string) => {
    setItems((prev) => {
      const next = [...prev];
      const updated = { ...next[index], [field]: val };
      if (field === 'category' && val !== 'HBQ' && updated.bookId === 'whole_bible') {
        updated.bookId = books[0]?.book_id || 'genesis';
      }
      next[index] = updated;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    setError('');
    setSuccessMsg('');

    if (requestMode === 'general' && !requestTitle.trim()) {
      setError('Please enter a Request Title for your Whole Bible general request.');
      return;
    }

    for (const [idx, item] of items.entries()) {
      const refTrimmed = item.chapterRef.trim();
      if ((item.category === 'VIQ' || item.category === 'DQ') && !refTrimmed) {
        setError(
          `Item #${idx + 1}: Scripture Reference is mandatory for ${item.category} questions (e.g., उत्पत्ति १:१).`
        );
        return;
      }
      const qText =
        requestMode === 'general'
          ? `${requestTitle.trim()}: ${(item.questionText || generalDescription).trim()}`
          : item.questionText.trim();
      if (qText.length < 5) {
        setError(`Item #${idx + 1}: Please enter a question (at least 5 characters).`);
        return;
      }
      const aText = (item.answerText || additionalInstructions).trim();
      if (aText.length < 2) {
        setError(`Item #${idx + 1}: Please enter the proposed answer or study notes (at least 2 characters).`);
        return;
      }
    }

    setSubmitting(true);
    try {
      for (const item of items) {
        const qText =
          requestMode === 'general'
            ? `${requestTitle.trim()}: ${(item.questionText || generalDescription).trim()}`
            : item.questionText.trim();
        const aText = (item.answerText || additionalInstructions).trim();

        const created = await apiRequest<{ request: QuestionRequest }>('/api/requests', {
          method: 'POST',
          body: JSON.stringify({
            book_id: item.bookId,
            category: item.category,
            chapter_ref: item.chapterRef.trim(),
            question_text: qText,
            answer_text: aText,
          }),
        });
        if (created?.request) {
          await fsSaveQuestionRequest(created.request).catch(() => {});
        }
      }

      setSuccessMsg('Your question request(s) have been submitted for administrator review!');
      setItems([
        {
          bookId: 'whole_bible',
          category: 'HBQ',
          chapterRef: '',
          questionText: '',
          answerText: '',
        },
      ]);
      setRequestTitle('');
      setGeneralDescription('');
      setAdditionalInstructions('');
      void fetchMyRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit requests.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 py-2">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#4D170F] via-[#7A2D1E] to-[#A14528] p-6 rounded-2xl text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-white/15 flex items-center justify-center border border-white/20 shrink-0">
            <BookOpen className="w-6 h-6 text-amber-200" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Whole Bible Questions (HBQ) &amp; Requests
            </h1>
            <p className="text-xs sm:text-sm text-amber-100/90">
              Read cross-Bible HBQ questions from Genesis to Revelation, or submit VIQ, DQ, and HBQ question requests.
            </p>
          </div>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-black/25 border border-white/15 shrink-0 self-start sm:self-center">
          <button
            type="button"
            onClick={() => setActiveTab('read')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'read' ? 'bg-white text-[#6D2418] shadow-xs' : 'text-amber-50 hover:bg-white/10'
            }`}
          >
            Read HBQ ({hbqQuestions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('request')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'request' ? 'bg-white text-[#6D2418] shadow-xs' : 'text-amber-50 hover:bg-white/10'
            }`}
          >
            Request Questions
          </button>
        </div>
      </div>

      {/* TAB 1: READ HBQ QUESTIONS */}
      {activeTab === 'read' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-1 flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={hbqSearch}
                  onChange={(e) => setHbqSearch(e.target.value)}
                  placeholder="Search HBQ questions or answers..."
                  className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </div>

              <select
                value={hbqFilterBook}
                onChange={(e) => setHbqFilterBook(e.target.value)}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                aria-label="Filter HBQ by book"
              >
                <option value="ALL">All HBQ (Whole Bible + Books)</option>
                <option value="whole_bible">Whole Bible General Only</option>
                {books.map((b) => (
                  <option key={b.book_id} value={b.book_id}>
                    {b.book_order}. {b.nepali_name} ({b.english_name})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              {onChangeReadingMode && (
                <div className="inline-flex p-1 rounded-lg bg-stone-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => onChangeReadingMode('direct')}
                    className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium ${
                      readingMode === 'direct'
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    Direct
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeReadingMode('indirect')}
                    className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium ${
                      readingMode === 'indirect'
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    Indirect
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('request')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Submit HBQ Request</span>
              </button>
            </div>
          </div>

          {hbqError && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {hbqError}
            </div>
          )}

          {hbqLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-stone-500">
              <Loader2 className="w-6 h-6 animate-spin text-amber-700" />
              <span className="text-sm">Loading Whole Bible Questions (HBQ)...</span>
            </div>
          ) : filteredHbqQuestions.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-3">
              <BookOpen className="w-8 h-8 text-stone-400 mx-auto" />
              <div className="text-base font-semibold text-stone-900 dark:text-slate-100">
                No Whole Bible Questions (HBQ) matched yet
              </div>
              <p className="text-sm text-stone-500 dark:text-slate-400 max-w-md mx-auto">
                Administrators can add or import HBQ questions in the Admin Dashboard, or you can submit an HBQ question request without needing a scripture reference.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('request')}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold"
              >
                Request an HBQ Question
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredHbqQuestions.map((q) => {
                const book = bookMap.get(q.book_id);
                const isRevealed = readingMode === 'direct' || revealedIds.has(q.question_id);
                const isBookmarked = bookmarkedIds.has(q.question_id);
                return (
                  <article
                    key={q.question_id}
                    className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-slate-400 tabular-nums">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            HBQ · #{q.question_number}
                          </span>
                          <span>·</span>
                          <span className="font-nepali">
                            {q.book_id === 'whole_bible'
                              ? 'सम्पूर्ण बाइबल (Whole Bible)'
                              : `${book?.nepali_name} (${book?.english_name})`}
                          </span>
                          {q.chapter_ref && (
                            <>
                              <span>·</span>
                              <span className="font-nepali">{q.chapter_ref}</span>
                            </>
                          )}
                          {book && onSelectBook && (
                            <button
                              type="button"
                              onClick={() => onSelectBook(book)}
                              className="text-amber-700 dark:text-amber-400 font-medium hover:underline ml-1"
                            >
                              Open Book
                            </button>
                          )}
                        </div>
                        <h3
                          className="font-nepali font-semibold text-stone-900 dark:text-slate-100"
                          style={{ fontSize: `${fontSize}px` }}
                        >
                          {q.question_text}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSpeakQuestion(q)}
                          className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                            speakingQuestionId === q.question_id
                              ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 animate-pulse'
                              : 'text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-stone-100 dark:hover:bg-slate-800'
                          }`}
                          aria-label="Listen to question"
                        >
                          {speakingQuestionId === q.question_id ? (
                            <VolumeX className="w-4 h-4" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                        {onToggleBookmark && (
                          <button
                            type="button"
                            onClick={() => onToggleBookmark(q)}
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
                            aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark question'}
                          >
                            {isBookmarked ? (
                              <BookmarkCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                            ) : (
                              <Bookmark className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {readingMode === 'indirect' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleReveal(q.question_id)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs font-semibold text-stone-800 dark:text-slate-100 inline-flex items-center gap-1.5"
                        >
                          {isRevealed ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hide Answer</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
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
        </div>
      )}

      {/* TAB 2: REQUEST QUESTIONS (VIQ, DQ & HBQ) */}
      {activeTab === 'request' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-4">
                <h2 className="text-base font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-700" />
                  <span>Submit Question Requests (VIQ / DQ / HBQ)</span>
                </h2>
                <div className="inline-flex p-1 rounded-xl bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setRequestMode('specific')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      requestMode === 'specific'
                        ? 'bg-amber-700 text-white shadow'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    Specific Questions
                  </button>
                  <button
                    type="button"
                    onClick={() => setRequestMode('general')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      requestMode === 'general'
                        ? 'bg-amber-700 text-white shadow'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    General Topic Batch
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {successMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                {requestMode === 'general' && (
                  <div className="space-y-4 p-4 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                        Request Title / Topic (Required)
                      </label>
                      <input
                        type="text"
                        required
                        value={requestTitle}
                        onChange={(e) => setRequestTitle(e.target.value)}
                        placeholder="e.g. Whole Bible questions on Old & New Testament prophecies"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                        Default Question Notes &amp; Answer Guidance
                      </label>
                      <textarea
                        rows={2}
                        value={generalDescription}
                        onChange={(e) => setGeneralDescription(e.target.value)}
                        placeholder="Describe the theme if leaving individual items short..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600 resize-y"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                        Default Answer / Reviewer Instructions
                      </label>
                      <input
                        type="text"
                        value={additionalInstructions}
                        onChange={(e) => setAdditionalInstructions(e.target.value)}
                        placeholder="Fallback answer/explanation for items below..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-stone-700 dark:text-slate-300">
                      Questions Batch ({items.length})
                    </h3>
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1 transition-colors border border-amber-200 dark:border-amber-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Question Item</span>
                    </button>
                  </div>

                  {items.map((item, idx) => {
                    const isRefMandatory = item.category === 'VIQ' || item.category === 'DQ';
                    return (
                      <div
                        key={idx}
                        className="p-4 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-stone-500 dark:text-slate-400">
                            Item #{idx + 1} ·{' '}
                            {isRefMandatory
                              ? 'Scripture Reference Mandatory'
                              : 'Scripture Reference Optional (HBQ)'}
                          </span>
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="w-7 h-7 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                              title="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                              Category Type
                            </label>
                            <select
                              value={item.category}
                              onChange={(e) =>
                                handleUpdateItem(idx, 'category', e.target.value as QuestionCategory)
                              }
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                            >
                              <option value="VIQ">VIQ (Very Important Question — Ref Mandatory)</option>
                              <option value="DQ">DQ (Detailed Question — Ref Mandatory)</option>
                              <option value="HBQ">HBQ (Whole Bible Question — Ref Optional)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                              Bible Book
                            </label>
                            <select
                              value={item.bookId}
                              onChange={(e) => handleUpdateItem(idx, 'bookId', e.target.value)}
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                            >
                              {item.category === 'HBQ' && (
                                <option value="whole_bible">
                                  0. सम्पूर्ण बाइबल (Whole Bible / Cross-Bible)
                                </option>
                              )}
                              {books.map((b) => (
                                <option key={b.book_id} value={b.book_id}>
                                  {b.book_order}. {b.nepali_name} ({b.english_name})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                            {isRefMandatory
                              ? 'Scripture Reference * (Mandatory for VIQ & DQ)'
                              : 'Scripture Reference (Optional for HBQ)'}
                          </label>
                          <input
                            type="text"
                            required={isRefMandatory}
                            value={item.chapterRef}
                            onChange={(e) => handleUpdateItem(idx, 'chapterRef', e.target.value)}
                            placeholder={
                              isRefMandatory
                                ? 'Required: e.g., उत्पत्ति १:१ वा यूहन्ना ३:१६'
                                : 'Optional for HBQ: leave blank or enter reference'
                            }
                            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-nepali focus:outline-none focus:border-amber-600"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                            Question (Nepali Unicode)
                          </label>
                          <input
                            type="text"
                            required={requestMode === 'specific'}
                            value={item.questionText}
                            onChange={(e) => handleUpdateItem(idx, 'questionText', e.target.value)}
                            placeholder="नेपालीमा बाइबल प्रश्न लेख्नुहोस्..."
                            className="w-full px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-nepali focus:outline-none focus:border-amber-600"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                            Answer (Nepali Unicode)
                          </label>
                          <textarea
                            rows={2}
                            required={requestMode === 'specific'}
                            value={item.answerText}
                            onChange={(e) => handleUpdateItem(idx, 'answerText', e.target.value)}
                            placeholder="सही बाइबल उत्तर लेख्नुहोस्..."
                            className="w-full px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-nepali focus:outline-none focus:border-amber-600"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] py-3 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-bold text-sm shadow-md inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Submitting...'
                      : `Submit All Question Requests (${items.length})`}
                  </span>
                </button>
              </form>
            </div>

            {/* Request History Sidebar */}
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2 border-b border-stone-200 dark:border-slate-800 pb-3">
                <Clock className="w-4 h-4 text-amber-700" />
                <span>My Request Status ({myRequests.length})</span>
              </h2>

              {requestsLoading ? (
                <p className="text-xs text-stone-500">Loading history...</p>
              ) : myRequests.length === 0 ? (
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  No question requests submitted yet.
                </p>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto">
                  {myRequests.map((req) => {
                    const book = bookMap.get(req.book_id);
                    return (
                      <div
                        key={req.request_id}
                        className="p-3 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-stone-900 dark:text-slate-100">
                            {req.book_id === 'whole_bible'
                              ? 'Whole Bible'
                              : book?.english_name || req.book_id}{' '}
                            ({req.category})
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              req.status === 'Approved'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : req.status === 'Rejected'
                                ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {req.status}
                          </span>
                        </div>
                        {req.chapter_ref && (
                          <div className="text-stone-500 font-nepali text-[11px]">
                            Ref: {req.chapter_ref}
                          </div>
                        )}
                        <div className="text-stone-700 dark:text-slate-300 font-nepali line-clamp-2">
                          {req.question_text}
                        </div>
                        {req.admin_note && (
                          <div className="text-amber-700 dark:text-amber-400 text-[11px] italic">
                            Admin Note: {req.admin_note}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
      )}
      <QuestionCorrectionModal
        question={correctionTarget?.question || null}
        initialIssueType={correctionTarget?.issueType || 'wrong_answer'}
        bookLabel={
          correctionTarget?.question.book_id === 'whole_bible'
            ? 'सम्पूर्ण बाइबल (Whole Bible)'
            : correctionTarget
            ? `${bookMap.get(correctionTarget.question.book_id)?.nepali_name || correctionTarget.question.book_id} (${
                bookMap.get(correctionTarget.question.book_id)?.english_name || ''
              })`
            : undefined
        }
        onClose={() => setCorrectionTarget(null)}
      />
    </div>
  );
};
