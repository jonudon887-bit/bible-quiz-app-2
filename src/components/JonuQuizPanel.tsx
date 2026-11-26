import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Eye,
  Flame,
  HelpCircle,
  Lightbulb,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  XCircle,
} from 'lucide-react';
import type { BibleBook, QuestionCategory } from '../types.ts';
import {
  classifyQuestionDifficulty,
  evaluateOfflineAnswer,
  generateOfflineExplanation,
  generateOfflineHint,
  type OfflineAnswerEvaluation,
  type QuizDifficulty,
} from '../utils/jonuOfflineEngine.ts';
import {
  jonuSqliteDb,
  type JonuLearningSummary,
  type JonuSqliteQuestionRow,
} from '../utils/jonuSqliteDb.ts';

interface JonuQuizPanelProps {
  books: BibleBook[];
  learningSummary: JonuLearningSummary | null;
  onProgressUpdated: () => void;
  initialBookId?: string;
  initialCategory?: 'ALL' | QuestionCategory;
  initialRevisionOnly?: boolean;
  onNavigateToBooks?: () => void;
}

type QuizPhase = 'setup' | 'active' | 'summary';
type QuizModeType = 'random' | 'revision';
type RoundSize = 5 | 10 | 20 | 0; // 0 = All available

interface RoundAttemptRecord {
  question: JonuSqliteQuestionRow;
  difficulty: 'easy' | 'medium' | 'hard';
  userAnswer: string;
  evaluation: OfflineAnswerEvaluation;
  skipped: boolean;
}

export const JonuQuizPanel: React.FC<JonuQuizPanelProps> = ({
  books,
  learningSummary,
  onProgressUpdated,
  initialBookId = 'ALL',
  initialCategory = 'ALL',
  initialRevisionOnly = false,
  onNavigateToBooks,
}) => {
  const [selectedBookId, setSelectedBookId] = useState<string>(initialBookId || 'ALL');
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | QuestionCategory>(initialCategory);
  const [quizMode, setQuizMode] = useState<QuizModeType>(initialRevisionOnly ? 'revision' : 'random');
  const [difficulty, setDifficulty] = useState<QuizDifficulty>('all');
  const [language, setLanguage] = useState<'ne' | 'en'>('ne');
  const [roundSize, setRoundSize] = useState<RoundSize>(5);

  const [phase, setPhase] = useState<QuizPhase>('setup');
  const [loadingPool, setLoadingPool] = useState(false);
  const [setupNotice, setSetupNotice] = useState('');

  const [pool, setPool] = useState<
    Array<JonuSqliteQuestionRow & { attempts: number; mastered: number; needs_revision: number }>
  >([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [userAnswer, setUserAnswer] = useState('');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [evaluation, setEvaluation] = useState<OfflineAnswerEvaluation | null>(null);
  const [revealedAnswer, setRevealedAnswer] = useState(false);

  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [history, setHistory] = useState<RoundAttemptRecord[]>([]);
  const [sessionId, setSessionId] = useState('');

  useEffect(() => {
    if (initialBookId && initialBookId !== selectedBookId) {
      setSelectedBookId(initialBookId);
    }
  }, [initialBookId]);

  useEffect(() => {
    if (initialCategory && initialCategory !== selectedCategory) {
      setSelectedCategory(initialCategory);
    }
  }, [initialCategory]);

  useEffect(() => {
    if (initialRevisionOnly) {
      setQuizMode('revision');
      setPhase('setup');
    }
  }, [initialRevisionOnly]);

  const bookLookup = useMemo(() => {
    const map = new Map<string, { nepali: string; english: string }>();
    for (const b of books) {
      map.set(b.book_id, { nepali: b.nepali_name, english: b.english_name });
    }
    map.set('whole_bible', { nepali: 'सम्पूर्ण बाइबल', english: 'Whole Bible' });
    return map;
  }, [books]);

  const bookCountLookup = useMemo(() => {
    const map = new Map<string, number>();
    if (learningSummary?.bookProgress) {
      for (const row of learningSummary.bookProgress) {
        map.set(row.book_id, row.total_questions);
      }
    }
    return map;
  }, [learningSummary]);

  const currentQuestion = pool[currentIdx] || null;
  const currentQuestionDifficulty = currentQuestion
    ? classifyQuestionDifficulty(currentQuestion)
    : 'easy';

  const getBookLabel = (bookId: string) => {
    const info = bookLookup.get(bookId);
    if (!info) return { nepali: bookId, english: bookId };
    return info;
  };

  const formatDifficultyLabel = (diff: 'easy' | 'medium' | 'hard' | 'all') => {
    if (language === 'ne') {
      if (diff === 'easy') return 'सजिलो (Easy)';
      if (diff === 'medium') return 'मध्यम (Medium)';
      if (diff === 'hard') return 'कठिन (Hard)';
      return 'सबै तह';
    }
    if (diff === 'easy') return 'Easy';
    if (diff === 'medium') return 'Medium';
    if (diff === 'hard') return 'Hard';
    return 'All Levels';
  };

  const handleStartQuiz = async (overrideMode?: QuizModeType) => {
    const targetMode = overrideMode || quizMode;
    setLoadingPool(true);
    setSetupNotice('');
    try {
      const effectiveCategory =
        selectedBookId === 'whole_bible' && selectedCategory === 'ALL' ? 'HBQ' : selectedCategory;

      let rows = await jonuSqliteDb.getRandomQuizPool({
        bookId: selectedBookId,
        category: effectiveCategory,
        revisionOnly: targetMode === 'revision',
      });

      if (difficulty !== 'all') {
        rows = rows.filter((r) => classifyQuestionDifficulty(r) === difficulty);
      }

      if (rows.length === 0) {
        if (targetMode === 'revision') {
          setSetupNotice(
            language === 'ne'
              ? 'अहिले रिभिजन (Revision) का लागि बाँकी रहेका प्रश्नहरू छैनन् — वा छानिएको तह/पुस्तकमा कुनै रिभिजन प्रश्न छैन। Random Practice सुरु गरी अभ्यास गर्नुहोस्!'
              : 'No questions are currently queued for revision in this filter. Great work — switch to Random Practice or "All Levels"!'
          );
          return;
        }
        const bInfo = selectedBookId !== 'ALL' ? getBookLabel(selectedBookId) : null;
        if (bInfo && selectedBookId !== 'ALL' && (bookCountLookup.get(selectedBookId) ?? 0) === 0) {
          setSetupNotice(
            language === 'ne'
              ? `"${bInfo.nepali} (${bInfo.english})" पुस्तकको प्रश्न स्थानीय SQLite डाटाबेसमा डाउनलोड भएको छैन। कृपया All Bible Books बाट यो पुस्तक डाउनलोड गर्नुहोस् वा उत्पत्ति / All Offline Books छान्नुहोस्।`
              : `No questions for "${bInfo.english} (${bInfo.nepali})" are downloaded in local SQLite yet. Download it from All Bible Books or select Genesis / All Offline Books.`
          );
        } else {
          setSetupNotice(
            language === 'ne'
              ? `छानिएको श्रेणी (${effectiveCategory}) र कठिनता तह (${formatDifficultyLabel(difficulty)}) मा हाल स्थानीय प्रश्न भेटिएनन्। कृपया "सबै तह" वा "ALL" छान्नुहोस्।`
              : `No questions matched category (${effectiveCategory}) at "${formatDifficultyLabel(difficulty)}". Try "All Levels" or "ALL".`
          );
        }
        return;
      }

      // Prioritize revision-flagged and unmastered questions, while randomizing within tiers
      const shuffled = [...rows].sort((a, b) => {
        if (a.needs_revision !== b.needs_revision) return b.needs_revision - a.needs_revision;
        if (a.mastered !== b.mastered) return a.mastered - b.mastered;
        return Math.random() - 0.5;
      });
      const selected = roundSize > 0 ? shuffled.slice(0, roundSize) : shuffled;

      setPool(selected);
      setCurrentIdx(0);
      setUserAnswer('');
      setHintLevel(0);
      setEvaluation(null);
      setRevealedAnswer(false);
      setStreak(0);
      setBestStreak(0);
      setHistory([]);
      setSessionId(`qsession_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      setPhase('active');
    } catch {
      setSetupNotice(
        language === 'ne'
          ? 'अफलाइन SQLite क्विज लोड गर्न समस्या भयो। कृपया पुनः प्रयास गर्नुहोस्।'
          : 'Could not load offline SQLite quiz pool. Please try again.'
      );
    } finally {
      setLoadingPool(false);
    }
  };

  const handleSubmitAnswer = async () => {
    if (!currentQuestion || evaluation) return;
    const bInfo = getBookLabel(currentQuestion.book_id);
    const result = evaluateOfflineAnswer({
      userAnswer,
      question: currentQuestion,
      bookNameNepali: bInfo.nepali,
      bookNameEnglish: bInfo.english,
      language,
    });

    setEvaluation(result);
    setRevealedAnswer(true);

    const nextStreak = result.verdict === 'correct' ? streak + 1 : 0;
    setStreak(nextStreak);
    setBestStreak((prev) => Math.max(prev, nextStreak));

    setHistory((prev) => [
      ...prev,
      {
        question: currentQuestion,
        difficulty: classifyQuestionDifficulty(currentQuestion),
        userAnswer: userAnswer.trim(),
        evaluation: result,
        skipped: false,
      },
    ]);

    try {
      await jonuSqliteDb.recordQuizAttempt({
        questionId: currentQuestion.question_id,
        bookId: currentQuestion.book_id,
        category: currentQuestion.category,
        verdict: result.verdict,
        score: result.score,
      });
      onProgressUpdated();
    } catch {
      // keep quiz running even if background stats save hits transient issue
    }
  };

  const handleShowAndSkip = async () => {
    if (!currentQuestion || evaluation) return;
    const bInfo = getBookLabel(currentQuestion.book_id);
    const refText = currentQuestion.chapter_ref
      ? `${bInfo.nepali} (${bInfo.english}) · ${currentQuestion.chapter_ref}`
      : `${bInfo.nepali} (${bInfo.english}) · ${currentQuestion.category} #${currentQuestion.question_number}`;

    const explanation = generateOfflineExplanation({
      question: currentQuestion,
      bookNameNepali: bInfo.nepali,
      bookNameEnglish: bInfo.english,
      language,
    });

    const skipEval: OfflineAnswerEvaluation = {
      verdict: 'incorrect',
      score: 0,
      feedback:
        language === 'ne'
          ? 'उत्तर हेरियो। यो प्रश्न रिभिजन सूची (Revision Queue) मा थपिएको छ।'
          : 'Answer revealed. Added to your Revision Queue so you can review it later.',
      explanation,
      matchedPoints: [],
      missingPoints: [],
      referenceText: refText,
    };

    setEvaluation(skipEval);
    setRevealedAnswer(true);
    setStreak(0);
    setHistory((prev) => [
      ...prev,
      {
        question: currentQuestion,
        difficulty: classifyQuestionDifficulty(currentQuestion),
        userAnswer: '(Skipped)',
        evaluation: skipEval,
        skipped: true,
      },
    ]);

    try {
      await jonuSqliteDb.recordQuizAttempt({
        questionId: currentQuestion.question_id,
        bookId: currentQuestion.book_id,
        category: currentQuestion.category,
        verdict: 'incorrect',
        score: 0,
      });
      onProgressUpdated();
    } catch {
      // ignore
    }
  };

  const handleNextQuestion = async () => {
    if (currentIdx + 1 < pool.length) {
      setCurrentIdx((prev) => prev + 1);
      setUserAnswer('');
      setHintLevel(0);
      setEvaluation(null);
      setRevealedAnswer(false);
      return;
    }

    const total = history.length;
    const correctCount = history.filter((h) => h.evaluation.verdict === 'correct').length;
    const partialCount = history.filter((h) => h.evaluation.verdict === 'partially_correct').length;
    const avgScore =
      total > 0
        ? Math.round(history.reduce((sum, h) => sum + h.evaluation.score, 0) / total)
        : 0;

    try {
      await jonuSqliteDb.saveQuizSession({
        quizSessionId: sessionId || `qsession_${Date.now()}`,
        bookId: selectedBookId,
        category: selectedCategory,
        difficulty,
        language,
        totalQuestions: total,
        correctCount,
        partialCount,
        score: avgScore,
      });
      onProgressUpdated();
    } catch {
      // non-fatal
    }

    setPhase('summary');
  };

  const liveStats = useMemo(() => {
    const answered = history.length;
    const correct = history.filter((h) => h.evaluation.verdict === 'correct').length;
    const partial = history.filter((h) => h.evaluation.verdict === 'partially_correct').length;
    const avg =
      answered > 0
        ? Math.round(history.reduce((acc, h) => acc + h.evaluation.score, 0) / answered)
        : 0;
    return { answered, correct, partial, avg };
  }, [history]);

  // ==================== SETUP PHASE ====================
  if (phase === 'setup') {
    const selectedOfflineCount =
      selectedBookId === 'ALL'
        ? learningSummary?.offlineQuestionCount || 0
        : bookCountLookup.get(selectedBookId) || 0;
    const revisionDue = learningSummary?.revisionNeededCount ?? 0;

    return (
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
              <Shuffle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                {language === 'ne' ? 'जोनु अफलाइन बाइबल क्विज अभ्यास' : 'Jonu Offline Bible Quiz Practice'}
              </span>
            </h2>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-slate-400">
              {language === 'ne'
                ? 'र‍्यान्डम र रिभिजन क्विज · सजिलो/मध्यम/कठिन तह · संकेत, व्याख्या र आंशिक उत्तर जाँच'
                : 'Random & Revision quizzes · Easy / Medium / Hard levels · Hints, explanations & partial answer grading'}
            </p>
          </div>

          <div className="inline-flex p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 self-start">
            <button
              type="button"
              onClick={() => setLanguage('ne')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                language === 'ne'
                  ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                  : 'text-stone-600 dark:text-slate-400 hover:text-stone-900'
              }`}
            >
              नेपाली
            </button>
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                language === 'en'
                  ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                  : 'text-stone-600 dark:text-slate-400 hover:text-stone-900'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {/* Quiz Mode Switcher: Random Practice vs Revision Queue */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
            {language === 'ne' ? 'क्विज मोड (Quiz Mode)' : 'Quiz Mode'}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setQuizMode('random');
                setSetupNotice('');
              }}
              className={`p-3.5 rounded-xl border text-left transition-colors ${
                quizMode === 'random'
                  ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-500 text-stone-900 dark:text-slate-100'
                  : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800 text-stone-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Shuffle className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  <span>{language === 'ne' ? 'र‍्यान्डम अभ्यास (Random Mix)' : 'Random Practice Mix'}</span>
                </span>
              </div>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                {language === 'ne'
                  ? 'नयाँ र अभ्यास नभएका प्रश्नहरूलाई प्राथमिकता दिँदै र‍्यान्डम प्रश्नहरू।'
                  : 'Generates fresh random questions prioritizing unmastered items.'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuizMode('revision');
                setSetupNotice('');
              }}
              className={`p-3.5 rounded-xl border text-left transition-colors ${
                quizMode === 'revision'
                  ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-500 text-stone-900 dark:text-slate-100'
                  : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800 text-stone-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  <span>{language === 'ne' ? 'रिभिजन अभ्यास (Revision Queue)' : 'Revision Queue (Missed & Partial)'}</span>
                </span>
                <span className="text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                  {revisionDue} {language === 'ne' ? 'बाँकी' : 'due'}
                </span>
              </div>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                {language === 'ne'
                  ? 'पहिले गल्ती वा आंशिक सही भएका प्रश्नहरू दोहोर्‍याएर निपुण बन्नुहोस्।'
                  : 'Focus exclusively on previously missed or partially answered questions.'}
              </p>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Book Selector & Difficulty */}
          <div className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="jonu-quiz-book-select"
                className="block text-xs font-semibold text-stone-700 dark:text-slate-300"
              >
                {language === 'ne' ? 'पुस्तक छान्नुहोस् (६६ पुस्तक + सम्पूर्ण बाइबल)' : 'Select Bible Book (All 66 Books + Whole Bible)'}
              </label>
              <select
                id="jonu-quiz-book-select"
                value={selectedBookId}
                onChange={(e) => {
                  setSelectedBookId(e.target.value);
                  setSetupNotice('');
                }}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100 focus:outline-none focus:border-amber-600"
              >
                <option value="ALL">
                  {language === 'ne'
                    ? `सबै अफलाइन पुस्तकहरू (${learningSummary?.offlineQuestionCount ?? 0} प्रश्न)`
                    : `All Offline Books (${learningSummary?.offlineQuestionCount ?? 0} questions)`}
                </option>
                <option value="whole_bible">
                  सम्पूर्ण बाइबल (Whole Bible HBQ · {bookCountLookup.get('whole_bible') ?? 0})
                </option>
                {books.map((b) => {
                  const qCount = bookCountLookup.get(b.book_id) ?? 0;
                  return (
                    <option key={b.book_id} value={b.book_id}>
                      {b.book_order}. {b.nepali_name} ({b.english_name}) ·{' '}
                      {qCount > 0 ? `${qCount} Qs` : 'Not downloaded'}
                    </option>
                  );
                })}
              </select>
              <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
                {selectedOfflineCount > 0
                  ? language === 'ne'
                    ? `यस छनोटमा ${selectedOfflineCount} प्रमाणित प्रश्नहरू अफलाइन उपलब्ध छन्।`
                    : `${selectedOfflineCount} verified questions ready offline in this selection.`
                  : language === 'ne'
                  ? 'यो पुस्तक अफलाइन डाउनलोड गरिएको छैन (उत्पत्ति र डाउनलोड गरिएका पुस्तकहरू मात्र उपलब्ध)।'
                  : 'This book is not downloaded offline yet (only Genesis & downloaded books are stored locally).'}
              </div>
            </div>

            {/* Difficulty Level Selector */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
                {language === 'ne' ? 'कठिनता तह (Difficulty Level)' : 'Difficulty Level'}
              </span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-stone-100 dark:bg-slate-800 rounded-xl">
                {(['all', 'easy', 'medium', 'hard'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => {
                      setDifficulty(lvl);
                      setSetupNotice('');
                    }}
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      difficulty === lvl
                        ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {lvl === 'all'
                      ? language === 'ne'
                        ? 'सबै'
                        : 'All'
                      : lvl === 'easy'
                      ? language === 'ne'
                        ? 'सजिलो'
                        : 'Easy'
                      : lvl === 'medium'
                      ? language === 'ne'
                        ? 'मध्यम'
                        : 'Medium'
                      : language === 'ne'
                      ? 'कठिन'
                      : 'Hard'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Category & Round Size */}
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
                {language === 'ne' ? 'प्रश्न श्रेणी (Category)' : 'Question Category'}
              </span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-stone-100 dark:bg-slate-800 rounded-xl">
                {(['ALL', 'VIQ', 'DQ', 'HBQ'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat);
                      setSetupNotice('');
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      selectedCategory === cat
                        ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
                {language === 'ne' ? 'प्रश्न संख्या (Round Size)' : 'Questions Per Round'}
              </span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-stone-100 dark:bg-slate-800 rounded-xl">
                {([5, 10, 20, 0] as const).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setRoundSize(size)}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold tabular-nums transition-colors whitespace-nowrap ${
                      roundSize === size
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {size === 0 ? (language === 'ne' ? 'सबै' : 'All') : `${size} Qs`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {setupNotice && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs sm:text-sm text-amber-900 dark:text-amber-200 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
              <span className="font-nepali">{setupNotice}</span>
            </div>
            <div className="flex flex-wrap gap-2 pl-6">
              {quizMode === 'revision' && (
                <button
                  type="button"
                  onClick={() => {
                    setQuizMode('random');
                    setDifficulty('all');
                    setSetupNotice('');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-800 dark:text-amber-300"
                >
                  {language === 'ne' ? 'Random Practice मा जानुहोस्' : 'Switch to Random Practice'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedBookId('genesis');
                  setSelectedCategory('ALL');
                  setDifficulty('all');
                  setSetupNotice('');
                }}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-800 dark:text-amber-300"
              >
                {language === 'ne' ? 'उत्पत्ति (Genesis) छान्नुहोस्' : 'Switch to Genesis'}
              </button>
              {onNavigateToBooks && (
                <button
                  type="button"
                  onClick={onNavigateToBooks}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold"
                >
                  {language === 'ne' ? 'All Bible Books खोल्नुहोस्' : 'Open All Bible Books'}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
            {language === 'ne'
              ? `निपुण: ${learningSummary?.masteredQuestionsCount ?? 0} · रिभिजन बाँकी: ${revisionDue} · औसत स्कोर: ${learningSummary?.averageQuizScore ?? 0}%`
              : `Mastered: ${learningSummary?.masteredQuestionsCount ?? 0} · Revision due: ${revisionDue} · Avg Score: ${learningSummary?.averageQuizScore ?? 0}%`}
          </div>

          <button
            type="button"
            disabled={loadingPool}
            onClick={() => void handleStartQuiz()}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {loadingPool
                ? language === 'ne'
                  ? 'तयार हुँदैछ...'
                  : 'Loading...'
                : quizMode === 'revision'
                ? language === 'ne'
                  ? 'रिभिजन क्विज सुरु गर्नुहोस्'
                  : 'Start Revision Quiz'
                : language === 'ne'
                ? 'र‍्यान्डम क्विज सुरु गर्नुहोस्'
                : 'Start Random Quiz'}
            </span>
          </button>
        </div>
      </div>
    );
  }

  // ==================== SUMMARY PHASE ====================
  if (phase === 'summary') {
    const missedInRound = history.filter((h) => h.evaluation.verdict !== 'correct').length;
    return (
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-800 dark:text-amber-300">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-stone-900 dark:text-slate-100">
                {language === 'ne' ? 'क्विज राउन्ड सम्पन्न भयो!' : 'Quiz Round Complete'}
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                {language === 'ne'
                  ? `तह: ${formatDifficultyLabel(difficulty)} · स्कोर र रिभिजन ट्र्याकिङ स्थानीय SQLite मा सुरक्षित भयो।`
                  : `Level: ${formatDifficultyLabel(difficulty)} · Score & revision tracking saved to local SQLite.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {missedInRound > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuizMode('revision');
                  void handleStartQuiz('revision');
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4" />
                <span>
                  {language === 'ne'
                    ? `रिभिजन गर्नुहोस् (${missedInRound})`
                    : `Review Missed (${missedInRound})`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleStartQuiz()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Shuffle className="w-4 h-4" />
              <span>{language === 'ne' ? 'अर्को राउन्ड खेल्नुहोस्' : 'Play Another Round'}</span>
            </button>
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{language === 'ne' ? 'सेटिङ बदल्नुहोस्' : 'Change Settings'}</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
            <div className="text-xs text-stone-500 dark:text-slate-400">
              {language === 'ne' ? 'अन्तिम स्कोर' : 'Final Score'}
            </div>
            <div className="text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums mt-0.5">
              {liveStats.avg}%
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
            <div className="text-xs text-stone-500 dark:text-slate-400">
              {language === 'ne' ? 'पूर्ण सही' : 'Correct'}
            </div>
            <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
              {liveStats.correct} / {liveStats.answered}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
            <div className="text-xs text-stone-500 dark:text-slate-400">
              {language === 'ne' ? 'आंशिक सही' : 'Partially Correct'}
            </div>
            <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
              {liveStats.partial}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
            <div className="text-xs text-stone-500 dark:text-slate-400">
              {language === 'ne' ? 'उत्कृष्ट स्ट्रीक' : 'Best Streak'}
            </div>
            <div className="text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums mt-0.5">
              {bestStreak}
            </div>
          </div>
        </div>

        {/* Review list */}
        <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
          {history.map((item, idx) => {
            const bInfo = getBookLabel(item.question.book_id);
            return (
              <div
                key={`${item.question.question_id}_${idx}`}
                className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
                  <span>
                    {bInfo.nepali} ({bInfo.english}) · {item.question.category} #{item.question.question_number} ·{' '}
                    {formatDifficultyLabel(item.difficulty)}
                    {item.question.chapter_ref ? ` · ${item.question.chapter_ref}` : ''}
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      item.evaluation.verdict === 'correct'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.evaluation.verdict === 'partially_correct'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {item.evaluation.verdict === 'correct'
                      ? 'Correct'
                      : item.evaluation.verdict === 'partially_correct'
                      ? 'Needs Revision (Partial)'
                      : item.skipped
                      ? 'Needs Revision (Skipped)'
                      : 'Needs Revision'}{' '}
                    ({item.evaluation.score}%)
                  </span>
                </div>
                <div className="text-sm font-medium font-nepali text-stone-900 dark:text-slate-100">
                  {idx + 1}. {item.question.question_text}
                </div>
                <div className="text-xs font-nepali text-stone-700 dark:text-slate-300">
                  <span className="font-semibold text-amber-800 dark:text-amber-400">
                    {language === 'ne' ? 'प्रमाणित उत्तर:' : 'Verified Answer:'}{' '}
                  </span>
                  {item.question.answer_text}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ==================== ACTIVE QUIZ PHASE ====================
  if (!currentQuestion) return null;
  const activeBookInfo = getBookLabel(currentQuestion.book_id);
  const hint1Text =
    hintLevel >= 1
      ? generateOfflineHint({
          question: currentQuestion,
          level: 1,
          bookNameNepali: activeBookInfo.nepali,
          bookNameEnglish: activeBookInfo.english,
          language,
        })
      : '';
  const hint2Text =
    hintLevel >= 2
      ? generateOfflineHint({
          question: currentQuestion,
          level: 2,
          bookNameNepali: activeBookInfo.nepali,
          bookNameEnglish: activeBookInfo.english,
          language,
        })
      : '';

  return (
    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
      {/* Top Progress & Live Score Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 dark:text-slate-400 tabular-nums">
          <span className="font-semibold text-stone-900 dark:text-slate-100">
            {language === 'ne' ? 'प्रश्न' : 'Question'} {currentIdx + 1} / {pool.length}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {activeBookInfo.nepali} ({activeBookInfo.english})
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {currentQuestion.category} #{currentQuestion.question_number}
          </span>
          <span aria-hidden="true">·</span>
          <span>{formatDifficultyLabel(currentQuestionDifficulty)}</span>
          {currentQuestion.needs_revision === 1 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-800 dark:text-amber-400">
                {language === 'ne' ? 'रिभिजन' : 'Revision'}
              </span>
            </>
          )}
          {currentQuestion.chapter_ref && (
            <>
              <span aria-hidden="true">·</span>
              <span>{currentQuestion.chapter_ref}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-4 text-xs font-medium tabular-nums">
          <span className="text-stone-700 dark:text-slate-300">
            {language === 'ne' ? 'स्कोर:' : 'Score:'}{' '}
            <strong className="text-stone-900 dark:text-slate-100">{liveStats.avg}%</strong>
          </span>
          <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-400">
            <Flame className="w-3.5 h-3.5" />
            <span>
              {language === 'ne' ? 'स्ट्रीक:' : 'Streak:'} {streak}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="text-stone-500 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-100 underline"
          >
            {language === 'ne' ? 'अन्त्य गर्नुहोस्' : 'Exit'}
          </button>
        </div>
      </div>

      {/* Question Prompt */}
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <BookOpen className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-1" />
          <h3 className="text-base sm:text-lg font-semibold font-nepali text-stone-900 dark:text-slate-100 leading-relaxed">
            {currentQuestion.question_text}
          </h3>
        </div>

        {/* Progressive Hints */}
        {hintLevel >= 1 && (
          <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs font-nepali text-amber-900 dark:text-amber-200 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <Lightbulb className="w-3.5 h-3.5 shrink-0" />
              <span>{hint1Text}</span>
            </div>
            {hintLevel >= 2 && <div className="pl-5 text-amber-800 dark:text-amber-300">{hint2Text}</div>}
          </div>
        )}
      </div>

      {/* Answer Input Area */}
      <div className="space-y-3">
        <textarea
          rows={2}
          disabled={Boolean(evaluation)}
          value={userAnswer}
          onChange={(e) => setUserAnswer(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !evaluation && userAnswer.trim()) {
              e.preventDefault();
              void handleSubmitAnswer();
            }
          }}
          placeholder={
            language === 'ne'
              ? 'नेपाली वा अङ्ग्रेजीमा आफ्नो उत्तर लेख्नुहोस् (वैकल्पिक शब्दावली पनि मान्य हुन्छ)...'
              : 'Type your answer in Nepali or English (alternative phrasing accepted)...'
          }
          className="w-full min-h-[72px] px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm sm:text-base font-nepali text-stone-900 dark:text-slate-100 focus:outline-none focus:border-amber-600 disabled:opacity-75"
        />

        {!evaluation && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {hintLevel < 2 && (
                <button
                  type="button"
                  onClick={() => setHintLevel((prev) => (prev === 0 ? 1 : 2))}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs font-semibold text-stone-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>
                    {hintLevel === 0
                      ? language === 'ne'
                        ? 'संकेत १ (सन्दर्भ)'
                        : 'Hint 1 (Reference)'
                      : language === 'ne'
                      ? 'संकेत २ (शब्द)'
                      : 'Hint 2 (Word Clue)'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleShowAndSkip}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs font-semibold text-stone-600 dark:text-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{language === 'ne' ? 'उत्तर हेर्नुहोस् / छोड्नुहोस्' : 'Show Answer / Skip'}</span>
              </button>
            </div>

            <button
              type="button"
              disabled={!userAnswer.trim()}
              onClick={handleSubmitAnswer}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{language === 'ne' ? 'उत्तर जाँच्नुहोस्' : 'Check Answer'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Instant Evaluation Result + Verified Explanation */}
      {evaluation && (
        <div
          className={`p-4 rounded-xl border space-y-3 ${
            evaluation.verdict === 'correct'
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
              : evaluation.verdict === 'partially_correct'
              ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
              : 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              {evaluation.verdict === 'correct' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span className="text-emerald-800 dark:text-emerald-300">
                    {language === 'ne' ? 'सही उत्तर · निपुण सूचीमा सुरक्षित' : 'Correct Answer · Mastered'}
                  </span>
                </>
              ) : evaluation.verdict === 'partially_correct' ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="text-amber-900 dark:text-amber-300">
                    {language === 'ne' ? 'आंशिक रूपमा सही · रिभिजन सूचीमा थपियो' : 'Partially Correct · Queued for Revision'}
                  </span>
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0" />
                  <span className="text-red-800 dark:text-red-300">
                    {language === 'ne' ? 'पुनरावलोकन आवश्यक · रिभिजन सूचीमा थपियो' : 'Needs Review · Queued for Revision'}
                  </span>
                </>
              )}
            </div>

            <span className="text-xs font-semibold tabular-nums text-stone-700 dark:text-slate-300">
              {language === 'ne' ? 'अंक:' : 'Match Score:'} {evaluation.score}%
            </span>
          </div>

          <p className="text-xs sm:text-sm font-nepali text-stone-800 dark:text-slate-200">
            {evaluation.feedback}
          </p>

          {revealedAnswer && (
            <div className="pt-2.5 border-t border-stone-200/80 dark:border-slate-700/80 space-y-2 text-xs sm:text-sm font-nepali">
              <div className="text-stone-900 dark:text-slate-100">
                <span className="font-semibold text-amber-800 dark:text-amber-400">
                  {language === 'ne' ? 'डाटाबेस प्रमाणित उत्तर:' : 'Database Verified Answer:'}{' '}
                </span>
                {currentQuestion.answer_text}
              </div>
              <div className="text-xs text-stone-700 dark:text-slate-300">
                <span className="font-semibold text-stone-900 dark:text-slate-100">
                  {language === 'ne' ? 'व्याख्या र बाइबल आधार:' : 'Verified Explanation:'}{' '}
                </span>
                {evaluation.explanation}
              </div>
              <div className="text-xs text-stone-600 dark:text-slate-400">
                <span className="font-semibold">
                  {language === 'ne' ? 'बाइबल सन्दर्भ:' : 'Verified Reference:'}{' '}
                </span>
                {evaluation.referenceText}
              </div>
              {evaluation.matchedPoints.length > 0 && evaluation.verdict !== 'correct' && (
                <div className="text-xs text-emerald-800 dark:text-emerald-400">
                  <span className="font-semibold">
                    {language === 'ne' ? 'मिलेका बुँदाहरू:' : 'Matched Key Points:'}{' '}
                  </span>
                  {evaluation.matchedPoints.join(', ')}
                </div>
              )}
              {evaluation.missingPoints.length > 0 && evaluation.verdict !== 'correct' && (
                <div className="text-xs text-stone-600 dark:text-slate-400">
                  <span className="font-semibold">
                    {language === 'ne' ? 'छुटेका मुख्य बुँदाहरू:' : 'Missing Key Points:'}{' '}
                  </span>
                  {evaluation.missingPoints.join(', ')}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={handleNextQuestion}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 dark:bg-amber-700 dark:hover:bg-amber-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>
                {currentIdx + 1 < pool.length
                  ? language === 'ne'
                    ? 'अर्को प्रश्न'
                    : 'Next Question'
                  : language === 'ne'
                  ? 'राउन्ड समाप्त गर्नुहोस्'
                  : 'Finish Quiz Round'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
