import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Download,
  Edit3,
  FileSpreadsheet,
  Flag,
  Image as ImageIcon,
  Layers,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {
  ActivityLog,
  AdSettings,
  AdTelemetrySnapshot,
  AiProviderStatusSnapshot,
  AppSettings,
  BibleBook,
  BibleIllustration,
  ImportReport,
  PublicationStatus,
  QuestionCategory,
  QuestionCorrectionReport,
  QuestionRequest,
  QuizQuestion,
} from '../types.ts';
import { apiRequest, downloadAdminFile } from '../utils/api.ts';
import { ADMOB_TEST_IDS } from '../config/admobConfig.ts';
import { firebaseProjectInfo, testConnection } from '../firebase.ts';
import {
  fetchFirestoreSnapshot,
  fsBulkUpdateQuestions,
  fsDeleteIllustration,
  fsDeleteQuestionCorrection,
  fsDeleteQuestions,
  fsFetchQuestionCorrections,
  fsSaveAdSettings,
  fsSaveAppSettings,
  fsSaveBook,
  fsSaveIllustration,
  fsSaveQuestion,
  fsSaveQuestionCorrection,
  fsSaveQuestionRequest,
  pushFullSnapshotToFirestore,
} from '../services/firestoreCmsSync.ts';
import {
  getDefaultScriptureRef,
  getScriptureRefMeta,
  stepScriptureReference,
  toNepaliDigits,
} from '../data/bibleVerseCounts.ts';

type AdminModule =
  | 'overview'
  | 'questions'
  | 'requests'
  | 'corrections'
  | 'books'
  | 'illustrations'
  | 'import_export'
  | 'backup'
  | 'ads'
  | 'downloads'
  | 'ai_providers'
  | 'logs'
  | 'settings';

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

interface AdminDashboardProps {
  books: BibleBook[];
  illustrations: BibleIllustration[];
  adSettings: AdSettings;
  appSettings: AppSettings;
  onDataChanged: () => void;
}

const ADMIN_SESSION_KEY = 'nbq_admin_upload_session_v1';
const VALID_ADMIN_MODULES: AdminModule[] = [
  'overview',
  'questions',
  'requests',
  'corrections',
  'books',
  'illustrations',
  'import_export',
  'backup',
  'ads',
  'downloads',
  'ai_providers',
  'logs',
  'settings',
];

interface AdminUploadSession {
  sessionVersion?: number;
  module: AdminModule;
  formBookId: string;
  formCategory: QuestionCategory;
  qFilterBook: string;
  qFilterCat: 'ALL' | QuestionCategory;
}

function loadAdminSession(): AdminUploadSession {
  const defaults: AdminUploadSession = {
    sessionVersion: 2,
    module: 'overview',
    formBookId: 'genesis',
    formCategory: 'VIQ',
    qFilterBook: 'genesis',
    qFilterCat: 'ALL',
  };
  try {
    const raw = localStorage.getItem(ADMIN_SESSION_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AdminUploadSession>;
    const mod =
      parsed.module && VALID_ADMIN_MODULES.includes(parsed.module)
        ? parsed.module
        : defaults.module;
    const formCategory: QuestionCategory =
      parsed.formCategory === 'DQ' || parsed.formCategory === 'HBQ' || parsed.formCategory === 'VIQ'
        ? parsed.formCategory
        : defaults.formCategory;
    const qFilterCat: 'ALL' | QuestionCategory =
      parsed.qFilterCat === 'ALL' ||
      parsed.qFilterCat === 'VIQ' ||
      parsed.qFilterCat === 'DQ' ||
      parsed.qFilterCat === 'HBQ'
        ? parsed.qFilterCat
        : defaults.qFilterCat;
    const formBookId =
      typeof parsed.formBookId === 'string' && parsed.formBookId.trim()
        ? parsed.formBookId.trim()
        : defaults.formBookId;
    const rawFilterBook =
      typeof parsed.qFilterBook === 'string' && parsed.qFilterBook.trim()
        ? parsed.qFilterBook.trim()
        : formBookId;
    // Migrate pre-v2 sessions so the question list opens on the currently selected form book instead of ALL/Chronicles
    const qFilterBook =
      parsed.sessionVersion === 2 ? rawFilterBook : formBookId;
    return {
      sessionVersion: 2,
      module: mod,
      formBookId,
      formCategory,
      qFilterBook,
      qFilterCat,
    };
  } catch {
    return defaults;
  }
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  books,
  illustrations,
  adSettings: initialAdSettings,
  appSettings: initialAppSettings,
  onDataChanged,
}) => {
  const initialSession = useMemo(() => loadAdminSession(), []);
  const getDefaultRefForBook = (bookId: string): string => {
    if (!bookId || bookId === 'whole_bible') return '';
    const found = books.find((b) => b.book_id === bookId);
    return getDefaultScriptureRef(bookId, found?.nepali_name);
  };

  const [module, setModule] = useState<AdminModule>(initialSession.module);
  const [statusBanner, setStatusBanner] = useState('');
  const [errorBanner, setErrorBanner] = useState('');

  // Cloud DB (Firebase Firestore) status & manual sync
  const [cloudStatus, setCloudStatus] = useState<'checking' | 'connected' | 'offline'>('checking');
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string>('');

  // In-app confirmation modal (replaces browser confirm/alert cleanly inside iframes & mobile)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Overview
  const [overviewStats, setOverviewStats] = useState<Record<string, number>>({});
  const [recentActivity, setRecentActivity] = useState<ActivityLog[]>([]);

  // Questions CMS (strictly separated VIQ, DQ & HBQ)
  const formRef = useRef<HTMLFormElement>(null);
  const questionsReqSeqRef = useRef(0);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [qLoading, setQLoading] = useState(false);
  const [qSaving, setQSaving] = useState(false);
  const [qFilterBook, setQFilterBook] = useState(initialSession.qFilterBook);
  const [qFilterCat, setQFilterCat] = useState<'ALL' | QuestionCategory>(initialSession.qFilterCat);
  const [qSearch, setQSearch] = useState('');
  const [selectedQIds, setSelectedQIds] = useState<Set<string>>(new Set());

  // Add / Edit Question Form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formBookId, setFormBookId] = useState(initialSession.formBookId);
  const [formCategory, setFormCategory] = useState<QuestionCategory>(initialSession.formCategory);
  const [formNumber, setFormNumber] = useState(1);
  const [formChapterRef, setFormChapterRef] = useState(() =>
    getDefaultRefForBook(initialSession.formBookId)
  );
  const [formQuestionText, setFormQuestionText] = useState('');
  const [formAnswerText, setFormAnswerText] = useState('');
  const [fontSaving, setFontSaving] = useState(false);

  // Books & Downloads search filters
  const [bookSearch, setBookSearch] = useState('');
  const [bookTestamentFilter, setBookTestamentFilter] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [downloadSearch, setDownloadSearch] = useState('');

  // Question Requests Review Queue
  const [requests, setRequests] = useState<QuestionRequest[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Wrong Q / Wrong Answer User Correction Reports
  const [corrections, setCorrections] = useState<QuestionCorrectionReport[]>([]);
  const [corrFilter, setCorrFilter] = useState<'ALL' | 'Pending' | 'Applied' | 'Dismissed'>('Pending');
  const [corrEditQ, setCorrEditQ] = useState<Record<string, string>>({});
  const [corrEditA, setCorrEditA] = useState<Record<string, string>>({});
  const [corrNotes, setCorrNotes] = useState<Record<string, string>>({});
  const [corrBusyId, setCorrBusyId] = useState<string | null>(null);

  // Illustrations Upload
  const [adminIllustrations, setAdminIllustrations] = useState<BibleIllustration[]>(illustrations);
  const [illTitle, setIllTitle] = useState('');
  const [illCaption, setIllCaption] = useState('');
  const [illTag, setIllTag] = useState('Biblical History');
  const [illPreviewDataUrl, setIllPreviewDataUrl] = useState('');

  // Import/Export
  const [importCategory, setImportCategory] = useState<QuestionCategory>('VIQ');
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  // Logs, Settings, AI Provider Status
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [adForm, setAdForm] = useState<AdSettings>(initialAdSettings);
  const [adStatusSnapshot, setAdStatusSnapshot] = useState<{
    telemetry: AdTelemetrySnapshot;
    total_unlocks: number;
    pending_challenges: number;
    verified_ssv_count: number;
  } | null>(null);
  const [adStatusLoading, setAdStatusLoading] = useState(false);
  const [appForm, setAppForm] = useState<AppSettings>(initialAppSettings);
  const [aiStatusSnapshot, setAiStatusSnapshot] = useState<AiProviderStatusSnapshot | null>(null);
  const [aiVerifyInfo, setAiVerifyInfo] = useState<{
    verifiedModels: string[];
    catalogChecked: boolean;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    setAppForm(initialAppSettings);
  }, [initialAppSettings]);

  useEffect(() => {
    setAdForm(initialAdSettings);
  }, [initialAdSettings]);

  useEffect(() => {
    setAdminIllustrations(illustrations);
  }, [illustrations]);

  const checkCloudStatus = async () => {
    setCloudStatus('checking');
    const ok = await testConnection();
    setCloudStatus(ok ? 'connected' : 'offline');
    return ok;
  };

  useEffect(() => {
    void checkCloudStatus();
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist active Admin upload session (module, book, category) across refreshes / back navigation
  useEffect(() => {
    try {
      const sessionPayload: AdminUploadSession = {
        sessionVersion: 2,
        module,
        formBookId,
        formCategory,
        qFilterBook,
        qFilterCat,
      };
      localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(sessionPayload));
    } catch {
      // Ignore storage errors
    }
  }, [module, formBookId, formCategory, qFilterBook, qFilterCat]);

  const bookMap = useMemo(() => new Map(books.map((b) => [b.book_id, b])), [books]);

  const filteredBooksList = useMemo(() => {
    const q = bookSearch.trim().toLowerCase();
    return books.filter((b) => {
      if (bookTestamentFilter !== 'ALL' && b.testament !== bookTestamentFilter) return false;
      if (!q) return true;
      return (
        b.english_name.toLowerCase().includes(q) ||
        b.nepali_name.toLowerCase().includes(q) ||
        String(b.book_order).includes(q)
      );
    });
  }, [books, bookSearch, bookTestamentFilter]);

  const filteredDownloadBooks = useMemo(() => {
    const q = downloadSearch.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) =>
        b.english_name.toLowerCase().includes(q) ||
        b.nepali_name.toLowerCase().includes(q) ||
        String(b.book_order).includes(q)
    );
  }, [books, downloadSearch]);

  const notify = (msg: string) => {
    setErrorBanner('');
    setStatusBanner(msg);
  };

  const notifyErr = (err: unknown) => {
    setStatusBanner('');
    setErrorBanner(err instanceof Error ? err.message : 'Operation failed.');
  };

  const loadOverview = async () => {
    try {
      const data = await apiRequest<{
        stats: Record<string, number>;
        recent_activity: ActivityLog[];
      }>('/api/admin/overview');
      setOverviewStats(data.stats);
      setRecentActivity(data.recent_activity);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadQuestions = async (overrides?: {
    bookId?: string;
    category?: 'ALL' | QuestionCategory;
    search?: string;
  }) => {
    const reqId = ++questionsReqSeqRef.current;
    setQLoading(true);
    setQuestions([]);
    setSelectedQIds(new Set());
    try {
      const bookVal = overrides?.bookId ?? qFilterBook;
      const catVal = overrides?.category ?? qFilterCat;
      const searchVal = overrides?.search ?? qSearch;

      const params = new URLSearchParams();
      params.set('category', catVal);
      if (bookVal !== 'ALL') params.set('bookId', bookVal);
      if (searchVal.trim()) params.set('search', searchVal.trim());

      const data = await apiRequest<{ questions: QuizQuestion[] }>(
        `/api/admin/questions?${params.toString()}`
      );
      if (reqId !== questionsReqSeqRef.current) return;
      setQuestions(data.questions);
      setSelectedQIds(new Set());
    } catch (err) {
      if (reqId !== questionsReqSeqRef.current) return;
      notifyErr(err);
    } finally {
      if (reqId === questionsReqSeqRef.current) {
        setQLoading(false);
      }
    }
  };

  const computeNextQuestionNumber = async (bookId: string, category: QuestionCategory) => {
    try {
      const params = new URLSearchParams({ bookId, category });
      const data = await apiRequest<{ questions: QuizQuestion[] }>(
        `/api/admin/questions?${params.toString()}`
      );
      const maxNum = data.questions.reduce(
        (max, item) => (item.question_number > max ? item.question_number : max),
        0
      );
      setFormNumber(maxNum + 1);
    } catch {
      // keep current number on error
    }
  };

  useEffect(() => {
    if (!editingId && module === 'questions') {
      void computeNextQuestionNumber(formBookId, formCategory);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formBookId, formCategory, editingId, module]);

  const loadRequests = async () => {
    try {
      const data = await apiRequest<{ requests: QuestionRequest[] }>('/api/admin/requests');
      setRequests(data.requests);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadCorrections = async () => {
    try {
      const remoteList = await fsFetchQuestionCorrections().catch(() => null);
      if (remoteList && remoteList.length > 0) {
        const synced = await apiRequest<{ corrections: QuestionCorrectionReport[] }>(
          '/api/admin/corrections/sync',
          {
            method: 'POST',
            body: JSON.stringify({ corrections: remoteList }),
          }
        );
        setCorrections(synced.corrections);
      } else {
        const data = await apiRequest<{ corrections: QuestionCorrectionReport[] }>(
          '/api/admin/corrections'
        );
        setCorrections(data.corrections);
      }
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadIllustrations = async () => {
    try {
      const data = await apiRequest<{ illustrations: BibleIllustration[] }>(
        '/api/admin/illustrations'
      );
      setAdminIllustrations(data.illustrations);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadLogs = async () => {
    try {
      const act = await apiRequest<{ logs: ActivityLog[] }>('/api/admin/logs/activity');
      setActivityLogs(act.logs);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadAiStatus = async () => {
    setAiLoading(true);
    try {
      const data = await apiRequest<{ status: AiProviderStatusSnapshot }>('/api/admin/ai/status');
      setAiStatusSnapshot(data.status);
    } catch (err) {
      notifyErr(err);
    } finally {
      setAiLoading(false);
    }
  };

  const handleVerifyFreeModels = async () => {
    setAiLoading(true);
    try {
      const data = await apiRequest<{
        verification: { verifiedModels: string[]; catalogChecked: boolean };
        status: AiProviderStatusSnapshot;
      }>('/api/admin/ai/verify-models', { method: 'POST' });
      setAiStatusSnapshot(data.status);
      setAiVerifyInfo(data.verification);
      notify(
        data.verification.catalogChecked
          ? `Verified ${data.verification.verifiedModels.length} zero-cost OpenRouter (:free) models from live catalog.`
          : 'Strict ":free" model policy verified locally (live catalog unreachable).'
      );
    } catch (err) {
      notifyErr(err);
    } finally {
      setAiLoading(false);
    }
  };

  const loadAdStatus = async () => {
    setAdStatusLoading(true);
    try {
      const data = await apiRequest<{
        telemetry: AdTelemetrySnapshot;
        total_unlocks: number;
        pending_challenges: number;
        verified_ssv_count: number;
      }>('/api/admin/ads/status');
      setAdStatusSnapshot(data);
    } catch (err) {
      notifyErr(err);
    } finally {
      setAdStatusLoading(false);
    }
  };

  const handleManualCloudSync = async (mode: 'pull' | 'push' = 'pull') => {
    setCloudSyncing(true);
    try {
      const online = await checkCloudStatus();
      if (!online) {
        notifyErr(
          new Error('Cannot reach Firebase Cloud Firestore right now. Check your internet connection.')
        );
        return;
      }

      if (mode === 'push') {
        const stateSnapshot = await apiRequest<{
          books: BibleBook[];
          questions: QuizQuestion[];
          illustrations: BibleIllustration[];
          requests: QuestionRequest[];
          corrections?: QuestionCorrectionReport[];
          ad_settings: AdSettings;
          app_settings: AppSettings;
        }>('/api/admin/sync/state');
        await pushFullSnapshotToFirestore(stateSnapshot, { replaceExistingQuestions: true });
        setLastCloudSyncAt(new Date().toLocaleTimeString());
        notify(
          `Pushed ${stateSnapshot.questions.length} questions & 66 books to Firebase Cloud DB.`
        );
      } else {
        const fsSnap = await fetchFirestoreSnapshot();
        if (fsSnap.initialized) {
          await apiRequest('/api/sync/firestore-hydrate', {
            method: 'POST',
            body: JSON.stringify({
              books: fsSnap.books,
              questions: fsSnap.questions,
              illustrations: fsSnap.illustrations,
              requests: fsSnap.requests,
              corrections: fsSnap.corrections,
              app_settings: fsSnap.app_settings,
              ad_settings: fsSnap.ad_settings,
            }),
          });
          setLastCloudSyncAt(new Date().toLocaleTimeString());
          notify(
            `Synced from Firebase Cloud DB (${fsSnap.questions.length} questions across ${fsSnap.books.length || 66} books).`
          );
        } else {
          const stateSnapshot = await apiRequest<{
            books: BibleBook[];
            questions: QuizQuestion[];
            illustrations: BibleIllustration[];
            requests: QuestionRequest[];
            corrections?: QuestionCorrectionReport[];
            ad_settings: AdSettings;
            app_settings: AppSettings;
          }>('/api/admin/sync/state');
          await pushFullSnapshotToFirestore(stateSnapshot, { replaceExistingQuestions: false });
          setLastCloudSyncAt(new Date().toLocaleTimeString());
          notify(
            `Initialized Firebase Cloud DB with ${stateSnapshot.questions.length} questions.`
          );
        }
      }

      await loadOverview();
      if (module === 'questions') await loadQuestions();
      if (module === 'requests') await loadRequests();
      if (module === 'corrections') await loadCorrections();
      if (module === 'illustrations') await loadIllustrations();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    } finally {
      setCloudSyncing(false);
    }
  };

  useEffect(() => {
    if (module === 'overview') void loadOverview();
    if (module === 'questions') void loadQuestions();
    if (module === 'requests') void loadRequests();
    if (module === 'corrections') void loadCorrections();
    if (module === 'illustrations') void loadIllustrations();
    if (module === 'ads') void loadAdStatus();
    if (module === 'ai_providers') void loadAiStatus();
    if (module === 'logs') void loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);

  useEffect(() => {
    if (module === 'questions') void loadQuestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qFilterBook, qFilterCat, qSearch]);

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qSaving) return;
    setQSaving(true);
    try {
      let savedQuestion: QuizQuestion;
      let updatedQuestions: QuizQuestion[] = [];
      let updatedBooks: BibleBook[] = [];
      let totalQuestions: number | undefined;
      const wasEditing = Boolean(editingId);

      if (editingId) {
        const res = await apiRequest<{
          question: QuizQuestion;
          updatedQuestions?: QuizQuestion[];
          updatedBooks?: BibleBook[];
          total_questions?: number;
        }>(`/api/admin/questions/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({
            book_id: formBookId,
            category: formCategory,
            chapter_ref: formChapterRef,
            question_text: formQuestionText,
            answer_text: formAnswerText,
            publication_status: 'Published',
          }),
        });
        savedQuestion = res.question;
        updatedQuestions = res.updatedQuestions || [];
        updatedBooks = res.updatedBooks || [];
        totalQuestions = res.total_questions;
      } else {
        const res = await apiRequest<{
          question: QuizQuestion;
          updatedQuestions?: QuizQuestion[];
          updatedBooks?: BibleBook[];
          total_questions?: number;
        }>('/api/admin/questions', {
          method: 'POST',
          body: JSON.stringify({
            book_id: formBookId,
            category: formCategory,
            chapter_ref: formChapterRef,
            question_text: formQuestionText,
            answer_text: formAnswerText,
            publication_status: 'Published',
          }),
        });
        savedQuestion = res.question;
        updatedQuestions = res.updatedQuestions || [];
        updatedBooks = res.updatedBooks || [];
        totalQuestions = res.total_questions;
      }

      // Persist immediately to Firebase Cloud Firestore (including any auto-renumbered sibling questions)
      if (updatedQuestions.length > 0) {
        await fsBulkUpdateQuestions(updatedQuestions, updatedBooks);
      } else {
        await fsSaveQuestion(savedQuestion, updatedBooks, totalQuestions);
      }
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());

      // Ensure the saved/edited question is visible in the active filter list
      const nextCat =
        qFilterCat !== 'ALL' && qFilterCat !== savedQuestion.category
          ? savedQuestion.category
          : qFilterCat;
      const nextBook =
        qFilterBook !== 'ALL' && qFilterBook !== savedQuestion.book_id
          ? savedQuestion.book_id
          : qFilterBook;

      setQFilterCat(nextCat);
      setQFilterBook(nextBook);

      setEditingId(null);
      setFormQuestionText('');
      setFormAnswerText('');
      if (wasEditing) {
        setFormChapterRef(getDefaultRefForBook(savedQuestion.book_id));
      }
      await Promise.all([
        loadQuestions({
          bookId: nextBook,
          category: nextCat,
          search: qSearch,
        }),
        loadOverview(),
      ]);
      if (!wasEditing) {
        await computeNextQuestionNumber(savedQuestion.book_id, savedQuestion.category);
      }
      onDataChanged();

      notify(
        wasEditing
          ? `Question #${savedQuestion.question_number} updated & auto-ordered in Cloud DB.`
          : `New ${savedQuestion.category} question #${savedQuestion.question_number} saved & auto-ordered in Cloud DB.`
      );
    } catch (err) {
      notifyErr(err);
    } finally {
      setQSaving(false);
    }
  };

  const handleEditQuestion = (q: QuizQuestion) => {
    setEditingId(q.question_id);
    setFormBookId(q.book_id);
    setFormCategory(q.category);
    setFormNumber(q.question_number);
    setFormChapterRef(q.chapter_ref || getDefaultRefForBook(q.book_id));
    setFormQuestionText(q.question_text);
    setFormAnswerText(q.answer_text);
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const executeDeleteQuestion = async (q: QuizQuestion) => {
    const res = await apiRequest<{
      ok: boolean;
      deleted_ids: string[];
      updatedQuestions?: QuizQuestion[];
      updatedBooks?: BibleBook[];
      total_questions?: number;
    }>(`/api/admin/questions/${q.question_id}`, { method: 'DELETE' });

    await fsDeleteQuestions(
      res.deleted_ids || [q.question_id],
      res.updatedBooks || [],
      res.total_questions
    );
    if (res.updatedQuestions && res.updatedQuestions.length > 0) {
      await fsBulkUpdateQuestions(res.updatedQuestions, []);
    }
    setCloudStatus('connected');
    setLastCloudSyncAt(new Date().toLocaleTimeString());
    if (editingId === q.question_id) {
      setEditingId(null);
      setFormQuestionText('');
      setFormAnswerText('');
      setFormChapterRef(getDefaultRefForBook(formBookId));
    }
    await Promise.all([loadQuestions(), loadOverview()]);
    onDataChanged();
    notify(`Question #${q.question_number} deleted & remaining questions reordered in Cloud DB.`);
  };

  const requestDeleteQuestion = (q: QuizQuestion) => {
    setConfirmDialog({
      title: 'Delete Question',
      message: `Delete ${q.category} #${q.question_number} ("${q.question_text.slice(0, 80)}${
        q.question_text.length > 80 ? '...' : ''
      }") permanently from the database?`,
      confirmLabel: 'Delete Question',
      danger: true,
      onConfirm: () => executeDeleteQuestion(q),
    });
  };

  const executeBulkAction = async (action: 'delete' | 'Publish' | 'Draft') => {
    const ids = Array.from(selectedQIds);
    if (ids.length === 0) return;

    if (action === 'delete') {
      const res = await apiRequest<{
        ok: boolean;
        deleted_count: number;
        deleted_ids: string[];
        updatedQuestions?: QuizQuestion[];
        updatedBooks?: BibleBook[];
        total_questions?: number;
      }>('/api/admin/questions/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ question_ids: ids }),
      });
      await fsDeleteQuestions(
        res.deleted_ids || ids,
        res.updatedBooks || [],
        res.total_questions
      );
      if (res.updatedQuestions && res.updatedQuestions.length > 0) {
        await fsBulkUpdateQuestions(res.updatedQuestions, []);
      }
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      await Promise.all([loadQuestions(), loadOverview()]);
      onDataChanged();
      notify(`Deleted ${res.deleted_count} selected questions & reordered Cloud DB.`);
    } else {
      const res = await apiRequest<{
        ok: boolean;
        updated_count: number;
        updatedQuestions?: QuizQuestion[];
        updatedBooks?: BibleBook[];
      }>('/api/admin/questions/bulk-status', {
        method: 'POST',
        body: JSON.stringify({
          question_ids: ids,
          status: action === 'Publish' ? 'Published' : 'Draft',
        }),
      });
      if (res.updatedQuestions && res.updatedQuestions.length > 0) {
        await fsBulkUpdateQuestions(res.updatedQuestions, res.updatedBooks || []);
        setCloudStatus('connected');
        setLastCloudSyncAt(new Date().toLocaleTimeString());
      }
      await Promise.all([loadQuestions(), loadOverview()]);
      onDataChanged();
      notify(`Updated ${res.updated_count} questions to ${action} & synced to Cloud DB.`);
    }
  };

  const handleBulkAction = (action: 'delete' | 'Publish' | 'Draft') => {
    const ids = Array.from(selectedQIds);
    if (ids.length === 0) return;
    if (action === 'delete') {
      setConfirmDialog({
        title: `Delete ${ids.length} Selected Questions`,
        message: `Are you sure you want to permanently delete ${ids.length} selected questions from both the local server and Firebase Cloud Database?`,
        confirmLabel: `Delete ${ids.length} Questions`,
        danger: true,
        onConfirm: () => executeBulkAction('delete'),
      });
      return;
    }
    void executeBulkAction(action).catch(notifyErr);
  };

  const requestDeleteFilteredQuestions = () => {
    if (qFilterBook === 'ALL' || questions.length === 0) return;

    const targetIds = questions.map((q) => q.question_id);
    const bookLabel =
      qFilterBook === 'whole_bible'
        ? 'Whole Bible (HBQ)'
        : bookMap.get(qFilterBook)?.english_name || qFilterBook;

    setConfirmDialog({
      title: 'Delete Filtered Book Questions',
      message: `This will permanently delete ${targetIds.length} shown questions (${bookLabel}, Category: ${qFilterCat}) from Firebase Cloud DB and the app.`,
      confirmLabel: `Delete ${targetIds.length} Questions`,
      danger: true,
      onConfirm: async () => {
        const res = await apiRequest<{
          ok: boolean;
          deleted_count: number;
          deleted_ids: string[];
          updatedQuestions?: QuizQuestion[];
          updatedBooks?: BibleBook[];
          total_questions?: number;
        }>('/api/admin/questions/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ question_ids: targetIds }),
        });
        await fsDeleteQuestions(
          res.deleted_ids || targetIds,
          res.updatedBooks || [],
          res.total_questions
        );
        if (res.updatedQuestions && res.updatedQuestions.length > 0) {
          await fsBulkUpdateQuestions(res.updatedQuestions, []);
        }
        setCloudStatus('connected');
        setLastCloudSyncAt(new Date().toLocaleTimeString());
        setEditingId(null);
        await Promise.all([loadQuestions(), loadOverview()]);
        await computeNextQuestionNumber(formBookId, formCategory);
        onDataChanged();
        notify(
          `Deleted ${res.deleted_count} questions from ${bookLabel} and synced to Firebase Cloud DB.`
        );
      },
    });
  };

  const allVisibleSelected =
    questions.length > 0 && questions.every((q) => selectedQIds.has(q.question_id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedQIds(new Set());
    } else {
      setSelectedQIds(new Set(questions.map((q) => q.question_id)));
    }
  };

  const handleReviewRequest = async (reqItem: QuestionRequest, action: 'approve' | 'reject') => {
    try {
      const res = await apiRequest<{
        request: QuestionRequest;
        publishedQuestion?: QuizQuestion;
        updatedQuestions?: QuizQuestion[];
        updatedBooks?: BibleBook[];
      }>(`/api/admin/requests/${reqItem.request_id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          admin_note: reviewNotes[reqItem.request_id] || '',
        }),
      });
      await fsSaveQuestionRequest(res.request);
      if (action === 'approve') {
        if (res.updatedQuestions && res.updatedQuestions.length > 0) {
          await fsBulkUpdateQuestions(res.updatedQuestions, res.updatedBooks || []);
        } else if (res.publishedQuestion) {
          await fsSaveQuestion(res.publishedQuestion, res.updatedBooks || []);
        }
      }
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());

      notify(
        action === 'approve'
          ? `Approved & published into ${reqItem.category} (${reqItem.book_id}) & synced to Cloud DB.`
          : 'Question request rejected & synced to Cloud DB.'
      );
      await Promise.all([loadRequests(), loadOverview()]);
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleResolveCorrection = async (
    report: QuestionCorrectionReport,
    action: 'apply' | 'dismiss'
  ) => {
    if (corrBusyId) return;
    setCorrBusyId(report.report_id);
    try {
      const nextQuestion =
        corrEditQ[report.report_id] ??
        report.suggested_question ??
        report.original_question;
      const nextAnswer =
        corrEditA[report.report_id] ??
        report.suggested_answer ??
        report.original_answer;
      const res = await apiRequest<{
        report: QuestionCorrectionReport;
        updatedQuestion?: QuizQuestion;
        updatedBooks?: BibleBook[];
      }>(`/api/admin/corrections/${report.report_id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          question_text: nextQuestion,
          answer_text: nextAnswer,
          admin_note: corrNotes[report.report_id] || '',
        }),
      });
      await fsSaveQuestionCorrection(res.report);
      if (action === 'apply' && res.updatedQuestion) {
        await fsSaveQuestion(res.updatedQuestion, res.updatedBooks || []);
      }
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify(
        action === 'apply'
          ? `Applied fix to ${report.category} #${report.question_number} (${report.book_id}) & synced to Cloud DB.`
          : 'Correction report dismissed & synced to Cloud DB.'
      );
      await Promise.all([loadCorrections(), loadOverview()]);
      if (action === 'apply') onDataChanged();
    } catch (err) {
      notifyErr(err);
    } finally {
      setCorrBusyId(null);
    }
  };

  const handleDeleteCorrection = async (reportId: string) => {
    if (corrBusyId) return;
    setCorrBusyId(reportId);
    try {
      await apiRequest<{ ok: boolean }>(`/api/admin/corrections/${reportId}`, {
        method: 'DELETE',
      });
      await fsDeleteQuestionCorrection(reportId);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify('Deleted correction report.');
      await Promise.all([loadCorrections(), loadOverview()]);
    } catch (err) {
      notifyErr(err);
    } finally {
      setCorrBusyId(null);
    }
  };

  const handleIllustrationFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setIllPreviewDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleUploadIllustration = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ illustration: BibleIllustration }>(
        '/api/admin/illustrations/upload',
        {
          method: 'POST',
          body: JSON.stringify({
            title: illTitle,
            nepali_caption: illCaption,
            category_tag: illTag,
            imageDataUrl: illPreviewDataUrl,
          }),
        }
      );
      await fsSaveIllustration(res.illustration);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      setIllTitle('');
      setIllCaption('');
      setIllPreviewDataUrl('');
      notify('Bible illustration uploaded & saved to Cloud DB.');
      await loadIllustrations();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const requestDeleteIllustration = (ill: BibleIllustration) => {
    setConfirmDialog({
      title: 'Delete Illustration',
      message: `Remove custom illustration "${ill.title}"? Books using it will revert to the default Creation artwork.`,
      confirmLabel: 'Delete Illustration',
      danger: true,
      onConfirm: async () => {
        await apiRequest(`/api/admin/illustrations/${ill.illustration_id}`, {
          method: 'DELETE',
        });
        await fsDeleteIllustration(ill.illustration_id);
        setCloudStatus('connected');
        setLastCloudSyncAt(new Date().toLocaleTimeString());
        notify('Custom illustration deleted & synced.');
        await loadIllustrations();
        onDataChanged();
      },
    });
  };

  const handleBookUpdate = async (
    bookId: string,
    patch: { is_free?: boolean; illustration_id?: string; bumpVersion?: boolean }
  ) => {
    try {
      const res = await apiRequest<{ book: BibleBook }>(`/api/admin/books/${bookId}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      await fsSaveBook(res.book);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify(`Book "${res.book.english_name}" updated & synced to Cloud DB.`);
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const resultStr = String(reader.result || '');
        const base64 = resultStr.split(',')[1] || '';
        const res = await apiRequest<{
          report: ImportReport;
          importedQuestions?: QuizQuestion[];
          updatedBooks?: BibleBook[];
        }>('/api/admin/import', {
          method: 'POST',
          body: JSON.stringify({
            fileBase64: base64,
            fileName: file.name,
            defaultCategory: importCategory,
          }),
        });
        if (res.importedQuestions && res.importedQuestions.length > 0) {
          await fsBulkUpdateQuestions(res.importedQuestions, res.updatedBooks || []);
          setCloudStatus('connected');
          setLastCloudSyncAt(new Date().toLocaleTimeString());
        }
        setImportReport(res.report);
        notify(`Import finished: ${res.report.imported_count} added & synced to Cloud DB.`);
        await loadOverview();
        onDataChanged();
      } catch (err) {
        notifyErr(err);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRestoreSnapshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snapshot = JSON.parse(text);
      const res = await apiRequest<{ restored_questions: number }>('/api/admin/restore', {
        method: 'POST',
        body: JSON.stringify({ snapshot }),
      });
      const fullState = await apiRequest<{
        books: BibleBook[];
        questions: QuizQuestion[];
        illustrations: BibleIllustration[];
        requests: QuestionRequest[];
        ad_settings: AdSettings;
        app_settings: AppSettings;
      }>('/api/admin/sync/state');
      await pushFullSnapshotToFirestore(fullState, { replaceExistingQuestions: true });
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify(
        `Restored backup (${res.restored_questions} questions) & synced to Firebase Cloud DB.`
      );
      await loadOverview();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveAds = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ adSettings: AdSettings }>('/api/admin/settings/ads', {
        method: 'PUT',
        body: JSON.stringify(adForm),
      });
      await fsSaveAdSettings(res.adSettings);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify('Advertisement settings saved & synced to Cloud DB.');
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleApplyGlobalFontSize = async (targetSize?: number) => {
    if (fontSaving) return;
    const clamped = Math.min(
      35,
      Math.max(14, Math.round(Number(targetSize ?? appForm.global_font_size ?? 18)))
    );
    const nextForm: AppSettings = { ...appForm, global_font_size: clamped };
    setAppForm(nextForm);
    setFontSaving(true);
    try {
      const res = await apiRequest<{ appSettings: AppSettings }>('/api/admin/settings/app', {
        method: 'PUT',
        body: JSON.stringify({ global_font_size: clamped }),
      });
      await fsSaveAppSettings(res.appSettings);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify(`Global app font size set to ${clamped}px for all users.`);
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    } finally {
      setFontSaving(false);
    }
  };

  const handleSaveAppSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const clampedFont = Math.min(
        35,
        Math.max(14, Math.round(Number(appForm.global_font_size ?? 18)))
      );
      const res = await apiRequest<{ appSettings: AppSettings }>('/api/admin/settings/app', {
        method: 'PUT',
        body: JSON.stringify({ ...appForm, global_font_size: clampedFont }),
      });
      await fsSaveAppSettings(res.appSettings);
      setCloudStatus('connected');
      setLastCloudSyncAt(new Date().toLocaleTimeString());
      notify('Application settings & font size synced to Cloud DB for all users.');
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const navItems: Array<{ id: AdminModule; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: <Activity className="w-4 h-4" /> },
    { id: 'questions', label: 'VIQ, DQ & HBQ Questions', shortLabel: 'Questions', icon: <Layers className="w-4 h-4" /> },
    { id: 'requests', label: 'Question Requests', shortLabel: 'Requests', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'corrections', label: 'Wrong Q / Ans Reports', shortLabel: 'Reports', icon: <Flag className="w-4 h-4" /> },
    { id: 'books', label: 'Manage 66 Books', shortLabel: '66 Books', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'illustrations', label: 'Illustrations', shortLabel: 'Artwork', icon: <ImageIcon className="w-4 h-4" /> },
    { id: 'import_export', label: 'Import & Export', shortLabel: 'Import/Export', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'backup', label: 'Backup & Restore', shortLabel: 'Backup', icon: <Database className="w-4 h-4" /> },
    { id: 'ads', label: 'Ad Settings', shortLabel: 'AdMob', icon: <Lock className="w-4 h-4" /> },
    { id: 'downloads', label: 'Downloads & Sync', shortLabel: 'Versions', icon: <Download className="w-4 h-4" /> },
    { id: 'ai_providers', label: 'AI Providers & Budget', shortLabel: 'AI Status', icon: <Cpu className="w-4 h-4" /> },
    { id: 'logs', label: 'Activity Logs', shortLabel: 'Logs', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'settings', label: 'App Settings', shortLabel: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-4">
      {/* Live Firebase Cloud Database Status & Sync Header (PC & Mobile) */}
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              cloudStatus === 'connected'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : cloudStatus === 'offline'
                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            {cloudStatus === 'offline' ? (
              <CloudOff className="w-5 h-5" />
            ) : (
              <Cloud className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-stone-900 dark:text-slate-100 truncate">
                Admin Dashboard · Firebase Cloud DB
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                  cloudStatus === 'connected'
                    ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : cloudStatus === 'offline'
                    ? 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                    : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                {cloudStatus === 'connected'
                  ? 'Connected'
                  : cloudStatus === 'offline'
                  ? 'Offline / Unreachable'
                  : 'Checking...'}
              </span>
            </div>
            <div className="text-xs text-stone-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
              Project: <span className="font-mono-tabular">{firebaseProjectInfo.projectId}</span> ·{' '}
              Questions in DB: <strong>{overviewStats.total_questions ?? questions.length}</strong>
              {lastCloudSyncAt ? ` · Last synced ${lastCloudSyncAt}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={cloudSyncing}
            onClick={() => void handleManualCloudSync('pull')}
            className="min-h-[40px] flex-1 sm:flex-none px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
            <span>Sync Cloud DB</span>
          </button>
          <button
            type="button"
            disabled={cloudSyncing}
            onClick={() => void handleManualCloudSync('push')}
            className="min-h-[40px] flex-1 sm:flex-none px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Push Local → Cloud</span>
          </button>
        </div>
      </div>

      {/* Quick Global App Font Size Bar (14px - 35px, Applies to All Users) */}
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
            <Type className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-stone-900 dark:text-slate-100">
              Global App Font Size (14px – 35px)
            </div>
            <div className="text-[11px] text-stone-500 dark:text-slate-400">
              Changing this updates the app text size for all users.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setAppForm((p) => ({
                ...p,
                global_font_size: Math.max(14, (p.global_font_size ?? 18) - 1),
              }))
            }
            className="min-h-[36px] min-w-[36px] rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-slate-800"
            aria-label="Decrease global font size"
          >
            A-
          </button>
          <input
            type="range"
            min={14}
            max={35}
            step={1}
            value={appForm.global_font_size ?? 18}
            onChange={(e) =>
              setAppForm((p) => ({ ...p, global_font_size: Number(e.target.value) }))
            }
            className="w-28 sm:w-40 accent-amber-700"
            aria-label="Global app font size slider"
          />
          <button
            type="button"
            onClick={() =>
              setAppForm((p) => ({
                ...p,
                global_font_size: Math.min(35, (p.global_font_size ?? 18) + 1),
              }))
            }
            className="min-h-[36px] min-w-[36px] rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-slate-800"
            aria-label="Increase global font size"
          >
            A+
          </button>
          <span className="text-xs font-mono-tabular font-bold text-stone-800 dark:text-slate-200 w-10 text-center">
            {appForm.global_font_size ?? 18}px
          </span>
          <button
            type="button"
            disabled={fontSaving}
            onClick={() => void handleApplyGlobalFontSize()}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold disabled:opacity-60"
          >
            {fontSaving ? 'Applying...' : 'Apply to All'}
          </button>
        </div>
      </div>

      {/* Mobile Compact Horizontal Module Strip (below lg) */}
      <nav
        aria-label="Admin Modules"
        className="lg:hidden bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-2 overflow-x-auto"
      >
        <div className="flex items-center gap-1.5 min-w-max">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setModule(item.id)}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-colors ${
                module === item.id
                  ? 'bg-amber-700 text-white shadow-xs'
                  : 'text-stone-700 dark:text-slate-300 bg-stone-50 dark:bg-slate-800/70 hover:bg-stone-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="shrink-0">{item.icon}</span>
              <span>{item.shortLabel}</span>
            </button>
          ))}
        </div>
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Sidebar (lg and above) */}
        <aside className="hidden lg:block lg:col-span-3 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3 space-y-2 sticky top-20">
          <div className="px-3 py-1.5 text-xs font-semibold text-stone-500 dark:text-slate-400">
            Admin CMS Modules
          </div>
          <div className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setModule(item.id)}
                className={`w-full min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 text-left transition-colors ${
                  module === item.id
                    ? 'bg-amber-700 text-white'
                    : 'text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* Main Content */}
        <div className="lg:col-span-9 space-y-5 min-w-0">
          {statusBanner && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
              <span>{statusBanner}</span>
              <button
                type="button"
                onClick={() => setStatusBanner('')}
                className="p-1 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {errorBanner && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-center justify-between gap-3">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner('')}
                className="p-1 rounded-md hover:bg-red-100 dark:hover:bg-red-900/50"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {module === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                  CMS Overview
                </h1>
                <button
                  type="button"
                  onClick={() => setModule('questions')}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Manage / Add Questions</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: 'Bible Books', val: overviewStats.total_books ?? 66 },
                  { label: 'VIQ Questions', val: overviewStats.viq_total ?? 0 },
                  { label: 'DQ Questions', val: overviewStats.dq_total ?? 0 },
                  { label: 'HBQ Questions', val: overviewStats.hbq_total ?? 0 },
                  { label: 'Published', val: overviewStats.published_questions ?? 0 },
                  { label: 'Drafts', val: overviewStats.draft_questions ?? 0 },
                  { label: 'Pending Requests', val: overviewStats.pending_requests ?? 0 },
                  { label: 'Wrong Q / Ans Reports', val: overviewStats.pending_corrections ?? 0 },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800"
                  >
                    <div className="text-xs text-stone-500 dark:text-slate-400">{stat.label}</div>
                    <div className="mt-1 text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums">
                      {stat.val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h2 className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                  Recent Administrative Activities
                </h2>
                {recentActivity.length === 0 ? (
                  <p className="text-xs text-stone-500">No recorded admin activities yet.</p>
                ) : (
                  <div className="divide-y divide-stone-100 dark:divide-slate-800">
                    {recentActivity.map((act) => (
                      <div
                        key={act.activity_id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-stone-900 dark:text-slate-100">
                            {act.action}
                          </span>{' '}
                          <span className="text-stone-600 dark:text-slate-300">— {act.details}</span>
                        </div>
                        <span className="text-stone-400 font-mono-tabular shrink-0">
                          {new Date(act.timestamp).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. VIQ, DQ & HBQ QUESTION MANAGEMENT */}
          {module === 'questions' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                    Question Management (VIQ, DQ &amp; HBQ)
                  </h1>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Add, edit, or delete questions cleanly across all 66 Bible books &amp; Whole Bible. Every change syncs directly to Firebase Cloud DB.
                  </p>
                </div>
                <div className="inline-flex flex-wrap p-1 rounded-lg bg-stone-200/70 dark:bg-slate-800 gap-1">
                  {(['ALL', 'VIQ', 'DQ', 'HBQ'] as Array<'ALL' | QuestionCategory>).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setQFilterCat(cat);
                        if (cat !== 'ALL' && !editingId) {
                          setFormCategory(cat);
                          if (cat !== 'HBQ' && formBookId === 'whole_bible') {
                            setFormBookId('genesis');
                            setFormChapterRef(getDefaultRefForBook('genesis'));
                            if (qFilterBook === 'whole_bible') {
                              setQFilterBook('genesis');
                            }
                          }
                        }
                      }}
                      className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold ${
                        qFilterCat === cat
                          ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                          : 'text-stone-600 dark:text-slate-400'
                      }`}
                    >
                      {cat === 'VIQ'
                        ? 'VIQ · Very Important'
                        : cat === 'DQ'
                        ? 'DQ · Detailed'
                        : cat === 'HBQ'
                        ? 'HBQ · Whole Bible'
                        : 'All Categories'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Add / Edit Form */}
              <form
                ref={formRef}
                onSubmit={handleSaveQuestion}
                className={`bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 space-y-4 border transition-all ${
                  editingId
                    ? 'border-amber-500 ring-2 ring-amber-500/30'
                    : 'border-stone-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
                    {editingId ? (
                      <>
                        <Edit3 className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                        <span>Editing {formCategory} Question #{formNumber}</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                        <span>Add New {formCategory} Question</span>
                      </>
                    )}
                  </h2>
                  {editingId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null);
                        setFormQuestionText('');
                        setFormAnswerText('');
                        setFormChapterRef(getDefaultRefForBook(formBookId));
                      }}
                      className="min-h-[36px] px-3 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                      Bible Book
                    </span>
                    <select
                      value={formBookId}
                      onChange={(e) => {
                        const nextBookId = e.target.value;
                        setFormBookId(nextBookId);
                        if (!editingId) {
                          setFormChapterRef(getDefaultRefForBook(nextBookId));
                          setQFilterBook(nextBookId);
                        }
                      }}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                    >
                      {formCategory === 'HBQ' && (
                        <option value="whole_bible">
                          0. सम्पूर्ण बाइबल (Whole Bible — HBQ General)
                        </option>
                      )}
                      {books.map((b) => (
                        <option key={b.book_id} value={b.book_id}>
                          {b.book_order}. {b.nepali_name} ({b.english_name})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                      Section Category
                    </span>
                    <select
                      value={formCategory}
                      onChange={(e) => {
                        const nextCat = e.target.value as QuestionCategory;
                        setFormCategory(nextCat);
                        if (nextCat !== 'HBQ' && formBookId === 'whole_bible') {
                          setFormBookId('genesis');
                          if (!editingId) {
                            setFormChapterRef(getDefaultRefForBook('genesis'));
                            if (qFilterBook === 'whole_bible') {
                              setQFilterBook('genesis');
                            }
                          }
                        }
                      }}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                    >
                      <option value="VIQ">VIQ (Very Important)</option>
                      <option value="DQ">DQ (Detailed Question)</option>
                      <option value="HBQ">HBQ (Whole Bible Question)</option>
                    </select>
                  </label>
                </div>

                {(() => {
                  const selectedBookObj = bookMap.get(formBookId);
                  const refMeta = getScriptureRefMeta(
                    formBookId,
                    formChapterRef,
                    selectedBookObj?.nepali_name,
                    selectedBookObj?.english_name
                  );
                  const handleStepRef = (dir: -1 | 1) => {
                    if (!selectedBookObj) return;
                    setFormChapterRef(
                      stepScriptureReference(
                        formBookId,
                        selectedBookObj.nepali_name,
                        selectedBookObj.english_name,
                        formChapterRef,
                        dir
                      )
                    );
                  };
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleStepRef(-1)}
                          disabled={!refMeta.supported || refMeta.atStart}
                          title="Decrease Scripture Reference (◀)"
                          aria-label="Decrease Scripture Reference"
                          className="min-h-[42px] min-w-[44px] px-2.5 rounded-lg bg-stone-100 dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-stone-200 dark:border-slate-700 text-stone-800 dark:text-slate-100 flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <input
                          type="text"
                          value={formChapterRef}
                          onChange={(e) => setFormChapterRef(e.target.value)}
                          placeholder={
                            formCategory === 'HBQ'
                              ? 'Optional Scripture Reference for HBQ (e.g., उत्पत्ति ३:१५)'
                              : 'Scripture Reference (e.g., उत्पत्ति १:१ or परिचय)'
                          }
                          className="flex-1 min-w-0 min-h-[42px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
                        />
                        <button
                          type="button"
                          onClick={() => handleStepRef(1)}
                          disabled={!refMeta.supported || refMeta.atEnd}
                          title="Increase Scripture Reference (▶)"
                          aria-label="Increase Scripture Reference"
                          className="min-h-[42px] min-w-[44px] px-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white border border-amber-700 flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400 font-nepali">
                        <span>
                          Question # auto-arranges by Reference (परिचय first, then १:१, १:२, १:३...).
                        </span>
                        {refMeta.supported && selectedBookObj && (
                          <span className="font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                            {selectedBookObj.nepali_name}: अध्याय १–{toNepaliDigits(refMeta.totalChapters)}
                            {refMeta.currentChapter && refMeta.versesInCurrentChapter
                              ? ` · अध्याय ${toNepaliDigits(refMeta.currentChapter)} (पद १–${toNepaliDigits(refMeta.versesInCurrentChapter)})`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <textarea
                  required
                  rows={2}
                  value={formQuestionText}
                  onChange={(e) => setFormQuestionText(e.target.value)}
                  placeholder="Nepali Question..."
                  className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 font-nepali"
                  style={{ fontSize: `${appForm.global_font_size ?? 18}px` }}
                />
                <textarea
                  required
                  rows={3}
                  value={formAnswerText}
                  onChange={(e) => setFormAnswerText(e.target.value)}
                  placeholder="Nepali Answer..."
                  className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 font-nepali"
                  style={{ fontSize: `${appForm.global_font_size ?? 18}px` }}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={qSaving}
                    className="min-h-[44px] w-full sm:w-auto px-5 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    <span>
                      {qSaving
                        ? 'Saving to Cloud DB...'
                        : editingId
                        ? 'Save Changes & Sync'
                        : `Create ${formCategory} Question`}
                    </span>
                  </button>
                </div>
              </form>

              {/* Filter, Search, Select All, & Delete Controls Bar */}
              <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <select
                    value={qFilterBook}
                    onChange={(e) => {
                      const nextFilterBook = e.target.value;
                      setQFilterBook(nextFilterBook);
                      if (nextFilterBook !== 'ALL' && !editingId) {
                        if (nextFilterBook === 'whole_bible') {
                          setFormCategory('HBQ');
                          setFormBookId('whole_bible');
                          setFormChapterRef('');
                        } else {
                          setFormBookId(nextFilterBook);
                          setFormChapterRef(getDefaultRefForBook(nextFilterBook));
                        }
                      }
                    }}
                    className="sm:col-span-5 min-h-[40px] px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                    aria-label="Filter questions by Bible book"
                  >
                    <option value="ALL">All 66 Books + Whole Bible</option>
                    <option value="whole_bible">0. Whole Bible (HBQ)</option>
                    {books.map((b) => (
                      <option key={b.book_id} value={b.book_id}>
                        {b.book_order}. {b.nepali_name} ({b.english_name})
                      </option>
                    ))}
                  </select>
                  <div className="sm:col-span-7 flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={qSearch}
                        onChange={(e) => setQSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void loadQuestions();
                          }
                        }}
                        placeholder="Search Q# (e.g. 5, ५), Nepali text, or verse..."
                        className="w-full min-h-[40px] pl-8 pr-8 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
                      />
                      {qSearch && (
                        <button
                          type="button"
                          onClick={() => setQSearch('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700 dark:hover:text-slate-200"
                          aria-label="Clear search"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadQuestions()}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Search</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      disabled={questions.length === 0}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {allVisibleSelected
                          ? `Deselect All (${questions.length})`
                          : `Select All (${questions.length})`}
                      </span>
                    </button>

                    {selectedQIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => handleBulkAction('delete')}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Selected ({selectedQIds.size})</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-stone-500 dark:text-slate-400">
                      {qFilterBook === 'ALL'
                        ? 'Showing: All Books'
                        : qFilterBook === 'whole_bible'
                        ? 'Showing: Whole Bible (HBQ)'
                        : `Showing: ${bookMap.get(qFilterBook)?.nepali_name || qFilterBook} (${
                            bookMap.get(qFilterBook)?.english_name || qFilterBook
                          })`}{' '}
                      · {questions.length} questions
                    </span>
                    {qFilterBook !== 'ALL' && questions.length > 0 && (
                      <button
                        type="button"
                        onClick={requestDeleteFilteredQuestions}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Filtered ({questions.length})</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Question List */}
              {qLoading ? (
                <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center text-xs text-stone-500">
                  Loading questions...
                </div>
              ) : questions.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-center space-y-2">
                  <div className="text-sm font-semibold text-stone-800 dark:text-slate-200">
                    No questions found in this filter
                  </div>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Use the form above to add new VIQ, DQ, or HBQ questions, or adjust the Book / Category filters.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {questions.map((q) => {
                    const book = bookMap.get(q.book_id);
                    const checked = selectedQIds.has(q.question_id);
                    return (
                      <div
                        key={q.question_id}
                        className={`p-4 rounded-xl bg-white dark:bg-slate-900 border transition-colors flex flex-col sm:flex-row sm:items-start gap-3 ${
                          editingId === q.question_id
                            ? 'border-amber-500 bg-amber-50/30 dark:bg-amber-950/10'
                            : 'border-stone-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedQIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(q.question_id)) next.delete(q.question_id);
                                else next.add(q.question_id);
                                return next;
                              });
                            }}
                            className="mt-1 w-4 h-4 shrink-0 accent-amber-700"
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span className="font-semibold text-stone-700 dark:text-slate-200">
                                {q.book_id === 'whole_bible'
                                  ? 'Whole Bible (HBQ)'
                                  : book
                                  ? `${book.nepali_name} (${book.english_name})`
                                  : q.book_id}
                              </span>
                              <span>·</span>
                              <span className="font-semibold">
                                {q.category} #{q.question_number}
                              </span>
                              {q.chapter_ref && <span>· {q.chapter_ref}</span>}
                            </div>
                            <p
                              className="font-nepali font-semibold text-stone-900 dark:text-slate-100 break-words"
                              style={{ fontSize: `${appForm.global_font_size ?? 18}px` }}
                            >
                              {q.question_text}
                            </p>
                            <p
                              className="font-nepali text-stone-600 dark:text-slate-300 break-words"
                              style={{ fontSize: `${Math.max(14, (appForm.global_font_size ?? 18) - 2)}px` }}
                            >
                              {q.answer_text}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-stone-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => handleEditQuestion(q)}
                            className="min-h-[40px] flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteQuestion(q)}
                            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center justify-center gap-1 text-xs font-semibold"
                            aria-label="Delete question"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span className="sm:hidden">Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 3. QUESTION REQUESTS REVIEW QUEUE */}
          {module === 'requests' && (
            <div className="space-y-4">
              <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                Submitted Question Requests
              </h1>
              {requests.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500">
                  No user question requests submitted yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {requests.map((req) => {
                    const book = bookMap.get(req.book_id);
                    return (
                      <div
                        key={req.request_id}
                        className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
                          <span>
                            From {req.user_name} ({req.user_email}) ·{' '}
                            {req.book_id === 'whole_bible'
                              ? 'Whole Bible (सम्पूर्ण बाइबल)'
                              : book?.english_name || req.book_id}{' '}
                            · <strong className="text-stone-900 dark:text-slate-100">{req.category}</strong>
                            {req.chapter_ref
                              ? ` · Ref: ${req.chapter_ref}`
                              : req.category === 'HBQ'
                              ? ' · No Scripture Ref (Optional for HBQ)'
                              : ''}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-semibold ${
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
                        <p
                          className="font-nepali font-semibold text-stone-900 dark:text-slate-100"
                          style={{ fontSize: `${appForm.global_font_size ?? 18}px` }}
                        >
                          {req.question_text}
                        </p>
                        <p
                          className="font-nepali text-stone-600 dark:text-slate-300"
                          style={{ fontSize: `${Math.max(14, (appForm.global_font_size ?? 18) - 2)}px` }}
                        >
                          {req.answer_text}
                        </p>
                        {req.status === 'Pending' && (
                          <div className="pt-2 border-t border-stone-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              type="text"
                              value={reviewNotes[req.request_id] || ''}
                              onChange={(e) =>
                                setReviewNotes((prev) => ({
                                  ...prev,
                                  [req.request_id]: e.target.value,
                                }))
                              }
                              placeholder="Optional reviewer note..."
                              className="flex-1 min-h-[40px] px-3 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleReviewRequest(req, 'approve')}
                                className="min-h-[40px] flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Approve &amp; Publish ({req.category})</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReviewRequest(req, 'reject')}
                                className="min-h-[40px] flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 3B. WRONG QUESTION / WRONG ANSWER REPORTS QUEUE */}
          {module === 'corrections' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                    User Reports (Wrong Ans ? / Wrong Question)
                  </h1>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Review reader-submitted corrections, edit if needed, and apply fixes directly to the live question database.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['Pending', 'Applied', 'Dismissed', 'ALL'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setCorrFilter(st)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                        corrFilter === st
                          ? 'bg-amber-700 text-white border-amber-700'
                          : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {st === 'ALL' ? 'All' : st}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadCorrections()}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {(() => {
                const visibleReports = corrections.filter((c) =>
                  corrFilter === 'ALL' ? true : c.status === corrFilter
                );
                if (visibleReports.length === 0) {
                  return (
                    <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-500">
                      No {corrFilter === 'ALL' ? '' : `${corrFilter.toLowerCase()} `}wrong answer or wrong question reports yet.
                    </div>
                  );
                }
                return (
                  <div className="space-y-3">
                    {visibleReports.map((rep) => {
                      const book = bookMap.get(rep.book_id);
                      const isBusy = corrBusyId === rep.report_id;
                      const draftQ =
                        corrEditQ[rep.report_id] ??
                        rep.suggested_question ??
                        rep.original_question;
                      const draftA =
                        corrEditA[rep.report_id] ??
                        rep.suggested_answer ??
                        rep.original_answer;
                      return (
                        <div
                          key={rep.report_id}
                          className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold ${
                                  rep.issue_type === 'wrong_answer'
                                    ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {rep.issue_type === 'wrong_answer' ? 'Wrong Ans ?' : 'Wrong Question'}
                              </span>
                              <span>
                                From <strong className="text-stone-800 dark:text-slate-200">{rep.reporter_name}</strong> ·{' '}
                                {book?.english_name || rep.book_id} ·{' '}
                                <strong className="text-stone-900 dark:text-slate-100">
                                  {rep.category} #{rep.question_number}
                                </strong>
                                {rep.chapter_ref ? ` · ${rep.chapter_ref}` : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono-tabular">
                                {new Date(rep.created_at).toLocaleString()}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold ${
                                  rep.status === 'Applied'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : rep.status === 'Dismissed'
                                    ? 'bg-stone-200 text-stone-700 dark:bg-slate-800 dark:text-slate-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {rep.status}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                            <div className="p-3 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-1.5 font-nepali">
                              <div className="font-sans text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                                Current DB Entry
                              </div>
                              <p className="font-semibold text-stone-900 dark:text-slate-100">
                                Q: {rep.original_question}
                              </p>
                              <p className="text-stone-600 dark:text-slate-300">
                                A: {rep.original_answer}
                              </p>
                            </div>

                            <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 space-y-1.5 font-nepali">
                              <div className="font-sans text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                Reader Suggestion
                              </div>
                              {rep.suggested_question ? (
                                <p className="font-semibold text-stone-900 dark:text-slate-100">
                                  Q: {rep.suggested_question}
                                </p>
                              ) : (
                                <p className="text-stone-500 italic font-sans">
                                  Question unchanged
                                </p>
                              )}
                              {rep.suggested_answer ? (
                                <p className="text-emerald-900 dark:text-emerald-200 font-medium">
                                  A: {rep.suggested_answer}
                                </p>
                              ) : (
                                <p className="text-stone-500 italic font-sans">
                                  Answer unchanged
                                </p>
                              )}
                              {rep.user_note && (
                                <p className="text-[11px] text-stone-600 dark:text-slate-300 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/40">
                                  Note: {rep.user_note}
                                </p>
                              )}
                            </div>
                          </div>

                          {rep.status === 'Pending' ? (
                            <div className="pt-2 border-t border-stone-100 dark:border-slate-800 space-y-2.5">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                                    Final Question Text to Apply
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={draftQ}
                                    onChange={(e) =>
                                      setCorrEditQ((prev) => ({
                                        ...prev,
                                        [rep.report_id]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                                    Final Answer Text to Apply
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={draftA}
                                    onChange={(e) =>
                                      setCorrEditA((prev) => ({
                                        ...prev,
                                        [rep.report_id]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
                                  />
                                </div>
                              </div>
                              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                <input
                                  type="text"
                                  value={corrNotes[rep.report_id] || ''}
                                  onChange={(e) =>
                                    setCorrNotes((prev) => ({
                                      ...prev,
                                      [rep.report_id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Optional admin note..."
                                  className="flex-1 min-h-[38px] px-3 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleResolveCorrection(rep, 'apply')}
                                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Apply Fix &amp; Publish</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleResolveCorrection(rep, 'dismiss')}
                                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-stone-200 hover:bg-stone-300 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-stone-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    <span>Dismiss</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="pt-2 border-t border-stone-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-stone-500">
                              <span>
                                {rep.admin_note ? `Admin note: ${rep.admin_note}` : `Reviewed ${rep.reviewed_at ? new Date(rep.reviewed_at).toLocaleString() : ''}`}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteCorrection(rep.report_id)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 text-xs font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* 4. MANAGE 66 BIBLE BOOKS */}
          {module === 'books' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                  Manage 66 Bible Books
                </h1>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:flex-none">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={bookSearch}
                      onChange={(e) => setBookSearch(e.target.value)}
                      placeholder="Filter book..."
                      className="w-full sm:w-48 min-h-[38px] pl-8 pr-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs"
                    />
                  </div>
                  <select
                    value={bookTestamentFilter}
                    onChange={(e) => setBookTestamentFilter(e.target.value as 'ALL' | 'OT' | 'NT')}
                    className="min-h-[38px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs"
                  >
                    <option value="ALL">All 66 Books</option>
                    <option value="OT">Old Testament (39)</option>
                    <option value="NT">New Testament (27)</option>
                  </select>
                </div>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="sm:hidden space-y-2.5">
                {filteredBooksList.map((b) => (
                  <div
                    key={b.book_id}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-nepali font-bold text-sm text-stone-900 dark:text-slate-100">
                          {b.book_order}. {b.nepali_name}
                        </div>
                        <div className="text-stone-500">
                          {b.english_name} · {b.testament}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={b.book_id === 'genesis'}
                        onClick={() => void handleBookUpdate(b.book_id, { is_free: !b.is_free })}
                        className={`min-h-[36px] px-3 py-1 rounded-md border text-xs font-semibold disabled:opacity-50 ${
                          b.is_free
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-300'
                            : 'border-stone-200 dark:border-slate-700'
                        }`}
                      >
                        {b.is_free ? 'Free' : 'Premium'}
                      </button>
                    </div>
                    <div className="text-[11px] text-stone-500 tabular-nums">
                      Published: VIQ {b.published_viq_count ?? 0} / DQ {b.published_dq_count ?? 0} / HBQ{' '}
                      {b.published_hbq_count ?? 0}
                    </div>
                    <select
                      value={b.illustration_id}
                      onChange={(e) =>
                        void handleBookUpdate(b.book_id, { illustration_id: e.target.value })
                      }
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                    >
                      {adminIllustrations.map((ill) => (
                        <option key={ill.illustration_id} value={ill.illustration_id}>
                          {ill.title}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden sm:block bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                    <tr>
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Nepali / English</th>
                      <th className="py-3 px-4">Access</th>
                      <th className="py-3 px-4">Illustration</th>
                      <th className="py-3 px-4">Published (VIQ / DQ / HBQ)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {filteredBooksList.map((b) => (
                      <tr key={b.book_id}>
                        <td className="py-2.5 px-4 tabular-nums">{b.book_order}</td>
                        <td className="py-2.5 px-4">
                          <div className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                            {b.nepali_name}
                          </div>
                          <div className="text-stone-500">{b.english_name}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            disabled={b.book_id === 'genesis'}
                            onClick={() => void handleBookUpdate(b.book_id, { is_free: !b.is_free })}
                            className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-xs disabled:opacity-50"
                          >
                            {b.is_free ? 'Free' : 'Premium'}
                          </button>
                        </td>
                        <td className="py-2.5 px-4">
                          <select
                            value={b.illustration_id}
                            onChange={(e) =>
                              void handleBookUpdate(b.book_id, { illustration_id: e.target.value })
                            }
                            className="px-2 py-1 rounded-md bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                          >
                            {adminIllustrations.map((ill) => (
                              <option key={ill.illustration_id} value={ill.illustration_id}>
                                {ill.title}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-4 tabular-nums">
                          VIQ {b.published_viq_count ?? 0} / DQ {b.published_dq_count ?? 0} / HBQ{' '}
                          {b.published_hbq_count ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. ILLUSTRATIONS UPLOAD & MANAGEMENT */}
          {module === 'illustrations' && (
            <div className="space-y-6">
              <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                Bible Illustrations &amp; Image Upload Management
              </h1>
              <form
                onSubmit={handleUploadIllustration}
                className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="text-sm font-semibold">Upload New Bible Illustration</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={illTitle}
                    onChange={(e) => setIllTitle(e.target.value)}
                    placeholder="Illustration Title"
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                  />
                  <input
                    type="text"
                    value={illCaption}
                    onChange={(e) => setIllCaption(e.target.value)}
                    placeholder="Nepali Scripture Caption"
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
                  />
                  <input
                    type="text"
                    value={illTag}
                    onChange={(e) => setIllTag(e.target.value)}
                    placeholder="Section Tag"
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleIllustrationFilePick}
                    className="text-xs"
                  />
                  {illPreviewDataUrl && (
                    <button
                      type="submit"
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Upload Illustration</span>
                    </button>
                  )}
                </div>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {adminIllustrations.map((ill) => (
                  <div
                    key={ill.illustration_id}
                    className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
                  >
                    <img
                      src={ill.url}
                      alt={ill.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-40 object-cover"
                    />
                    <div className="p-4 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                          {ill.title}
                        </div>
                        <div className="text-xs font-nepali text-stone-600 dark:text-slate-300 mt-0.5">
                          {ill.nepali_caption}
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs text-stone-500 pt-2 border-t border-stone-100 dark:border-slate-800">
                        <span>{ill.is_builtin ? 'Built-in Artwork' : 'Uploaded'}</span>
                        {!ill.is_builtin && (
                          <button
                            type="button"
                            onClick={() => requestDeleteIllustration(ill)}
                            className="text-red-600 hover:underline font-medium"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. IMPORT & EXPORT (CSV + XLSX) */}
          {module === 'import_export' && (
            <div className="space-y-6">
              <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                Bulk Import &amp; Export (CSV &amp; Excel XLSX)
              </h1>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold">Import CSV or XLSX File</h2>
                  <p className="text-xs text-stone-600 dark:text-slate-400">
                    Required columns: book_id (or whole_bible for HBQ), book_name, category (VIQ/DQ/HBQ), question_number, question, answer, status. Invalid rows are skipped without damaging published content.
                  </p>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">Default Category (if column omitted)</span>
                    <select
                      value={importCategory}
                      onChange={(e) => setImportCategory(e.target.value as QuestionCategory)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                    >
                      <option value="VIQ">VIQ (Very Important)</option>
                      <option value="DQ">DQ (Detailed Question)</option>
                      <option value="HBQ">HBQ (Whole Bible Question)</option>
                    </select>
                  </label>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={handleImportFile}
                    className="text-xs w-full"
                  />
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/template?format=xlsx',
                          'nepali_bible_quiz_template.xlsx'
                        ).catch(notifyErr)
                      }
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
                    >
                      Download XLSX Template
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/template?format=csv',
                          'nepali_bible_quiz_template.csv'
                        ).catch(notifyErr)
                      }
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
                    >
                      Download CSV Template
                    </button>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold">Export Questions</h2>
                  <p className="text-xs text-stone-600 dark:text-slate-400">
                    Export all questions or separate VIQ / DQ / HBQ archives in Excel XLSX or UTF-8 CSV format.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/export?format=xlsx&category=ALL',
                          'nepali_bible_quiz_all.xlsx'
                        ).catch(notifyErr)
                      }
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-700 text-white text-xs font-semibold inline-flex items-center"
                    >
                      Export All (XLSX)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/export?format=csv&category=VIQ',
                          'nepali_bible_quiz_viq.csv'
                        ).catch(notifyErr)
                      }
                      className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center"
                    >
                      Export VIQ Only (CSV)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/export?format=csv&category=DQ',
                          'nepali_bible_quiz_dq.csv'
                        ).catch(notifyErr)
                      }
                      className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center"
                    >
                      Export DQ Only (CSV)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAdminFile(
                          '/api/admin/export?format=csv&category=HBQ',
                          'nepali_bible_quiz_hbq.csv'
                        ).catch(notifyErr)
                      }
                      className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center"
                    >
                      Export HBQ Only (CSV)
                    </button>
                  </div>
                </div>
              </div>

              {importReport && (
                <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-2 text-xs">
                  <div className="font-semibold">Import Validation Report</div>
                  <div>
                    Total Rows: {importReport.total_rows} · Imported: {importReport.imported_count} ·
                    Skipped Duplicates: {importReport.skipped_duplicates} · Errors:{' '}
                    {importReport.error_count}
                  </div>
                  {importReport.errors.length > 0 && (
                    <ul className="list-disc pl-5 text-red-600 dark:text-red-400 space-y-1">
                      {importReport.errors.map((err, i) => (
                        <li key={i}>
                          Row {err.row}: {err.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 7. BACKUP & RESTORE */}
          {module === 'backup' && (
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                Database Backup &amp; Restore
              </h1>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Download a complete JSON snapshot or restore from an existing backup file. Restoring also syncs your restored data straight to Firebase Cloud DB.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAdminFile(
                      '/api/admin/backup',
                      'nepali_bible_quiz_backup.json'
                    ).catch(notifyErr)
                  }
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Full JSON Backup</span>
                </button>
                <label className="min-h-[44px] px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700 text-sm font-medium inline-flex items-center gap-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-slate-800">
                  <Upload className="w-4 h-4" />
                  <span>Restore from JSON Backup</span>
                  <input
                    type="file"
                    accept="application/json"
                    onChange={handleRestoreSnapshot}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {/* 8. ADVERTISEMENT SETTINGS & LIVE ADMOB TELEMETRY */}
          {module === 'ads' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveAds}
                className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                      Google AdMob Configuration &amp; Policy Controls
                    </h1>
                    <p className="text-xs text-stone-500 dark:text-slate-400">
                      One anchored adaptive banner + rewarded ad for premium book downloads. Genesis (उत्पत्ति) always stays free and ad-free.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAdForm((prev) => ({
                        ...prev,
                        test_mode: true,
                        app_id: ADMOB_TEST_IDS.APP_ID,
                        banner_ad_unit_id: ADMOB_TEST_IDS.BANNER_AD_UNIT_ID,
                        rewarded_ad_unit_id: ADMOB_TEST_IDS.REWARDED_AD_UNIT_ID,
                      }))
                    }
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
                  >
                    Restore Google Test IDs
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
                  {adForm.test_mode
                    ? 'Test Mode Active: Official Google Mobile Ads Android demo IDs are enforced on native builds to prevent invalid ad traffic.'
                    : 'Production Ad Units Active: Ensure your verified AdMob App ID and signed Google Play app build match before releasing.'}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  {[
                    { key: 'ads_enabled', label: 'Enable Advertisements Globally' },
                    { key: 'test_mode', label: 'Use Official Google Test Ads (Dev / QA)' },
                    { key: 'banner_enabled', label: 'Enable Anchored Adaptive Banner' },
                    { key: 'rewarded_enabled', label: 'Require Rewarded Ad for Premium Unlock' },
                    { key: 'child_directed_treatment', label: 'Tag for Child-Directed Treatment (COPPA)' },
                    { key: 'under_age_of_consent', label: 'Tag Under Age of Consent (TFUA)' },
                    { key: 'strict_ssv_required', label: 'Require Verified Google SSV Before Unlock' },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-slate-800 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(adForm[item.key as keyof AdSettings])}
                        onChange={(e) =>
                          setAdForm((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                      />
                      <span className="text-xs font-medium">{item.label}</span>
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">AdMob Android App ID</span>
                    <input
                      type="text"
                      value={adForm.app_id || ADMOB_TEST_IDS.APP_ID}
                      onChange={(e) =>
                        setAdForm((prev) => ({ ...prev, app_id: e.target.value }))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">Adaptive Banner Ad Unit ID</span>
                    <input
                      type="text"
                      value={adForm.banner_ad_unit_id}
                      onChange={(e) =>
                        setAdForm((prev) => ({ ...prev, banner_ad_unit_id: e.target.value }))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">Rewarded Ad Unit ID</span>
                    <input
                      type="text"
                      value={adForm.rewarded_ad_unit_id}
                      onChange={(e) =>
                        setAdForm((prev) => ({ ...prev, rewarded_ad_unit_id: e.target.value }))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-amber-700 text-white text-sm font-semibold"
                >
                  Save Advertisement Settings
                </button>
              </form>

              {/* Live AdMob SDK & SSV Telemetry Monitor */}
              <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                      Live Ad Loading &amp; SSV Telemetry (Zero PII)
                    </h2>
                    <p className="text-xs text-stone-500 dark:text-slate-400">
                      Monitors banner &amp; rewarded fill rates, no-fill events, and server-side verified book unlocks.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadAdStatus()}
                    disabled={adStatusLoading}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${adStatusLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                {adStatusSnapshot && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label: 'Banner Loaded', val: adStatusSnapshot.telemetry.banner_loaded },
                        {
                          label: 'Banner No-Fill / Fail',
                          val:
                            adStatusSnapshot.telemetry.banner_no_fill +
                            adStatusSnapshot.telemetry.banner_failed,
                        },
                        { label: 'Rewarded Earned', val: adStatusSnapshot.telemetry.reward_earned },
                        {
                          label: 'Rewarded No-Fill / Fail',
                          val:
                            adStatusSnapshot.telemetry.rewarded_no_fill +
                            adStatusSnapshot.telemetry.rewarded_failed,
                        },
                        { label: 'SSV Callbacks Verified', val: adStatusSnapshot.telemetry.ssv_verified },
                        { label: 'Total Book Unlocks', val: adStatusSnapshot.total_unlocks },
                        { label: 'Active Challenges', val: adStatusSnapshot.pending_challenges },
                        { label: 'Unique SSV Tx', val: adStatusSnapshot.verified_ssv_count },
                      ].map((stat) => (
                        <div
                          key={stat.label}
                          className="p-3.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-100 dark:border-slate-800"
                        >
                          <div className="text-[11px] text-stone-500 dark:text-slate-400">
                            {stat.label}
                          </div>
                          <div className="mt-1 text-xl font-bold tabular-nums text-stone-900 dark:text-slate-100">
                            {stat.val}
                          </div>
                        </div>
                      ))}
                    </div>
                    {adStatusSnapshot.telemetry.last_error && (
                      <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                        Last SDK Error: {adStatusSnapshot.telemetry.last_error}
                        {adStatusSnapshot.telemetry.last_error_code !== undefined
                          ? ` (Code ${adStatusSnapshot.telemetry.last_error_code})`
                          : ''}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Per-Book Rewarded Unlock Policy (Genesis Locked Free) */}
              <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-3">
                <div>
                  <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                    Book Rewarded Unlock Policy (66 Books)
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Genesis (उत्पत्ति) is permanently free &amp; ad-free. Toggle any other book between Free and Rewarded Ad Unlock.
                  </p>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800 border border-stone-100 dark:border-slate-800 rounded-lg">
                  {books.map((b) => (
                    <div
                      key={b.book_id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono-tabular text-stone-400 mr-2">{b.book_order}.</span>
                        <span className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                          {b.nepali_name}
                        </span>{' '}
                        <span className="text-stone-500">({b.english_name})</span>
                      </div>
                      <button
                        type="button"
                        disabled={b.book_id === 'genesis'}
                        onClick={() => void handleBookUpdate(b.book_id, { is_free: !b.is_free })}
                        className={`min-h-[34px] shrink-0 px-3 py-1 rounded-md text-xs font-medium border ${
                          b.is_free
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                        } disabled:opacity-60`}
                      >
                        {b.book_id === 'genesis'
                          ? 'Always Free'
                          : b.is_free
                          ? 'Free (Admin Override)'
                          : 'Rewarded Ad Unlock'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 9. DOWNLOAD MANAGEMENT (ALL 66 BOOKS) */}
          {module === 'downloads' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                  Download Versions &amp; Integrity Checksums (All {books.length} Books)
                </h1>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={downloadSearch}
                    onChange={(e) => setDownloadSearch(e.target.value)}
                    placeholder="Filter 66 books..."
                    className="w-full sm:w-56 min-h-[38px] pl-8 pr-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs"
                  />
                </div>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="sm:hidden space-y-2.5">
                {filteredDownloadBooks.map((b) => (
                  <div
                    key={b.book_id}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-stone-900 dark:text-slate-100 truncate">
                        {b.book_order}. {b.nepali_name} ({b.english_name})
                      </div>
                      <div className="font-mono-tabular text-stone-500">
                        v{b.content_version} · {Math.ceil((b.file_size || 0) / 1024)} KB ·{' '}
                        {(b.file_checksum || '').slice(0, 10)}...
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleBookUpdate(b.book_id, { bumpVersion: true })}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 inline-flex items-center gap-1 shrink-0 font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Bump</span>
                    </button>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden sm:block bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                    <tr>
                      <th className="py-3 px-4">Book</th>
                      <th className="py-3 px-4">Version</th>
                      <th className="py-3 px-4">SHA-256 Checksum</th>
                      <th className="py-3 px-4">Size</th>
                      <th className="py-3 px-4">Sync Trigger</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {filteredDownloadBooks.map((b) => (
                      <tr key={b.book_id}>
                        <td className="py-2.5 px-4 font-medium">
                          {b.book_order}. {b.nepali_name} ({b.english_name})
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular">v{b.content_version}</td>
                        <td className="py-2.5 px-4 font-mono-tabular text-stone-500">
                          {(b.file_checksum || '').slice(0, 16)}...
                        </td>
                        <td className="py-2.5 px-4 tabular-nums">
                          {Math.ceil((b.file_size || 0) / 1024)} KB
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => void handleBookUpdate(b.book_id, { bumpVersion: true })}
                            className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700 inline-flex items-center gap-1 hover:bg-stone-50 dark:hover:bg-slate-800"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Bump Version</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 10. ADMIN ACTIVITY LOGS */}
          {module === 'logs' && (
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Admin Activity Logs</h2>
                <button
                  type="button"
                  onClick={() => void loadLogs()}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh</span>
                </button>
              </div>
              {activityLogs.length === 0 ? (
                <p className="text-xs text-stone-500">No recorded admin activities yet.</p>
              ) : (
                <div className="space-y-2 max-h-[540px] overflow-y-auto text-xs">
                  {activityLogs.map((log) => (
                    <div
                      key={log.activity_id}
                      className="p-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                    >
                      <div>
                        <div className="font-medium">{log.action}</div>
                        <div className="text-stone-500 mt-0.5">{log.details}</div>
                      </div>
                      <span className="text-stone-400 font-mono-tabular shrink-0">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 11. DUAL AI PROVIDERS & ZERO-BUDGET MONITOR */}
          {module === 'ai_providers' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-amber-700 dark:text-amber-400" />
                    <span>Dual AI Providers &amp; Zero-Budget Monitor</span>
                  </h1>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Primary FreeLLMAPI + Secondary Google Gemini &amp; OpenRouter (:free only). API secrets remain server-side only and are never exposed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadAiStatus()}
                    disabled={aiLoading}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh Status</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVerifyFreeModels()}
                    disabled={aiLoading}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Verify :free Catalog</span>
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold">
                      Strict Zero-Budget Protection Active (AI_ALLOW_PAID_MODELS = false)
                    </div>
                    <div className="text-emerald-800/80 dark:text-emerald-300/80">
                      Paid models, credit auto-purchase, and automatic paid upgrades are hard-blocked on the backend.
                    </div>
                  </div>
                </div>
                {aiStatusSnapshot && (
                  <div className="text-xs font-mono-tabular px-2.5 py-1 rounded-md bg-white/80 dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300">
                    Primary: {aiStatusSnapshot.primaryProvider} → Secondary:{' '}
                    {(aiStatusSnapshot.secondaryProviders || [aiStatusSnapshot.backupProvider]).join(
                      ', '
                    )}
                  </div>
                )}
              </div>

              {aiStatusSnapshot && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {aiStatusSnapshot.providers.freellmapi && (
                      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                              {aiStatusSnapshot.primaryProvider === 'freellmapi'
                                ? 'Primary Provider'
                                : 'Secondary Provider'}
                            </span>
                            <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                              FreeLLMAPI Router
                            </h2>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                              aiStatusSnapshot.providers.freellmapi.status === 'ready'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : aiStatusSnapshot.providers.freellmapi.status === 'unconfigured'
                                ? 'bg-stone-100 text-stone-700 dark:bg-slate-800 dark:text-slate-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {aiStatusSnapshot.providers.freellmapi.status}
                          </span>
                        </div>
                        <div className="text-xs space-y-1.5 text-stone-600 dark:text-slate-300">
                          <div>
                            Key Configured:{' '}
                            <span className="font-semibold">
                              {aiStatusSnapshot.providers.freellmapi.configured
                                ? 'Yes (Server Secret)'
                                : 'No'}
                            </span>
                          </div>
                          <div className="truncate">
                            Endpoint:{' '}
                            <span className="font-mono-tabular font-semibold text-stone-900 dark:text-slate-100">
                              {aiStatusSnapshot.providers.freellmapi.baseUrl}
                            </span>
                          </div>
                          <div>
                            Active Model:{' '}
                            <span className="font-mono-tabular font-semibold text-stone-900 dark:text-slate-100">
                              {aiStatusSnapshot.providers.freellmapi.activeModel}
                            </span>
                          </div>
                          <div className="flex gap-4 pt-1 font-mono-tabular">
                            <span>Req: {aiStatusSnapshot.providers.freellmapi.requests}</span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              OK: {aiStatusSnapshot.providers.freellmapi.successes}
                            </span>
                            <span className="text-red-600 dark:text-red-400">
                              Err: {aiStatusSnapshot.providers.freellmapi.errors}
                            </span>
                          </div>
                          {aiStatusSnapshot.providers.freellmapi.lastError && (
                            <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[11px]">
                              Last Error: {aiStatusSnapshot.providers.freellmapi.lastError}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                            {aiStatusSnapshot.primaryProvider === 'gemini'
                              ? 'Primary Provider'
                              : 'Secondary Provider'}
                          </span>
                          <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                            Google Gemini API (Free Tier)
                          </h2>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                            aiStatusSnapshot.providers.gemini.status === 'ready'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : aiStatusSnapshot.providers.gemini.status === 'unconfigured'
                              ? 'bg-stone-100 text-stone-700 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {aiStatusSnapshot.providers.gemini.status}
                        </span>
                      </div>
                      <div className="text-xs space-y-1.5 text-stone-600 dark:text-slate-300">
                        <div>
                          Key Configured:{' '}
                          <span className="font-semibold">
                            {aiStatusSnapshot.providers.gemini.configured
                              ? 'Yes (Server Secret)'
                              : 'No'}
                          </span>
                        </div>
                        <div>
                          Active Free Model:{' '}
                          <span className="font-mono-tabular font-semibold text-stone-900 dark:text-slate-100">
                            {aiStatusSnapshot.providers.gemini.activeModel}
                          </span>
                        </div>
                        <div className="flex gap-4 pt-1 font-mono-tabular">
                          <span>Req: {aiStatusSnapshot.providers.gemini.requests}</span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            OK: {aiStatusSnapshot.providers.gemini.successes}
                          </span>
                          <span className="text-red-600 dark:text-red-400">
                            Err: {aiStatusSnapshot.providers.gemini.errors}
                          </span>
                        </div>
                        {aiStatusSnapshot.providers.gemini.lastError && (
                          <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[11px]">
                            Last Error: {aiStatusSnapshot.providers.gemini.lastError}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                            {aiStatusSnapshot.backupProvider === 'openrouter'
                              ? 'Backup Provider'
                              : 'Primary Provider'}
                          </span>
                          <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                            OpenRouter API (:free Only)
                          </h2>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                            aiStatusSnapshot.providers.openrouter.status === 'ready'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : aiStatusSnapshot.providers.openrouter.status === 'unconfigured'
                              ? 'bg-stone-100 text-stone-700 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {aiStatusSnapshot.providers.openrouter.status}
                        </span>
                      </div>
                      <div className="text-xs space-y-1.5 text-stone-600 dark:text-slate-300">
                        <div>
                          Key Configured:{' '}
                          <span className="font-semibold">
                            {aiStatusSnapshot.providers.openrouter.configured
                              ? 'Yes (Server Secret)'
                              : 'No (Set OPENROUTER_API_KEY in .env)'}
                          </span>
                        </div>
                        <div>
                          Active Free Model:{' '}
                          <span className="font-mono-tabular font-semibold text-stone-900 dark:text-slate-100">
                            {aiStatusSnapshot.providers.openrouter.activeModel}
                          </span>
                        </div>
                        <div className="flex gap-4 pt-1 font-mono-tabular">
                          <span>Req: {aiStatusSnapshot.providers.openrouter.requests}</span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            OK: {aiStatusSnapshot.providers.openrouter.successes}
                          </span>
                          <span className="text-red-600 dark:text-red-400">
                            Err: {aiStatusSnapshot.providers.openrouter.errors}
                          </span>
                        </div>
                        {aiStatusSnapshot.providers.openrouter.lastError && (
                          <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[11px]">
                            Last Error: {aiStatusSnapshot.providers.openrouter.lastError}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'Total AI Requests', val: aiStatusSnapshot.counters.totalRequests },
                      { label: 'Auto Fallbacks', val: aiStatusSnapshot.counters.fallbackCount },
                      {
                        label: 'Blocked Paid Models',
                        val: aiStatusSnapshot.counters.blockedPaidAttempts,
                      },
                      { label: 'Rate Limit Hits', val: aiStatusSnapshot.counters.rateLimitedCount },
                    ].map((c) => (
                      <div
                        key={c.label}
                        className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800"
                      >
                        <div className="text-xs text-stone-500 dark:text-slate-400">{c.label}</div>
                        <div className="mt-1 text-2xl font-bold tabular-nums text-stone-900 dark:text-slate-100">
                          {c.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5 text-xs">
                      <div className="font-semibold text-stone-900 dark:text-slate-100">
                        Last Successful Request
                      </div>
                      {aiStatusSnapshot.lastSuccess ? (
                        <div className="text-stone-600 dark:text-slate-300 space-y-0.5 font-mono-tabular">
                          <div>
                            {aiStatusSnapshot.lastSuccess.provider} ·{' '}
                            {aiStatusSnapshot.lastSuccess.model}
                          </div>
                          <div>
                            Latency: {aiStatusSnapshot.lastSuccess.latencyMs}ms ·{' '}
                            {new Date(aiStatusSnapshot.lastSuccess.timestamp).toLocaleString()}
                          </div>
                        </div>
                      ) : (
                        <div className="text-stone-400">
                          No AI requests processed yet in this server run.
                        </div>
                      )}
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5 text-xs">
                      <div className="font-semibold text-stone-900 dark:text-slate-100">
                        Configured OpenRouter Free Fallback List (:free)
                      </div>
                      <div className="space-y-1 font-mono-tabular text-[11px] text-stone-600 dark:text-slate-300">
                        {(
                          aiVerifyInfo?.verifiedModels ||
                          aiStatusSnapshot.providers.openrouter.freeModels
                        ).map((m) => (
                          <div key={m} className="truncate">
                            • {m}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 12. APPLICATION SETTINGS */}
          {module === 'settings' && (
            <form
              onSubmit={handleSaveAppSettings}
              className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
            >
              <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                Application Settings &amp; Policies
              </h1>
              <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
                      Admin Dashboard Visibility (ON / OFF)
                    </div>
                    <p className="text-xs text-stone-600 dark:text-slate-300 mt-0.5">
                      When ON, the Admin menu item is visible and opens directly. When OFF, the Admin menu item is completely hidden and admin APIs are blocked. Master code switch <code className="font-mono-tabular">AS()</code> is in <code className="font-mono-tabular">src/config/adminSwitch.ts</code> (set <code className="font-mono-tabular">ADMIN_SWITCH_ENABLED = true/false</code>).
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(appForm.admin_dashboard_enabled)}
                      onChange={(e) =>
                        setAppForm((p) => ({ ...p, admin_dashboard_enabled: e.target.checked }))
                      }
                      className="w-4 h-4 accent-amber-700"
                    />
                    <span className="text-xs font-bold uppercase">
                      {appForm.admin_dashboard_enabled ? 'ON' : 'OFF'}
                    </span>
                  </label>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-stone-900 dark:text-slate-100">
                      Global App Font Size (All Users)
                    </div>
                    <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                      Control the font size across the app from 14px up to 35px. Saving syncs to every user automatically.
                    </p>
                  </div>
                  <span className="text-sm font-mono-tabular font-bold text-amber-800 dark:text-amber-300 shrink-0">
                    {appForm.global_font_size ?? 18}px
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setAppForm((p) => ({
                        ...p,
                        global_font_size: Math.max(14, (p.global_font_size ?? 18) - 1),
                      }))
                    }
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-stone-300 dark:border-slate-700 text-xs font-bold hover:bg-stone-100 dark:hover:bg-slate-800"
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={14}
                    max={35}
                    step={1}
                    value={appForm.global_font_size ?? 18}
                    onChange={(e) =>
                      setAppForm((p) => ({ ...p, global_font_size: Number(e.target.value) }))
                    }
                    className="flex-1 accent-amber-700"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAppForm((p) => ({
                        ...p,
                        global_font_size: Math.min(35, (p.global_font_size ?? 18) + 1),
                      }))
                    }
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-stone-300 dark:border-slate-700 text-xs font-bold hover:bg-stone-100 dark:hover:bg-slate-800"
                  >
                    A+
                  </button>
                </div>
                <div
                  className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 font-nepali text-stone-800 dark:text-slate-200"
                  style={{ fontSize: `${appForm.global_font_size ?? 18}px` }}
                >
                  आदिमा परमेश्वरले आकाश र पृथ्वी सृष्टि गर्नुभयो।
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={appForm.ai_assistant_enabled}
                    onChange={(e) =>
                      setAppForm((p) => ({ ...p, ai_assistant_enabled: e.target.checked }))
                    }
                  />
                  <span className="text-xs font-medium">
                    Enable Dual AI Bible Assistant (Free Tier)
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Primary AI Provider</span>
                  <select
                    value={appForm.ai_provider}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAppForm((p) => ({
                        ...p,
                        ai_provider:
                          val === 'gemini' || val === 'openrouter' ? val : 'freellmapi',
                      }));
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                  >
                    <option value="freellmapi">
                      FreeLLMAPI (Primary) → Gemini &amp; OpenRouter (Secondary)
                    </option>
                    <option value="gemini">
                      Google Gemini (Primary) → OpenRouter &amp; FreeLLMAPI (Secondary)
                    </option>
                    <option value="openrouter">
                      OpenRouter (:free Primary) → Gemini &amp; FreeLLMAPI (Secondary)
                    </option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Free Gemini Model</span>
                  <select
                    value={appForm.gemini_model}
                    onChange={(e) =>
                      setAppForm((p) => ({ ...p, gemini_model: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                  >
                    <option value="gemini-3.1-flash-lite">
                      gemini-3.1-flash-lite (Default Fast Free Lite)
                    </option>
                    <option value="gemini-4-hydrogen">
                      gemini-4-hydrogen (Free Flash 4 Hydrogen)
                    </option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">OpenRouter Free Secondary Model</span>
                  <select
                    value={appForm.openrouter_model}
                    onChange={(e) =>
                      setAppForm((p) => ({ ...p, openrouter_model: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-mono-tabular"
                  >
                    <option value="openrouter/free">openrouter/free (Auto Free Router)</option>
                    <option value="google/gemma-4-31b-it:free">
                      google/gemma-4-31b-it:free
                    </option>
                    <option value="google/gemma-4-26b-a4b-it:free">
                      google/gemma-4-26b-a4b-it:free
                    </option>
                    <option value="nvidia/nemotron-3.5-super-vl:free">
                      nvidia/nemotron-3.5-super-vl:free
                    </option>
                    <option value="baidu/ernie-5.5-flash-preview:free">
                      baidu/ernie-5.5-flash-preview:free
                    </option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Support Email</span>
                  <input
                    type="email"
                    value={appForm.support_email}
                    onChange={(e) =>
                      setAppForm((p) => ({ ...p, support_email: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium">Privacy Policy</span>
                <textarea
                  rows={3}
                  value={appForm.privacy_policy_text}
                  onChange={(e) =>
                    setAppForm((p) => ({ ...p, privacy_policy_text: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium">Terms and Conditions</span>
                <textarea
                  rows={3}
                  value={appForm.terms_text}
                  onChange={(e) => setAppForm((p) => ({ ...p, terms_text: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                />
              </label>

              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-lg bg-amber-700 text-white text-sm font-semibold"
              >
                Save Application Settings
              </button>
            </form>
          )}
        </div>
      </div>

      {/* In-App Confirmation Modal (Safe for PC, Mobile & AI Studio Preview iframe) */}
      {confirmDialog && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmDialog.danger
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                    : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-stone-900 dark:text-slate-100">
                  {confirmDialog.title}
                </h3>
                <p className="text-xs leading-relaxed text-stone-600 dark:text-slate-300">
                  {confirmDialog.message}
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmDialog(null)}
                className="min-h-[42px] px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                    setConfirmDialog(null);
                  } catch (err) {
                    setConfirmDialog(null);
                    notifyErr(err);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-60 ${
                  confirmDialog.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-amber-700 hover:bg-amber-800'
                }`}
              >
                {confirmBusy ? 'Processing...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
