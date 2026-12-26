import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Flag, HelpCircle, Loader2, Send, X } from 'lucide-react';
import type {
  CorrectionIssueType,
  QuestionCorrectionReport,
  QuizQuestion,
} from '../types.ts';
import { apiRequest } from '../utils/api.ts';
import { fsSaveQuestionCorrection } from '../services/firestoreCmsSync.ts';

interface QuestionCorrectionModalProps {
  question: QuizQuestion | null;
  initialIssueType: CorrectionIssueType;
  bookLabel?: string;
  onClose: () => void;
}

export const QuestionCorrectionModal: React.FC<QuestionCorrectionModalProps> = ({
  question,
  initialIssueType,
  bookLabel,
  onClose,
}) => {
  const [issueType, setIssueType] = useState<CorrectionIssueType>(initialIssueType);
  const [suggestedQuestion, setSuggestedQuestion] = useState('');
  const [suggestedAnswer, setSuggestedAnswer] = useState('');
  const [userNote, setUserNote] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    setIssueType(initialIssueType);
    setSuggestedQuestion('');
    setSuggestedAnswer('');
    setUserNote('');
    setError('');
    setSuccessMsg('');
  }, [question?.question_id, initialIssueType]);

  if (!question) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanQ = suggestedQuestion.trim();
    const cleanA = suggestedAnswer.trim();

    if (issueType === 'wrong_answer' && !cleanA) {
      setError('कृपया तपाईंले जानेको सही उत्तर लेख्नुहोस् (Please enter the correct answer).');
      return;
    }
    if (issueType === 'wrong_question' && !cleanQ && !cleanA) {
      setError('कृपया सही प्रश्न वा उत्तर लेख्नुहोस् (Please enter the corrected question).');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ report: QuestionCorrectionReport; message: string }>(
        '/api/corrections',
        {
          method: 'POST',
          body: JSON.stringify({
            question_id: question.question_id,
            issue_type: issueType,
            suggested_question: cleanQ,
            suggested_answer: cleanA,
            user_note: userNote.trim(),
            reporter_name: reporterName.trim() || 'Bible Reader',
          }),
        }
      );
      if (res?.report) {
        await fsSaveQuestionCorrection(res.report).catch(() => {});
      }
      setSuccessMsg(
        res?.message || 'धन्यवाद! तपाईंको सही उत्तर/सुझाव एडमिन ड्यासबोर्डमा सफलतापूर्वक पठाइयो।'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit correction right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="correction-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                issueType === 'wrong_answer'
                  ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
              }`}
            >
              {issueType === 'wrong_answer' ? (
                <Flag className="w-4 h-4" />
              ) : (
                <HelpCircle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="correction-modal-title"
                className="text-sm font-bold text-stone-900 dark:text-slate-100 truncate"
              >
                {issueType === 'wrong_answer'
                  ? 'Wrong Ans ? — सही उत्तर पठाउनुहोस्'
                  : 'Wrong Question — प्रश्न सुधार पठाउनुहोस्'}
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-slate-400 truncate font-nepali">
                {bookLabel || question.book_id} · {question.category} #{question.question_number}
                {question.chapter_ref ? ` · ${question.chapter_ref}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800"
            aria-label="Close correction dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {/* Issue Type Switch */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-stone-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setIssueType('wrong_answer')}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                issueType === 'wrong_answer'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              Wrong Ans ? (गलत उत्तर)
            </button>
            <button
              type="button"
              onClick={() => setIssueType('wrong_question')}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                issueType === 'wrong_question'
                  ? 'bg-amber-700 text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              Wrong Question (गलत प्रश्न)
            </button>
          </div>

          {/* Original Question & Answer Reference */}
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-2 text-xs font-nepali">
            <div>
              <span className="font-sans font-semibold text-[11px] uppercase tracking-wider text-stone-500 dark:text-slate-400">
                हालको प्रश्न (Current Question):
              </span>
              <p className="mt-0.5 text-stone-900 dark:text-slate-100 font-medium">
                {question.question_text}
              </p>
            </div>
            <div className="pt-2 border-t border-stone-200 dark:border-slate-800">
              <span className="font-sans font-semibold text-[11px] uppercase tracking-wider text-stone-500 dark:text-slate-400">
                हालको उत्तर (Current Answer):
              </span>
              <p className="mt-0.5 text-stone-700 dark:text-slate-300">{question.answer_text}</p>
            </div>
          </div>

          {successMsg ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5 font-nepali">
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">सबमिट सफल भयो!</div>
                  <div>{successMsg}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[42px] rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold"
              >
                Close (बन्द गर्नुहोस्)
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2 font-nepali">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {issueType === 'wrong_question' && (
                <div>
                  <label className="block text-xs font-semibold text-stone-700 dark:text-slate-200 mb-1 font-nepali">
                    तपाईंले जानेको सही प्रश्न लेख्नुहोस् (Correct Question) *
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={suggestedQuestion}
                    onChange={(e) => setSuggestedQuestion(e.target.value)}
                    placeholder="सही बाइबल प्रश्न यहाँ लेख्नुहोस्..."
                    className="w-full px-3 py-2 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali focus:outline-none focus:border-amber-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-stone-700 dark:text-slate-200 mb-1 font-nepali">
                  {issueType === 'wrong_answer'
                    ? 'तपाईंले जानेको सही उत्तर लेख्नुहोस् (Correct Answer) *'
                    : 'सही उत्तर (यदि उत्तर पनि सच्याउनुपर्ने भए - Optional)'}
                </label>
                <textarea
                  required={issueType === 'wrong_answer'}
                  rows={3}
                  value={suggestedAnswer}
                  onChange={(e) => setSuggestedAnswer(e.target.value)}
                  placeholder="तपाईंलाई थाहा भएको सही बाइबल उत्तर (र पद सहित) यहाँ लेख्नुहोस्..."
                  className="w-full px-3 py-2 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali focus:outline-none focus:border-amber-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1 font-nepali">
                    बाइबल पद / कारण (Optional)
                  </label>
                  <input
                    type="text"
                    value={userNote}
                    onChange={(e) => setUserNote(e.target.value)}
                    placeholder="उदा: एज्रा २:६४ अनुसार..."
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1 font-nepali">
                    तपाईंको नाम (Optional)
                  </label>
                  <input
                    type="text"
                    value={reporterName}
                    onChange={(e) => setReporterName(e.target.value)}
                    placeholder="Bible Reader"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs focus:outline-none focus:border-amber-600"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{submitting ? 'Submitting...' : 'Submit Right Answer'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
