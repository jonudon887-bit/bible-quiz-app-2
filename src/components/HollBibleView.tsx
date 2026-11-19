import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle,
  Clock,
  FileText,
  HelpCircle,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import type { BibleBook, QuestionCategory, QuestionRequest } from '../types';
import { apiRequest } from '../utils/api';

interface HollBibleViewProps {
  books: BibleBook[];
  user: any;
  onGoToSignIn: () => void;
}

interface RequestItemInput {
  bookId: string;
  category: QuestionCategory;
  chapterRef: string;
  questionText: string;
  answerText: string;
}

export const HollBibleView: React.FC<HollBibleViewProps> = ({ books, user, onGoToSignIn }) => {
  const [requestMode, setRequestMode] = useState<'specific' | 'general'>('specific');
  const [requestTitle, setRequestTitle] = useState('');
  const [generalDescription, setGeneralDescription] = useState('');
  const [questionCount, setQuestionCount] = useState(5);
  const [additionalInstructions, setAdditionalInstructions] = useState('');

  // Multiple questions list for Mode A / Mode B items
  const [items, setItems] = useState<RequestItemInput[]>([
    {
      bookId: books[0]?.book_id || 'genesis',
      category: 'VIQ',
      chapterRef: 'उत्पत्ति १:१',
      questionText: '',
      answerText: '',
    },
  ]);

  const [myRequests, setMyRequests] = useState<QuestionRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [error, setError] = useState('');

  const fetchMyRequests = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await apiRequest<{ requests: QuestionRequest[] }>('/api/requests/mine');
      setMyRequests(res.requests || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchMyRequests();
  }, [user]);

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        bookId: books[0]?.book_id || 'genesis',
        category: 'VIQ',
        chapterRef: requestMode === 'specific' ? 'उत्पत्ति १:१' : '',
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
      next[index] = { ...next[index], [field]: val };
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onGoToSignIn();
      return;
    }

    setError('');
    setSuccessMsg('');

    // Validation for Mode A (Specific Scripture)
    if (requestMode === 'specific') {
      for (const [idx, item] of items.entries()) {
        if (!item.chapterRef.trim()) {
          setError(`Item #${idx + 1}: Scripture Reference / Verse is mandatory for Specific Scripture Requests.`);
          return;
        }
        if (!item.questionText.trim()) {
          setError(`Item #${idx + 1}: Please enter the question request description.`);
          return;
        }
      }
    } else {
      if (!requestTitle.trim()) {
        setError('Please enter a Request Title for your Holl Bible general request.');
        return;
      }
    }

    setSubmitting(true);
    try {
      // Submit requests
      for (const item of items) {
        await apiRequest('/api/requests', {
          method: 'POST',
          body: {
            book_id: item.bookId,
            category: item.category,
            chapter_ref: item.chapterRef,
            question_text: requestMode === 'general' ? `${requestTitle}: ${item.questionText || generalDescription}` : item.questionText,
            answer_text: item.answerText || additionalInstructions,
            request_mode: requestMode,
          } as any,
        });
      }

      setSuccessMsg('Your Holl Bible question requests have been submitted successfully!');
      setItems([
        {
          bookId: books[0]?.book_id || 'genesis',
          category: 'VIQ',
          chapterRef: 'उत्पत्ति १:१',
          questionText: '',
          answerText: '',
        },
      ]);
      setRequestTitle('');
      setGeneralDescription('');
      void fetchMyRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit requests.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 py-4">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-amber-700 via-amber-800 to-stone-900 p-6 rounded-2xl text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center backdrop-blur-md border border-white/20">
            <BookOpen className="w-6 h-6 text-amber-200" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Holl Bible (Holy Bible)</h1>
            <p className="text-xs sm:text-sm text-amber-100/90">
              Request Bible study questions, specific scripture breakdowns, and custom learning materials.
            </p>
          </div>
        </div>
      </div>

      {!user ? (
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <HelpCircle className="w-10 h-10 text-amber-700 mx-auto" />
          <h2 className="text-lg font-bold">Sign In Required for Holl Bible Requests</h2>
          <p className="text-sm text-stone-600 dark:text-slate-400 max-w-md mx-auto">
            Please sign in to submit specific scripture requests, general Holl Bible questions, and track your review status.
          </p>
          <button
            type="button"
            onClick={onGoToSignIn}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-semibold text-sm shadow-md transition-colors"
          >
            Sign In Now
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Submission Form (2 Cols) */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
            <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-800 pb-4">
              <h2 className="text-base font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-700" />
                <span>Submit Multiple Question Requests</span>
              </h2>
              {/* Mode Switcher */}
              <div className="inline-flex p-1 rounded-xl bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setRequestMode('specific')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    requestMode === 'specific' ? 'bg-amber-700 text-white shadow' : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  Mode A: Specific Scripture
                </button>
                <button
                  type="button"
                  onClick={() => setRequestMode('general')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    requestMode === 'general' ? 'bg-amber-700 text-white shadow' : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  Mode B: General Holl Bible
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
                      placeholder="e.g. Questions about the miracles of Jesus"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                      General Instructions &amp; Description
                    </label>
                    <textarea
                      rows={2}
                      value={generalDescription}
                      onChange={(e) => setGeneralDescription(e.target.value)}
                      placeholder="Describe what kind of questions you would like..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600 resize-y"
                    />
                  </div>
                </div>
              )}

              {/* Multiple Questions Repeater */}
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

                {items.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-3 relative group"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-stone-500 dark:text-slate-400">
                        Item #{idx + 1}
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
                          Bible Book
                        </label>
                        <select
                          value={item.bookId}
                          onChange={(e) => handleUpdateItem(idx, 'bookId', e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                        >
                          {books.map((b) => (
                            <option key={b.book_id} value={b.book_id}>
                              {b.nepali_name} ({b.english_name})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                          Category Type
                        </label>
                        <select
                          value={item.category}
                          onChange={(e) => handleUpdateItem(idx, 'category', e.target.value as QuestionCategory)}
                          className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                        >
                          <option value="VIQ">VIQ (Very Important Question)</option>
                          <option value="DQ">DQ (Detailed Question)</option>
                        </select>
                      </div>
                    </div>

                    {requestMode === 'specific' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                          Scripture Reference (Mandatory e.g. उत्पत्ति १:१)
                        </label>
                        <input
                          type="text"
                          required
                          value={item.chapterRef}
                          onChange={(e) => handleUpdateItem(idx, 'chapterRef', e.target.value)}
                          placeholder="उत्पत्ति १:१ वा यूहन्ना ३:१६"
                          className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:border-amber-600"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                        Question Request Description / Instructions
                      </label>
                      <input
                        type="text"
                        required
                        value={item.questionText}
                        onChange={(e) => handleUpdateItem(idx, 'questionText', e.target.value)}
                        placeholder="यस पदबाट एउटा प्रश्न र उत्तर बनाइदिनुहोस्..."
                        className="w-full px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:border-amber-600"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] py-3 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-bold text-sm shadow-md inline-flex items-center justify-center gap-2 transition-colors"
              >
                {submitting ? <span className="animate-spin">⏳</span> : <Send className="w-4 h-4" />}
                <span>Submit All Holl Bible Requests ({items.length})</span>
              </button>
            </form>
          </div>

          {/* Request History Sidebar */}
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2 border-b border-stone-200 dark:border-slate-800 pb-3">
              <Clock className="w-4 h-4 text-amber-700" />
              <span>My Request Status ({myRequests.length})</span>
            </h2>

            {loading ? (
              <p className="text-xs text-stone-500">Loading history...</p>
            ) : myRequests.length === 0 ? (
              <p className="text-xs text-stone-500 dark:text-slate-400">
                No Holl Bible requests submitted yet.
              </p>
            ) : (
              <div className="space-y-3 max-h-[500px] overflow-y-auto">
                {myRequests.map((req) => (
                  <div
                    key={req.request_id}
                    className="p-3 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-stone-900 dark:text-slate-100">
                        {req.book_id} ({req.category})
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
                      <div className="text-stone-500 font-mono text-[11px]">Ref: {req.chapter_ref}</div>
                    )}
                    <div className="text-stone-700 dark:text-slate-300 line-clamp-2">
                      {req.question_text}
                    </div>
                    {req.admin_note && (
                      <div className="text-amber-700 dark:text-amber-400 text-[11px] italic">
                        Admin Note: {req.admin_note}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
