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
  QuestionRequest,
  QuizQuestion,
  ReadingHistoryItem,
  RewardSessionChallenge,
  SecurityLog,
  UserPreferences,
  UserRole,
} from '../src/types.ts';
import { ADMOB_TEST_IDS } from './admobService.ts';
import {
  BUILTIN_ILLUSTRATIONS,
  INITIAL_BIBLE_BOOKS,
  INITIAL_QUESTIONS,
} from '../src/data/bibleBooksData.ts';

export interface StoredUser {
  user_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  account_status: 'active' | 'suspended';
  two_factor_enabled: boolean;
  two_factor_secret?: string;
  reset_token?: string;
  reset_token_expires?: number;
  otp_code?: string;
  otp_expires?: number;
  otp_last_sent_at?: number;
  created_at: string;
  preferences: UserPreferences;
}

export interface StoredUnlock {
  unlock_id: string;
  subject_id: string; // user_id or installation_id
  book_id: string;
  reward_verification_id: string;
  unlocked_at: string;
}

export interface AdminDeviceRecord {
  installation_id: string;
  device_token: string;
  device_type: 'pc' | 'mobile';
  user_agent_hash: string;
  registered_at: string;
  last_active_at: string;
}

export interface DatabaseState {
  books: BibleBook[];
  questions: QuizQuestion[];
  users: StoredUser[];
  unlocks: StoredUnlock[];
  admin_devices: AdminDeviceRecord[];
  requests: QuestionRequest[];
  illustrations: BibleIllustration[];
  bookmarks: Array<BookmarkItem & { user_id: string }>;
  history: Array<ReadingHistoryItem & { user_id: string }>;
  activity_logs: ActivityLog[];
  security_logs: SecurityLog[];
  ad_settings: AdSettings;
  app_settings: AppSettings;
  used_reward_tokens: string[];
  pending_reward_sessions: RewardSessionChallenge[];
  verified_ssv_transactions: string[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'bible_quiz_db.json');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads', 'illustrations');

const DEFAULT_PREFS: UserPreferences = {
  reading_mode: 'indirect',
  theme: 'light',
  font_size: 18,
  search_category_pref: 'ALL',
};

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

const DEFAULT_APP_SETTINGS: AppSettings = {
  app_name: 'Nepali Bible Quiz App',
  registration_enabled: true,
  ai_assistant_enabled: true,
  ai_provider: 'freellmapi',
  freellmapi_model: process.env.FREELLMAPI_MODEL || 'auto',
  gemini_model: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  openrouter_model: process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_FREE_MODELS[0],
  openrouter_free_models: [...DEFAULT_OPENROUTER_FREE_MODELS],
  support_email: 'support@nepalibiblequiz.org',
  smtp_host: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtp_port: Number(process.env.SMTP_PORT || 465),
  smtp_user: process.env.SMTP_USER || process.env.GMAIL_USER || 'jonudon887@gmail.com',
  smtp_pass: process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '',
  smtp_sender_email: process.env.SMTP_SENDER || 'jonudon887@gmail.com',
  email_verification_enabled: true,
  privacy_policy_text:
    'We respect your privacy. Genesis (उत्पत्ति) is available offline and ad-free without creating an account. When you sign in to submit question requests, sync bookmarks, or store unlocked Bible books across devices using Firebase Cloud Firestore, we store your account profile, reading preferences, book unlock status, and offline download records.\n\nAdvertising & Consent (Google AdMob & UMP): On Android, this app displays non-intrusive anchored adaptive banner ads and optional user-initiated rewarded video ads via Google Mobile Ads SDK (AdMob) to support free distribution. Google AdMob may process your device Advertising ID, IP address, and ad interaction metrics under your Google User Messaging Platform (UMP) consent choices. You may review or withdraw ad personalization consent at any time from Settings -> Manage Ad Privacy & Consent. This app is intended for a general Christian audience and is not directed to children under 13 (COPPA tagForChildDirectedTreatment = false). Rewarded advertisement verification uses non-identifying verification challenge IDs and Google AdMob Server-Side Verification (SSV) signatures. You may export or permanently delete your account and associated personal data at any time from Settings.',
  terms_text:
    'This application provides Nepali Protestant Bible quiz questions and study notes across all 66 books for personal devotion, fellowship, and church quiz preparation. Content may be downloaded for offline personal use. Redistribution of bulk database exports without permission is prohibited. Question requests submitted by signed-in users are reviewed by administrators prior to publication.',
  about_text:
    'Nepali Bible Quiz App organizes all 66 books of the Protestant Bible from Genesis (उत्पत्ति) to Revelation (प्रकाश) into three clearly separated study tracks: Very Important Questions (VIQ) for church quizzes, Detailed Questions (DQ) for deeper biblical story understanding, and Whole Bible Questions (HBQ) covering cross-Bible themes and general scripture knowledge.',
};

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

// RFC 6238 TOTP implementation (Base32 + HMAC-SHA1)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(length = 20): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += BASE32_ALPHABET[bytes[i] % 32];
  }
  return out;
}

function base32Decode(secret: string): Buffer {
  const cleaned = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

export function generateTotpCode(secret: string, counterOffset = 0): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + counterOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, token: string): boolean {
  const normalized = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

function ensurePermanentAdmin(users: StoredUser[]) {
  const permanentEmail = 'jonudon887@gmail.com';
  const existing = users.find((u) => u.email === permanentEmail);
  if (!existing) {
    users.push({
      user_id: 'usr_admin_jonu',
      name: 'Jonu Administrator',
      email: permanentEmail,
      password_hash: hashPassword('Adminjonulovesusma#@1435'),
      role: 'admin',
      account_status: 'active',
      two_factor_enabled: false,
      created_at: new Date().toISOString(),
      preferences: { ...DEFAULT_PREFS },
    });
  } else {
    existing.role = 'admin';
    existing.account_status = 'active';
    existing.password_hash = hashPassword('Adminjonulovesusma#@1435');
  }
}

function createInitialState(): DatabaseState {
  const users: StoredUser[] = [];
  ensurePermanentAdmin(users);

  return {
    books: INITIAL_BIBLE_BOOKS.map((b) => ({ ...b })),
    questions: INITIAL_QUESTIONS.map((q) => ({ ...q })),
    users,
    unlocks: [],
    admin_devices: [],
    requests: [],
    illustrations: BUILTIN_ILLUSTRATIONS.map((i) => ({ ...i })),
    bookmarks: [],
    history: [],
    activity_logs: [],
    security_logs: [],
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
  sessionSecretConfigured: boolean;
  adminEnvConfigured: boolean;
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
  const normalizedEnvGemini =
    validModel &&
    rawModel.toLowerCase() !== 'gemini-2.5-flash' &&
    rawModel.toLowerCase() !== 'gemini-2.5-flash-lite'
      ? rawModel
      : 'gemini-3.1-flash-lite';
  const geminiModel = normalizedEnvGemini;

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
  const primaryProvider: AiProviderId =
    rawPrimary === 'gemini' || rawPrimary === 'openrouter' || rawPrimary === 'freellmapi'
      ? (rawPrimary as AiProviderId)
      : 'freellmapi';
  const backupProvider: AiProviderId =
    primaryProvider === 'freellmapi'
      ? 'gemini'
      : primaryProvider === 'gemini'
      ? 'openrouter'
      : 'gemini';

  if ((process.env.AI_ALLOW_PAID_MODELS || '').trim().toLowerCase() === 'true') {
    warnings.push('AI_ALLOW_PAID_MODELS=true was ignored because zero-budget free-models-only mode is enforced.');
  }

  const rawSecret = (process.env.SESSION_SECRET || '').trim();
  const sessionSecretConfigured = Boolean(
    rawSecret && rawSecret !== 'MY_SESSION_SECRET' && rawSecret.length >= 16
  );
  if (!sessionSecretConfigured) {
    warnings.push(
      'SESSION_SECRET is missing or shorter than 16 characters; using derived runtime secret.'
    );
  }

  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  const hasAnyAdminEnv = Boolean(adminEmail || adminPassword);
  let adminEnvConfigured = false;
  if (hasAnyAdminEnv) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
      warnings.push('ADMIN_EMAIL is not a valid email address.');
    } else if (adminPassword.length < 8) {
      warnings.push('ADMIN_PASSWORD must be at least 8 characters long.');
    } else {
      adminEnvConfigured = true;
    }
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
    sessionSecretConfigured,
    adminEnvConfigured,
    warnings,
  };
}

class BibleDatabase {
  private state: DatabaseState;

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
      const parsed = JSON.parse(raw) as Partial<DatabaseState>;
      const base = createInitialState();
      const mergedAppSettings = {
        ...DEFAULT_APP_SETTINGS,
        ...(parsed.app_settings || {}),
      } as AppSettings;
      // Migrate legacy DB defaults cleanly so FreeLLMAPI becomes primary provider and unavailable Gemini 2.5 models upgrade
      let settingsMigrated = false;
      if (!parsed.app_settings || !('freellmapi_model' in parsed.app_settings)) {
        mergedAppSettings.ai_provider = 'freellmapi';
        mergedAppSettings.freellmapi_model = (process.env.FREELLMAPI_MODEL || 'auto').trim() || 'auto';
        settingsMigrated = true;
      }
      if (
        !mergedAppSettings.gemini_model ||
        mergedAppSettings.gemini_model === 'gemini-2.5-flash' ||
        mergedAppSettings.gemini_model === 'gemini-2.5-flash-lite'
      ) {
        mergedAppSettings.gemini_model = 'gemini-3.1-flash-lite';
        settingsMigrated = true;
      }
      if (
        mergedAppSettings.ai_provider !== 'freellmapi' &&
        mergedAppSettings.ai_provider !== 'gemini' &&
        mergedAppSettings.ai_provider !== 'openrouter'
      ) {
        mergedAppSettings.ai_provider = 'freellmapi';
        settingsMigrated = true;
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
      if (
        !Array.isArray(mergedAppSettings.openrouter_free_models) ||
        mergedAppSettings.openrouter_free_models.length === 0
      ) {
        mergedAppSettings.openrouter_free_models = [...DEFAULT_OPENROUTER_FREE_MODELS];
      } else {
        mergedAppSettings.openrouter_free_models = Array.from(
          new Set([
            ...DEFAULT_OPENROUTER_FREE_MODELS,
            ...mergedAppSettings.openrouter_free_models.filter(
              (m) => typeof m === 'string' && (m.trim() === 'openrouter/free' || m.trim().endsWith(':free'))
            ),
          ])
        );
      }
      const users = Array.isArray(parsed.users) ? parsed.users : base.users;
      ensurePermanentAdmin(users);
      const mergedAdSettings: AdSettings = {
        ...DEFAULT_AD_SETTINGS,
        ...(parsed.ad_settings || {}),
      };
      // Upgrade legacy standard test banner ID to official Adaptive Banner test ID when in test mode
      if (
        mergedAdSettings.test_mode &&
        mergedAdSettings.banner_ad_unit_id === 'ca-app-pub-3940256099942544/6300978111'
      ) {
        mergedAdSettings.banner_ad_unit_id = ADMOB_TEST_IDS.BANNER_AD_UNIT_ID;
      }
      if (!mergedAppSettings.privacy_policy_text.includes('AdMob')) {
        mergedAppSettings.privacy_policy_text = DEFAULT_APP_SETTINGS.privacy_policy_text;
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

      const loadedState: DatabaseState = {
        ...base,
        ...parsed,
        questions: loadedQuestions,
        users,
        books: parsed.books && parsed.books.length === 66 ? parsed.books : base.books,
        illustrations:
          parsed.illustrations && parsed.illustrations.length > 0
            ? parsed.illustrations
            : base.illustrations,
        ad_settings: mergedAdSettings,
        app_settings: mergedAppSettings,
        pending_reward_sessions: Array.isArray(parsed.pending_reward_sessions)
          ? parsed.pending_reward_sessions
          : [],
        verified_ssv_transactions: Array.isArray(parsed.verified_ssv_transactions)
          ? parsed.verified_ssv_transactions
          : [],
      };
      if (settingsMigrated) {
        this.writeStateToDisk(loadedState);
      }
      return loadedState;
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

  public save() {
    this.writeStateToDisk(this.state);
  }

  public replaceState(nextState: DatabaseState) {
    this.state = nextState;
    this.save();
  }

  public computeBookBundleMeta(bookId: string) {
    const published = this.state.questions
      .filter((q) => q.book_id === bookId && q.publication_status === 'Published')
      .sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return a.question_number - b.question_number;
      });
    const viq = published.filter((q) => q.category === 'VIQ');
    const dq = published.filter((q) => q.category === 'DQ');
    const hbq = published.filter((q) => q.category === 'HBQ');
    const payload = JSON.stringify({
      book_id: bookId,
      viq: viq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      dq: dq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
      hbq: hbq.map((q) => [q.question_id, q.question_number, q.question_text, q.answer_text]),
    });
    const checksum = crypto.createHash('sha256').update(payload).digest('hex');
    const byteSize = Buffer.byteLength(payload, 'utf-8');
    return {
      viq,
      dq,
      hbq,
      checksum,
      byteSize,
    };
  }

  public logActivity(adminId: string, adminEmail: string, action: string, targetId: string, details: string) {
    this.state.activity_logs.unshift({
      activity_id: `act_${crypto.randomUUID().slice(0, 8)}`,
      admin_id: adminId,
      admin_email: adminEmail,
      action,
      target_id: targetId,
      details,
      timestamp: new Date().toISOString(),
    });
    if (this.state.activity_logs.length > 500) {
      this.state.activity_logs = this.state.activity_logs.slice(0, 500);
    }
    this.save();
  }

  public logSecurity(
    eventType: string,
    actorEmail: string,
    ipAddress: string,
    status: 'success' | 'blocked' | 'failed',
    details: string
  ) {
    this.state.security_logs.unshift({
      log_id: `sec_${crypto.randomUUID().slice(0, 8)}`,
      event_type: eventType,
      actor_email: actorEmail,
      ip_address: ipAddress,
      status,
      details,
      timestamp: new Date().toISOString(),
    });
    if (this.state.security_logs.length > 500) {
      this.state.security_logs = this.state.security_logs.slice(0, 500);
    }
    this.save();
  }
}

export const db = new BibleDatabase();
