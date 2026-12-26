import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import {
  AiServiceError,
  FREE_GEMINI_MODELS,
  generateBibleAssistantReply,
  generateBibleAssistantStream,
  generateJonuFemaleVoiceAudio,
  getAiProviderStatusSnapshot,
  isFreeGeminiModel,
  isFreeOpenRouterModel,
  JONU_GREETING_RESPONSE,
  recordAiRateLimitHit,
  verifyOpenRouterFreeModels,
} from './server/aiService.ts';
import {
  db,
  DEFAULT_OPENROUTER_FREE_MODELS,
  nepaliDigitsToAscii,
  UPLOADS_DIR,
  validateEnvironmentConfig,
} from './server/db.ts';
import {
  getBibleVersesStatus,
  getChapterVerses,
  lookupScripturePassages,
} from './server/bibleVersesDb.ts';
import {
  createRewardSessionChallenge,
  getAdTelemetrySnapshot,
  recordAdTelemetry,
  resolveServerAdConfig,
  verifyChallengeCustomData,
  verifyGoogleAdMobSsvCallback,
  type AdTelemetryEventType,
} from './server/admobService.ts';
import type {
  BibleIllustration,
  ImportReport,
  PublicationStatus,
  QuestionCategory,
  QuestionCorrectionReport,
  QuizQuestion,
} from './src/types.ts';

const PORT = 3000;

if (!process.env.AI_PRIMARY_PROVIDER) {
  process.env.AI_PRIMARY_PROVIDER = 'gemini';
}

const rawSigningSecret = (process.env.REWARD_SIGNING_SECRET || '').trim();
const REWARD_SIGNING_SECRET =
  rawSigningSecret && rawSigningSecret.length >= 16
    ? rawSigningSecret
    : crypto.createHash('sha256').update(`nbq-reward-secret-${process.cwd()}`).digest('hex');

// Per-IP AI assistant request limiter (max 20 requests per 10 minutes)
const aiRequests = new Map<string, { count: number; resetAt: number }>();

function checkAiRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = aiRequests.get(key);
  if (!entry || entry.resetAt <= now) {
    aiRequests.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= 20) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function requireAdminDashboardEnabled(_req: Request, res: Response, next: NextFunction) {
  if (!db.isAdminDashboardEnabled()) {
    return res.status(403).json({
      error: 'Admin Dashboard is currently turned OFF.',
      code: 'ADMIN_DISABLED',
    });
  }
  next();
}

function getSubjectId(req: Request): string {
  const headerId = req.headers['x-installation-id'];
  if (typeof headerId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(headerId)) {
    return headerId;
  }
  return 'guest_default';
}

function isBookUnlockedForSubject(bookId: string, subjectId: string): boolean {
  const state = db.getState();
  const book = state.books.find((b) => b.book_id === bookId);
  if (!book) return false;
  if (book.is_free) return true;
  return state.unlocks.some((u) => u.book_id === bookId && u.subject_id === subjectId);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

function validateCategory(value: unknown): QuestionCategory | null {
  const upper = normalizeText(value).toUpperCase();
  if (upper === 'VIQ' || upper === 'VERY IMPORTANT QUESTIONS') return 'VIQ';
  if (upper === 'DQ' || upper === 'DETAILED QUESTIONS') return 'DQ';
  if (
    upper === 'HBQ' ||
    upper === 'WHOLE BIBLE QUESTIONS' ||
    upper === 'WHOLE BIBLE QUESTION' ||
    upper === 'HOLL BIBLE QUESTIONS' ||
    upper === 'HOLY BIBLE QUESTIONS'
  ) {
    return 'HBQ';
  }
  return null;
}

function validateStatus(value: unknown): PublicationStatus | null {
  const lower = normalizeText(value).toLowerCase();
  if (lower === 'published') return 'Published';
  if (lower === 'draft') return 'Draft';
  return null;
}

function bumpBookVersion(bookId: string) {
  const state = db.getState();
  const book = state.books.find((b) => b.book_id === bookId);
  if (book) {
    book.content_version += 1;
    book.updated_at = new Date().toISOString();
  }
}

async function startServer() {
  const envReport = validateEnvironmentConfig();
  if (envReport.warnings.length > 0) {
    for (const warning of envReport.warnings) {
      console.warn(`[ENV] ${warning}`);
    }
  }
  console.log(
    `[ENV] Gemini configured=${envReport.geminiApiKeyConfigured}, model=${envReport.geminiModel}, adminDashboardEnabled=${db.isAdminDashboardEnabled()}`
  );

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Serve uploaded Bible illustrations statically
  app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));
  // Serve built-in images statically in both dev and production
  app.use('/src/assets/images', express.static(path.resolve(process.cwd(), 'src/assets/images')));

  // ==================== PUBLIC & READER ROUTES ====================
  app.get('/api/bootstrap', (req: Request, res: Response) => {
    const state = db.getState();
    const subjectId = getSubjectId(req);
    const unlockedSet = new Set(
      state.unlocks.filter((u) => u.subject_id === subjectId).map((u) => u.book_id)
    );

    const booksWithStats = state.books
      .slice()
      .sort((a, b) => a.book_order - b.book_order)
      .map((book) => {
        const meta = db.computeBookBundleMeta(book.book_id);
        return {
          ...book,
          published_viq_count: meta.viq.length,
          published_dq_count: meta.dq.length,
          published_hbq_count: meta.hbq.length,
          total_published_count: meta.viq.length + meta.dq.length + meta.hbq.length,
          file_checksum: meta.checksum,
          file_size: meta.byteSize,
          unlocked: book.is_free || unlockedSet.has(book.book_id),
        };
      });

    let hbqTotalPublished = 0;
    for (const q of state.questions) {
      if (q.category === 'HBQ' && q.publication_status === 'Published') {
        hbqTotalPublished += 1;
      }
    }

    const userBookmarks = state.bookmarks.filter((b) => b.user_id === subjectId);
    const userHistory = state.history.filter((h) => h.user_id === subjectId);

    const resolvedAd = resolveServerAdConfig(state.ad_settings);
    const effectiveAdSettings: typeof state.ad_settings = {
      ...state.ad_settings,
      ads_enabled: resolvedAd.adsEnabled,
      test_mode: resolvedAd.testMode,
      banner_enabled: resolvedAd.bannerEnabled,
      rewarded_enabled: resolvedAd.rewardedEnabled,
      app_id: resolvedAd.appId,
      banner_ad_unit_id: resolvedAd.bannerAdUnitId,
      rewarded_ad_unit_id: resolvedAd.rewardedAdUnitId,
      child_directed_treatment: resolvedAd.childDirectedTreatment,
      under_age_of_consent: resolvedAd.underAgeOfConsent,
      strict_ssv_required: resolvedAd.strictSsvRequired,
    };

    return res.json({
      books: booksWithStats,
      hbqTotalPublished,
      illustrations: state.illustrations,
      adSettings: effectiveAdSettings,
      appSettings: {
        ...state.app_settings,
        admin_dashboard_enabled: db.isAdminDashboardEnabled(),
      },
      bookmarks: userBookmarks,
      history: userHistory,
    });
  });

  app.get('/api/books/:bookId/questions', (req: Request, res: Response) => {
    const { bookId } = req.params;
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Bible book not found.' });

    const subjectId = getSubjectId(req);
    const unlocked = isBookUnlockedForSubject(bookId, subjectId);
    if (!unlocked) {
      return res.status(402).json({
        error: 'This book requires unlocking or downloading before reading.',
        requiresUnlock: true,
        book,
      });
    }

    const meta = db.computeBookBundleMeta(bookId);
    return res.json({
      book: {
        ...book,
        published_viq_count: meta.viq.length,
        published_dq_count: meta.dq.length,
        published_hbq_count: meta.hbq.length,
        file_checksum: meta.checksum,
        file_size: meta.byteSize,
        unlocked: true,
      },
      viq_questions: meta.viq,
      dq_questions: meta.dq,
      hbq_questions: meta.hbq,
      content_version: book.content_version,
      file_checksum: meta.checksum,
    });
  });

  // Public Whole Bible Questions (HBQ) reader endpoint
  app.get('/api/questions/hbq', (req: Request, res: Response) => {
    const bookIdParam = normalizeText(req.query.bookId);
    const state = db.getState();
    const bookOrderMap = new Map(state.books.map((b) => [b.book_id, b.book_order]));
    let questions = state.questions.filter(
      (q) => q.category === 'HBQ' && q.publication_status === 'Published'
    );
    if (bookIdParam && bookIdParam !== 'ALL') {
      questions = questions.filter((q) => q.book_id === bookIdParam);
    }
    questions = questions.slice().sort((a, b) => {
      const orderA = a.book_id === 'whole_bible' ? 0 : bookOrderMap.get(a.book_id) ?? 999;
      const orderB = b.book_id === 'whole_bible' ? 0 : bookOrderMap.get(b.book_id) ?? 999;
      if (orderA !== orderB) return orderA - orderB;
      return a.question_number - b.question_number;
    });
    return res.json({ questions });
  });

  // Step 1: Create single-use server-signed reward challenge bound to selected book + subject
  app.post('/api/ads/reward-session', (req: Request, res: Response) => {
    const bookId = normalizeText(req.body?.book_id);
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const subjectId = getSubjectId(req);
    const adminActive = db.isAdminDashboardEnabled();
    if (book.is_free || adminActive || isBookUnlockedForSubject(bookId, subjectId)) {
      return res.json({
        already_unlocked: true,
        ads_bypassed: true,
        book_id: bookId,
        subject_id: subjectId,
      });
    }

    const adConfig = resolveServerAdConfig(state.ad_settings);
    if (!adConfig.adsEnabled || !adConfig.rewardedEnabled || adminActive) {
      return res.json({
        already_unlocked: false,
        ads_bypassed: true,
        book_id: bookId,
        subject_id: subjectId,
      });
    }

    const now = Date.now();
    state.pending_reward_sessions = state.pending_reward_sessions.filter(
      (s) => s.expires_at > now && !s.redeemed
    );

    const challenge = createRewardSessionChallenge({
      bookId,
      subjectId,
      adUnitId: adConfig.rewardedAdUnitId,
      hmacSecret: REWARD_SIGNING_SECRET,
    });
    state.pending_reward_sessions.push(challenge);
    if (state.pending_reward_sessions.length > 1000) {
      state.pending_reward_sessions = state.pending_reward_sessions.slice(-500);
    }
    db.save();

    const baseAppUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
    const ssvCallbackUrl = baseAppUrl
      ? `${baseAppUrl}/api/ads/admob-ssv-callback`
      : `/api/ads/admob-ssv-callback`;

    return res.status(201).json({
      already_unlocked: false,
      challenge_id: challenge.challenge_id,
      book_id: bookId,
      subject_id: subjectId,
      custom_data: challenge.custom_data,
      ad_unit_id: challenge.ad_unit_id,
      test_mode: adConfig.testMode,
      strict_ssv_required: adConfig.strictSsvRequired,
      expires_at: challenge.expires_at,
      ssv_callback_url: ssvCallbackUrl,
    });
  });

  // Step 2 (Optional/Production SSV): Google AdMob Server-Side Verification GET webhook
  app.get('/api/ads/admob-ssv-callback', async (req: Request, res: Response) => {
    const rawQuery = req.originalUrl.includes('?') ? req.originalUrl.split('?')[1] : '';
    const keyId = Number(req.query.key_id);
    const signature = normalizeText(req.query.signature);
    const customData = normalizeText(req.query.custom_data);
    const transactionId = normalizeText(req.query.transaction_id);

    if (!rawQuery || !Number.isFinite(keyId) || !signature || !transactionId) {
      return res.status(400).json({ error: 'Invalid AdMob SSV callback parameters.' });
    }

    const state = db.getState();
    if (state.verified_ssv_transactions.includes(transactionId)) {
      return res.status(200).json({ ok: true, deduplicated: true });
    }

    const ssvCheck = await verifyGoogleAdMobSsvCallback({
      rawQueryString: rawQuery,
      keyId,
      signature,
    });
    if (!ssvCheck.verified) {
      return res.status(403).json({ error: ssvCheck.reason || 'Invalid SSV signature.' });
    }

    const parsedChallenge = verifyChallengeCustomData(customData, REWARD_SIGNING_SECRET);
    if (!parsedChallenge) {
      return res.status(400).json({ error: 'Invalid or tampered custom_data payload.' });
    }

    const session = state.pending_reward_sessions.find(
      (s) => s.challenge_id === parsedChallenge.challengeId
    );
    if (session) {
      if (session.book_id !== parsedChallenge.bookId || session.subject_id !== parsedChallenge.subjectId) {
        return res.status(403).json({ error: 'Reward challenge mismatch.' });
      }
      session.ssv_verified = true;
      session.ssv_transaction_id = transactionId;
    }

    state.verified_ssv_transactions.push(transactionId);
    if (state.verified_ssv_transactions.length > 2000) {
      state.verified_ssv_transactions = state.verified_ssv_transactions.slice(-1000);
    }

    const book = state.books.find((b) => b.book_id === parsedChallenge.bookId);
    if (book && !book.is_free) {
      const existingUnlock = state.unlocks.find(
        (u) => u.book_id === parsedChallenge.bookId && u.subject_id === parsedChallenge.subjectId
      );
      if (!existingUnlock) {
        state.unlocks.push({
          unlock_id: `unl_${crypto.randomUUID().slice(0, 10)}`,
          subject_id: parsedChallenge.subjectId,
          book_id: parsedChallenge.bookId,
          reward_verification_id: `ssv_${transactionId}`,
          unlocked_at: new Date().toISOString(),
        });
      }
    }

    recordAdTelemetry('ssv_verified');
    db.save();
    return res.status(200).json({ ok: true, ssv_verified: true });
  });

  // Step 3: Client calls after official AdMob OnUserEarnedReward / Rewarded event fires
  app.post('/api/ads/reward-verify', (req: Request, res: Response) => {
    const bookId = normalizeText(req.body?.book_id);
    const challengeId = normalizeText(req.body?.challenge_id);
    const rewardToken = normalizeText(req.body?.reward_token || challengeId);
    const rewardEarned = req.body?.reward_earned === true;

    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    if (book.is_free || db.isAdminDashboardEnabled()) {
      const subjectId = getSubjectId(req);
      const existingUnlock = state.unlocks.find(
        (u) => u.book_id === bookId && u.subject_id === subjectId
      );
      if (!existingUnlock) {
        state.unlocks.push({
          unlock_id: `unl_${crypto.randomUUID().slice(0, 10)}`,
          subject_id: subjectId,
          book_id: bookId,
          reward_verification_id: `admin_bypass_${Date.now()}`,
          unlocked_at: new Date().toISOString(),
        });
        db.save();
      }
      return res.json({
        unlocked: true,
        book_id: bookId,
        ssv_verified: false,
        message: `${book.english_name} (${book.nepali_name}) unlocked via admin features.`,
      });
    }

    const subjectId = getSubjectId(req);
    const adConfig = resolveServerAdConfig(state.ad_settings);
    let ssvVerified = false;

    if (adConfig.adsEnabled && adConfig.rewardedEnabled) {
      if (challengeId && state.used_reward_tokens.includes(rewardToken)) {
        return res.status(409).json({
          error: 'This advertisement reward token has already been redeemed.',
        });
      }

      const existingSession = challengeId
        ? state.pending_reward_sessions.find((s) => s.challenge_id === challengeId)
        : undefined;
      if (existingSession?.redeemed) {
        return res.status(409).json({
          error: 'This advertisement reward session has already been redeemed.',
        });
      }

      const existingUnlock = state.unlocks.find(
        (u) => u.book_id === bookId && u.subject_id === subjectId
      );
      if (existingUnlock) {
        return res.json({
          unlocked: true,
          book_id: bookId,
          ssv_verified: existingUnlock.reward_verification_id.startsWith('ssv_'),
          message: `${book.english_name} (${book.nepali_name}) is already unlocked.`,
        });
      }

      if (!rewardEarned) {
        return res.status(400).json({
          error: 'Please watch the full rewarded advertisement to unlock this book.',
        });
      }

      if (!challengeId) {
        return res.status(400).json({
          error: 'Missing rewarded ad verification challenge. Please retry.',
        });
      }

      const session = existingSession;
      if (!session) {
        return res.status(400).json({
          error: 'Reward verification session not found or expired. Please retry.',
        });
      }
      if (session.expires_at < Date.now()) {
        return res.status(400).json({
          error: 'Reward verification session expired. Please watch the ad again.',
        });
      }
      if (session.book_id !== bookId || session.subject_id !== subjectId) {
        return res.status(403).json({
          error: 'Reward verification mismatch for the selected book.',
        });
      }

      if (adConfig.strictSsvRequired && !session.ssv_verified) {
        return res.status(402).json({
          error: 'Waiting for Google AdMob server-side verification confirmation.',
          pending_ssv: true,
        });
      }

      session.redeemed = true;
      ssvVerified = session.ssv_verified;
      state.used_reward_tokens.push(rewardToken);
      if (state.used_reward_tokens.length > 2000) {
        state.used_reward_tokens = state.used_reward_tokens.slice(-1000);
      }
      recordAdTelemetry('reward_earned');
    } else {
      const existingUnlock = state.unlocks.find(
        (u) => u.book_id === bookId && u.subject_id === subjectId
      );
      if (existingUnlock) {
        return res.json({
          unlocked: true,
          book_id: bookId,
          ssv_verified: existingUnlock.reward_verification_id.startsWith('ssv_'),
          message: `${book.english_name} (${book.nepali_name}) is already unlocked.`,
        });
      }
    }

    state.unlocks.push({
      unlock_id: `unl_${crypto.randomUUID().slice(0, 10)}`,
      subject_id: subjectId,
      book_id: bookId,
      reward_verification_id: ssvVerified
        ? `ssv_${challengeId}`
        : rewardToken || `admin_bypass_${Date.now()}`,
      unlocked_at: new Date().toISOString(),
    });
    db.save();

    return res.json({
      unlocked: true,
      book_id: bookId,
      ssv_verified: ssvVerified,
      message: `${book.english_name} (${book.nepali_name}) unlocked permanently.`,
    });
  });

  // Non-PII AdMob SDK telemetry endpoint
  app.post('/api/ads/telemetry', (req: Request, res: Response) => {
    const allowedEvents: AdTelemetryEventType[] = [
      'banner_loaded',
      'banner_failed',
      'banner_no_fill',
      'rewarded_loaded',
      'rewarded_failed',
      'rewarded_no_fill',
      'reward_earned',
    ];
    const event = normalizeText(req.body?.event) as AdTelemetryEventType;
    if (!allowedEvents.includes(event)) {
      return res.status(400).json({ error: 'Invalid telemetry event type.' });
    }
    const errorMessage = normalizeText(req.body?.errorMessage);
    const errorCode =
      typeof req.body?.errorCode === 'number' ? req.body.errorCode : undefined;
    recordAdTelemetry(event, { errorMessage: errorMessage || undefined, errorCode });
    return res.json({ ok: true });
  });

  // Delta Synchronization Check (checks both version AND checksum so deletions/edits always propagate)
  app.post('/api/sync/check', (req: Request, res: Response) => {
    const clientVersions = (req.body?.versions || {}) as Record<string, number>;
    const clientChecksums = (req.body?.checksums || {}) as Record<string, string>;
    const subjectId = getSubjectId(req);
    const state = db.getState();
    const bookMap = new Map(state.books.map((b) => [b.book_id, b]));
    const unlockedSet = new Set(
      state.unlocks.filter((u) => u.subject_id === subjectId).map((u) => u.book_id)
    );

    const updatedBooks: Array<{
      book_id: string;
      content_version: number;
      file_checksum: string;
      viq_questions: QuizQuestion[];
      dq_questions: QuizQuestion[];
      hbq_questions: QuizQuestion[];
    }> = [];

    for (const [bookId, localVersion] of Object.entries(clientVersions)) {
      const book = bookMap.get(bookId);
      if (!book) continue;
      if (!book.is_free && !unlockedSet.has(bookId)) continue;
      const meta = db.computeBookBundleMeta(bookId);
      const localChecksum = typeof clientChecksums[bookId] === 'string' ? clientChecksums[bookId] : '';
      const versionChanged = book.content_version > Number(localVersion || 0);
      const checksumChanged = Boolean(localChecksum) && localChecksum !== meta.checksum;
      if (versionChanged || checksumChanged) {
        updatedBooks.push({
          book_id: bookId,
          content_version: book.content_version,
          file_checksum: meta.checksum,
          viq_questions: meta.viq,
          dq_questions: meta.dq,
          hbq_questions: meta.hbq,
        });
      }
    }

    return res.json({
      checked_at: new Date().toISOString(),
      updated_count: updatedBooks.length,
      updates: updatedBooks,
    });
  });

  // Authoritative Firestore -> Express Backend State Hydration
  app.post('/api/sync/firestore-hydrate', (req: Request, res: Response) => {
    const payload = req.body || {};
    const state = db.getState();
    let changed = false;

    if (Array.isArray(payload.books) && payload.books.length === 66) {
      const incomingBookMap = new Map<string, (typeof state.books)[number]>();
      for (const b of payload.books) {
        if (b && typeof b.book_id === 'string') {
          incomingBookMap.set(b.book_id, b);
        }
      }
      state.books = state.books.map((existing) => {
        const inc = incomingBookMap.get(existing.book_id);
        if (!inc) return existing;
        return {
          ...existing,
          is_free: true,
          illustration_id: typeof inc.illustration_id === 'string' ? inc.illustration_id : existing.illustration_id,
          content_version: Math.max(
            Number(existing.content_version) || 1,
            Number(inc.content_version) || 1
          ),
          updated_at: typeof inc.updated_at === 'string' ? inc.updated_at : existing.updated_at,
        };
      });
      changed = true;
    }

    if (Array.isArray(payload.questions)) {
      state.questions = payload.questions.filter(
        (q: unknown): q is QuizQuestion =>
          Boolean(q) &&
          typeof (q as QuizQuestion).question_id === 'string' &&
          typeof (q as QuizQuestion).book_id === 'string' &&
          typeof (q as QuizQuestion).question_text === 'string'
      );
      changed = true;
    }

    if (Array.isArray(payload.illustrations) && payload.illustrations.length > 0) {
      state.illustrations = payload.illustrations;
      changed = true;
    }

    if (Array.isArray(payload.requests)) {
      state.requests = payload.requests;
      changed = true;
    }

    if (Array.isArray(payload.corrections)) {
      state.corrections = payload.corrections;
      changed = true;
    }

    if (payload.app_settings && typeof payload.app_settings === 'object') {
      const envRaw = (process.env.ADMIN_DASHBOARD_ENABLED || '').trim().toLowerCase();
      const hasEnvOverride = envRaw === 'true' || envRaw === '1' || envRaw === 'on' || envRaw === 'false' || envRaw === '0' || envRaw === 'off';
      const incomingFont = Number(payload.app_settings.global_font_size);
      state.app_settings = {
        ...state.app_settings,
        ...payload.app_settings,
        global_font_size: Number.isFinite(incomingFont) && incomingFont >= 14
          ? Math.min(35, Math.max(14, Math.round(incomingFont)))
          : state.app_settings.global_font_size ?? 18,
        admin_dashboard_enabled: hasEnvOverride
          ? state.app_settings.admin_dashboard_enabled
          : typeof payload.app_settings.admin_dashboard_enabled === 'boolean'
          ? payload.app_settings.admin_dashboard_enabled
          : state.app_settings.admin_dashboard_enabled,
      };
      changed = true;
    }

    if (payload.ad_settings && typeof payload.ad_settings === 'object') {
      state.ad_settings = {
        ...state.ad_settings,
        ...payload.ad_settings,
      };
      changed = true;
    }

    if (changed) {
      db.save();
    }

    return res.json({
      ok: true,
      questions_count: state.questions.length,
      books_count: state.books.length,
    });
  });

  // Search with STRICT VIQ, DQ & HBQ separation (O(1) book lookup via Map)
  app.get('/api/search', (req: Request, res: Response) => {
    const query = normalizeText(req.query.q).toLowerCase();
    const categoryParam = normalizeText(req.query.category).toUpperCase();
    const bookIdParam = normalizeText(req.query.bookId);
    const state = db.getState();
    const bookMap = new Map(state.books.map((b) => [b.book_id, b]));

    const matchingBooks = state.books
      .filter((b) => {
        if (!query) return false;
        return (
          b.nepali_name.toLowerCase().includes(query) ||
          b.english_name.toLowerCase().includes(query) ||
          b.book_id.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => a.book_order - b.book_order);

    const viq_results: QuizQuestion[] = [];
    const dq_results: QuizQuestion[] = [];
    const hbq_results: QuizQuestion[] = [];

    for (const q of state.questions) {
      if (q.publication_status !== 'Published') continue;
      if (bookIdParam && q.book_id !== bookIdParam) continue;
      if (categoryParam === 'VIQ' && q.category !== 'VIQ') continue;
      if (categoryParam === 'DQ' && q.category !== 'DQ') continue;
      if (categoryParam === 'HBQ' && q.category !== 'HBQ') continue;

      if (query) {
        const book = bookMap.get(q.book_id);
        const bookMatch =
          (q.book_id === 'whole_bible' && ('whole bible'.includes(query) || 'सम्पूर्ण बाइबल'.includes(query))) ||
          (book &&
            (book.nepali_name.toLowerCase().includes(query) ||
              book.english_name.toLowerCase().includes(query)));
        if (
          !q.question_text.toLowerCase().includes(query) &&
          !q.answer_text.toLowerCase().includes(query) &&
          !(q.chapter_ref || '').toLowerCase().includes(query) &&
          !bookMatch
        ) {
          continue;
        }
      }

      if (q.category === 'VIQ' && viq_results.length < 60) viq_results.push(q);
      else if (q.category === 'DQ' && dq_results.length < 60) dq_results.push(q);
      else if (q.category === 'HBQ' && hbq_results.length < 60) hbq_results.push(q);

      if (viq_results.length >= 60 && dq_results.length >= 60 && hbq_results.length >= 60) {
        break;
      }
    }

    return res.json({
      query,
      matching_books: matchingBooks,
      viq_results,
      dq_results,
      hbq_results,
    });
  });

  // ==================== PUBLIC READER INTERACTIONS (NO AUTH REQUIRED) ====================
  app.get('/api/requests/mine', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const mine = db
      .getState()
      .requests.filter((r) => r.user_id === subjectId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return res.json({ requests: mine });
  });

  app.post('/api/requests', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const senderName = normalizeText(req.body?.user_name).slice(0, 60) || 'Bible Reader';
    const bookIdRaw = normalizeText(req.body?.book_id);
    const category = validateCategory(req.body?.category);
    const chapterRef = normalizeText(req.body?.chapter_ref);
    const questionText = normalizeText(req.body?.question_text);
    const answerText = normalizeText(req.body?.answer_text);

    const state = db.getState();
    if (!category) {
      return res.status(400).json({
        error: 'Please select VIQ (Very Important Questions), DQ (Detailed Questions), or HBQ (Whole Bible Questions).',
      });
    }

    const bookId = bookIdRaw || (category === 'HBQ' ? 'whole_bible' : '');
    const isWholeBible = bookId === 'whole_bible';
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book && !(category === 'HBQ' && isWholeBible)) {
      return res.status(400).json({ error: 'Please select a valid Bible book.' });
    }

    if ((category === 'VIQ' || category === 'DQ') && !chapterRef) {
      return res.status(400).json({
        error: `Scripture Reference (e.g., उत्पत्ति १:१) is mandatory for ${category} question requests.`,
      });
    }

    if (questionText.length < 5 || questionText.length > 1000) {
      return res.status(400).json({ error: 'Question must be between 5 and 1000 characters.' });
    }
    if (answerText.length < 2 || answerText.length > 2500) {
      return res.status(400).json({ error: 'Answer must be between 2 and 2500 characters.' });
    }

    const requestItem = {
      request_id: `req_${crypto.randomUUID().slice(0, 10)}`,
      user_id: subjectId,
      user_email: 'public-reader',
      user_name: senderName,
      book_id: bookId,
      category,
      chapter_ref: chapterRef || undefined,
      question_text: questionText,
      answer_text: answerText,
      status: 'Pending' as const,
      created_at: new Date().toISOString(),
    };
    state.requests.unshift(requestItem);
    db.save();

    return res.status(201).json({
      request: requestItem,
      message: `Your ${category} question request has been submitted for administrator review.`,
    });
  });

  // Public Wrong Answer / Wrong Question Correction Reports
  app.post('/api/corrections', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const questionId = normalizeText(req.body?.question_id);
    const issueTypeRaw = normalizeText(req.body?.issue_type);
    const issueType =
      issueTypeRaw === 'wrong_question'
        ? 'wrong_question'
        : issueTypeRaw === 'wrong_answer'
        ? 'wrong_answer'
        : null;
    const suggestedQuestion = normalizeText(req.body?.suggested_question).slice(0, 2000);
    const suggestedAnswer = normalizeText(req.body?.suggested_answer).slice(0, 5000);
    const userNote = normalizeText(req.body?.user_note).slice(0, 1000);
    const reporterName = normalizeText(req.body?.reporter_name).slice(0, 100) || 'Bible Reader';

    if (!questionId || !issueType) {
      return res.status(400).json({ error: 'Question ID and issue type are required.' });
    }

    const state = db.getState();
    const question = state.questions.find((q) => q.question_id === questionId);
    if (!question) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    if (issueType === 'wrong_answer' && suggestedAnswer.length < 1) {
      return res.status(400).json({ error: 'Please enter the correct answer you know.' });
    }
    if (issueType === 'wrong_question' && suggestedQuestion.length < 3 && suggestedAnswer.length < 1) {
      return res.status(400).json({ error: 'Please enter the corrected question or answer.' });
    }

    const report: QuestionCorrectionReport = {
      report_id: `rep_${crypto.randomUUID().slice(0, 10)}`,
      question_id: question.question_id,
      book_id: question.book_id,
      category: question.category,
      question_number: question.question_number,
      chapter_ref: question.chapter_ref || undefined,
      issue_type: issueType,
      original_question: question.question_text,
      original_answer: question.answer_text,
      suggested_question: suggestedQuestion || undefined,
      suggested_answer: suggestedAnswer || undefined,
      user_note: userNote || undefined,
      reporter_name: reporterName,
      user_id: subjectId,
      status: 'Pending',
      created_at: new Date().toISOString(),
    };

    state.corrections.unshift(report);
    db.save();

    return res.status(201).json({
      report,
      message: 'धन्यवाद! तपाईंको सुझाव सफलतापूर्वक एडमिन समीक्षाको लागि पठाइयो।',
    });
  });

  app.post('/api/bookmarks', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const questionId = normalizeText(req.body?.question_id);
    const state = db.getState();
    const question = state.questions.find((q) => q.question_id === questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    const existing = state.bookmarks.find(
      (b) => b.user_id === subjectId && b.question_id === questionId
    );
    if (existing) return res.json({ bookmark: existing });

    const item = {
      bookmark_id: `bm_${crypto.randomUUID().slice(0, 10)}`,
      user_id: subjectId,
      question_id: question.question_id,
      book_id: question.book_id,
      category: question.category,
      question_number: question.question_number,
      question_text: question.question_text,
      answer_text: question.answer_text,
      created_at: new Date().toISOString(),
    };
    state.bookmarks.unshift(item);
    db.save();
    return res.status(201).json({ bookmark: item });
  });

  app.delete('/api/bookmarks/:questionId', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const { questionId } = req.params;
    const state = db.getState();
    state.bookmarks = state.bookmarks.filter(
      (b) => !(b.user_id === subjectId && b.question_id === questionId)
    );
    db.save();
    return res.json({ ok: true });
  });

  app.post('/api/history', (req: Request, res: Response) => {
    const subjectId = getSubjectId(req);
    const bookId = normalizeText(req.body?.book_id);
    const category = validateCategory(req.body?.category) || 'VIQ';
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const existing = state.history.find(
      (h) => h.user_id === subjectId && h.book_id === bookId
    );
    const incomingChapters = Array.isArray(req.body?.completed_chapters)
      ? req.body.completed_chapters
          .map((n: unknown) => Number(n))
          .filter((n: number) => Number.isInteger(n) && n >= 1 && n <= 150)
      : [];
    const mergedChapters = Array.from(
      new Set([...(existing?.completed_chapters || []), ...incomingChapters])
    ).sort((a, b) => a - b);

    state.history = state.history.filter(
      (h) => !(h.user_id === subjectId && h.book_id === bookId)
    );
    state.history.unshift({
      user_id: subjectId,
      book_id: bookId,
      nepali_name: book.nepali_name,
      english_name: book.english_name,
      last_category: category,
      last_opened_at: new Date().toISOString(),
      completed_chapters: mergedChapters,
    });
    if (state.history.length > 200) {
      state.history = state.history.slice(0, 200);
    }
    db.save();
    return res.json({ ok: true, completed_chapters: mergedChapters });
  });

  // ==================== MULTI-PROVIDER AI BIBLE ASSISTANT (FREELLMAPI PRIMARY + GEMINI & OPENROUTER SECONDARY) ====================
  app.get('/api/ai/status', (_req: Request, res: Response) => {
    const state = db.getState();
    const envReport = validateEnvironmentConfig();
    const snapshot = getAiProviderStatusSnapshot(
      state.app_settings.gemini_model,
      state.app_settings.openrouter_model,
      state.app_settings.openrouter_free_models,
      state.app_settings.ai_provider,
      state.app_settings.freellmapi_model
    );
    return res.json({
      enabled: state.app_settings.ai_assistant_enabled,
      configured:
        envReport.freellmapiApiKeyConfigured ||
        envReport.geminiApiKeyConfigured ||
        envReport.openrouterApiKeyConfigured,
      zeroBudgetEnforced: true,
      allowPaidModels: false,
      provider: snapshot.primaryProvider,
      backupProvider: snapshot.backupProvider,
      secondaryProviders: snapshot.secondaryProviders,
      model: snapshot.providers[snapshot.primaryProvider].activeModel,
      backupModel: snapshot.providers[snapshot.backupProvider].activeModel,
      providers: {
        freellmapi: {
          configured: snapshot.providers.freellmapi.configured,
          status: snapshot.providers.freellmapi.status,
          activeModel: snapshot.providers.freellmapi.activeModel,
          baseUrl: snapshot.providers.freellmapi.baseUrl,
        },
        gemini: {
          configured: snapshot.providers.gemini.configured,
          status: snapshot.providers.gemini.status,
          activeModel: snapshot.providers.gemini.activeModel,
        },
        openrouter: {
          configured: snapshot.providers.openrouter.configured,
          status: snapshot.providers.openrouter.status,
          activeModel: snapshot.providers.openrouter.activeModel,
        },
      },
    });
  });

  app.post('/api/ai/assistant', async (req: Request, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(503).json({
        error: 'The Bible AI Assistant is currently disabled by the administrator.',
        code: 'AI_DISABLED',
      });
    }

    const ip = getClientIp(req);
    const rateKey = `ai:ip:${ip}`;
    const rate = checkAiRateLimit(rateKey);
    if (!rate.allowed) {
      recordAiRateLimitHit();
      return res.status(429).json({
        error: `Free usage limit reached to protect zero-budget quotas. Please wait ${rate.retryAfterSec} seconds before asking another question.`,
        code: 'RATE_LIMITED',
      });
    }

    const prompt = normalizeText(req.body?.message);
    const bookId = normalizeText(req.body?.bookId);
    const bookContext = normalizeText(req.body?.bookName);
    const categoryContext = normalizeText(req.body?.category);
    const requestedFreellmModel = normalizeText(req.body?.freellmapiModel);
    const requestedGeminiModel = normalizeText(req.body?.geminiModel);
    const requestedOpenRouterModel = normalizeText(req.body?.openrouterModel);
    const requestedPrimary = normalizeText(req.body?.primaryProvider).toLowerCase();
    const allowDuplicate = req.body?.allowDuplicate === true;
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];

    if (!prompt || prompt.length < 2 || prompt.length > 2000) {
      return res.status(400).json({
        error: 'Please enter a Bible question between 2 and 2000 characters.',
        code: 'INVALID_PROMPT_LENGTH',
      });
    }

    const publishedQuestions = state.questions.filter(
      (q) => q.publication_status === 'Published'
    );

    const primaryProvider =
      requestedPrimary === 'freellmapi' ||
      requestedPrimary === 'gemini' ||
      requestedPrimary === 'openrouter'
        ? requestedPrimary
        : state.app_settings.ai_provider || 'freellmapi';

    try {
      const output = await generateBibleAssistantReply({
        prompt,
        bookId: bookId || undefined,
        bookName: bookContext || undefined,
        category: categoryContext || undefined,
        history: history.filter(
          (m: { role?: unknown; content?: unknown }) =>
            m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
        ),
        freellmapiModel: requestedFreellmModel || state.app_settings.freellmapi_model || 'auto',
        geminiModel: requestedGeminiModel || state.app_settings.gemini_model || 'gemini-3.1-flash-lite',
        openrouterModel:
          requestedOpenRouterModel ||
          state.app_settings.openrouter_model ||
          DEFAULT_OPENROUTER_FREE_MODELS[0],
        openrouterFreeModels: state.app_settings.openrouter_free_models,
        primaryProvider,
        backupProvider: primaryProvider === 'freellmapi' ? 'gemini' : primaryProvider === 'gemini' ? 'openrouter' : 'gemini',
        books: state.books,
        publishedQuestions,
        clientKey: rateKey,
        allowDuplicate,
      });

      return res.json(output);
    } catch (err) {
      if (err instanceof AiServiceError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      }
      const msg = err instanceof Error ? err.message : 'AI service error';
      return res.status(502).json({ error: msg, code: 'AI_SERVICE_ERROR' });
    }
  });

  app.post('/api/ai/assistant/stream', async (req: Request, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(503).json({
        error: 'The Bible AI Assistant is currently disabled by the administrator.',
        code: 'AI_DISABLED',
      });
    }

    const ip = getClientIp(req);
    const rateKey = `ai:ip:${ip}`;
    const rate = checkAiRateLimit(rateKey);
    if (!rate.allowed) {
      recordAiRateLimitHit();
      return res.status(429).json({
        error: `Free usage limit reached to protect zero-budget quotas. Please wait ${rate.retryAfterSec} seconds before asking another question.`,
        code: 'RATE_LIMITED',
      });
    }

    const prompt = normalizeText(req.body?.message);
    const bookId = normalizeText(req.body?.bookId);
    const bookContext = normalizeText(req.body?.bookName);
    const categoryContext = normalizeText(req.body?.category);
    const requestedFreellmModel = normalizeText(req.body?.freellmapiModel);
    const requestedGeminiModel = normalizeText(req.body?.geminiModel);
    const requestedOpenRouterModel = normalizeText(req.body?.openrouterModel);
    const requestedPrimary = normalizeText(req.body?.primaryProvider).toLowerCase();
    const allowDuplicate = req.body?.allowDuplicate === true;
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];

    if (!prompt || prompt.length < 2 || prompt.length > 2000) {
      return res.status(400).json({
        error: 'Please enter a Bible question between 2 and 2000 characters.',
        code: 'INVALID_PROMPT_LENGTH',
      });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const publishedQuestions = state.questions.filter(
      (q) => q.publication_status === 'Published'
    );

    const primaryProvider =
      requestedPrimary === 'freellmapi' ||
      requestedPrimary === 'gemini' ||
      requestedPrimary === 'openrouter'
        ? requestedPrimary
        : state.app_settings.ai_provider || 'freellmapi';

    try {
      const output = await generateBibleAssistantStream(
        {
          prompt,
          bookId: bookId || undefined,
          bookName: bookContext || undefined,
          category: categoryContext || undefined,
          history: history.filter(
            (m: { role?: unknown; content?: unknown }) =>
              m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
          ),
          freellmapiModel: requestedFreellmModel || state.app_settings.freellmapi_model || 'auto',
          geminiModel: requestedGeminiModel || state.app_settings.gemini_model || 'gemini-3.1-flash-lite',
          openrouterModel:
            requestedOpenRouterModel ||
            state.app_settings.openrouter_model ||
            DEFAULT_OPENROUTER_FREE_MODELS[0],
          openrouterFreeModels: state.app_settings.openrouter_free_models,
          primaryProvider,
          backupProvider: primaryProvider === 'freellmapi' ? 'gemini' : primaryProvider === 'gemini' ? 'openrouter' : 'gemini',
          books: state.books,
          publishedQuestions,
          clientKey: rateKey,
          allowDuplicate,
        },
        {
          onMeta: (meta) => sendEvent('meta', meta),
          onChunk: (text) => sendEvent('chunk', { text }),
        }
      );

      sendEvent('done', {
        reply: output.reply,
        provider: output.provider,
        model: output.model,
        fallback_used: output.fallback_used,
        primary_error: output.primary_error,
        latency_ms: output.latency_ms,
        database_matches: output.database_matches,
      });
      return res.end();
    } catch (err) {
      if (err instanceof AiServiceError) {
        sendEvent('error', {
          error: err.message,
          code: err.errorCode,
          statusCode: err.statusCode,
        });
      } else {
        const msg = err instanceof Error ? err.message : 'AI service error';
        sendEvent('error', { error: msg, code: 'AI_SERVICE_ERROR', statusCode: 502 });
      }
      return res.end();
    }
  });

  // Google Gemini Female Voice TTS
  app.get('/api/bible/status', (_req: Request, res: Response) => {
    return res.json(getBibleVersesStatus());
  });

  app.get('/api/bible/chapter/:bookId/:chapter', (req: Request, res: Response) => {
    const bookId = normalizeText(req.params.bookId).toLowerCase();
    const chapter = Number(req.params.chapter);
    if (!bookId || !Number.isInteger(chapter) || chapter < 1 || chapter > 150) {
      return res.status(400).json({ error: 'Invalid bookId or chapter number.' });
    }
    const state = db.getState();
    const result = getChapterVerses(bookId, chapter, state.books);
    return res.json(result);
  });

  app.get('/api/bible/search', (req: Request, res: Response) => {
    const q = normalizeText(String(req.query.q || ''));
    const bookId = normalizeText(String(req.query.bookId || ''));
    const limitNum = Math.min(20, Math.max(1, Number(req.query.limit || 10) || 10));
    if (!q || q.length < 2) {
      return res.status(400).json({ error: 'Search query must be at least 2 characters.' });
    }
    const state = db.getState();
    const matches = lookupScripturePassages(q, state.books, bookId || undefined, limitNum);
    return res.json({
      query: q,
      total: matches.length,
      attribution: getBibleVersesStatus().attribution,
      matches,
    });
  });

  app.post('/api/ai/tts', async (req: Request, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(503).json({
        error: 'The Bible AI Assistant is currently disabled by the administrator.',
        code: 'AI_DISABLED',
      });
    }

    const text = normalizeText(req.body?.text);
    if (!text) {
      return res.status(400).json({ error: 'Text is required for Jonu voice synthesis.' });
    }

    try {
      const result = await generateJonuFemaleVoiceAudio(text);
      return res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      }
      const msg = err instanceof Error ? err.message : 'TTS generation failed.';
      return res.status(502).json({ error: msg, code: 'TTS_ERROR' });
    }
  });

  // Pre-warm Jonu greeting audio in background (best effort)
  setTimeout(() => {
    generateJonuFemaleVoiceAudio(JONU_GREETING_RESPONSE).catch(() => {
      // ignore startup warm-up failure if key is not configured yet
    });
  }, 3000);

  // Intelligent Answer Evaluator (Module 3)
  app.post('/api/ai/check-answer', async (req: Request, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(403).json({ error: 'JONU AI assistant is currently disabled by administrator.' });
    }
    const { userAnswer, referenceAnswer, questionText, bookId, category } = req.body || {};
    if (!userAnswer || !referenceAnswer) {
      return res.status(400).json({ error: 'User answer and reference answer are required.' });
    }
    const ip = getClientIp(req);
    const rateKey = `ai:ip:${ip}`;
    const rate = checkAiRateLimit(rateKey);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Rate limit reached. Please wait ${rate.retryAfterSec} seconds.` });
    }
    try {
      const evaluationPrompt = `You are JONU, an advanced AI Bible teacher and semantic answer checker.
Evaluate the user's answer against the official reference answer for the following question:
Book ID: ${bookId || 'General'}
Category: ${category || 'VIQ'}
Question: "${questionText || 'Bible Quiz Question'}"
Official Reference Answer: "${referenceAnswer}"
User's Answer: "${userAnswer}"

Please analyze semantically (accounting for Nepali Unicode, English, phrasing variations, synonyms, spelling or minor transcription mistakes).
Classify into ONE of these categories:
- "correct" (essential meaning and facts match)
- "partially_correct" (some important facts understood but missed essential details)
- "incorrect" (contradicts or misses essential meaning)
- "unclear" (too ambiguous to evaluate)

Assign a score from 0 to 100.
Provide polite and helpful feedback/explanation in Nepali (or the user's language).
Return STRICT JSON format:
{
  "category": "correct" | "partially_correct" | "incorrect" | "unclear",
  "score": number,
  "explanation": "Detailed explanation in Nepali/English",
  "verseRef": "Relevant Scripture reference if applicable"
}`;

      const primaryProvider = state.app_settings.ai_provider || 'freellmapi';
      const output = await generateBibleAssistantReply({
        prompt: evaluationPrompt,
        freellmapiModel: state.app_settings.freellmapi_model || 'auto',
        geminiModel: state.app_settings.gemini_model || 'gemini-3.1-flash-lite',
        openrouterModel: state.app_settings.openrouter_model || DEFAULT_OPENROUTER_FREE_MODELS[0],
        openrouterFreeModels: state.app_settings.openrouter_free_models,
        primaryProvider,
        backupProvider: primaryProvider === 'freellmapi' ? 'gemini' : primaryProvider === 'gemini' ? 'openrouter' : 'gemini',
        books: state.books,
        publishedQuestions: state.questions.filter(q => q.publication_status === 'Published'),
        clientKey: rateKey,
        allowDuplicate: true,
        history: [],
      });

      let parsed = { category: 'correct', score: 85, explanation: output.reply, verseRef: '' };
      try {
        const jsonMatch = output.reply.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
        }
      } catch {
        // fallback
      }
      return res.json({ result: parsed, rawReply: output.reply, provider: output.provider, model: output.model });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/admin/ai/status', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const state = db.getState();
    const snapshot = getAiProviderStatusSnapshot(
      state.app_settings.gemini_model,
      state.app_settings.openrouter_model,
      state.app_settings.openrouter_free_models,
      state.app_settings.ai_provider,
      state.app_settings.freellmapi_model
    );
    return res.json({ status: snapshot });
  });

  app.post('/api/admin/ai/verify-models', requireAdminDashboardEnabled, async (_req: Request, res: Response) => {
    const state = db.getState();
    const candidates = Array.from(
      new Set([
        state.app_settings.openrouter_model,
        ...(state.app_settings.openrouter_free_models || DEFAULT_OPENROUTER_FREE_MODELS),
      ])
    ).filter(isFreeOpenRouterModel);
    const verification = await verifyOpenRouterFreeModels(candidates);
    const snapshot = getAiProviderStatusSnapshot(
      state.app_settings.gemini_model,
      state.app_settings.openrouter_model,
      state.app_settings.openrouter_free_models,
      state.app_settings.ai_provider,
      state.app_settings.freellmapi_model
    );
    return res.json({
      verification,
      status: snapshot,
      freeGeminiModels: FREE_GEMINI_MODELS,
    });
  });

  // ==================== ADMIN CMS ROUTES (GATED BY ADMIN ON/OFF SETTING) ====================
  app.get('/api/admin/sync/state', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const state = db.getState();
    return res.json({
      books: state.books,
      questions: state.questions,
      illustrations: state.illustrations,
      requests: state.requests,
      corrections: state.corrections,
      ad_settings: state.ad_settings,
      app_settings: {
        ...state.app_settings,
        admin_dashboard_enabled: db.isAdminDashboardEnabled(),
      },
    });
  });

  app.get('/api/admin/overview', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const state = db.getState();
    const viqTotal = state.questions.filter((q) => q.category === 'VIQ').length;
    const dqTotal = state.questions.filter((q) => q.category === 'DQ').length;
    const hbqTotal = state.questions.filter((q) => q.category === 'HBQ').length;
    const publishedCount = state.questions.filter((q) => q.publication_status === 'Published').length;
    const draftCount = state.questions.filter((q) => q.publication_status === 'Draft').length;

    return res.json({
      stats: {
        total_books: state.books.length,
        total_questions: state.questions.length,
        viq_total: viqTotal,
        dq_total: dqTotal,
        hbq_total: hbqTotal,
        published_questions: publishedCount,
        draft_questions: draftCount,
        total_book_unlocks: state.unlocks.length,
        pending_requests: state.requests.filter((r) => r.status === 'Pending').length,
        pending_corrections: state.corrections.filter((c) => c.status === 'Pending').length,
        total_illustrations: state.illustrations.length,
      },
      recent_activity: state.activity_logs.slice(0, 15),
    });
  });

  app.put('/api/admin/books/:bookId', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { bookId } = req.params;
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    if (typeof req.body?.is_free === 'boolean') {
      book.is_free = book.book_id === 'genesis' ? true : req.body.is_free;
    }
    if (typeof req.body?.illustration_id === 'string') {
      const illExists = state.illustrations.some((i) => i.illustration_id === req.body.illustration_id);
      if (illExists) book.illustration_id = req.body.illustration_id;
    }
    if (req.body?.bumpVersion) {
      book.content_version += 1;
    }
    book.updated_at = new Date().toISOString();
    db.save();
    db.logActivity(
      'UPDATE_BOOK',
      bookId,
      `Updated book ${book.english_name} (v${book.content_version}, free=${book.is_free})`
    );
    return res.json({ book });
  });

  app.get('/api/admin/questions', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const bookId = normalizeText(req.query.bookId);
    const category = normalizeText(req.query.category).toUpperCase();
    const status = normalizeText(req.query.status);
    const search = normalizeText(req.query.search).toLowerCase();
    const normSearch = nepaliDigitsToAscii(search).replace(/^#/, '').trim();
    const isNumericSearch = /^\d+$/.test(normSearch);

    let list = db.getState().questions.slice();
    if (bookId && bookId !== 'ALL') {
      list = list.filter((q) => q.book_id === bookId);
    }
    if (category === 'VIQ' || category === 'DQ' || category === 'HBQ') {
      list = list.filter((q) => q.category === category);
    }
    if (status === 'Published' || status === 'Draft') {
      list = list.filter((q) => q.publication_status === status);
    }
    if (search) {
      list = list.filter((q) => {
        const numStr = String(q.question_number);
        const numMatch =
          normSearch.length > 0 &&
          (numStr === normSearch ||
            `#${numStr}` === normSearch ||
            (isNumericSearch && numStr.includes(normSearch)));
        const textMatch =
          q.question_text.toLowerCase().includes(search) ||
          q.answer_text.toLowerCase().includes(search) ||
          (q.chapter_ref || '').toLowerCase().includes(search) ||
          (normSearch.length > 0 &&
            (nepaliDigitsToAscii(q.question_text).toLowerCase().includes(normSearch) ||
              nepaliDigitsToAscii(q.answer_text).toLowerCase().includes(normSearch) ||
              nepaliDigitsToAscii(q.chapter_ref || '').toLowerCase().includes(normSearch)));
        return numMatch || textMatch;
      });
    }
    list.sort((a, b) => {
      if (isNumericSearch) {
        const aExact = String(a.question_number) === normSearch ? 0 : 1;
        const bExact = String(b.question_number) === normSearch ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
      }
      if (a.book_id !== b.book_id) return a.book_id.localeCompare(b.book_id);
      if (a.category !== b.category) return a.category.localeCompare(b.category);
      return a.question_number - b.question_number;
    });

    return res.json({ questions: list });
  });

  app.post('/api/admin/questions', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const bookId = normalizeText(req.body?.book_id) || 'whole_bible';
    const category = validateCategory(req.body?.category);
    const rawNum = Number(req.body?.question_number);
    const initialNum = Number.isInteger(rawNum) && rawNum >= 1 ? rawNum : 1;
    const chapterRef = normalizeText(req.body?.chapter_ref);
    const questionText = normalizeText(req.body?.question_text);
    const answerText = normalizeText(req.body?.answer_text);
    const status = validateStatus(req.body?.publication_status) || 'Published';

    const state = db.getState();
    if (!category) return res.status(400).json({ error: 'Category must be VIQ, DQ, or HBQ.' });
    const book = state.books.find((b) => b.book_id === bookId);
    const isWholeBibleHbq = category === 'HBQ' && bookId === 'whole_bible';
    if (!book && !isWholeBibleHbq) {
      return res.status(400).json({ error: 'Valid Bible book is required.' });
    }
    if (!questionText || !answerText) {
      return res.status(400).json({ error: 'Both Nepali question and answer are required.' });
    }

    const now = new Date().toISOString();
    const newQ: QuizQuestion = {
      question_id: `q_${crypto.randomUUID().slice(0, 10)}`,
      book_id: bookId,
      category,
      question_number: initialNum,
      chapter_ref: chapterRef || undefined,
      question_text: questionText,
      answer_text: answerText,
      publication_status: status,
      created_at: now,
      updated_at: now,
    };
    state.questions.push(newQ);
    const updatedQuestions = db.resequenceGroup(bookId, category);
    bumpBookVersion(bookId);
    db.save();

    const updatedBook = state.books.find((b) => b.book_id === bookId);
    db.logActivity(
      'CREATE_QUESTION',
      newQ.question_id,
      `Added ${category} #${newQ.question_number} in ${book ? book.english_name : 'Whole Bible'} (${chapterRef || 'auto'})`
    );
    return res.status(201).json({
      question: newQ,
      updatedQuestions,
      updatedBooks: updatedBook ? [updatedBook] : [],
      total_questions: state.questions.length,
    });
  });

  app.put('/api/admin/questions/:questionId', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { questionId } = req.params;
    const state = db.getState();
    const q = state.questions.find((item) => item.question_id === questionId);
    if (!q) return res.status(404).json({ error: 'Question not found.' });

    const prevBookId = q.book_id;
    const prevCategory = q.category;
    const nextCategory = req.body?.category ? validateCategory(req.body.category) : q.category;
    if (req.body?.category && !nextCategory) {
      return res.status(400).json({ error: 'Category must be VIQ, DQ, or HBQ.' });
    }
    if (nextCategory) {
      q.category = nextCategory;
    }

    if (req.body?.book_id) {
      const targetBookId = normalizeText(req.body.book_id);
      const bookExists = state.books.some((b) => b.book_id === targetBookId);
      const isWholeBibleHbq = q.category === 'HBQ' && targetBookId === 'whole_bible';
      if (!bookExists && !isWholeBibleHbq) {
        return res.status(400).json({ error: 'Invalid book_id.' });
      }
      q.book_id = targetBookId;
    }
    if (req.body?.question_number !== undefined) {
      const num = Number(req.body.question_number);
      if (Number.isInteger(num) && num >= 1) {
        q.question_number = num;
      }
    }
    if (req.body?.chapter_ref !== undefined) {
      q.chapter_ref = normalizeText(req.body.chapter_ref) || undefined;
    }
    if (req.body?.question_text !== undefined) {
      const qt = normalizeText(req.body.question_text);
      if (!qt) return res.status(400).json({ error: 'Question text cannot be empty.' });
      q.question_text = qt;
    }
    if (req.body?.answer_text !== undefined) {
      const at = normalizeText(req.body.answer_text);
      if (!at) return res.status(400).json({ error: 'Answer text cannot be empty.' });
      q.answer_text = at;
    }
    if (req.body?.publication_status !== undefined) {
      const st = validateStatus(req.body.publication_status);
      if (st) q.publication_status = st;
    }
    q.updated_at = new Date().toISOString();

    const updatedMap = new Map<string, QuizQuestion>();
    for (const item of db.resequenceGroup(q.book_id, q.category)) {
      updatedMap.set(item.question_id, item);
    }
    if (prevBookId !== q.book_id || prevCategory !== q.category) {
      for (const item of db.resequenceGroup(prevBookId, prevCategory)) {
        updatedMap.set(item.question_id, item);
      }
    }

    bumpBookVersion(q.book_id);
    if (prevBookId !== q.book_id) {
      bumpBookVersion(prevBookId);
    }
    db.save();

    const affectedBookIds = new Set([q.book_id, prevBookId]);
    const updatedBooks = state.books.filter((b) => affectedBookIds.has(b.book_id));

    db.logActivity(
      'UPDATE_QUESTION',
      q.question_id,
      `Updated ${q.category} #${q.question_number} in ${q.book_id}`
    );
    return res.json({
      question: q,
      updatedQuestions: Array.from(updatedMap.values()),
      updatedBooks,
      total_questions: state.questions.length,
    });
  });

  app.delete('/api/admin/questions/:questionId', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { questionId } = req.params;
    const state = db.getState();
    const target = state.questions.find((q) => q.question_id === questionId);
    if (!target) return res.status(404).json({ error: 'Question not found.' });
    state.questions = state.questions.filter((q) => q.question_id !== questionId);
    const updatedQuestions = db.resequenceGroup(target.book_id, target.category);
    bumpBookVersion(target.book_id);
    db.save();
    const updatedBook = state.books.find((b) => b.book_id === target.book_id);
    db.logActivity(
      'DELETE_QUESTION',
      questionId,
      `Deleted ${target.category} #${target.question_number} from ${target.book_id}`
    );
    return res.json({
      ok: true,
      deleted_ids: [questionId],
      updatedQuestions,
      updatedBooks: updatedBook ? [updatedBook] : [],
      total_questions: state.questions.length,
    });
  });

  app.post('/api/admin/questions/bulk-delete', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(String) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'No questions selected.' });
    const state = db.getState();
    const affectedBooks = new Set<string>();
    const affectedGroups = new Set<string>();
    const deletedIds: string[] = [];
    const idSet = new Set(ids);
    state.questions = state.questions.filter((q) => {
      if (idSet.has(q.question_id)) {
        affectedBooks.add(q.book_id);
        affectedGroups.add(`${q.book_id}::${q.category}`);
        deletedIds.push(q.question_id);
        return false;
      }
      return true;
    });
    const updatedQuestions: QuizQuestion[] = [];
    for (const key of affectedGroups) {
      const [bId, cat] = key.split('::');
      updatedQuestions.push(...db.resequenceGroup(bId, cat as QuestionCategory));
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    db.save();
    const updatedBooks = state.books.filter((b) => affectedBooks.has(b.book_id));
    db.logActivity(
      'BULK_DELETE_QUESTIONS',
      `${deletedIds.length} items`,
      `Bulk deleted ${deletedIds.length} questions`
    );
    return res.json({
      ok: true,
      deleted_count: deletedIds.length,
      deleted_ids: deletedIds,
      updatedQuestions,
      updatedBooks,
      total_questions: state.questions.length,
    });
  });

  app.post('/api/admin/questions/delete-all', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const bookId = normalizeText(req.body?.book_id || '');
    const category = normalizeText(req.body?.category || 'ALL').toUpperCase();
    const status = normalizeText(req.body?.status || 'ALL');
    if (!bookId || bookId === 'ALL') {
      return res.status(403).json({
        error: 'Deleting all Bible questions across all books is permanently disabled.',
      });
    }
    const state = db.getState();
    const affectedBooks = new Set<string>();
    const affectedGroups = new Set<string>();
    const deletedIds: string[] = [];

    state.questions = state.questions.filter((q) => {
      const matchBook = !bookId || bookId === 'ALL' || q.book_id === bookId;
      const matchCat =
        !category ||
        category === 'ALL' ||
        ((category === 'VIQ' || category === 'DQ' || category === 'HBQ') && q.category === category);
      const matchStatus =
        !status ||
        status === 'ALL' ||
        ((status === 'Published' || status === 'Draft') && q.publication_status === status);
      if (matchBook && matchCat && matchStatus) {
        affectedBooks.add(q.book_id);
        affectedGroups.add(`${q.book_id}::${q.category}`);
        deletedIds.push(q.question_id);
        return false;
      }
      return true;
    });

    const updatedQuestions: QuizQuestion[] = [];
    for (const key of affectedGroups) {
      const [bId, cat] = key.split('::');
      updatedQuestions.push(...db.resequenceGroup(bId, cat as QuestionCategory));
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    db.save();
    const updatedBooks = state.books.filter((b) => affectedBooks.has(b.book_id));
    db.logActivity(
      'DELETE_ALL_QUESTIONS',
      `${bookId}/${category}`,
      `Deleted ${deletedIds.length} questions (filter: book=${bookId}, category=${category}, status=${status})`
    );
    return res.json({
      ok: true,
      deleted_count: deletedIds.length,
      deleted_ids: deletedIds,
      updatedQuestions,
      updatedBooks,
      total_questions: state.questions.length,
    });
  });

  app.post('/api/admin/questions/bulk-status', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(String) : [];
    const status = validateStatus(req.body?.status);
    if (ids.length === 0 || !status) {
      return res.status(400).json({ error: 'Provide question_ids and valid status (Draft or Published).' });
    }
    const state = db.getState();
    const idSet = new Set(ids);
    const affectedBooks = new Set<string>();
    const updatedQuestions: QuizQuestion[] = [];
    const now = new Date().toISOString();
    for (const q of state.questions) {
      if (idSet.has(q.question_id)) {
        q.publication_status = status;
        q.updated_at = now;
        affectedBooks.add(q.book_id);
        updatedQuestions.push(q);
      }
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    db.save();
    const updatedBooks = state.books.filter((b) => affectedBooks.has(b.book_id));
    db.logActivity(
      'BULK_STATUS_UPDATE',
      status,
      `Set ${updatedQuestions.length} questions to ${status}`
    );
    return res.json({
      ok: true,
      updated_count: updatedQuestions.length,
      updatedQuestions,
      updatedBooks,
    });
  });

  // Bulk CSV & XLSX Import with strict validation, duplicate detection & atomic safety
  app.post('/api/admin/import', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const fileBase64 = normalizeText(req.body?.fileBase64);
    const fileName = normalizeText(req.body?.fileName).toLowerCase();
    const defaultCategory = validateCategory(req.body?.defaultCategory);
    if (!fileBase64) {
      return res.status(400).json({ error: 'No import file data provided.' });
    }

    let workbook: XLSX.WorkBook;
    try {
      const buffer = Buffer.from(fileBase64, 'base64');
      workbook = fileName.endsWith('.csv')
        ? XLSX.read(buffer.toString('utf-8'), { type: 'string' })
        : XLSX.read(buffer, { type: 'buffer' });
    } catch {
      return res.status(400).json({ error: 'Unable to parse CSV or Excel XLSX file. Check file format.' });
    }

    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return res.status(400).json({ error: 'The uploaded workbook contains no sheets.' });
    }
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheetName], {
      defval: '',
    });

    const state = db.getState();
    const errors: Array<{ row: number; reason: string }> = [];
    const stagedQuestions: QuizQuestion[] = [];
    let skippedDuplicates = 0;
    const now = new Date().toISOString();

    rows.forEach((rawRow, idx) => {
      const rowNum = idx + 2;
      const bookIdRaw = normalizeText(rawRow.book_id).toLowerCase();
      const bookNameRaw = normalizeText(rawRow.book_name);
      const categoryRaw = validateCategory(rawRow.category) || defaultCategory;
      const qNumRaw = Number(rawRow.question_number);
      const qNum = Number.isInteger(qNumRaw) && qNumRaw >= 1 ? qNumRaw : 1;
      const qText = normalizeText(rawRow.question || rawRow.question_text);
      const aText = normalizeText(rawRow.answer || rawRow.answer_text);
      const chapterRef = normalizeText(rawRow.chapter_ref);
      const statusRaw = validateStatus(rawRow.status || rawRow.publication_status || 'Published');

      const isWholeBibleInput =
        bookIdRaw === 'whole_bible' ||
        bookIdRaw === 'whole bible' ||
        bookNameRaw.toLowerCase() === 'whole bible' ||
        bookNameRaw === 'सम्पूर्ण बाइबल' ||
        (!bookIdRaw && !bookNameRaw && categoryRaw === 'HBQ');

      const matchedBook = state.books.find(
        (b) =>
          b.book_id === bookIdRaw ||
          b.english_name.toLowerCase() === bookNameRaw.toLowerCase() ||
          b.nepali_name === bookNameRaw
      );
      const resolvedBookId =
        matchedBook?.book_id || (categoryRaw === 'HBQ' && isWholeBibleInput ? 'whole_bible' : '');
      if (!resolvedBookId) {
        errors.push({ row: rowNum, reason: `Unknown book_id/book_name: "${bookIdRaw || bookNameRaw}"` });
        return;
      }
      if (!categoryRaw) {
        errors.push({ row: rowNum, reason: 'Missing or invalid category (must be VIQ, DQ, or HBQ).' });
        return;
      }
      if (!qText || !aText) {
        errors.push({ row: rowNum, reason: 'Both question and answer columns are required.' });
        return;
      }
      if (!statusRaw) {
        errors.push({ row: rowNum, reason: `Invalid status "${rawRow.status}" (must be Draft or Published).` });
        return;
      }

      const duplicateExists =
        state.questions.some(
          (existing) =>
            existing.book_id === resolvedBookId &&
            existing.category === categoryRaw &&
            existing.question_text === qText
        ) ||
        stagedQuestions.some(
          (staged) =>
            staged.book_id === resolvedBookId &&
            staged.category === categoryRaw &&
            staged.question_text === qText
        );

      if (duplicateExists) {
        skippedDuplicates++;
        return;
      }

      stagedQuestions.push({
        question_id: `q_${crypto.randomUUID().slice(0, 10)}`,
        book_id: resolvedBookId,
        category: categoryRaw,
        question_number: qNum,
        chapter_ref: chapterRef || undefined,
        question_text: qText,
        answer_text: aText,
        publication_status: statusRaw,
        created_at: now,
        updated_at: now,
      });
    });

    const affectedBooks = new Set<string>();
    const affectedGroups = new Set<string>();
    for (const q of stagedQuestions) {
      state.questions.push(q);
      affectedGroups.add(`${q.book_id}::${q.category}`);
      if (q.publication_status === 'Published') affectedBooks.add(q.book_id);
    }
    const resequencedQuestions: QuizQuestion[] = [];
    for (const key of affectedGroups) {
      const [bId, cat] = key.split('::');
      resequencedQuestions.push(...db.resequenceGroup(bId, cat as QuestionCategory));
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    if (stagedQuestions.length > 0) db.save();
    const updatedBooks = state.books.filter((b) => affectedBooks.has(b.book_id));

    db.logActivity(
      'BULK_IMPORT',
      fileName || 'upload',
      `Imported ${stagedQuestions.length} rows, skipped ${skippedDuplicates} duplicates, ${errors.length} errors`
    );

    const report: ImportReport = {
      total_rows: rows.length,
      imported_count: stagedQuestions.length,
      skipped_duplicates: skippedDuplicates,
      error_count: errors.length,
      errors: errors.slice(0, 50),
    };
    return res.json({
      report,
      importedQuestions: resequencedQuestions.length > 0 ? resequencedQuestions : stagedQuestions,
      updatedBooks,
    });
  });

  // Export CSV / XLSX
  app.get('/api/admin/export', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const format = normalizeText(req.query.format).toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const category = normalizeText(req.query.category).toUpperCase();
    const bookId = normalizeText(req.query.bookId);

    const state = db.getState();
    const bookMap = new Map(state.books.map((b) => [b.book_id, b]));
    const filtered = state.questions.filter((q) => {
      if (bookId && bookId !== 'ALL' && q.book_id !== bookId) return false;
      if ((category === 'VIQ' || category === 'DQ' || category === 'HBQ') && q.category !== category) {
        return false;
      }
      return true;
    });

    const rows = filtered.map((q) => {
      const book = bookMap.get(q.book_id);
      return {
        book_id: q.book_id,
        book_name: q.book_id === 'whole_bible' ? 'सम्पूर्ण बाइबल' : book ? book.nepali_name : q.book_id,
        category: q.category,
        question_number: q.question_number,
        chapter_ref: q.chapter_ref || '',
        question: q.question_text,
        answer: q.answer_text,
        status: q.publication_status,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Nepali_Bible_Questions');

    db.logActivity(
      'EXPORT_CONTENT',
      format.toUpperCase(),
      `Exported ${rows.length} questions as ${format.toUpperCase()}`
    );

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="nepali_bible_questions.csv"');
      return res.send('\uFEFF' + csv);
    }

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="nepali_bible_questions.xlsx"');
    return res.send(buffer);
  });

  app.get('/api/admin/template', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const format = normalizeText(req.query.format).toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const sampleRows = [
      {
        book_id: 'genesis',
        book_name: 'उत्पत्ति',
        category: 'VIQ',
        question_number: 99,
        chapter_ref: 'उत्पत्ति १:१',
        question: 'उदाहरण प्रश्न: आदिमा परमेश्वरले के सृष्टि गर्नुभयो?',
        answer: 'परमेश्वरले आकाश र पृथ्वी सृष्टि गर्नुभयो।',
        status: 'Draft',
      },
      {
        book_id: 'genesis',
        book_name: 'उत्पत्ति',
        category: 'DQ',
        question_number: 99,
        chapter_ref: 'उत्पत्ति ११:१-९',
        question: 'बाबेलको धरहराको कथाबाट हामी के पाठ सिक्छौं?',
        answer: 'मानिसको घमण्डभन्दा परमेश्वरको योजना सर्वोच्च हुन्छ र उहाँले भाषाहरू खलबल पारिदिनुभयो।',
        status: 'Draft',
      },
      {
        book_id: 'whole_bible',
        book_name: 'सम्पूर्ण बाइबल',
        category: 'HBQ',
        question_number: 99,
        chapter_ref: '',
        question: 'बाइबलको मुख्य सन्देश (Whole Bible Theme) के हो?',
        answer: 'येशू ख्रीष्टद्वारा मानवजातिको मुक्ति र परमेश्वरको राज्यको स्थापना नै सम्पूर्ण बाइबलको मुख्य सन्देश हो।',
        status: 'Draft',
      },
    ];
    const worksheet = XLSX.utils.json_to_sheet(sampleRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Import_Template');

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="nepali_bible_import_template.csv"');
      return res.send('\uFEFF' + csv);
    }
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="nepali_bible_import_template.xlsx"'
    );
    return res.send(buffer);
  });

  // Question Requests Review Queue
  app.get('/api/admin/requests', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const requests = db
      .getState()
      .requests.slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return res.json({ requests });
  });

  app.post('/api/admin/requests/:requestId/review', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { requestId } = req.params;
    const action = normalizeText(req.body?.action).toLowerCase();
    const adminNote = normalizeText(req.body?.admin_note);
    const editedQuestion = normalizeText(req.body?.question_text);
    const editedAnswer = normalizeText(req.body?.answer_text);
    const overrideCategory = validateCategory(req.body?.category);

    const state = db.getState();
    const reqItem = state.requests.find((r) => r.request_id === requestId);
    if (!reqItem) return res.status(404).json({ error: 'Question request not found.' });

    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: 'Action must be approve or reject.' });
    }

    const now = new Date().toISOString();
    reqItem.status = action === 'approve' ? 'Approved' : 'Rejected';
    reqItem.admin_note = adminNote || undefined;
    reqItem.reviewed_at = now;
    reqItem.reviewed_by = 'admin';

    let publishedQuestion: QuizQuestion | undefined;
    let updatedQuestions: QuizQuestion[] = [];
    if (action === 'approve') {
      const targetCategory = overrideCategory || reqItem.category;

      publishedQuestion = {
        question_id: `q_${crypto.randomUUID().slice(0, 10)}`,
        book_id: reqItem.book_id,
        category: targetCategory,
        question_number: 1,
        chapter_ref: reqItem.chapter_ref,
        question_text: editedQuestion || reqItem.question_text,
        answer_text: editedAnswer || reqItem.answer_text,
        publication_status: 'Published',
        created_at: now,
        updated_at: now,
      };
      state.questions.push(publishedQuestion);
      updatedQuestions = db.resequenceGroup(reqItem.book_id, targetCategory);
      bumpBookVersion(reqItem.book_id);
      db.logActivity(
        'APPROVE_QUESTION_REQUEST',
        reqItem.request_id,
        `Approved & published to ${targetCategory} in ${reqItem.book_id}`
      );
    } else {
      db.logActivity(
        'REJECT_QUESTION_REQUEST',
        reqItem.request_id,
        `Rejected request from ${reqItem.user_name}`
      );
    }

    db.save();
    const updatedBook = action === 'approve'
      ? state.books.find((b) => b.book_id === reqItem.book_id)
      : undefined;
    return res.json({
      request: reqItem,
      publishedQuestion,
      updatedQuestions,
      updatedBooks: updatedBook ? [updatedBook] : [],
    });
  });

  // Wrong Question / Wrong Answer Correction Reports Queue
  app.get('/api/admin/corrections', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const corrections = db
      .getState()
      .corrections.slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return res.json({ corrections });
  });

  app.post('/api/admin/corrections/sync', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const incoming = Array.isArray(req.body?.corrections)
      ? (req.body.corrections as QuestionCorrectionReport[])
      : [];
    const state = db.getState();
    const map = new Map<string, QuestionCorrectionReport>();
    for (const c of state.corrections) {
      map.set(c.report_id, c);
    }
    let changed = false;
    for (const item of incoming) {
      if (!item || typeof item.report_id !== 'string') continue;
      const existing = map.get(item.report_id);
      if (!existing) {
        map.set(item.report_id, item);
        changed = true;
      } else if (existing.status === 'Pending' && item.status !== 'Pending') {
        map.set(item.report_id, item);
        changed = true;
      }
    }
    if (changed) {
      state.corrections = Array.from(map.values()).sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      );
      db.save();
    }
    return res.json({
      corrections: state.corrections.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)),
    });
  });

  app.post('/api/admin/corrections/:reportId/resolve', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { reportId } = req.params;
    const action = normalizeText(req.body?.action).toLowerCase();
    const adminNote = normalizeText(req.body?.admin_note).slice(0, 1000);
    const editedQuestion = normalizeText(req.body?.question_text).slice(0, 2000);
    const editedAnswer = normalizeText(req.body?.answer_text).slice(0, 5000);

    if (action !== 'apply' && action !== 'dismiss') {
      return res.status(400).json({ error: 'Action must be apply or dismiss.' });
    }

    const state = db.getState();
    const report = state.corrections.find((c) => c.report_id === reportId);
    if (!report) return res.status(404).json({ error: 'Correction report not found.' });

    const now = new Date().toISOString();
    let updatedQuestion: QuizQuestion | undefined;
    let updatedBooks: typeof state.books = [];

    if (action === 'apply') {
      const targetQ = state.questions.find((q) => q.question_id === report.question_id);
      if (!targetQ) {
        return res.status(404).json({ error: 'Target question no longer exists in database.' });
      }
      const nextQText = editedQuestion || report.suggested_question || targetQ.question_text;
      const nextAText = editedAnswer || report.suggested_answer || targetQ.answer_text;
      if (!nextQText.trim() || !nextAText.trim()) {
        return res.status(400).json({ error: 'Question and answer text cannot be empty.' });
      }
      targetQ.question_text = nextQText.trim();
      targetQ.answer_text = nextAText.trim();
      targetQ.updated_at = now;
      bumpBookVersion(targetQ.book_id);
      updatedQuestion = targetQ;
      const affectedBook = state.books.find((b) => b.book_id === targetQ.book_id);
      if (affectedBook) updatedBooks = [affectedBook];

      report.status = 'Applied';
      report.admin_note = adminNote || undefined;
      report.reviewed_at = now;
      db.logActivity(
        'APPLY_CORRECTION_REPORT',
        report.report_id,
        `Applied ${report.issue_type} correction to ${targetQ.category} #${targetQ.question_number} (${targetQ.book_id})`
      );
    } else {
      report.status = 'Dismissed';
      report.admin_note = adminNote || undefined;
      report.reviewed_at = now;
      db.logActivity(
        'DISMISS_CORRECTION_REPORT',
        report.report_id,
        `Dismissed ${report.issue_type} report on ${report.book_id} ${report.category} #${report.question_number}`
      );
    }

    db.save();
    return res.json({
      report,
      updatedQuestion,
      updatedBooks,
    });
  });

  app.delete('/api/admin/corrections/:reportId', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { reportId } = req.params;
    const state = db.getState();
    const exists = state.corrections.some((c) => c.report_id === reportId);
    if (!exists) return res.status(404).json({ error: 'Correction report not found.' });
    state.corrections = state.corrections.filter((c) => c.report_id !== reportId);
    db.save();
    return res.json({ ok: true, report_id: reportId });
  });

  // Bible Illustrations & Image Upload Management
  app.get('/api/admin/illustrations', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    return res.json({ illustrations: db.getState().illustrations });
  });

  app.post('/api/admin/illustrations/upload', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const title = normalizeText(req.body?.title);
    const nepaliCaption = normalizeText(req.body?.nepali_caption);
    const categoryTag = normalizeText(req.body?.category_tag) || 'Custom Illustration';
    const dataUrl = String(req.body?.imageDataUrl ?? '');

    if (!title || title.length > 100) {
      return res.status(400).json({ error: 'Please provide an illustration title (max 100 chars).' });
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Invalid image format. Only PNG, JPG, or WebP images are permitted.' });
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image size must be 5 MB or less.' });
    }

    const fileName = `ill_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const targetPath = path.join(UPLOADS_DIR, fileName);
    fs.writeFileSync(targetPath, buffer);

    const illustration: BibleIllustration = {
      illustration_id: `ill_${crypto.randomUUID().slice(0, 8)}`,
      title,
      nepali_caption: nepaliCaption || title,
      url: `/uploads/illustrations/${fileName}`,
      category_tag: categoryTag,
      is_builtin: false,
      created_at: new Date().toISOString(),
    };
    db.getState().illustrations.unshift(illustration);
    db.save();
    db.logActivity(
      'UPLOAD_ILLUSTRATION',
      illustration.illustration_id,
      `Uploaded Bible illustration "${title}"`
    );
    return res.status(201).json({ illustration });
  });

  app.delete('/api/admin/illustrations/:illustrationId', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const { illustrationId } = req.params;
    const state = db.getState();
    const item = state.illustrations.find((i) => i.illustration_id === illustrationId);
    if (!item) return res.status(404).json({ error: 'Illustration not found.' });
    if (item.is_builtin) {
      return res.status(400).json({ error: 'Built-in classical Bible illustrations cannot be deleted.' });
    }
    for (const b of state.books) {
      if (b.illustration_id === illustrationId) {
        b.illustration_id = 'ill_genesis_creation';
      }
    }
    if (item.url.startsWith('/uploads/illustrations/')) {
      const filePath = path.join(UPLOADS_DIR, path.basename(item.url));
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    state.illustrations = state.illustrations.filter((i) => i.illustration_id !== illustrationId);
    db.save();
    db.logActivity(
      'DELETE_ILLUSTRATION',
      illustrationId,
      `Deleted custom illustration "${item.title}"`
    );
    return res.json({ ok: true });
  });

  // Advertisement & Application Settings
  app.get('/api/admin/ads/status', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const state = db.getState();
    const resolved = resolveServerAdConfig(state.ad_settings);
    return res.json({
      config: resolved,
      telemetry: getAdTelemetrySnapshot(),
      total_unlocks: state.unlocks.length,
      pending_challenges: state.pending_reward_sessions.filter(
        (s) => !s.redeemed && s.expires_at > Date.now()
      ).length,
      verified_ssv_count: state.verified_ssv_transactions.length,
    });
  });

  app.put('/api/admin/settings/ads', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const ads = db.getState().ad_settings;
    if (typeof req.body?.ads_enabled === 'boolean') ads.ads_enabled = req.body.ads_enabled;
    if (typeof req.body?.test_mode === 'boolean') ads.test_mode = req.body.test_mode;
    if (typeof req.body?.banner_enabled === 'boolean') ads.banner_enabled = req.body.banner_enabled;
    if (typeof req.body?.rewarded_enabled === 'boolean') ads.rewarded_enabled = req.body.rewarded_enabled;
    if (typeof req.body?.app_id === 'string') ads.app_id = req.body.app_id.trim();
    if (typeof req.body?.banner_ad_unit_id === 'string') ads.banner_ad_unit_id = req.body.banner_ad_unit_id.trim();
    if (typeof req.body?.rewarded_ad_unit_id === 'string') ads.rewarded_ad_unit_id = req.body.rewarded_ad_unit_id.trim();
    if (typeof req.body?.child_directed_treatment === 'boolean') {
      ads.child_directed_treatment = req.body.child_directed_treatment;
    }
    if (typeof req.body?.under_age_of_consent === 'boolean') {
      ads.under_age_of_consent = req.body.under_age_of_consent;
    }
    if (typeof req.body?.strict_ssv_required === 'boolean') {
      ads.strict_ssv_required = req.body.strict_ssv_required;
    }
    db.save();
    db.logActivity(
      'UPDATE_AD_SETTINGS',
      'ad_settings',
      `Ads enabled=${ads.ads_enabled}, test_mode=${ads.test_mode}, banner=${ads.banner_enabled}, rewarded=${ads.rewarded_enabled}`
    );
    return res.json({ adSettings: ads });
  });

  app.put('/api/admin/settings/app', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const settings = db.getState().app_settings;
    if (typeof req.body?.admin_dashboard_enabled === 'boolean') {
      settings.admin_dashboard_enabled = req.body.admin_dashboard_enabled;
    }
    if (typeof req.body?.ai_assistant_enabled === 'boolean') {
      settings.ai_assistant_enabled = req.body.ai_assistant_enabled;
    }
    if (
      req.body?.ai_provider === 'freellmapi' ||
      req.body?.ai_provider === 'gemini' ||
      req.body?.ai_provider === 'openrouter'
    ) {
      settings.ai_provider = req.body.ai_provider;
    }
    if (typeof req.body?.freellmapi_model === 'string' && req.body.freellmapi_model.trim()) {
      settings.freellmapi_model = req.body.freellmapi_model.trim();
    }
    if (typeof req.body?.gemini_model === 'string' && req.body.gemini_model.trim()) {
      const requested = req.body.gemini_model.trim();
      if (!isFreeGeminiModel(requested)) {
        return res.status(403).json({
          error: `Paid or non-free Gemini model "${requested}" is blocked by zero-budget policy.`,
        });
      }
      settings.gemini_model = requested;
    }
    if (typeof req.body?.openrouter_model === 'string' && req.body.openrouter_model.trim()) {
      const requestedOr = req.body.openrouter_model.trim();
      if (!isFreeOpenRouterModel(requestedOr)) {
        return res.status(403).json({
          error: `Paid OpenRouter model "${requestedOr}" is blocked. Only ":free" models are permitted.`,
        });
      }
      settings.openrouter_model = requestedOr;
    }
    if (Array.isArray(req.body?.openrouter_free_models)) {
      const filtered = req.body.openrouter_free_models
        .map((m: unknown) => (typeof m === 'string' ? m.trim() : ''))
        .filter((m: string) => isFreeOpenRouterModel(m));
      if (filtered.length > 0) {
        settings.openrouter_free_models = Array.from(new Set(filtered));
      }
    }
    if (typeof req.body?.support_email === 'string' && req.body.support_email.trim()) {
      settings.support_email = req.body.support_email.trim();
    }
    if (typeof req.body?.privacy_policy_text === 'string') {
      settings.privacy_policy_text = req.body.privacy_policy_text.trim();
    }
    if (typeof req.body?.terms_text === 'string') {
      settings.terms_text = req.body.terms_text.trim();
    }
    if (typeof req.body?.about_text === 'string') {
      settings.about_text = req.body.about_text.trim();
    }
    if (req.body?.global_font_size !== undefined) {
      const parsedFont = Number(req.body.global_font_size);
      if (Number.isFinite(parsedFont)) {
        settings.global_font_size = Math.min(35, Math.max(14, Math.round(parsedFont)));
      }
    }
    db.save();
    db.logActivity(
      'UPDATE_APP_SETTINGS',
      'app_settings',
      `Updated app configuration (admin_enabled=${db.isAdminDashboardEnabled()}, font=${settings.global_font_size ?? 18}px, primary=${settings.ai_provider})`
    );
    return res.json({
      appSettings: {
        ...settings,
        admin_dashboard_enabled: db.isAdminDashboardEnabled(),
      },
    });
  });

  // Logs
  app.get('/api/admin/logs/activity', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    return res.json({ logs: db.getState().activity_logs.slice(0, 150) });
  });

  // Backup & Restore
  app.get('/api/admin/backup', requireAdminDashboardEnabled, (_req: Request, res: Response) => {
    const state = db.getState();
    const snapshot = {
      exported_at: new Date().toISOString(),
      schema_version: '1.0',
      books: state.books,
      questions: state.questions,
      illustrations: state.illustrations,
      requests: state.requests,
      corrections: state.corrections,
      ad_settings: state.ad_settings,
      app_settings: state.app_settings,
    };
    db.logActivity(
      'BACKUP_EXPORT',
      'full_snapshot',
      'Downloaded full CMS content backup'
    );
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nepali_bible_quiz_backup_${new Date().toISOString().slice(0, 10)}.json"`
    );
    return res.send(JSON.stringify(snapshot, null, 2));
  });

  app.post('/api/admin/restore', requireAdminDashboardEnabled, (req: Request, res: Response) => {
    const snapshot = req.body?.snapshot;
    if (
      !snapshot ||
      !Array.isArray(snapshot.books) ||
      snapshot.books.length !== 66 ||
      !Array.isArray(snapshot.questions)
    ) {
      return res.status(400).json({
        error: 'Invalid backup file. Backup must include all 66 Bible books and a valid questions array.',
      });
    }
    const current = db.getState();
    current.books = snapshot.books;
    current.questions = snapshot.questions;
    if (Array.isArray(snapshot.illustrations) && snapshot.illustrations.length > 0) {
      current.illustrations = snapshot.illustrations;
    }
    if (Array.isArray(snapshot.requests)) current.requests = snapshot.requests;
    if (Array.isArray(snapshot.corrections)) current.corrections = snapshot.corrections;
    if (snapshot.ad_settings) current.ad_settings = { ...current.ad_settings, ...snapshot.ad_settings };
    if (snapshot.app_settings) current.app_settings = { ...current.app_settings, ...snapshot.app_settings };
    db.replaceState(current);
    db.logActivity(
      'BACKUP_RESTORE',
      'full_snapshot',
      `Restored ${snapshot.questions.length} questions across 66 books`
    );
    return res.json({
      ok: true,
      restored_questions: snapshot.questions.length,
    });
  });

  // ==================== VITE / STATIC SERVING ====================
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const envReport = validateEnvironmentConfig();
    console.log(
      `Nepali Bible Quiz App server running on http://0.0.0.0:${PORT} (Primary=${envReport.primaryProvider}, FreeLLMAPI=${envReport.freellmapiApiKeyConfigured}, Gemini=${envReport.geminiApiKeyConfigured}, OpenRouter=${envReport.openrouterApiKeyConfigured}, allowPaidModels=${envReport.allowPaidModels})`
    );
  });
}

startServer();
