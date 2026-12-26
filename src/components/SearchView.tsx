import React, { useEffect, useState } from 'react';
import { BookOpen, Flag, HelpCircle, Loader2, Search } from 'lucide-react';
import type {
  BibleBook,
  CorrectionIssueType,
  QuestionCategory,
  QuizQuestion,
} from '../types.ts';
import { apiRequest } from '../utils/api.ts';
import { QuestionCorrectionModal } from './QuestionCorrectionModal.tsx';

interface SearchViewProps {
  books: BibleBook[];
  initialCategoryPref: 'ALL' | QuestionCategory;
  fontSize?: number;
  onSelectBook: (book: BibleBook) => void;
}

export const SearchView: React.FC<SearchViewProps> = ({
  books,
  initialCategoryPref,
  fontSize = 18,
  onSelectBook,
}) => {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | QuestionCategory>(initialCategoryPref);
  const [selectedBookId, setSelectedBookId] = useState('ALL');
  const [loading, setLoading] = useState(false);
  const [matchingBooks, setMatchingBooks] = useState<BibleBook[]>([]);
  const [viqResults, setViqResults] = useState<QuizQuestion[]>([]);
  const [dqResults, setDqResults] = useState<QuizQuestion[]>([]);
  const [hbqResults, setHbqResults] = useState<QuizQuestion[]>([]);
  const [correctionTarget, setCorrectionTarget] = useState<{
    question: QuizQuestion;
    issueType: CorrectionIssueType;
  } | null>(null);

  const bookMap = new Map(books.map((b) => [b.book_id, b]));

  const runSearch = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
      if (selectedBookId !== 'ALL') params.set('bookId', selectedBookId);
      const data = await apiRequest<{
        matching_books: BibleBook[];
        viq_results: QuizQuestion[];
        dq_results: QuizQuestion[];
        hbq_results?: QuizQuestion[];
      }>(`/api/search?${params.toString()}`);
      setMatchingBooks(data.matching_books);
      setViqResults(data.viq_results);
      setDqResults(data.dq_results);
      setHbqResults(data.hbq_results || []);
    } catch {
      // Fallback to local book name filter if offline
      const q = query.trim().toLowerCase();
      setMatchingBooks(
        q
          ? books.filter(
              (b) =>
                b.nepali_name.toLowerCase().includes(q) ||
                b.english_name.toLowerCase().includes(q)
            )
          : []
      );
      setViqResults([]);
      setDqResults([]);
      setHbqResults([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      runSearch();
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, categoryFilter, selectedBookId]);

  const showViq = categoryFilter === 'ALL' || categoryFilter === 'VIQ';
  const showDq = categoryFilter === 'ALL' || categoryFilter === 'DQ';
  const showHbq = categoryFilter === 'ALL' || categoryFilter === 'HBQ';
  const visibleTrackCount = Number(showViq) + Number(showDq) + Number(showHbq);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
          Search Bible Books &amp; Questions
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-400">
          Search Nepali or English book names and questions. VIQ, DQ, and HBQ results remain strictly separated.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Nepali Unicode or English (e.g., सृष्टि, अब्राहाम, Genesis)..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedBookId}
              onChange={(e) => setSelectedBookId(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100"
              aria-label="Filter by Bible book"
            >
              <option value="ALL">All 66 Books + Whole Bible</option>
              <option value="whole_bible">0. सम्पूर्ण बाइबल (Whole Bible HBQ)</option>
              {books.map((b) => (
                <option key={b.book_id} value={b.book_id}>
                  {b.book_order}. {b.nepali_name} ({b.english_name})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800">
            {(['ALL', 'VIQ', 'DQ', 'HBQ'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`flex-1 min-h-[36px] px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  categoryFilter === cat
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                {cat === 'ALL' ? 'All' : cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-sm text-stone-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Searching...</span>
        </div>
      )}

      {/* Matching Bible Books */}
      {matchingBooks.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-stone-700 dark:text-slate-300">
            Matching Bible Books ({matchingBooks.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {matchingBooks.map((b) => (
              <button
                key={b.book_id}
                type="button"
                onClick={() => onSelectBook(b)}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 text-left flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                    {b.nepali_name}
                  </div>
                  <div className="text-xs text-stone-500 dark:text-slate-400">
                    {b.english_name} · Book {b.book_order}
                  </div>
                </div>
                <BookOpen className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Strictly Separated VIQ, DQ & HBQ Results */}
      <div
        className={`grid grid-cols-1 ${
          visibleTrackCount >= 3
            ? 'lg:grid-cols-3'
            : visibleTrackCount === 2
            ? 'lg:grid-cols-2'
            : ''
        } gap-6`}
      >
        {showViq && (
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-amber-200 dark:border-amber-900/60 pb-2">
              <h2 className="text-base font-semibold text-amber-800 dark:text-amber-300">
                Very Important Questions (VIQ)
              </h2>
              <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400">
                {viqResults.length} results
              </span>
            </div>
            {viqResults.length === 0 ? (
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500 dark:text-slate-400">
                No VIQ questions matched your search.
              </div>
            ) : (
              <div className="space-y-3">
                {viqResults.map((q) => {
                  const book = bookMap.get(q.book_id);
                  return (
                    <div
                      key={q.question_id}
                      className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
                        <span className="font-nepali">
                          {book?.nepali_name} ({book?.english_name}) · VIQ #{q.question_number}
                        </span>
                        {book && (
                          <button
                            type="button"
                            onClick={() => onSelectBook(book)}
                            className="text-amber-700 dark:text-amber-400 font-medium hover:underline"
                          >
                            Open Book
                          </button>
                        )}
                      </div>
                      <p
                        className="font-nepali font-medium text-stone-900 dark:text-slate-100"
                        style={{ fontSize: `${fontSize}px` }}
                      >
                        {q.question_text}
                      </p>
                      <p
                        className="font-nepali text-stone-600 dark:text-slate-300"
                        style={{ fontSize: `${Math.max(14, fontSize - 1)}px` }}
                      >
                        {q.answer_text}
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-stone-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_answer' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 inline-flex items-center gap-1"
                        >
                          <Flag className="w-3 h-3" />
                          <span>Wrong Ans ?</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_question' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 inline-flex items-center gap-1"
                        >
                          <HelpCircle className="w-3 h-3" />
                          <span>Wrong Question</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {showDq && (
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-sky-200 dark:border-sky-900/60 pb-2">
              <h2 className="text-base font-semibold text-sky-800 dark:text-sky-300">
                Detailed Questions (DQ)
              </h2>
              <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400">
                {dqResults.length} results
              </span>
            </div>
            {dqResults.length === 0 ? (
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500 dark:text-slate-400">
                No DQ questions matched your search.
              </div>
            ) : (
              <div className="space-y-3">
                {dqResults.map((q) => {
                  const book = bookMap.get(q.book_id);
                  return (
                    <div
                      key={q.question_id}
                      className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
                        <span className="font-nepali">
                          {book?.nepali_name} ({book?.english_name}) · DQ #{q.question_number}
                        </span>
                        {book && (
                          <button
                            type="button"
                            onClick={() => onSelectBook(book)}
                            className="text-sky-700 dark:text-sky-400 font-medium hover:underline"
                          >
                            Open Book
                          </button>
                        )}
                      </div>
                      <p
                        className="font-nepali font-medium text-stone-900 dark:text-slate-100"
                        style={{ fontSize: `${fontSize}px` }}
                      >
                        {q.question_text}
                      </p>
                      <p
                        className="font-nepali text-stone-600 dark:text-slate-300"
                        style={{ fontSize: `${Math.max(14, fontSize - 1)}px` }}
                      >
                        {q.answer_text}
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-stone-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_answer' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 inline-flex items-center gap-1"
                        >
                          <Flag className="w-3 h-3" />
                          <span>Wrong Ans ?</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_question' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 inline-flex items-center gap-1"
                        >
                          <HelpCircle className="w-3 h-3" />
                          <span>Wrong Question</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {showHbq && (
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-emerald-200 dark:border-emerald-900/60 pb-2">
              <h2 className="text-base font-semibold text-emerald-800 dark:text-emerald-300">
                Whole Bible Questions (HBQ)
              </h2>
              <span className="text-xs font-mono-tabular text-stone-500 dark:text-slate-400">
                {hbqResults.length} results
              </span>
            </div>
            {hbqResults.length === 0 ? (
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500 dark:text-slate-400">
                No HBQ questions matched your search.
              </div>
            ) : (
              <div className="space-y-3">
                {hbqResults.map((q) => {
                  const book = bookMap.get(q.book_id);
                  return (
                    <div
                      key={q.question_id}
                      className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
                        <span className="font-nepali">
                          {q.book_id === 'whole_bible'
                            ? 'सम्पूर्ण बाइबल (Whole Bible)'
                            : `${book?.nepali_name} (${book?.english_name})`}{' '}
                          · HBQ #{q.question_number}
                        </span>
                        {book && (
                          <button
                            type="button"
                            onClick={() => onSelectBook(book)}
                            className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline"
                          >
                            Open Book
                          </button>
                        )}
                      </div>
                      <p
                        className="font-nepali font-medium text-stone-900 dark:text-slate-100"
                        style={{ fontSize: `${fontSize}px` }}
                      >
                        {q.question_text}
                      </p>
                      <p
                        className="font-nepali text-stone-600 dark:text-slate-300"
                        style={{ fontSize: `${Math.max(14, fontSize - 1)}px` }}
                      >
                        {q.answer_text}
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-stone-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_answer' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 inline-flex items-center gap-1"
                        >
                          <Flag className="w-3 h-3" />
                          <span>Wrong Ans ?</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionTarget({ question: q, issueType: 'wrong_question' })
                          }
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 inline-flex items-center gap-1"
                        >
                          <HelpCircle className="w-3 h-3" />
                          <span>Wrong Question</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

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
