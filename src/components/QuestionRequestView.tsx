import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, LogIn, Send, XCircle } from 'lucide-react';
import type {
  BibleBook,
  QuestionCategory,
  QuestionRequest,
  UserAccount,
} from '../types.ts';
import { apiRequest } from '../utils/api.ts';

interface QuestionRequestViewProps {
  user: UserAccount | null;
  books: BibleBook[];
  initialBookId?: string;
  initialCategory?: QuestionCategory;
  onGoToSignIn: () => void;
}

export const QuestionRequestView: React.FC<QuestionRequestViewProps> = ({
  user,
  books,
  initialBookId,
  initialCategory,
  onGoToSignIn,
}) => {
  const [bookId, setBookId] = useState(initialBookId || 'genesis');
  const [category, setCategory] = useState<QuestionCategory>(initialCategory || 'VIQ');
  const [chapterRef, setChapterRef] = useState('');
  const [questionText, setQuestionText] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [myRequests, setMyRequests] = useState<QuestionRequest[]>([]);

  const bookMap = new Map(books.map((b) => [b.book_id, b]));

  const loadMine = async () => {
    if (!user) return;
    try {
      const data = await apiRequest<{ requests: QuestionRequest[] }>('/api/requests/mine');
      setMyRequests(data.requests);
    } catch {
      // ignore if offline
    }
  };

  useEffect(() => {
    loadMine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.user_id]);

  useEffect(() => {
    if (initialBookId) setBookId(initialBookId);
    if (initialCategory) setCategory(initialCategory);
  }, [initialBookId, initialCategory]);

  const handleCategoryChange = (nextCategory: QuestionCategory) => {
    setCategory(nextCategory);
    if (nextCategory !== 'HBQ' && bookId === 'whole_bible') {
      setBookId('genesis');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setError('');

    const trimmedRef = chapterRef.trim();
    if ((category === 'VIQ' || category === 'DQ') && !trimmedRef) {
      setError(`Scripture Reference is mandatory for ${category} questions (e.g., उत्पत्ति ३:१५).`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ request: QuestionRequest; message: string }>('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          book_id: bookId,
          category,
          chapter_ref: trimmedRef,
          question_text: questionText,
          answer_text: answerText,
        }),
      });
      setMessage(res.message);
      setQuestionText('');
      setAnswerText('');
      setChapterRef('');
      setMyRequests((prev) => [res.request, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-12 px-6 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
          Sign In Required to Submit Question Requests
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-300">
          Only signed-in users can submit new VIQ, DQ, or HBQ Bible questions. All submitted requests are reviewed by an administrator before publication.
        </p>
        <button
          type="button"
          onClick={onGoToSignIn}
          className="min-h-[44px] px-6 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <LogIn className="w-4 h-4" />
          <span>Sign In / Create Account</span>
        </button>
      </div>
    );
  }

  const isRefMandatory = category === 'VIQ' || category === 'DQ';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
      <div className="lg:col-span-7 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
            Submit a Bible Question Request
          </h1>
          <p className="text-sm text-stone-600 dark:text-slate-400">
            Contribute Nepali Bible questions for church quizzes (VIQ), detailed stories (DQ), or Whole Bible Questions (HBQ). An administrator reviews every submission before publication.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
        >
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
              Question Category (Strictly Separated)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => handleCategoryChange('VIQ')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  category === 'VIQ'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-600 text-stone-900 dark:text-slate-100'
                    : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-400'
                }`}
              >
                <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  VIQ · Very Important
                </div>
                <div className="text-[11px] mt-0.5">Scripture ref mandatory</div>
              </button>
              <button
                type="button"
                onClick={() => handleCategoryChange('DQ')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  category === 'DQ'
                    ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-600 text-stone-900 dark:text-slate-100'
                    : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-400'
                }`}
              >
                <div className="text-xs font-semibold text-sky-800 dark:text-sky-300">
                  DQ · Detailed Question
                </div>
                <div className="text-[11px] mt-0.5">Scripture ref mandatory</div>
              </button>
              <button
                type="button"
                onClick={() => handleCategoryChange('HBQ')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  category === 'HBQ'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-600 text-stone-900 dark:text-slate-100'
                    : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-400'
                }`}
              >
                <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  HBQ · Whole Bible
                </div>
                <div className="text-[11px] mt-0.5">Scripture ref optional</div>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
                Bible Book
              </span>
              <select
                value={bookId}
                onChange={(e) => setBookId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100"
              >
                {category === 'HBQ' && (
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
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
                {isRefMandatory
                  ? 'Scripture Reference * (Mandatory)'
                  : 'Scripture Reference (Optional for HBQ)'}
              </span>
              <input
                type="text"
                required={isRefMandatory}
                value={chapterRef}
                onChange={(e) => setChapterRef(e.target.value)}
                placeholder={
                  isRefMandatory
                    ? 'Required: e.g., उत्पत्ति ३:१५'
                    : 'Optional: leave blank or e.g., उत्पत्ति ३:१५'
                }
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali text-stone-900 dark:text-slate-100"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
              Question (Nepali Unicode)
            </span>
            <textarea
              required
              rows={3}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="नेपालीमा बाइबल प्रश्न लेख्नुहोस्..."
              className="w-full px-3 py-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali text-stone-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
              Answer (Nepali Unicode)
            </span>
            <textarea
              required
              rows={4}
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="सही बाइबल उत्तर लेख्नुहोस्..."
              className="w-full px-3 py-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali text-stone-900 dark:text-slate-100"
            />
          </label>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {message && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>{submitting ? 'Submitting...' : 'Submit for Admin Review'}</span>
          </button>
        </form>
      </div>

      <div className="lg:col-span-5 space-y-4">
        <h2 className="text-lg font-semibold text-stone-900 dark:text-slate-100">
          Your Submitted Requests ({myRequests.length})
        </h2>
        {myRequests.length === 0 ? (
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500 dark:text-slate-400">
            You have not submitted any question requests yet.
          </div>
        ) : (
          <div className="space-y-3">
            {myRequests.map((req) => {
              const book = bookMap.get(req.book_id);
              return (
                <div
                  key={req.request_id}
                  className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="text-stone-600 dark:text-slate-300 font-medium">
                      {req.book_id === 'whole_bible'
                        ? 'Whole Bible'
                        : book?.english_name || req.book_id}{' '}
                      · {req.category}
                      {req.chapter_ref ? ` · ${req.chapter_ref}` : ''}
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium shrink-0">
                      {req.status === 'Approved' ? (
                        <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                        </span>
                      ) : req.status === 'Rejected' ? (
                        <span className="text-red-700 dark:text-red-400 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" /> Rejected
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" /> Pending Review
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="font-nepali text-sm font-medium text-stone-900 dark:text-slate-100">
                    {req.question_text}
                  </p>
                  {req.admin_note && (
                    <p className="text-xs text-stone-500 dark:text-slate-400 border-t border-stone-100 dark:border-slate-800 pt-2">
                      Reviewer note: {req.admin_note}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
