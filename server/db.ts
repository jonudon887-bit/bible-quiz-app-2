import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  ActivityLog,
  AdSettings,
  AiProviderId,
  AppSettings,
  BibleBook,
  BibleIllustration,
  BookmarkItem,
  QuestionCategory,
  QuestionCorrectionReport,
  QuestionRequest,
  QuizQuestion,
  ReadingHistoryItem,
  RewardSessionChallenge,
} from '../src/types.ts';
import { ADMOB_TEST_IDS } from './admobService.ts';
import {
  BUILTIN_ILLUSTRATIONS,
  INITIAL_BIBLE_BOOKS,
  INITIAL_QUESTIONS,
} from '../src/data/bibleBooksData.ts';
import { AS } from '../src/config/adminSwitch.ts';

export interface StoredUnlock {
  unlock_id: string;
  subject_id: string; // installation_id
  book_id: string;
  reward_verification_id: string;
  unlocked_at: string;
}

export interface DatabaseState {
  books: BibleBook[];
  questions: QuizQuestion[];
  unlocks: StoredUnlock[];
  requests: QuestionRequest[];
  corrections: QuestionCorrectionReport[];
  illustrations: BibleIllustration[];
  bookmarks: Array<BookmarkItem & { user_id: string }>;
  history: Array<ReadingHistoryItem & { user_id: string }>;
  activity_logs: ActivityLog[];
  ad_settings: AdSettings;
  app_settings: AppSettings;
  used_reward_tokens: string[];
  pending_reward_sessions: RewardSessionChallenge[];
  verified_ssv_transactions: string[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'bible_quiz_db.json');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads', 'illustrations');

const DEFAULT_AD_SETTINGS: AdSettings = {
  ads_enabled: (process.env.ADS_ENABLED || 'true').trim().toLowerCase() !== 'false',
  test_mode: (process.env.ADS_TEST_MODE || 'true').trim().toLowerCase() !== 'false',
  banner_enabled: true,
  rewarded_enabled: true,
  app_id: (process.env.ADMOB_APP_ID || ADMOB_TEST_IDS.APP_ID).trim(),
  banner_ad_unit_id: (process.env.ADMOB_BANNER_AD_UNIT_ID || ADMOB_TEST_IDS.BANNER_AD_UNIT_ID).trim(),
  rewarded_ad_unit_id: (process.env.ADMOB_REWARDED_AD_UNIT_ID || ADMOB_TEST_IDS.REWARDED_AD_UNIT_ID).trim(),
  child_directed_treatment: false,
  under_age_of_consent: false,
  strict_ssv_required: (process.env.ADMOB_STRICT_SSV || 'false').trim().toLowerCase() === 'true',
};

export const DEFAULT_OPENROUTER_FREE_MODELS = [
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'baidu/ernie-5.5-flash-preview:free',
];

function getEnvAdminDashboardOverride(): boolean | null {
  const raw = (process.env.ADMIN_DASHBOARD_ENABLED || '').trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'on') return true;
  if (raw === 'false' || raw === '0' || raw === 'off') return false;
  return null;
}

const DEFAULT_APP_SETTINGS: AppSettings = {
  app_name: 'Nepali Bible Quiz App',
  admin_dashboard_enabled: AS() && (getEnvAdminDashboardOverride() ?? true),
  ai_assistant_enabled: true,
  ai_provider: 'gemini',
  freellmapi_model: process.env.FREELLMAPI_MODEL || 'auto',
  gemini_model: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  openrouter_model: process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_FREE_MODELS[0],
  openrouter_free_models: [...DEFAULT_OPENROUTER_FREE_MODELS],
  support_email: 'support@nepalibiblequiz.org',
  privacy_policy_text:
    'We respect your privacy. All 66 Nepali Bible books and quiz categories (VIQ, DQ, HBQ) are accessible freely without creating an account or signing in. Bookmarks, reading progress, and preferences are saved locally on your device.\n\nAdvertising & Consent (Google AdMob & UMP): On Android, this app displays non-intrusive anchored adaptive banner ads and optional user-initiated rewarded video ads via Google Mobile Ads SDK (AdMob) to support free distribution. Google AdMob may process your device Advertising ID, IP address, and ad interaction metrics under your Google User Messaging Platform (UMP) consent choices. You may review or withdraw ad personalization consent at any time from Settings -> Manage Ad Privacy & Consent. Genesis (उत्पत्ति) is always ad-free and free offline.',
  terms_text:
    'This application provides Nepali Protestant Bible quiz questions and study notes across all 66 books for personal devotion, fellowship, children, and church quiz preparation. Content may be downloaded for offline personal use. Redistribution of bulk database exports without permission is prohibited. Question requests submitted by readers are reviewed by administrators prior to publication.',
  about_text:
    'Nepali Bible Quiz App organizes all 66 books of the Protestant Bible from Genesis (उत्पत्ति) to Revelation (प्रकाश) into three clearly separated study tracks: Very Important Questions (VIQ) for church quizzes, Detailed Questions (DQ) for deeper biblical story understanding, and Whole Bible Questions (HBQ) covering cross-Bible themes and general scripture knowledge.',
  global_font_size: 18,
};

const NEPALI_DIGIT_MAP: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function nepaliDigitsToAscii(input: string): string {
  return String(input ?? '').replace(/[०-९]/g, (ch) => NEPALI_DIGIT_MAP[ch] ?? ch);
}

export interface ScriptureSortKey {
  tier: number; // 0 = परिचय/Intro, 1 = Chapter:Verse, 2 = Other/Empty
  chapter: number;
  verse: number;
  verseEnd: number;
}

export function parseScriptureSortKey(chapterRef?: string): ScriptureSortKey {
  const norm = nepaliDigitsToAscii(chapterRef || '').trim().toLowerCase();
  if (!norm) {
    return {
      tier: 2,
      chapter: Number.MAX_SAFE_INTEGER,
      verse: Number.MAX_SAFE_INTEGER,
      verseEnd: Number.MAX_SAFE_INTEGER,
    };
  }
  if (norm.includes('परिचय') || /\b(intro|introduction|preface)\b/.test(norm)) {
    return { tier: 0, chapter: 0, verse: 0, verseEnd: 0 };
  }
  const chapVerseMatch = norm.match(/(\d+)\s*[:：]\s*(\d+)(?:\s*[-–—]\s*(\d+))?/);
  if (chapVerseMatch) {
    const ch = Number(chapVerseMatch[1]) || 0;
    const vs = Number(chapVerseMatch[2]) || 0;
    const ve = chapVerseMatch[3] ? Number(chapVerseMatch[3]) || vs : vs;
    return { tier: 1, chapter: ch, verse: vs, verseEnd: ve };
  }
  const withoutBookPrefix = norm.replace(/^[1-3]\s+[a-z\u0900-\u097f\-]+\s*/i, '');
  const chapOnlyMatch = withoutBookPrefix.match(/(\d+)/);
  if (chapOnlyMatch) {
    const ch = Number(chapOnlyMatch[1]) || 0;
    return { tier: 1, chapter: ch, verse: 0, verseEnd: 0 };
  }
  return {
    tier: 2,
    chapter: Number.MAX_SAFE_INTEGER,
    verse: Number.MAX_SAFE_INTEGER,
    verseEnd: Number.MAX_SAFE_INTEGER,
  };
}

export function compareQuestionsByScriptureRef(a: QuizQuestion, b: QuizQuestion): number {
  const ka = parseScriptureSortKey(a.chapter_ref);
  const kb = parseScriptureSortKey(b.chapter_ref);
  if (ka.tier !== kb.tier) return ka.tier - kb.tier;
  if (ka.chapter !== kb.chapter) return ka.chapter - kb.chapter;
  if (ka.verse !== kb.verse) return ka.verse - kb.verse;
  if (ka.verseEnd !== kb.verseEnd) return ka.verseEnd - kb.verseEnd;
  const createdDiff = (a.created_at || '').localeCompare(b.created_at || '');
  if (createdDiff !== 0) return createdDiff;
  if (a.question_number !== b.question_number) return a.question_number - b.question_number;
  return a.question_id.localeCompare(b.question_id);
}

function createInitialState(): DatabaseState {
  return {
    books: INITIAL_BIBLE_BOOKS.map((b) => ({ ...b })),
    questions: INITIAL_QUESTIONS.map((q) => ({ ...q })),
    unlocks: [],
    requests: [],
    corrections: [],
    illustrations: BUILTIN_ILLUSTRATIONS.map((i) => ({ ...i })),
    bookmarks: [],
    history: [],
    activity_logs: [],
    ad_settings: { ...DEFAULT_AD_SETTINGS },
    app_settings: { ...DEFAULT_APP_SETTINGS },
    used_reward_tokens: [],
    pending_reward_sessions: [],
    verified_ssv_transactions: [],
  };
}

export interface EnvValidationReport {
  freellmapiApiKeyConfigured: boolean;
  freellmapiBaseUrl: string;
  freellmapiModel: string;
  geminiApiKeyConfigured: boolean;
  geminiModel: string;
  openrouterApiKeyConfigured: boolean;
  openrouterModel: string;
  primaryProvider: AiProviderId;
  backupProvider: AiProviderId;
  allowPaidModels: false;
  warnings: string[];
}

export function validateEnvironmentConfig(): EnvValidationReport {
  const warnings: string[] = [];
  const rawFreellmKey = (process.env.FREELLMAPI_API_KEY || '').trim();
  const freellmapiApiKeyConfigured = Boolean(
    rawFreellmKey && rawFreellmKey !== 'MY_FREELLMAPI_API_KEY'
  );
  const freellmapiBaseUrl = (process.env.FREELLMAPI_BASE_URL || 'http://localhost:3001/v1')
    .trim()
    .replace(/\/+$/, '');
  const freellmapiModel = (process.env.FREELLMAPI_MODEL || 'auto').trim() || 'auto';
  if (!freellmapiApiKeyConfigured) {
    warnings.push('FREELLMAPI_API_KEY is not configured.');
  }

  const rawKey = (process.env.GEMINI_API_KEY || '').trim();
  const rawBackupKey = (process.env.GEMINI_BACKUP_API_KEY || '').trim();
  const geminiApiKeyConfigured = Boolean(
    (rawKey && rawKey !== 'MY_GEMINI_API_KEY' && !rawKey.startsWith('freellmapi-')) ||
      (rawBackupKey &&
        rawBackupKey !== 'MY_GEMINI_API_KEY' &&
        !rawBackupKey.startsWith('freellmapi-'))
  );
  if (!geminiApiKeyConfigured) {
    warnings.push('GEMINI_API_KEY is missing or still set to placeholder.');
  }

  const rawModel = (process.env.GEMINI_MODEL || '').trim();
  const validModel = rawModel && /^[a-zA-Z0-9._-]+$/.test(rawModel);
  if (rawModel && !validModel) {
    warnings.push('GEMINI_MODEL format is invalid; falling back to gemini-3.1-flash-lite.');
  }
  const geminiModel =
    validModel &&
    rawModel.toLowerCase() !== 'gemini-2.5-flash' &&
    rawModel.toLowerCase() !== 'gemini-2.5-flash-lite'
      ? rawModel
      : 'gemini-3.1-flash-lite';

  const rawOrKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const openrouterApiKeyConfigured = Boolean(
    rawOrKey && rawOrKey !== 'MY_OPENROUTER_API_KEY'
  );
  if (!openrouterApiKeyConfigured) {
    warnings.push('OPENROUTER_API_KEY is not configured; OpenRouter secondary fallback unavailable until set.');
  }

  const rawOrModel = (process.env.OPENROUTER_MODEL || '').trim();
  let openrouterModel = DEFAULT_OPENROUTER_FREE_MODELS[0];
  if (rawOrModel) {
    if (rawOrModel === 'openrouter/free' || rawOrModel.endsWith(':free')) {
      openrouterModel = rawOrModel;
    } else {
      warnings.push(
        `OPENROUTER_MODEL "${rawOrModel}" does not end with ":free" and was blocked by zero-budget policy.`
      );
    }
  }

  const rawPrimary = (process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase();
  const freeLlmConfigured = Boolean(process.env.FREELLMAPI_API_KEY && process.env.FREELLMAPI_API_KEY.trim() !== 'MY_FREELLMAPI_API_KEY');
  const primaryProvider: AiProviderId =
    rawPrimary === 'gemini' || rawPrimary === 'openrouter' || rawPrimary === 'freellmapi'
      ? (rawPrimary as AiProviderId)
      : freeLlmConfigured
      ? 'freellmapi'
      : 'gemini';
  const backupProvider: AiProviderId =
    primaryProvider === 'freellmapi'
      ? 'gemini'
      : primaryProvider === 'gemini'
      ? 'openrouter'
      : 'gemini';

  if ((process.env.AI_ALLOW_PAID_MODELS || '').trim().toLowerCase() === 'true') {
    warnings.push('AI_ALLOW_PAID_MODELS=true was ignored because zero-budget free-models-only mode is enforced.');
  }

  return {
    freellmapiApiKeyConfigured,
    freellmapiBaseUrl,
    freellmapiModel,
    geminiApiKeyConfigured,
    geminiModel,
    openrouterApiKeyConfigured,
    openrouterModel,
    primaryProvider,
    backupProvider,
    allowPaidModels: false,
    warnings,
  };
}

export interface BookBundleMeta {
  viq: QuizQuestion[];
  dq: QuizQuestion[];
  hbq: QuizQuestion[];
  checksum: string;
  byteSize: number;
}

class BibleDatabase {
  private state: DatabaseState;
  private bundleCache = new Map<string, BookBundleMeta>();

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): DatabaseState {
    if (!fs.existsSync(DB_FILE)) {
      const initial = createInitialState();
      this.writeStateToDisk(initial);
      return initial;
    }
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DatabaseState> & {
        app_settings?: Record<string, unknown>;
      };
      const base = createInitialState();
      const rawAppSettings = (parsed.app_settings ?? {}) as Record<string, unknown>;
      const mergedAppSettings: AppSettings = {
        ...DEFAULT_APP_SETTINGS,
        app_name:
          typeof rawAppSettings.app_name === 'string' && rawAppSettings.app_name.trim()
            ? rawAppSettings.app_name
            : DEFAULT_APP_SETTINGS.app_name,
        admin_dashboard_enabled:
          typeof rawAppSettings.admin_dashboard_enabled === 'boolean'
            ? rawAppSettings.admin_dashboard_enabled
            : DEFAULT_APP_SETTINGS.admin_dashboard_enabled,
        ai_assistant_enabled:
          typeof rawAppSettings.ai_assistant_enabled === 'boolean'
            ? rawAppSettings.ai_assistant_enabled
            : DEFAULT_APP_SETTINGS.ai_assistant_enabled,
        ai_provider:
          rawAppSettings.ai_provider === 'gemini' ||
          rawAppSettings.ai_provider === 'openrouter' ||
          (rawAppSettings.ai_provider === 'freellmapi' && Boolean(process.env.FREELLMAPI_API_KEY && process.env.FREELLMAPI_API_KEY !== 'MY_FREELLMAPI_API_KEY'))
            ? rawAppSettings.ai_provider
            : 'gemini',
        freellmapi_model:
          typeof rawAppSettings.freellmapi_model === 'string' && rawAppSettings.freellmapi_model.trim()
            ? rawAppSettings.freellmapi_model
            : DEFAULT_APP_SETTINGS.freellmapi_model,
        gemini_model:
          typeof rawAppSettings.gemini_model === 'string' && rawAppSettings.gemini_model.trim()
            ? rawAppSettings.gemini_model
            : DEFAULT_APP_SETTINGS.gemini_model,
        openrouter_model:
          typeof rawAppSettings.openrouter_model === 'string' && rawAppSettings.openrouter_model.trim()
            ? rawAppSettings.openrouter_model
            : DEFAULT_APP_SETTINGS.openrouter_model,
        openrouter_free_models: Array.isArray(rawAppSettings.openrouter_free_models)
          ? (rawAppSettings.openrouter_free_models as string[])
          : [...DEFAULT_OPENROUTER_FREE_MODELS],
        support_email:
          typeof rawAppSettings.support_email === 'string' && rawAppSettings.support_email.trim()
            ? rawAppSettings.support_email
            : DEFAULT_APP_SETTINGS.support_email,
        privacy_policy_text:
          typeof rawAppSettings.privacy_policy_text === 'string' &&
          rawAppSettings.privacy_policy_text.includes('AdMob') &&
          !rawAppSettings.privacy_policy_text.includes('When you sign in')
            ? rawAppSettings.privacy_policy_text
            : DEFAULT_APP_SETTINGS.privacy_policy_text,
        terms_text:
          typeof rawAppSettings.terms_text === 'string' &&
          rawAppSettings.terms_text.trim() &&
          !rawAppSettings.terms_text.includes('signed-in users')
            ? rawAppSettings.terms_text
            : DEFAULT_APP_SETTINGS.terms_text,
        about_text:
          typeof rawAppSettings.about_text === 'string' && rawAppSettings.about_text.trim()
            ? rawAppSettings.about_text
            : DEFAULT_APP_SETTINGS.about_text,
        global_font_size:
          typeof rawAppSettings.global_font_size === 'number' &&
          Number.isFinite(rawAppSettings.global_font_size)
            ? Math.min(35, Math.max(14, Math.round(rawAppSettings.global_font_size)))
            : DEFAULT_APP_SETTINGS.global_font_size,
      };

      const envOverride = getEnvAdminDashboardOverride();
      if (!AS()) {
        mergedAppSettings.admin_dashboard_enabled = false;
      } else if (envOverride !== null) {
        mergedAppSettings.admin_dashboard_enabled = envOverride;
      }

      if (
        !mergedAppSettings.gemini_model ||
        mergedAppSettings.gemini_model === 'gemini-2.5-flash' ||
        mergedAppSettings.gemini_model === 'gemini-2.5-flash-lite'
      ) {
        mergedAppSettings.gemini_model = 'gemini-3.1-flash-lite';
      }
      if (process.env.GEMINI_MODEL && /^[a-zA-Z0-9._-]+$/.test(process.env.GEMINI_MODEL.trim())) {
        const envGm = process.env.GEMINI_MODEL.trim();
        mergedAppSettings.gemini_model =
          envGm === 'gemini-2.5-flash' || envGm === 'gemini-2.5-flash-lite'
            ? 'gemini-3.1-flash-lite'
            : envGm;
      }
      if (
        process.env.OPENROUTER_MODEL &&
        (process.env.OPENROUTER_MODEL.trim() === 'openrouter/free' ||
          process.env.OPENROUTER_MODEL.trim().endsWith(':free'))
      ) {
        mergedAppSettings.openrouter_model = process.env.OPENROUTER_MODEL.trim();
      }
      if (
        !mergedAppSettings.openrouter_model ||
        (mergedAppSettings.openrouter_model !== 'openrouter/free' &&
          !mergedAppSettings.openrouter_model.endsWith(':free'))
      ) {
        mergedAppSettings.openrouter_model = DEFAULT_OPENROUTER_FREE_MODELS[0];
      }
      mergedAppSettings.openrouter_free_models = Array.from(
        new Set([
          ...DEFAULT_OPENROUTER_FREE_MODELS,
          ...mergedAppSettings.openrouter_free_models.filter(
            (m) => typeof m === 'string' && (m.trim() === 'openrouter/free' || m.trim().endsWith(':free'))
          ),
        ])
      );

      const mergedAdSettings: AdSettings = {
        ...DEFAULT_AD_SETTINGS,
        ...(parsed.ad_settings || {}),
      };
      if (
        mergedAdSettings.test_mode &&
        mergedAdSettings.banner_ad_unit_id === 'ca-app-pub-3940256099942544/6300978111'
      ) {
        mergedAdSettings.banner_ad_unit_id = ADMOB_TEST_IDS.BANNER_AD_UNIT_ID;
      }

      const loadedQuestions = Array.isArray(parsed.questions) ? parsed.questions : base.questions;
      const shouldSeedStarterHbq =
        Array.isArray(parsed.questions) &&
        !parsed.questions.some((q) => q.category === 'HBQ') &&
        !mergedAppSettings.about_text.includes('HBQ');
      if (shouldSeedStarterHbq) {
        const starterHbq = INITIAL_QUESTIONS.filter((q) => q.category === 'HBQ').map((q) => ({ ...q }));
        loadedQuestions.push(...starterHbq);
        mergedAppSettings.about_text = DEFAULT_APP_SETTINGS.about_text;
      }

      return {
        books: (parsed.books && parsed.books.length === 66 ? parsed.books : base.books).map((b) => ({ ...b, is_free: true })),
        questions: loadedQuestions,
        unlocks: Array.isArray(parsed.unlocks) ? parsed.unlocks : [],
        requests: Array.isArray(parsed.requests) ? parsed.requests : [],
        corrections: Array.isArray(parsed.corrections) ? parsed.corrections : [],
        illustrations:
          parsed.illustrations && parsed.illustrations.length > 0
            ? parsed.illustrations
            : base.illustrations,
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        activity_logs: Array.isArray(parsed.activity_logs) ? parsed.activity_logs : [],
        ad_settings: mergedAdSettings,
        app_settings: mergedAppSettings,
        used_reward_tokens: Array.isArray(parsed.used_reward_tokens) ? parsed.used_reward_tokens : [],
        pending_reward_sessions: Array.isArray(parsed.pending_reward_sessions)
          ? parsed.pending_reward_sessions
          : [],
        verified_ssv_transactions: Array.isArray(parsed.verified_ssv_transactions)
          ? parsed.verified_ssv_transactions
          : [],
      };
    } catch {
      const initial = createInitialState();
      this.writeStateToDisk(initial);
      return initial;
    }
  }

  private writeStateToDisk(nextState: DatabaseState) {
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(nextState, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  }

  public getState(): DatabaseState {
    return this.state;
  }

  public isAdminDashboardEnabled(): boolean {
    if (!AS()) return false;
    const override = getEnvAdminDashboardOverride();
    if (override !== null) return override;
    return this.state.app_settings.admin_dashboard_enabled !== false;
  }

  public save() {
    this.bundleCache.clear();
    this.writeStateToDisk(this.state);
  }

  public replaceState(nextState: DatabaseState) {
    this.bundleCache.clear();
    this.state = nextState;
    this.writeStateToDisk(this.state);
  }

  public computeBookBundleMeta(bookId: string): BookBundleMeta {
    const cached = this.bundleCache.get(bookId);
    if (cached) return cached;

    const viq: QuizQuestion[] = [];
    const dq: QuizQuestion[] = [];
    const hbq: QuizQuestion[] = [];
    for (const q of this.state.questions) {
      if (q.book_id !== bookId || q.publication_status !== 'Published') continue;
      if (q.category === 'VIQ') viq.push(q);
      else if (q.category === 'DQ') dq.push(q);
      else if (q.category === 'HBQ') hbq.push(q);
    }
    viq.sort((a, b) => a.question_number - b.question_number || compareQuestionsByScriptureRef(a, b));
    dq.sort((a, b) => a.question_number - b.question_number || compareQuestionsByScriptureRef(a, b));
    hbq.sort((a, b) => a.question_number - b.question_number || compareQuestionsByScriptureRef(a, b));

    const payload = JSON.stringify({
      book_id: bookId,
      viq: viq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      dq: dq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      hbq: hbq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
    });
    const checksum = crypto.createHash('sha256').update(payload).digest('hex');
    const byteSize = Buffer.byteLength(payload, 'utf-8');
    const meta = { viq, dq, hbq, checksum, byteSize };
    this.bundleCache.set(bookId, meta);
    return meta;
  }

  public resequenceGroup(bookId: string, category: QuestionCategory): QuizQuestion[] {
    const group = this.state.questions.filter(
      (q) => q.book_id === bookId && q.category === category
    );
    group.sort(compareQuestionsByScriptureRef);
    const now = new Date().toISOString();
    group.forEach((q, idx) => {
      const nextNum = idx + 1;
      if (q.question_number !== nextNum) {
        q.question_number = nextNum;
        q.updated_at = now;
      }
    });
    return group;
  }

  public logActivity(action: string, targetId: string, details: string) {
    this.state.activity_logs.unshift({
      activity_id: `act_${crypto.randomUUID().slice(0, 8)}`,
      admin_id: 'owner',
      admin_email: 'admin',
      action,
      target_id: targetId,
      details,
      timestamp: new Date().toISOString(),
    });
    if (this.state.activity_logs.length > 500) {
      this.state.activity_logs = this.state.activity_logs.slice(0, 500);
    }
    this.writeStateToDisk(this.state);
  }
}

export const db = new BibleDatabase();
