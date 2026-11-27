import React, { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  Cpu,
  Database,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
  LogOut,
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
  QuestionRequest,
  QuizQuestion,
  SecurityLog,
  UserAccount,
} from '../types.ts';
import { apiRequest, downloadAuthenticatedFile } from '../utils/api.ts';
import { ADMOB_TEST_IDS } from '../config/admobConfig.ts';

type AdminModule =
  | 'overview'
  | 'questions'
  | 'requests'
  | 'books'
  | 'illustrations'
  | 'import_export'
  | 'backup'
  | 'users'
  | 'ads'
  | 'downloads'
  | 'ai_providers'
  | 'logs'
  | 'settings';

interface AdminDashboardProps {
  books: BibleBook[];
  illustrations: BibleIllustration[];
  adSettings: AdSettings;
  appSettings: AppSettings;
  user?: UserAccount | null;
  onLogout?: () => void;
  onOpenAccount?: () => void;
  onDataChanged: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  books,
  illustrations,
  adSettings: initialAdSettings,
  appSettings: initialAppSettings,
  user,
  onLogout,
  onOpenAccount,
  onDataChanged,
}) => {
  const [module, setModule] = useState<AdminModule>('overview');
  const [statusBanner, setStatusBanner] = useState('');
  const [errorBanner, setErrorBanner] = useState('');

  // Overview
  const [overviewStats, setOverviewStats] = useState<Record<string, number>>({});
  const [recentActivity, setRecentActivity] = useState<ActivityLog[]>([]);

  // Questions CMS (strictly separated VIQ, DQ & HBQ)
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [qFilterBook, setQFilterBook] = useState('ALL');
  const [qFilterCat, setQFilterCat] = useState<'ALL' | QuestionCategory>('VIQ');
  const [qFilterStatus, setQFilterStatus] = useState<'ALL' | PublicationStatus>('ALL');
  const [qSearch, setQSearch] = useState('');
  const [selectedQIds, setSelectedQIds] = useState<Set<string>>(new Set());

  // Add / Edit Question Form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formBookId, setFormBookId] = useState('genesis');
  const [formCategory, setFormCategory] = useState<QuestionCategory>('VIQ');
  const [formNumber, setFormNumber] = useState(1);
  const [formChapterRef, setFormChapterRef] = useState('');
  const [formQuestionText, setFormQuestionText] = useState('');
  const [formAnswerText, setFormAnswerText] = useState('');
  const [formStatus, setFormStatus] = useState<PublicationStatus>('Published');

  // Question Requests Review Queue
  const [requests, setRequests] = useState<QuestionRequest[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Illustrations Upload
  const [adminIllustrations, setAdminIllustrations] = useState<BibleIllustration[]>(illustrations);
  const [illTitle, setIllTitle] = useState('');
  const [illCaption, setIllCaption] = useState('');
  const [illTag, setIllTag] = useState('Biblical History');
  const [illPreviewDataUrl, setIllPreviewDataUrl] = useState('');

  // Import/Export
  const [importCategory, setImportCategory] = useState<QuestionCategory>('VIQ');
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  // Users, Logs, Settings, AI Provider Status
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [securityLogs, setSecurityLogs] = useState<SecurityLog[]>([]);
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

  const bookMap = new Map(books.map((b) => [b.book_id, b]));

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

  const loadQuestions = async () => {
    try {
      const params = new URLSearchParams();
      params.set('category', qFilterCat);
      if (qFilterBook !== 'ALL') params.set('bookId', qFilterBook);
      if (qFilterStatus !== 'ALL') params.set('status', qFilterStatus);
      if (qSearch.trim()) params.set('search', qSearch.trim());
      const data = await apiRequest<{ questions: QuizQuestion[] }>(
        `/api/admin/questions?${params.toString()}`
      );
      setQuestions(data.questions);
      setSelectedQIds(new Set());
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadRequests = async () => {
    try {
      const data = await apiRequest<{ requests: QuestionRequest[] }>('/api/admin/requests');
      setRequests(data.requests);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadIllustrations = async () => {
    try {
      const data = await apiRequest<{ illustrations: BibleIllustration[] }>('/api/admin/illustrations');
      setAdminIllustrations(data.illustrations);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadUsers = async () => {
    try {
      const data = await apiRequest<{ users: UserAccount[] }>('/api/admin/users');
      setUsers(data.users);
    } catch (err) {
      notifyErr(err);
    }
  };

  const loadLogs = async () => {
    try {
      const [act, sec] = await Promise.all([
        apiRequest<{ logs: ActivityLog[] }>('/api/admin/logs/activity'),
        apiRequest<{ logs: SecurityLog[] }>('/api/admin/logs/security'),
      ]);
      setActivityLogs(act.logs);
      setSecurityLogs(sec.logs);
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

  useEffect(() => {
    if (module === 'overview') loadOverview();
    if (module === 'questions') loadQuestions();
    if (module === 'requests') loadRequests();
    if (module === 'illustrations') loadIllustrations();
    if (module === 'users') loadUsers();
    if (module === 'ads') loadAdStatus();
    if (module === 'ai_providers') loadAiStatus();
    if (module === 'logs') loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);

  useEffect(() => {
    if (module === 'questions') loadQuestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qFilterBook, qFilterCat, qFilterStatus, qSearch]);

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingId) {
        await apiRequest(`/api/admin/questions/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({
            book_id: formBookId,
            category: formCategory,
            question_number: Number(formNumber),
            chapter_ref: formChapterRef,
            question_text: formQuestionText,
            answer_text: formAnswerText,
            publication_status: formStatus,
          }),
        });
        notify('Question updated successfully.');
      } else {
        await apiRequest('/api/admin/questions', {
          method: 'POST',
          body: JSON.stringify({
            book_id: formBookId,
            category: formCategory,
            question_number: Number(formNumber),
            chapter_ref: formChapterRef,
            question_text: formQuestionText,
            answer_text: formAnswerText,
            publication_status: formStatus,
          }),
        });
        notify(`New ${formCategory} question saved.`);
      }
      setEditingId(null);
      setFormQuestionText('');
      setFormAnswerText('');
      setFormChapterRef('');
      await loadQuestions();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleEditQuestion = (q: QuizQuestion) => {
    setEditingId(q.question_id);
    setFormBookId(q.book_id);
    setFormCategory(q.category);
    setFormNumber(q.question_number);
    setFormChapterRef(q.chapter_ref || '');
    setFormQuestionText(q.question_text);
    setFormAnswerText(q.answer_text);
    setFormStatus(q.publication_status);
  };

  const handleDeleteQuestion = async (id: string) => {
    try {
      await apiRequest(`/api/admin/questions/${id}`, { method: 'DELETE' });
      notify('Question deleted.');
      await loadQuestions();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleBulkAction = async (action: 'delete' | 'Publish' | 'Draft') => {
    const ids = Array.from(selectedQIds);
    if (ids.length === 0) return;
    try {
      if (action === 'delete') {
        await apiRequest('/api/admin/questions/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ question_ids: ids }),
        });
        notify(`Deleted ${ids.length} selected questions.`);
      } else {
        await apiRequest('/api/admin/questions/bulk-status', {
          method: 'POST',
          body: JSON.stringify({
            question_ids: ids,
            status: action === 'Publish' ? 'Published' : 'Draft',
          }),
        });
        notify(`Updated ${ids.length} questions to ${action}.`);
      }
      await loadQuestions();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleReviewRequest = async (reqItem: QuestionRequest, action: 'approve' | 'reject') => {
    try {
      await apiRequest(`/api/admin/requests/${reqItem.request_id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          admin_note: reviewNotes[reqItem.request_id] || '',
        }),
      });
      notify(
        action === 'approve'
          ? `Approved & published into ${reqItem.category} (${reqItem.book_id}).`
          : 'Question request rejected.'
      );
      await loadRequests();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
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
      await apiRequest('/api/admin/illustrations/upload', {
        method: 'POST',
        body: JSON.stringify({
          title: illTitle,
          nepali_caption: illCaption,
          category_tag: illTag,
          imageDataUrl: illPreviewDataUrl,
        }),
      });
      setIllTitle('');
      setIllCaption('');
      setIllPreviewDataUrl('');
      notify('Bible illustration uploaded.');
      await loadIllustrations();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleDeleteIllustration = async (id: string) => {
    try {
      await apiRequest(`/api/admin/illustrations/${id}`, { method: 'DELETE' });
      notify('Custom illustration deleted.');
      await loadIllustrations();
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleBookUpdate = async (
    bookId: string,
    patch: { is_free?: boolean; illustration_id?: string; bumpVersion?: boolean }
  ) => {
    try {
      await apiRequest(`/api/admin/books/${bookId}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      notify('Book settings updated.');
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
        const res = await apiRequest<{ report: ImportReport }>('/api/admin/import', {
          method: 'POST',
          body: JSON.stringify({
            fileBase64: base64,
            fileName: file.name,
            defaultCategory: importCategory,
          }),
        });
        setImportReport(res.report);
        notify(`Import finished: ${res.report.imported_count} added.`);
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
      notify(`Restored database backup (${res.restored_questions} questions).`);
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleUpdateUser = async (
    userId: string,
    patch: { account_status?: 'active' | 'suspended'; role?: 'user' | 'admin' }
  ) => {
    try {
      await apiRequest(`/api/admin/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      notify('User updated.');
      await loadUsers();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveAds = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/settings/ads', {
        method: 'PUT',
        body: JSON.stringify(adForm),
      });
      notify('Advertisement settings saved.');
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveAppSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/settings/app', {
        method: 'PUT',
        body: JSON.stringify(appForm),
      });
      notify('Application settings & legal policies updated.');
      onDataChanged();
    } catch (err) {
      notifyErr(err);
    }
  };

  const [testingSmtp, setTestingSmtp] = useState(false);
  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/admin/smtp-test', {
        method: 'POST',
        body: JSON.stringify({
          smtp_host: appForm.smtp_host,
          smtp_port: appForm.smtp_port,
          smtp_user: appForm.smtp_user,
          smtp_pass: appForm.smtp_pass,
        }),
      });
      notify(res.message || 'SMTP connection test successful!');
    } catch (err) {
      notifyErr(err);
    } finally {
      setTestingSmtp(false);
    }
  };

  const navItems: Array<{ id: AdminModule; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-4 h-4" /> },
    { id: 'questions', label: 'VIQ, DQ & HBQ Questions', icon: <Layers className="w-4 h-4" /> },
    { id: 'requests', label: 'Question Requests', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'books', label: 'Manage 66 Books', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'illustrations', label: 'Illustrations', icon: <ImageIcon className="w-4 h-4" /> },
    { id: 'import_export', label: 'Import & Export', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'backup', label: 'Backup & Restore', icon: <Database className="w-4 h-4" /> },
    { id: 'users', label: 'User Management', icon: <Users className="w-4 h-4" /> },
    { id: 'ads', label: 'Ad Settings', icon: <Lock className="w-4 h-4" /> },
    { id: 'downloads', label: 'Downloads & Sync', icon: <Download className="w-4 h-4" /> },
    { id: 'ai_providers', label: 'AI Providers & Budget', icon: <Cpu className="w-4 h-4" /> },
    { id: 'logs', label: 'Activity & Security', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'settings', label: 'App Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Sidebar */}
      <aside className="lg:col-span-3 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3 space-y-2">
        {user && (
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60 space-y-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                Administrator Active
              </div>
              <div className="text-sm font-bold text-stone-900 dark:text-slate-100 truncate">
                {user.name}
              </div>
              <div className="text-[11px] text-stone-600 dark:text-slate-400 truncate">
                {user.email}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {onOpenAccount && (
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 text-[11px] font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>2FA &amp; Account</span>
                </button>
              )}
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              )}
            </div>
          </div>
        )}
        <div className="px-3 py-1.5 text-xs font-semibold text-stone-500 dark:text-slate-400">
          Admin CMS Modules
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setModule(item.id)}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 text-left transition-colors ${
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
      <div className="lg:col-span-9 space-y-5">
        {statusBanner && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
            <span>{statusBanner}</span>
            <button type="button" onClick={() => setStatusBanner('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {errorBanner && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-center justify-between">
            <span>{errorBanner}</span>
            <button type="button" onClick={() => setErrorBanner('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 1. OVERVIEW */}
        {module === 'overview' && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
              CMS Overview
            </h1>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Bible Books', val: overviewStats.total_books ?? 66 },
                { label: 'VIQ Questions', val: overviewStats.viq_total ?? 0 },
                { label: 'DQ Questions', val: overviewStats.dq_total ?? 0 },
                { label: 'HBQ Questions', val: overviewStats.hbq_total ?? 0 },
                { label: 'Published', val: overviewStats.published_questions ?? 0 },
                { label: 'Drafts', val: overviewStats.draft_questions ?? 0 },
                { label: 'Registered Users', val: overviewStats.registered_users ?? 0 },
                { label: 'Book Unlocks', val: overviewStats.total_book_unlocks ?? 0 },
                { label: 'Pending Requests', val: overviewStats.pending_requests ?? 0 },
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
                    <div key={act.activity_id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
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
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
                  Question Management (VIQ, DQ &amp; HBQ)
                </h1>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Very Important Questions (VIQ), Detailed Questions (DQ), and Whole Bible Questions (HBQ) are managed in strictly separate sections.
                </p>
              </div>
              <div className="inline-flex flex-wrap p-1 rounded-lg bg-stone-200/70 dark:bg-slate-800 gap-1">
                {(['VIQ', 'DQ', 'HBQ', 'ALL'] as Array<'ALL' | QuestionCategory>).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setQFilterCat(cat);
                      if (cat !== 'ALL') {
                        setFormCategory(cat);
                        if (cat !== 'HBQ' && formBookId === 'whole_bible') {
                          setFormBookId('genesis');
                        }
                      }
                    }}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-md text-xs font-semibold ${
                      qFilterCat === cat
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    {cat === 'VIQ'
                      ? 'VIQ · Very Important'
                      : cat === 'DQ'
                      ? 'DQ · Detailed Story'
                      : cat === 'HBQ'
                      ? 'HBQ · Whole Bible'
                      : 'All Categories'}
                  </button>
                ))}
              </div>
            </div>

            {/* Add / Edit Form */}
            <form
              onSubmit={handleSaveQuestion}
              className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                  {editingId ? 'Edit Question' : `Add New ${formCategory} Question`}
                </h2>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setFormQuestionText('');
                      setFormAnswerText('');
                    }}
                    className="text-xs text-stone-500 hover:underline"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  value={formBookId}
                  onChange={(e) => setFormBookId(e.target.value)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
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

                <select
                  value={formCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as QuestionCategory;
                    setFormCategory(nextCat);
                    if (nextCat !== 'HBQ' && formBookId === 'whole_bible') {
                      setFormBookId('genesis');
                    }
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                >
                  <option value="VIQ">VIQ (Very Important)</option>
                  <option value="DQ">DQ (Detailed Question)</option>
                  <option value="HBQ">HBQ (Whole Bible Question)</option>
                </select>

                <input
                  type="number"
                  min={1}
                  value={formNumber}
                  onChange={(e) => setFormNumber(Number(e.target.value))}
                  placeholder="Question #"
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs tabular-nums"
                />

                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as PublicationStatus)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                >
                  <option value="Published">Published</option>
                  <option value="Draft">Draft</option>
                </select>
              </div>

              <input
                type="text"
                value={formChapterRef}
                onChange={(e) => setFormChapterRef(e.target.value)}
                placeholder={
                  formCategory === 'HBQ'
                    ? 'Optional Scripture Reference for HBQ (e.g., उत्पत्ति ३:१५)'
                    : 'Scripture Reference (e.g., उत्पत्ति १:१)'
                }
                className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs font-nepali"
              />

              <textarea
                required
                rows={2}
                value={formQuestionText}
                onChange={(e) => setFormQuestionText(e.target.value)}
                placeholder="Nepali Question..."
                className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali"
              />
              <textarea
                required
                rows={3}
                value={formAnswerText}
                onChange={(e) => setFormAnswerText(e.target.value)}
                placeholder="Nepali Answer..."
                className="w-full px-3 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-nepali"
              />

              <button
                type="submit"
                className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{editingId ? 'Save Changes' : `Create ${formCategory} Question`}</span>
              </button>
            </form>

            {/* Filter & Bulk Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={qFilterBook}
                  onChange={(e) => setQFilterBook(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                >
                  <option value="ALL">All 66 Books + Whole Bible</option>
                  <option value="whole_bible">0. Whole Bible (HBQ)</option>
                  {books.map((b) => (
                    <option key={b.book_id} value={b.book_id}>
                      {b.book_order}. {b.english_name}
                    </option>
                  ))}
                </select>
                <select
                  value={qFilterStatus}
                  onChange={(e) => setQFilterStatus(e.target.value as any)}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Published">Published</option>
                  <option value="Draft">Draft</option>
                </select>
                <input
                  type="text"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder="Search questions..."
                  className="min-h-[36px] px-3 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                />
              </div>

              {selectedQIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleBulkAction('Publish')}
                    className="min-h-[32px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-xs font-medium"
                  >
                    Publish ({selectedQIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkAction('Draft')}
                    className="min-h-[32px] px-2.5 py-1 rounded-md bg-stone-700 text-white text-xs font-medium"
                  >
                    Set Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkAction('delete')}
                    className="min-h-[32px] px-2.5 py-1 rounded-md bg-red-600 text-white text-xs font-medium"
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>

            {/* Question List */}
            <div className="space-y-2.5">
              {questions.map((q) => {
                const book = bookMap.get(q.book_id);
                const checked = selectedQIds.has(q.question_id);
                return (
                  <div
                    key={q.question_id}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 flex items-start gap-3"
                  >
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
                      className="mt-1"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
                        {q.book_id === 'whole_bible' ? 'Whole Bible (HBQ)' : book?.english_name || q.book_id} · {q.category} #{q.question_number}
                        {q.chapter_ref ? ` · ${q.chapter_ref}` : ''} ·{' '}
                        <span
                          className={
                            q.publication_status === 'Published'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-amber-700 dark:text-amber-400 font-medium'
                          }
                        >
                          {q.publication_status}
                        </span>
                      </div>
                      <p className="font-nepali text-sm font-semibold text-stone-900 dark:text-slate-100">
                        {q.question_text}
                      </p>
                      <p className="font-nepali text-xs text-stone-600 dark:text-slate-300">
                        {q.answer_text}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditQuestion(q)}
                        className="px-2.5 py-1.5 rounded-md border border-stone-200 dark:border-slate-700 text-xs hover:bg-stone-50 dark:hover:bg-slate-800"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuestion(q.question_id)}
                        className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label="Delete question"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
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
                      className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
                        <span>
                          From {req.user_name} ({req.user_email}) ·{' '}
                          {req.book_id === 'whole_bible' ? 'Whole Bible (सम्पूर्ण बाइबल)' : book?.english_name || req.book_id} ·{' '}
                          <strong className="text-stone-900 dark:text-slate-100">{req.category}</strong>
                          {req.chapter_ref
                            ? ` · Ref: ${req.chapter_ref}`
                            : req.category === 'HBQ'
                            ? ' · No Scripture Ref (Optional for HBQ)'
                            : ''}
                        </span>
                        <span className="font-semibold">{req.status}</span>
                      </div>
                      <p className="font-nepali text-sm font-semibold text-stone-900 dark:text-slate-100">
                        {req.question_text}
                      </p>
                      <p className="font-nepali text-xs text-stone-600 dark:text-slate-300">
                        {req.answer_text}
                      </p>
                      {req.status === 'Pending' && (
                        <div className="pt-2 border-t border-stone-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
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
                            className="flex-1 min-h-[36px] px-3 py-1 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleReviewRequest(req, 'approve')}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve &amp; Publish ({req.category})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewRequest(req, 'reject')}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. MANAGE 66 BIBLE BOOKS */}
        {module === 'books' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
              Manage 66 Bible Books
            </h1>
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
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
                  {books.map((b) => (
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
                          onClick={() => handleBookUpdate(b.book_id, { is_free: !b.is_free })}
                          className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-xs disabled:opacity-50"
                        >
                          {b.is_free ? 'Free' : 'Premium'}
                        </button>
                      </td>
                      <td className="py-2.5 px-4">
                        <select
                          value={b.illustration_id}
                          onChange={(e) =>
                            handleBookUpdate(b.book_id, { illustration_id: e.target.value })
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
                        VIQ {b.published_viq_count ?? 0} / DQ {b.published_dq_count ?? 0} / HBQ {b.published_hbq_count ?? 0}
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
                          onClick={() => handleDeleteIllustration(ill.illustration_id)}
                          className="text-red-600 hover:underline"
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
                  className="text-xs"
                />
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        '/api/admin/template?format=xlsx',
                        'nepali_bible_quiz_template.xlsx'
                      ).catch(notifyErr)
                    }
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
                  >
                    Download XLSX Template
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        '/api/admin/template?format=csv',
                        'nepali_bible_quiz_template.csv'
                      ).catch(notifyErr)
                    }
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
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
                      void downloadAuthenticatedFile(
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
                      void downloadAuthenticatedFile(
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
                      void downloadAuthenticatedFile(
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
                      void downloadAuthenticatedFile(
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
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() =>
                  void downloadAuthenticatedFile(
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

        {/* 8. USER MANAGEMENT */}
        {module === 'users' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
              User Management
            </h1>
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <tr>
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">2FA</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {users.map((u) => (
                    <tr key={u.user_id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-stone-900 dark:text-slate-100">{u.name}</div>
                        <div className="text-stone-500">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 uppercase">{u.role}</td>
                      <td className="py-3 px-4">{u.two_factor_enabled ? 'Enabled' : 'Off'}</td>
                      <td className="py-3 px-4 capitalize">{u.account_status}</td>
                      <td className="py-3 px-4 flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateUser(u.user_id, {
                              account_status:
                                u.account_status === 'active' ? 'suspended' : 'active',
                            })
                          }
                          className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700"
                        >
                          {u.account_status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 9. ADVERTISEMENT SETTINGS & LIVE ADMOB TELEMETRY */}
        {module === 'ads' && (
          <div className="space-y-6">
            <form
              onSubmit={handleSaveAds}
              className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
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
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium hover:bg-stone-50 dark:hover:bg-slate-800"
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
                    className="flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-slate-800"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean((adForm as any)[item.key])}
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
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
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
                  onClick={loadAdStatus}
                  disabled={adStatusLoading}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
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
                      { label: 'Banner No-Fill / Fail', val: adStatusSnapshot.telemetry.banner_no_fill + adStatusSnapshot.telemetry.banner_failed },
                      { label: 'Rewarded Earned', val: adStatusSnapshot.telemetry.reward_earned },
                      { label: 'Rewarded No-Fill / Fail', val: adStatusSnapshot.telemetry.rewarded_no_fill + adStatusSnapshot.telemetry.rewarded_failed },
                      { label: 'SSV Callbacks Verified', val: adStatusSnapshot.telemetry.ssv_verified },
                      { label: 'Total Book Unlocks', val: adStatusSnapshot.total_unlocks },
                      { label: 'Active Challenges', val: adStatusSnapshot.pending_challenges },
                      { label: 'Unique SSV Tx', val: adStatusSnapshot.verified_ssv_count },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="p-3.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-100 dark:border-slate-800"
                      >
                        <div className="text-[11px] text-stone-500 dark:text-slate-400">{stat.label}</div>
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
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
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
                    <div>
                      <span className="font-mono-tabular text-stone-400 mr-2">{b.book_order}.</span>
                      <span className="font-nepali font-semibold text-stone-900 dark:text-slate-100">
                        {b.nepali_name}
                      </span>{' '}
                      <span className="text-stone-500">({b.english_name})</span>
                    </div>
                    <button
                      type="button"
                      disabled={b.book_id === 'genesis'}
                      onClick={() => handleBookUpdate(b.book_id, { is_free: !b.is_free })}
                      className={`px-3 py-1 rounded-md text-xs font-medium border ${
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

        {/* 10. DOWNLOAD MANAGEMENT */}
        {module === 'downloads' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
              Download Versions &amp; Integrity Checksums
            </h1>
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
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
                  {books.slice(0, 20).map((b) => (
                    <tr key={b.book_id}>
                      <td className="py-2.5 px-4 font-medium">
                        {b.nepali_name} ({b.english_name})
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
                          onClick={() => handleBookUpdate(b.book_id, { bumpVersion: true })}
                          className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700 inline-flex items-center gap-1"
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

        {/* 11. ACTIVITY & SECURITY LOGS */}
        {module === 'logs' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold">Security Audit Logs</h2>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {securityLogs.map((log) => (
                  <div
                    key={log.log_id}
                    className="p-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-100 dark:border-slate-800"
                  >
                    <div className="flex justify-between font-medium">
                      <span>{log.event_type}</span>
                      <span
                        className={
                          log.status === 'success'
                            ? 'text-emerald-600'
                            : 'text-red-600'
                        }
                      >
                        {log.status}
                      </span>
                    </div>
                    <div className="text-stone-500 mt-0.5">
                      {log.actor_email} · {log.details}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold">Admin Activity Logs</h2>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {activityLogs.map((log) => (
                  <div
                    key={log.activity_id}
                    className="p-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-100 dark:border-slate-800"
                  >
                    <div className="font-medium">{log.action}</div>
                    <div className="text-stone-500 mt-0.5">{log.details}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 11B. DUAL AI PROVIDERS & ZERO-BUDGET MONITOR */}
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
                  onClick={loadAiStatus}
                  disabled={aiLoading}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Status</span>
                </button>
                <button
                  type="button"
                  onClick={handleVerifyFreeModels}
                  disabled={aiLoading}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Verify :free Catalog</span>
                </button>
              </div>
            </div>

            {/* Zero-Budget Hard Lock Banner */}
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
                  {(aiStatusSnapshot.secondaryProviders || [aiStatusSnapshot.backupProvider]).join(', ')}
                </div>
              )}
            </div>

            {aiStatusSnapshot && (
              <>
                {/* Provider Status Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Primary FreeLLMAPI */}
                  {aiStatusSnapshot.providers.freellmapi && (
                    <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                            {aiStatusSnapshot.primaryProvider === 'freellmapi' ? 'Primary Provider' : 'Secondary Provider'}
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
                            {aiStatusSnapshot.providers.freellmapi.configured ? 'Yes (Server Secret)' : 'No'}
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

                  {/* Google Gemini */}
                  <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                          {aiStatusSnapshot.primaryProvider === 'gemini' ? 'Primary Provider' : 'Secondary Provider'}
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
                          {aiStatusSnapshot.providers.gemini.configured ? 'Yes (Server Secret)' : 'No'}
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

                  {/* Backup OpenRouter */}
                  <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                          {aiStatusSnapshot.backupProvider === 'openrouter' ? 'Backup Provider' : 'Primary Provider'}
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
                          {aiStatusSnapshot.providers.openrouter.configured ? 'Yes (Server Secret)' : 'No (Set OPENROUTER_API_KEY in .env)'}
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

                {/* Usage Counters & Recent Success/Error */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Total AI Requests', val: aiStatusSnapshot.counters.totalRequests },
                    { label: 'Auto Fallbacks', val: aiStatusSnapshot.counters.fallbackCount },
                    { label: 'Blocked Paid Models', val: aiStatusSnapshot.counters.blockedPaidAttempts },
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
                          {aiStatusSnapshot.lastSuccess.provider} · {aiStatusSnapshot.lastSuccess.model}
                        </div>
                        <div>
                          Latency: {aiStatusSnapshot.lastSuccess.latencyMs}ms ·{' '}
                          {new Date(aiStatusSnapshot.lastSuccess.timestamp).toLocaleString()}
                        </div>
                      </div>
                    ) : (
                      <div className="text-stone-400">No AI requests processed yet in this server run.</div>
                    )}
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5 text-xs">
                    <div className="font-semibold text-stone-900 dark:text-slate-100">
                      Configured OpenRouter Free Fallback List (:free)
                    </div>
                    <div className="space-y-1 font-mono-tabular text-[11px] text-stone-600 dark:text-slate-300">
                      {(aiVerifyInfo?.verifiedModels || aiStatusSnapshot.providers.openrouter.freeModels).map(
                        (m) => (
                          <div key={m} className="truncate">
                            • {m}
                          </div>
                        )
                      )}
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
            className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h1 className="text-xl font-bold text-stone-900 dark:text-slate-100">
              Application Settings &amp; Policies
            </h1>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={appForm.registration_enabled}
                  onChange={(e) =>
                    setAppForm((p) => ({ ...p, registration_enabled: e.target.checked }))
                  }
                />
                <span className="text-xs font-medium">Allow Public User Registration</span>
              </label>
              <label className="flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={appForm.ai_assistant_enabled}
                  onChange={(e) =>
                    setAppForm((p) => ({ ...p, ai_assistant_enabled: e.target.checked }))
                  }
                />
                <span className="text-xs font-medium">Enable Dual AI Bible Assistant (Free Tier)</span>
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
                  <option value="freellmapi">FreeLLMAPI (Primary) → Gemini &amp; OpenRouter (Secondary)</option>
                  <option value="gemini">Google Gemini (Primary) → OpenRouter &amp; FreeLLMAPI (Secondary)</option>
                  <option value="openrouter">OpenRouter (:free Primary) → Gemini &amp; FreeLLMAPI (Secondary)</option>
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
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Default Fast Free Lite)</option>
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Free Flash 4 Hydrogen)</option>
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
                  <option value="google/gemma-4-31b-it:free">google/gemma-4-31b-it:free</option>
                  <option value="google/gemma-4-26b-a4b-it:free">google/gemma-4-26b-a4b-it:free</option>
                  <option value="nvidia/nemotron-3.5-super-vl:free">nvidia/nemotron-3.5-super-vl:free</option>
                  <option value="baidu/ernie-5.5-flash-preview:free">baidu/ernie-5.5-flash-preview:free</option>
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

            {/* SMTP Settings Card for Real OTP Delivery */}
            <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-3">
              <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Real SMTP Email &amp; OTP Configuration (Gmail / Custom SMTP)
              </div>
              <p className="text-xs text-stone-600 dark:text-slate-300">
                Configure your SMTP server host, port, username, and App Password so real OTP verification emails are dispatched directly to your inbox.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">SMTP Host</span>
                  <input
                    type="text"
                    value={appForm.smtp_host || 'smtp.gmail.com'}
                    onChange={(e) => setAppForm((p) => ({ ...p, smtp_host: e.target.value }))}
                    placeholder="smtp.gmail.com"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">SMTP Port</span>
                  <input
                    type="number"
                    value={appForm.smtp_port || 465}
                    onChange={(e) => setAppForm((p) => ({ ...p, smtp_port: Number(e.target.value) || 465 }))}
                    placeholder="465"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">SMTP Username / Email</span>
                  <input
                    type="email"
                    value={appForm.smtp_user || 'jonudon887@gmail.com'}
                    onChange={(e) => setAppForm((p) => ({ ...p, smtp_user: e.target.value }))}
                    placeholder="jonudon887@gmail.com"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">SMTP App Password</span>
                  <input
                    type="password"
                    value={appForm.smtp_pass || ''}
                    onChange={(e) => setAppForm((p) => ({ ...p, smtp_pass: e.target.value }))}
                    placeholder="16-character Gmail App Password"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 text-xs font-mono-tabular"
                  />
                </label>
              </div>
              <div>
                <button
                  type="button"
                  disabled={testingSmtp}
                  onClick={handleTestSmtp}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-stone-900 dark:bg-amber-700 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {testingSmtp ? 'Testing SMTP Connection...' : 'Test SMTP Connection & Send Test Email'}
                </button>
              </div>
            </div>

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
  );
};
