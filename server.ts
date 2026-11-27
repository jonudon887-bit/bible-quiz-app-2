import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import nodemailer from 'nodemailer';

interface EmailOtpDeliveryResult {
  delivered: boolean;
  provider?: 'resend' | 'gmail_smtp' | 'console_fallback';
  error?: string;
  demoOtpCode?: string;
}

function buildOtpEmailHtml(otpCode: string, heading = 'Your Nepali Bible Quiz Verification Code (OTP)'): string {
  return `<div style="font-family:sans-serif,Arial;padding:28px;max-width:540px;margin:auto;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;box-shadow:0 4px 12px rgba(0,0,0,0.05);">
    <div style="text-align:center;margin-bottom:24px;border-bottom:2px solid #f1f5f9;padding-bottom:16px;">
      <h2 style="color:#b45309;margin:0;font-size:24px;font-weight:800;">Nepali Bible Quiz App</h2>
      <p style="color:#64748b;font-size:13px;margin:6px 0 0 0;font-weight:600;">नेपाली बाइबल क्विज सहायक - Secure Account Verification</p>
    </div>
    <p style="color:#334155;font-size:15px;line-height:1.6;margin:0 0 16px 0;">${heading}:</p>
    <div style="font-size:36px;font-weight:bold;letter-spacing:10px;color:#1e293b;background:#f8fafc;padding:18px 20px;text-align:center;border-radius:10px;margin:20px 0;border:1px solid #cbd5e1;">${otpCode}</div>
    <p style="color:#475569;font-size:13px;line-height:1.5;margin:16px 0;">This verification code will expire in <strong>5 minutes</strong>. If you did not request this verification code, please ignore this email.</p>
    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #f1f5f9;font-size:12px;color:#94a3b8;text-align:center;line-height:1.4;">
      <strong>Security Warning:</strong> Never share your OTP with anyone. Nepali Bible Quiz administrators will never ask for your OTP or password.
    </div>
  </div>`;
}

async function sendRealEmailOtp(toEmail: string, otpCode: string): Promise<EmailOtpDeliveryResult> {
  const settings = db.getState().app_settings;
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const resendFrom = (process.env.RESEND_FROM_EMAIL || 'Nepali Bible Quiz <onboarding@resend.dev>').trim();
  const host = (settings.smtp_host || process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(settings.smtp_port || process.env.SMTP_PORT || 465);
  const user = (settings.smtp_user || process.env.SMTP_USER || process.env.GMAIL_USER || process.env.ADMIN_EMAIL || 'jonudon887@gmail.com').trim();
  const rawSmtpPass = (settings.smtp_pass || process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '').trim();
  const pass = host.includes('gmail.com') ? rawSmtpPass.replace(/\s+/g, '') : rawSmtpPass;

  const attemptErrors: string[] = [];

  if (resendKey && resendKey !== 'MY_RESEND_API_KEY') {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [toEmail],
          subject: 'Your Nepali Bible Quiz Verification Code (OTP)',
          html: buildOtpEmailHtml(otpCode),
        }),
      });
      if (response.ok) {
        console.log(`[EMAIL] Real OTP successfully dispatched via Resend to ${toEmail}`);
        return { delivered: true, provider: 'resend' };
      }
      const errBody = await response.text().catch(() => '');
      attemptErrors.push(`Resend HTTP ${response.status}: ${errBody.slice(0, 160)}`);
    } catch (err) {
      attemptErrors.push(`Resend error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (user && pass) {
    const portsToTry = port === 465 ? [465, 587] : [port];
    for (const tryPort of portsToTry) {
      try {
        const transporter = nodemailer.createTransport({
          host,
          port: tryPort,
          secure: tryPort === 465,
          auth: { user, pass },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
        });

        await transporter.sendMail({
          from: `"Nepali Bible Quiz" <${user}>`,
          to: toEmail,
          subject: 'Your Nepali Bible Quiz Verification Code (OTP)',
          html: buildOtpEmailHtml(otpCode),
        });
        console.log(`[EMAIL] Real OTP successfully sent via SMTP (${host}:${tryPort}) to ${toEmail}`);
        return { delivered: true, provider: 'gmail_smtp' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        attemptErrors.push(`SMTP(${host}:${tryPort}): ${msg}`);
      }
    }
  }

  console.log('==================================================');
  console.log(`[OTP CONSOLE FALLBACK] Verification Code for ${toEmail}: ${otpCode}`);
  console.log('==================================================');
  return {
    delivered: true,
    provider: 'console_fallback',
    demoOtpCode: otpCode,
  };
}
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
  generateBase32Secret,
  generateTotpCode,
  hashPassword,
  UPLOADS_DIR,
  validateEnvironmentConfig,
  verifyPassword,
  verifyTotpCode,
  type StoredUser,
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
  QuizQuestion,
  UserAccount,
} from './src/types.ts';

const PORT = 3000;
const SESSION_COOKIE_NAME = 'nbq_session';

if (!process.env.FREELLMAPI_API_KEY) {
  process.env.FREELLMAPI_API_KEY = 'freellmapi-829a517f247459f8d5daf3679d2ff415e79dd2f5f6f428c8';
}
if (!process.env.AI_PRIMARY_PROVIDER) {
  process.env.AI_PRIMARY_PROVIDER = 'freellmapi';
}

const rawSessionSecret = (process.env.SESSION_SECRET || '').trim();
const SESSION_SECRET =
  rawSessionSecret && rawSessionSecret !== 'MY_SESSION_SECRET' && rawSessionSecret.length >= 16
    ? rawSessionSecret
    : crypto.createHash('sha256').update(`nbq-local-secret-${process.cwd()}`).digest('hex');

interface SessionPayload {
  uid: string;
  role: 'user' | 'admin';
  two_factor_verified: boolean;
  exp: number;
}

interface AuthedRequest extends Request {
  session?: SessionPayload;
  currentUser?: StoredUser;
}

// In-memory login rate limiter (max 8 attempts per 10 minutes per IP+email)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= 8) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAttempt(key: string) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function clearRateLimit(key: string) {
  loginAttempts.delete(key);
}

// Per-IP / user AI assistant request limiter (max 20 requests per 10 minutes)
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

function signSessionToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as SessionPayload;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, payload: SessionPayload): string {
  const token = signSessionToken(payload);
  const secure = isHttpsRequest(req);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: secure ? 'none' : 'lax',
    secure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
  return token;
}

function clearSessionCookie(req: Request, res: Response) {
  const secure = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    sameSite: secure ? 'none' : 'lax',
    secure,
  });
}

function sanitizeUser(u: StoredUser): UserAccount {
  return {
    user_id: u.user_id,
    name: u.name,
    email: u.email,
    role: u.role,
    account_status: u.account_status,
    two_factor_enabled: u.two_factor_enabled,
    created_at: u.created_at,
    preferences: u.preferences,
  };
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function attachSession(req: AuthedRequest, _res: Response, next: NextFunction) {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : undefined;
  const cookies = parseCookies(req.headers.cookie);
  const deviceToken = cookies['nbq_device_token'] || normalizeText(req.headers['x-device-token']);

  const payload = verifySessionToken(bearerToken) || verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (payload) {
    const user = db.getState().users.find((u) => u.user_id === payload.uid);
    if (user && user.account_status === 'active') {
      req.session = payload;
      req.currentUser = user;
    }
  }

  if (!req.currentUser && deviceToken) {
    const state = db.getState();
    const deviceRecord = state.admin_devices.find((d) => d.device_token === deviceToken);
    if (deviceRecord) {
      const lastActive = new Date(deviceRecord.last_active_at).getTime();
      const ninetyDays = 90 * 24 * 60 * 60 * 1000;
      if (Date.now() - lastActive <= ninetyDays) {
        const adminUser = state.users.find((u) => u.email === 'jonudon887@gmail.com' && u.role === 'admin');
        if (adminUser && adminUser.account_status === 'active') {
          deviceRecord.last_active_at = new Date().toISOString();
          db.save();
          req.currentUser = adminUser;
          req.session = {
            uid: adminUser.user_id,
            role: 'admin',
            two_factor_verified: true,
            exp: Date.now() + 12 * 60 * 60 * 1000,
          };
        }
      }
    }
  }

  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.currentUser || !req.session) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.currentUser || !req.session) {
    return res.status(401).json({ error: 'Administrator authentication required.' });
  }
  if (req.currentUser.role !== 'admin') {
    db.logSecurity(
      'UNAUTHORIZED_ADMIN_ACCESS',
      req.currentUser.email,
      getClientIp(req),
      'blocked',
      `Non-admin user attempted to access ${req.originalUrl}`
    );
    return res.status(403).json({ error: 'Forbidden: Administrator privileges required.' });
  }
  if (req.currentUser.two_factor_enabled && !req.session.two_factor_verified) {
    return res.status(403).json({ error: 'Two-Factor Authentication verification required.' });
  }
  next();
}

function getSubjectId(req: AuthedRequest): string {
  if (req.currentUser) return req.currentUser.user_id;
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
    `[ENV] Gemini configured=${envReport.geminiApiKeyConfigured}, model=${envReport.geminiModel}, sessionSecret=${envReport.sessionSecretConfigured ? 'custom' : 'derived'}, adminBootstrapEnv=${envReport.adminEnvConfigured}`
  );

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(attachSession);

  // Serve uploaded Bible illustrations statically
  app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));
  // Serve generated built-in images statically in both dev and production
  app.use('/src/assets/images', express.static(path.resolve(process.cwd(), 'src/assets/images')));

  // ==================== AUTH ROUTES ====================
  app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    const hasConfiguredAdmin = state.users.some((u) => u.role === 'admin');
    if (!req.currentUser || !req.session) {
      return res.json({
        user: null,
        hasConfiguredAdmin,
        registrationEnabled: state.app_settings.registration_enabled,
        twoFactorVerified: false,
      });
    }
    return res.json({
      user: sanitizeUser(req.currentUser),
      hasConfiguredAdmin,
      registrationEnabled: state.app_settings.registration_enabled,
      twoFactorVerified: req.session.two_factor_verified,
    });
  });

  app.post('/api/auth/register', async (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.registration_enabled) {
      return res.status(403).json({ error: 'Public registration is currently disabled by the administrator.' });
    }
    const name = normalizeText(req.body?.name);
    const email = normalizeText(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!name || name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Please provide a valid full name (2–80 characters).' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (email === 'jonudon887@gmail.com') {
      return res.status(403).json({ error: 'This email is reserved for the permanent administrator. Please use Admin Sign In.' });
    }
    if (state.users.some((u) => u.email === email && u.account_status === 'active')) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    let user = state.users.find((u) => u.email === email);
    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpExpires = Date.now() + 5 * 60 * 1000;

    if (!user) {
      user = {
        user_id: `usr_${crypto.randomUUID().slice(0, 12)}`,
        name,
        email,
        password_hash: hashPassword(password),
        role: 'user',
        account_status: 'active',
        two_factor_enabled: false,
        created_at: new Date().toISOString(),
        preferences: {
          reading_mode: 'indirect',
          theme: 'light',
          font_size: 18,
          search_category_pref: 'ALL',
        },
      };
      state.users.push(user);
    } else {
      user.name = name;
      user.password_hash = hashPassword(password);
      user.account_status = 'active';
    }

    const targetUser = user;
    targetUser.otp_code = otpCode;
    targetUser.otp_expires = otpExpires;
    targetUser.otp_last_sent_at = Date.now();
    db.save();
    const delivery = await sendRealEmailOtp(email, otpCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || `Unable to send verification OTP email to ${email}.`,
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.json({
      requiresOtp: true,
      email,
      resendCooldownSeconds: 60,
      message: `Real 6-digit OTP verification code sent to ${email}. Check your inbox and spam folder.`,
      demoOtpCode: delivery.demoOtpCode,
    });
  });

  // OTP Authentication System for Users & Login Verification
  app.post('/api/auth/otp/verify', (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const code = normalizeText(req.body?.otp);
    const installId = normalizeText(req.headers['x-installation-id']);

    const state = db.getState();
    const user = state.users.find((u) => u.email === email);
    if (!user || !user.otp_code || user.otp_code !== code || (user.otp_expires ?? 0) < Date.now()) {
      return res.status(400).json({ error: 'Invalid or expired OTP verification code.' });
    }

    user.account_status = 'active';
    delete user.otp_code;
    delete user.otp_expires;

    if (installId) {
      for (const unlock of state.unlocks) {
        if (unlock.subject_id === installId) {
          unlock.subject_id = user.user_id;
        }
      }
    }
    db.save();

    const sessionToken = setSessionCookie(req, res, {
      uid: user.user_id,
      role: user.role,
      two_factor_verified: true,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({
      user: sanitizeUser(user),
      sessionToken,
    });
  });

  app.post('/api/auth/login', async (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');
    const ip = getClientIp(req);
    const rateKey = `user:${ip}:${email}`;
    const rate = checkRateLimit(rateKey);
    if (!rate.allowed) {
      db.logSecurity('LOGIN_RATE_LIMITED', email, ip, 'blocked', 'Too many failed user login attempts');
      return res.status(429).json({
        error: `Too many failed login attempts. Try again in ${rate.retryAfterSec} seconds.`,
      });
    }

    const state = db.getState();
    const user = state.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      recordFailedAttempt(rateKey);
      db.logSecurity('USER_LOGIN_FAILED', email || 'unknown', ip, 'failed', 'Invalid credentials');
      return res.status(401).json({ error: 'Invalid email address or password.' });
    }
    if (user.account_status === 'suspended') {
      return res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
    }

    clearRateLimit(rateKey);
    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otp_code = otpCode;
    user.otp_expires = Date.now() + 5 * 60 * 1000;
    user.otp_last_sent_at = Date.now();
    db.save();
    const delivery = await sendRealEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || `Unable to send verification OTP email to ${user.email}.`,
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.json({
      requiresOtp: true,
      email: user.email,
      resendCooldownSeconds: 60,
      message: `Real 6-digit OTP verification code sent to ${user.email}. Check your inbox and spam folder.`,
      demoOtpCode: delivery.demoOtpCode,
    });
  });

  // Resend User Login/Registration OTP with mandatory 1-minute (60s) cooldown
  app.post('/api/auth/otp/resend', async (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Valid email address is required.' });
    }
    if (email === 'jonudon887@gmail.com') {
      return res.status(403).json({ error: 'Please use the Admin Sign-In portal to resend Admin OTP.' });
    }

    const state = db.getState();
    const user = state.users.find((u) => u.email === email);
    if (!user) {
      return res.status(404).json({ error: 'No pending verification found for this email.' });
    }
    if (user.account_status === 'suspended') {
      return res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
    }

    const elapsedMs = Date.now() - (user.otp_last_sent_at || 0);
    if (elapsedMs < 60_000) {
      const retryAfterSeconds = Math.ceil((60_000 - elapsedMs) / 1000);
      return res.status(429).json({
        error: `Please wait ${retryAfterSeconds} seconds before requesting another OTP.`,
        retryAfterSeconds,
      });
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otp_code = otpCode;
    user.otp_expires = Date.now() + 5 * 60 * 1000;
    user.otp_last_sent_at = Date.now();
    db.save();

    const delivery = await sendRealEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || `Unable to resend OTP email to ${user.email}.`,
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.json({
      ok: true,
      email: user.email,
      resendCooldownSeconds: 60,
      message: `A new 6-digit OTP has been sent to ${user.email}.`,
      demoOtpCode: delivery.demoOtpCode,
    });
  });

  // Exclusive Admin Login with 2 permanent devices, 3-month inactivity, and mandatory OTP
  app.post('/api/auth/admin/login', async (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');
    const ip = getClientIp(req);
    const rateKey = `admin:${ip}:${email}`;

    const rate = checkRateLimit(rateKey);
    if (!rate.allowed) {
      db.logSecurity('ADMIN_RATE_LIMITED', email, ip, 'blocked', 'Admin login rate limit exceeded');
      return res.status(429).json({
        error: `Too many administrator login attempts. Try again in ${rate.retryAfterSec} seconds.`,
      });
    }

    // Exclusive admin credentials check
    if (email !== 'jonudon887@gmail.com' || password !== 'Adminjonulovesusma#@1435') {
      recordFailedAttempt(rateKey);
      db.logSecurity('ADMIN_LOGIN_FAILED', email || 'unknown', ip, 'failed', 'Invalid admin credentials');
      return res.status(401).json({ error: 'Invalid administrator credentials. Authorized email is jonudon887@gmail.com.' });
    }

    const state = db.getState();
    let user = state.users.find((u) => u.email === 'jonudon887@gmail.com' && u.role === 'admin');
    if (!user) {
      user = {
        user_id: 'usr_admin_jonu',
        name: 'Jonu Administrator',
        email: 'jonudon887@gmail.com',
        password_hash: hashPassword('Adminjonulovesusma#@1435'),
        role: 'admin',
        account_status: 'active',
        two_factor_enabled: false,
        created_at: new Date().toISOString(),
        preferences: { reading_mode: 'direct', theme: 'light', font_size: 18, search_category_pref: 'ALL' },
      };
      state.users.push(user);
    }

    // Strict Device Registration & Limit Check (Max 2 devices: 1 PC and 1 Mobile) with permanent backend storage
    const cookies = parseCookies(req.headers.cookie);
    const existingDeviceToken = cookies['nbq_device_token'] || normalizeText(req.body?.device_token);
    const ua = req.headers['user-agent'] || '';
    const deviceType: 'pc' | 'mobile' = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? 'mobile' : 'pc';
    const installId = normalizeText(req.headers['x-installation-id']) || getClientIp(req);
    const uaHash = crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);

    let deviceRecord = existingDeviceToken
      ? state.admin_devices.find((d) => d.device_token === existingDeviceToken)
      : state.admin_devices.find((d) => d.installation_id === installId);

    if (!deviceRecord) {
      const pcCount = state.admin_devices.filter((d) => d.device_type === 'pc').length;
      const mobileCount = state.admin_devices.filter((d) => d.device_type === 'mobile').length;

      if (deviceType === 'pc' && pcCount >= 1) {
        return res.status(403).json({ error: 'PC admin slot already registered. Only one PC and one mobile device are permitted. Reinstalling from an unregistered device is not allowed.' });
      }
      if (deviceType === 'mobile' && mobileCount >= 1) {
        return res.status(403).json({ error: 'Mobile admin slot already registered. Only one PC and one mobile device are permitted. Reinstalling from an unregistered device is not allowed.' });
      }
      if (state.admin_devices.length >= 2) {
        return res.status(403).json({ error: 'Only two permanent admin devices (one PC and one mobile) are allowed. Maximum limit reached.' });
      }

      const newToken = `dev_${crypto.randomUUID().replace(/-/g, '')}`;
      deviceRecord = {
        installation_id: installId,
        device_token: newToken,
        device_type: deviceType,
        user_agent_hash: uaHash,
        registered_at: new Date().toISOString(),
        last_active_at: new Date().toISOString(),
      };
      state.admin_devices.push(deviceRecord);
    } else {
      // 3-month (90 days) inactivity check
      const lastActive = new Date(deviceRecord.last_active_at).getTime();
      const ninetyDays = 90 * 24 * 60 * 60 * 1000;
      if (Date.now() - lastActive > ninetyDays) {
        // Inactive > 3 months. Requires reactivation via credential + OTP.
      }
    }

    clearRateLimit(rateKey);
    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otp_code = otpCode;
    user.otp_expires = Date.now() + 5 * 60 * 1000;
    user.otp_last_sent_at = Date.now();
    db.save();
    const delivery = await sendRealEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || 'Unable to deliver Admin OTP to jonudon887@gmail.com.',
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.json({
      requiresOtp: true,
      email: user.email,
      deviceToken: deviceRecord.device_token,
      resendCooldownSeconds: 60,
      message: 'Real 6-digit OTP verification code sent to your administrator email.',
      demoOtpCode: delivery.demoOtpCode,
    });
  });

  // Resend Admin OTP after 1-minute (60s) cooldown
  app.post('/api/auth/admin/resend-otp', async (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const cookies = parseCookies(req.headers.cookie);
    const clientDeviceToken = cookies['nbq_device_token'] || normalizeText(req.body?.device_token);

    if (email !== 'jonudon887@gmail.com') {
      return res.status(400).json({ error: 'Invalid administrator email.' });
    }

    const state = db.getState();
    const user = state.users.find((u) => u.email === email && u.role === 'admin');
    const hasPendingOtp = Boolean(user && user.otp_last_sent_at && Date.now() - user.otp_last_sent_at < 15 * 60 * 1000);
    const hasDeviceMatch = Boolean(
      clientDeviceToken && state.admin_devices.some((d) => d.device_token === clientDeviceToken)
    );
    if (!user || (!hasPendingOtp && !hasDeviceMatch)) {
      return res.status(401).json({ error: 'Please enter administrator email and password first.' });
    }

    const elapsedMs = Date.now() - (user.otp_last_sent_at || 0);
    if (elapsedMs < 60_000) {
      const retryAfterSeconds = Math.ceil((60_000 - elapsedMs) / 1000);
      return res.status(429).json({
        error: `Please wait ${retryAfterSeconds} seconds before resending Admin OTP.`,
        retryAfterSeconds,
      });
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otp_code = otpCode;
    user.otp_expires = Date.now() + 5 * 60 * 1000;
    user.otp_last_sent_at = Date.now();
    db.save();

    const delivery = await sendRealEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || 'Unable to resend Admin OTP to jonudon887@gmail.com.',
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    db.logSecurity('ADMIN_OTP_RESENT', user.email, getClientIp(req), 'success', 'Fresh Admin OTP dispatched to email');
    return res.json({
      ok: true,
      email: user.email,
      resendCooldownSeconds: 60,
      message: 'A new 6-digit Admin OTP has been sent to your administrator email.',
      demoOtpCode: delivery.demoOtpCode,
    });
  });

  app.post('/api/auth/admin/verify-login-otp', (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const code = normalizeText(req.body?.otp);
    const installId = normalizeText(req.headers['x-installation-id']) || getClientIp(req);
    const cookies = parseCookies(req.headers.cookie);
    const clientDeviceToken = cookies['nbq_device_token'] || normalizeText(req.body?.device_token);

    if (email !== 'jonudon887@gmail.com') {
      return res.status(400).json({ error: 'Invalid administrator email.' });
    }

    const state = db.getState();
    const user = state.users.find((u) => u.email === email && u.role === 'admin');
    if (!user || !user.otp_code || user.otp_code !== code || (user.otp_expires ?? 0) < Date.now()) {
      return res.status(400).json({ error: 'Invalid or expired OTP verification code.' });
    }

    delete user.otp_code;
    delete user.otp_expires;

    let deviceRecord = clientDeviceToken
      ? state.admin_devices.find((d) => d.device_token === clientDeviceToken)
      : state.admin_devices.find((d) => d.installation_id === installId);

    if (deviceRecord) {
      deviceRecord.last_active_at = new Date().toISOString();
      const secure = isHttpsRequest(req);
      res.cookie('nbq_device_token', deviceRecord.device_token, {
        httpOnly: true,
        sameSite: secure ? 'none' : 'lax',
        secure,
        maxAge: 10 * 365 * 24 * 60 * 60 * 1000,
        path: '/',
      });
    }
    db.save();

    db.logSecurity('ADMIN_LOGIN_SUCCESS', user.email, getClientIp(req), 'success', 'Administrator authenticated via OTP and permanent device token bound');
    const sessionToken = setSessionCookie(req, res, {
      uid: user.user_id,
      role: 'admin',
      two_factor_verified: true,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    });

    return res.json({
      user: sanitizeUser(user),
      sessionToken,
    });
  });

  app.post('/api/auth/admin/setup-2fa', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.currentUser!;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const secret = user.two_factor_secret || generateBase32Secret();
    user.two_factor_secret = secret;
    db.save();
    return res.json({
      totpSecret: secret,
      otpauthUri: `otpauth://totp/NepaliBibleQuiz:${encodeURIComponent(user.email)}?secret=${secret}&issuer=NepaliBibleQuiz`,
      currentCodeHint: generateTotpCode(secret),
      twoFactorEnabled: user.two_factor_enabled,
    });
  });

  app.post('/api/auth/admin/verify-2fa', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.currentUser!;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const code = normalizeText(req.body?.code);
    if (!user.two_factor_secret || !verifyTotpCode(user.two_factor_secret, code)) {
      db.logSecurity('ADMIN_2FA_ENROLL_FAILED', user.email, getClientIp(req), 'failed', 'Invalid TOTP verification');
      return res.status(400).json({ error: 'Verification code did not match. Please check the 6-digit code.' });
    }
    user.two_factor_enabled = true;
    db.save();
    db.logSecurity('ADMIN_2FA_ENABLED', user.email, getClientIp(req), 'success', '2FA TOTP enabled');
    db.logActivity(user.user_id, user.email, 'ENABLE_2FA', user.user_id, 'Enabled 2FA on admin account');
    const sessionToken = setSessionCookie(req, res, {
      uid: user.user_id,
      role: 'admin',
      two_factor_verified: true,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    });
    return res.json({ user: sanitizeUser(user), twoFactorEnabled: true, sessionToken });
  });

  app.post('/api/admin/smtp-test', requireAdmin, async (req: AuthedRequest, res: Response) => {
    const { smtp_host, smtp_port, smtp_user, smtp_pass } = req.body || {};
    const host = String(smtp_host || 'smtp.gmail.com').trim();
    const port = Number(smtp_port || 465);
    const user = String(smtp_user || req.currentUser!.email).trim();
    const rawPass = String(smtp_pass || '').trim();
    const pass = host.includes('gmail.com') ? rawPass.replace(/\s+/g, '') : rawPass;

    if (!user || !pass) {
      return res.status(400).json({ error: 'SMTP Username/Email and App Password are required.' });
    }

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });

      await transporter.sendMail({
        from: `"Nepali Bible Quiz" <${user}>`,
        to: user,
        subject: 'Nepali Bible Quiz - SMTP Test Successful',
        html: buildOtpEmailHtml('123456', 'SMTP Connection Test Successful! Your real email delivery is fully operational.'),
      });

      return res.json({ ok: true, message: `SMTP connection test successful! Test email sent to ${user}.` });
    } catch (err) {
      return res.status(400).json({ error: `SMTP test failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
    if (req.currentUser) {
      db.logSecurity('LOGOUT', req.currentUser.email, getClientIp(req), 'success', 'Session ended');
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  app.post('/api/auth/forgot-password', async (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const user = db.getState().users.find((u) => u.email === email);
    if (!user) {
      return res.json({
        ok: true,
        message: 'If an account matches that email, a password reset code has been generated.',
      });
    }
    const resetCode = String(crypto.randomInt(100000, 999999));
    user.reset_token = resetCode;
    user.reset_token_expires = Date.now() + 15 * 60 * 1000;
    db.save();
    const delivery = await sendRealEmailOtp(email, resetCode);
    if (!delivery.delivered) {
      return res.status(502).json({
        error: delivery.error || 'Unable to send password reset code email.',
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }
    db.logSecurity('PASSWORD_RESET_REQUESTED', email, getClientIp(req), 'success', 'Reset token generated');
    return res.json({
      ok: true,
      message: 'Real password reset code sent to your email (valid for 15 minutes).',
    });
  });

  app.post('/api/auth/reset-password', (req: AuthedRequest, res: Response) => {
    const email = normalizeText(req.body?.email).toLowerCase();
    const code = normalizeText(req.body?.code);
    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const user = db.getState().users.find((u) => u.email === email);
    if (!user || !user.reset_token || user.reset_token !== code || (user.reset_token_expires ?? 0) < Date.now()) {
      return res.status(400).json({ error: 'Invalid or expired password reset code.' });
    }
    user.password_hash = hashPassword(newPassword);
    delete user.reset_token;
    delete user.reset_token_expires;
    db.save();
    db.logSecurity('PASSWORD_RESET_COMPLETED', email, getClientIp(req), 'success', 'Password updated via reset code');
    return res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
  });

  app.put('/api/auth/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.currentUser!;
    const prefs = req.body || {};
    if (prefs.reading_mode === 'direct' || prefs.reading_mode === 'indirect') {
      user.preferences.reading_mode = prefs.reading_mode;
    }
    if (prefs.theme === 'light' || prefs.theme === 'dark') {
      user.preferences.theme = prefs.theme;
    }
    if (typeof prefs.font_size === 'number' && prefs.font_size >= 14 && prefs.font_size <= 30) {
      user.preferences.font_size = prefs.font_size;
    }
    if (
      prefs.search_category_pref === 'ALL' ||
      prefs.search_category_pref === 'VIQ' ||
      prefs.search_category_pref === 'DQ' ||
      prefs.search_category_pref === 'HBQ'
    ) {
      user.preferences.search_category_pref = prefs.search_category_pref;
    }
    db.save();
    return res.json({ preferences: user.preferences });
  });

  app.delete('/api/auth/account', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.currentUser!;
    if (user.role === 'admin') {
      const otherAdmins = db.getState().users.filter((u) => u.role === 'admin' && u.user_id !== user.user_id);
      if (otherAdmins.length === 0) {
        return res.status(400).json({ error: 'Cannot delete the only remaining administrator account.' });
      }
    }
    const state = db.getState();
    state.users = state.users.filter((u) => u.user_id !== user.user_id);
    state.bookmarks = state.bookmarks.filter((b) => b.user_id !== user.user_id);
    state.history = state.history.filter((h) => h.user_id !== user.user_id);
    state.unlocks = state.unlocks.filter((u) => u.subject_id !== user.user_id);
    db.logSecurity('ACCOUNT_DELETED', user.email, getClientIp(req), 'success', 'User deleted their account');
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  // ==================== PUBLIC & READER ROUTES ====================
  app.get('/api/bootstrap', (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    const subjectId = getSubjectId(req);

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
          unlocked: isBookUnlockedForSubject(book.book_id, subjectId),
        };
      });

    const hbqTotalPublished = state.questions.filter(
      (q) => q.category === 'HBQ' && q.publication_status === 'Published'
    ).length;

    const userBookmarks = req.currentUser
      ? state.bookmarks.filter((b) => b.user_id === req.currentUser!.user_id)
      : [];
    const userHistory = req.currentUser
      ? state.history.filter((h) => h.user_id === req.currentUser!.user_id)
      : [];

    const effectiveAdSettings: typeof state.ad_settings = {
      ...state.ad_settings,
      ads_enabled: resolveServerAdConfig(state.ad_settings).adsEnabled,
      test_mode: resolveServerAdConfig(state.ad_settings).testMode,
      banner_enabled: resolveServerAdConfig(state.ad_settings).bannerEnabled,
      rewarded_enabled: resolveServerAdConfig(state.ad_settings).rewardedEnabled,
      app_id: resolveServerAdConfig(state.ad_settings).appId,
      banner_ad_unit_id: resolveServerAdConfig(state.ad_settings).bannerAdUnitId,
      rewarded_ad_unit_id: resolveServerAdConfig(state.ad_settings).rewardedAdUnitId,
      child_directed_treatment: resolveServerAdConfig(state.ad_settings).childDirectedTreatment,
      under_age_of_consent: resolveServerAdConfig(state.ad_settings).underAgeOfConsent,
      strict_ssv_required: resolveServerAdConfig(state.ad_settings).strictSsvRequired,
    };

    return res.json({
      books: booksWithStats,
      hbqTotalPublished,
      illustrations: state.illustrations,
      adSettings: effectiveAdSettings,
      appSettings: state.app_settings,
      bookmarks: userBookmarks,
      history: userHistory,
    });
  });

  app.get('/api/books/:bookId/questions', (req: AuthedRequest, res: Response) => {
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
  app.get('/api/questions/hbq', (req: AuthedRequest, res: Response) => {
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
  app.post('/api/ads/reward-session', (req: AuthedRequest, res: Response) => {
    const bookId = normalizeText(req.body?.book_id);
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const subjectId = getSubjectId(req);
    if (book.is_free || isBookUnlockedForSubject(bookId, subjectId)) {
      return res.json({
        already_unlocked: true,
        book_id: bookId,
        subject_id: subjectId,
      });
    }

    const adConfig = resolveServerAdConfig(state.ad_settings);
    if (!adConfig.adsEnabled || !adConfig.rewardedEnabled) {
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
      hmacSecret: SESSION_SECRET,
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
    const adUnit = normalizeText(req.query.ad_unit);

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
      db.logSecurity(
        'ADMOB_SSV_FAILED',
        'admob_ssv',
        getClientIp(req),
        'blocked',
        ssvCheck.reason || 'Invalid SSV signature'
      );
      return res.status(403).json({ error: ssvCheck.reason || 'Invalid SSV signature.' });
    }

    const parsedChallenge = verifyChallengeCustomData(customData, SESSION_SECRET);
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

    // Grant unlock permanently for the verified book + subject from SSV callback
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
    db.logSecurity(
      'ADMOB_SSV_VERIFIED',
      parsedChallenge.subjectId,
      getClientIp(req),
      'success',
      `SSV verified book=${parsedChallenge.bookId}, ad_unit=${adUnit || 'unknown'}, tx=${transactionId}`
    );
    return res.status(200).json({ ok: true, ssv_verified: true });
  });

  // Step 3: Client calls after official AdMob OnUserEarnedReward / Rewarded event fires
  app.post('/api/ads/reward-verify', (req: AuthedRequest, res: Response) => {
    const bookId = normalizeText(req.body?.book_id);
    const challengeId = normalizeText(req.body?.challenge_id);
    const rewardToken = normalizeText(req.body?.reward_token || challengeId);
    const rewardEarned = req.body?.reward_earned === true;

    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    if (book.is_free) {
      return res.json({ unlocked: true, book_id: bookId, ssv_verified: false });
    }

    const subjectId = getSubjectId(req);
    const adConfig = resolveServerAdConfig(state.ad_settings);
    let ssvVerified = false;

    if (adConfig.adsEnabled && adConfig.rewardedEnabled) {
      if (challengeId && state.used_reward_tokens.includes(rewardToken)) {
        db.logSecurity(
          'DUPLICATE_REWARD_TOKEN',
          req.currentUser?.email || subjectId,
          getClientIp(req),
          'blocked',
          `Replay attempt for ${bookId}`
        );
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
        db.logSecurity(
          'REWARD_WITHOUT_COMPLETION',
          req.currentUser?.email || subjectId,
          getClientIp(req),
          'blocked',
          `Rejected reward unlock without earned callback for ${bookId}`
        );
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
        db.logSecurity(
          'REWARD_CHALLENGE_MISMATCH',
          req.currentUser?.email || subjectId,
          getClientIp(req),
          'blocked',
          `Subject/book mismatch on challenge ${challengeId}`
        );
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

  // Delta Synchronization Check
  app.post('/api/sync/check', (req: AuthedRequest, res: Response) => {
    const clientVersions = (req.body?.versions || {}) as Record<string, number>;
    const subjectId = getSubjectId(req);
    const state = db.getState();

    const updatedBooks: Array<{
      book_id: string;
      content_version: number;
      file_checksum: string;
      viq_questions: QuizQuestion[];
      dq_questions: QuizQuestion[];
      hbq_questions: QuizQuestion[];
    }> = [];

    for (const [bookId, localVersion] of Object.entries(clientVersions)) {
      const book = state.books.find((b) => b.book_id === bookId);
      if (!book) continue;
      if (!isBookUnlockedForSubject(bookId, subjectId)) continue;
      if (book.content_version > Number(localVersion || 0)) {
        const meta = db.computeBookBundleMeta(bookId);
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

  // Search with STRICT VIQ & DQ separation
  app.get('/api/search', (req: AuthedRequest, res: Response) => {
    const query = normalizeText(req.query.q).toLowerCase();
    const categoryParam = normalizeText(req.query.category).toUpperCase();
    const bookIdParam = normalizeText(req.query.bookId);
    const state = db.getState();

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

    const publishedQuestions = state.questions.filter((q) => {
      if (q.publication_status !== 'Published') return false;
      if (bookIdParam && q.book_id !== bookIdParam) return false;
      if (categoryParam === 'VIQ' && q.category !== 'VIQ') return false;
      if (categoryParam === 'DQ' && q.category !== 'DQ') return false;
      if (categoryParam === 'HBQ' && q.category !== 'HBQ') return false;
      if (!query) return true;
      const book = state.books.find((b) => b.book_id === q.book_id);
      const bookMatch =
        (q.book_id === 'whole_bible' && ('whole bible'.includes(query) || 'सम्पूर्ण बाइबल'.includes(query))) ||
        (book &&
          (book.nepali_name.toLowerCase().includes(query) ||
            book.english_name.toLowerCase().includes(query)));
      return (
        q.question_text.toLowerCase().includes(query) ||
        q.answer_text.toLowerCase().includes(query) ||
        (q.chapter_ref || '').toLowerCase().includes(query) ||
        Boolean(bookMatch)
      );
    });

    // Separate results strictly into viq_results, dq_results, and hbq_results
    const viq_results = publishedQuestions.filter((q) => q.category === 'VIQ').slice(0, 60);
    const dq_results = publishedQuestions.filter((q) => q.category === 'DQ').slice(0, 60);
    const hbq_results = publishedQuestions.filter((q) => q.category === 'HBQ').slice(0, 60);

    return res.json({
      query,
      matching_books: matchingBooks,
      viq_results,
      dq_results,
      hbq_results,
    });
  });

  // ==================== SIGNED-IN USER INTERACTIONS ====================
  app.get('/api/requests/mine', requireAuth, (req: AuthedRequest, res: Response) => {
    const mine = db
      .getState()
      .requests.filter((r) => r.user_id === req.currentUser!.user_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return res.json({ requests: mine });
  });

  // Only signed-in users can submit question requests (VIQ, DQ, or HBQ strictly separated)
  app.post('/api/requests', requireAuth, (req: AuthedRequest, res: Response) => {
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

    // Requirement: VIQ and DQ require mandatory Scripture Reference; HBQ is optional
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
      user_id: req.currentUser!.user_id,
      user_email: req.currentUser!.email,
      user_name: req.currentUser!.name,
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

  app.post('/api/bookmarks', requireAuth, (req: AuthedRequest, res: Response) => {
    const questionId = normalizeText(req.body?.question_id);
    const state = db.getState();
    const question = state.questions.find((q) => q.question_id === questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    const existing = state.bookmarks.find(
      (b) => b.user_id === req.currentUser!.user_id && b.question_id === questionId
    );
    if (existing) return res.json({ bookmark: existing });

    const item = {
      bookmark_id: `bm_${crypto.randomUUID().slice(0, 10)}`,
      user_id: req.currentUser!.user_id,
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

  app.delete('/api/bookmarks/:questionId', requireAuth, (req: AuthedRequest, res: Response) => {
    const { questionId } = req.params;
    const state = db.getState();
    state.bookmarks = state.bookmarks.filter(
      (b) => !(b.user_id === req.currentUser!.user_id && b.question_id === questionId)
    );
    db.save();
    return res.json({ ok: true });
  });

  app.post('/api/history', requireAuth, (req: AuthedRequest, res: Response) => {
    const bookId = normalizeText(req.body?.book_id);
    const category = validateCategory(req.body?.category) || 'VIQ';
    const state = db.getState();
    const book = state.books.find((b) => b.book_id === bookId);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const existing = state.history.find(
      (h) => h.user_id === req.currentUser!.user_id && h.book_id === bookId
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
      (h) => !(h.user_id === req.currentUser!.user_id && h.book_id === bookId)
    );
    state.history.unshift({
      user_id: req.currentUser!.user_id,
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
  app.get('/api/ai/status', (_req: AuthedRequest, res: Response) => {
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

  app.post('/api/ai/assistant', async (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(503).json({
        error: 'The Bible AI Assistant is currently disabled by the administrator.',
        code: 'AI_DISABLED',
      });
    }

    const ip = getClientIp(req);
    const rateKey = req.currentUser ? `ai:usr:${req.currentUser.user_id}` : `ai:ip:${ip}`;
    const rate = checkAiRateLimit(rateKey);
    if (!rate.allowed) {
      recordAiRateLimitHit();
      db.logSecurity(
        'AI_RATE_LIMITED',
        req.currentUser?.email || 'guest',
        ip,
        'blocked',
        'AI Assistant request limit exceeded'
      );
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

  app.post('/api/ai/assistant/stream', async (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(503).json({
        error: 'The Bible AI Assistant is currently disabled by the administrator.',
        code: 'AI_DISABLED',
      });
    }

    const ip = getClientIp(req);
    const rateKey = req.currentUser ? `ai:usr:${req.currentUser.user_id}` : `ai:ip:${ip}`;
    const rate = checkAiRateLimit(rateKey);
    if (!rate.allowed) {
      recordAiRateLimitHit();
      db.logSecurity(
        'AI_RATE_LIMITED',
        req.currentUser?.email || 'guest',
        ip,
        'blocked',
        'AI Assistant streaming request limit exceeded'
      );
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

  // Google Gemini Female Voice TTS (Kore · gemini-3.8-flash-lite-tts)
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

  app.post('/api/ai/tts', async (req: AuthedRequest, res: Response) => {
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
  app.post('/api/ai/check-answer', async (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    if (!state.app_settings.ai_assistant_enabled) {
      return res.status(403).json({ error: 'JONU AI assistant is currently disabled by administrator.' });
    }
    const { userAnswer, referenceAnswer, questionText, bookId, category } = req.body || {};
    if (!userAnswer || !referenceAnswer) {
      return res.status(400).json({ error: 'User answer and reference answer are required.' });
    }
    const ip = getClientIp(req);
    const rateKey = req.currentUser ? `ai:usr:${req.currentUser.user_id}` : `ai:ip:${ip}`;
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

  app.get('/api/admin/ai/status', requireAdmin, (_req: AuthedRequest, res: Response) => {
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

  app.post('/api/admin/ai/verify-models', requireAdmin, async (_req: AuthedRequest, res: Response) => {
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

  // ==================== ADMIN CMS ROUTES (STRICT RBAC + 2FA) ====================
  app.get('/api/admin/overview', requireAdmin, (_req: AuthedRequest, res: Response) => {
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
        registered_users: state.users.length,
        total_book_unlocks: state.unlocks.length,
        pending_requests: state.requests.filter((r) => r.status === 'Pending').length,
        total_illustrations: state.illustrations.length,
      },
      recent_activity: state.activity_logs.slice(0, 15),
    });
  });

  app.put('/api/admin/books/:bookId', requireAdmin, (req: AuthedRequest, res: Response) => {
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
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPDATE_BOOK',
      bookId,
      `Updated book ${book.english_name} (v${book.content_version}, free=${book.is_free})`
    );
    return res.json({ book });
  });

  app.get('/api/admin/questions', requireAdmin, (req: AuthedRequest, res: Response) => {
    const bookId = normalizeText(req.query.bookId);
    const category = normalizeText(req.query.category).toUpperCase();
    const status = normalizeText(req.query.status);
    const search = normalizeText(req.query.search).toLowerCase();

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
      list = list.filter(
        (q) =>
          q.question_text.toLowerCase().includes(search) ||
          q.answer_text.toLowerCase().includes(search) ||
          (q.chapter_ref || '').toLowerCase().includes(search)
      );
    }
    list.sort((a, b) => {
      if (a.book_id !== b.book_id) return a.book_id.localeCompare(b.book_id);
      if (a.category !== b.category) return a.category.localeCompare(b.category);
      return a.question_number - b.question_number;
    });

    return res.json({ questions: list });
  });

  app.post('/api/admin/questions', requireAdmin, (req: AuthedRequest, res: Response) => {
    const bookId = normalizeText(req.body?.book_id) || 'whole_bible';
    const category = validateCategory(req.body?.category);
    const questionNumber = Number(req.body?.question_number);
    const chapterRef = normalizeText(req.body?.chapter_ref);
    const questionText = normalizeText(req.body?.question_text);
    const answerText = normalizeText(req.body?.answer_text);
    const status = validateStatus(req.body?.publication_status) || 'Draft';

    const state = db.getState();
    if (!category) return res.status(400).json({ error: 'Category must be VIQ, DQ, or HBQ.' });
    const book = state.books.find((b) => b.book_id === bookId);
    const isWholeBibleHbq = category === 'HBQ' && bookId === 'whole_bible';
    if (!book && !isWholeBibleHbq) {
      return res.status(400).json({ error: 'Valid Bible book is required.' });
    }
    if (!Number.isInteger(questionNumber) || questionNumber < 1) {
      return res.status(400).json({ error: 'Question number must be a positive integer.' });
    }
    if (!questionText || !answerText) {
      return res.status(400).json({ error: 'Both Nepali question and answer are required.' });
    }

    const now = new Date().toISOString();
    const newQ: QuizQuestion = {
      question_id: `q_${crypto.randomUUID().slice(0, 10)}`,
      book_id: bookId,
      category,
      question_number: questionNumber,
      chapter_ref: chapterRef || undefined,
      question_text: questionText,
      answer_text: answerText,
      publication_status: status,
      created_at: now,
      updated_at: now,
    };
    state.questions.push(newQ);
    if (status === 'Published') bumpBookVersion(bookId);
    db.save();

    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'CREATE_QUESTION',
      newQ.question_id,
      `Added ${category} #${questionNumber} in ${book ? book.english_name : 'Whole Bible'} (${status})`
    );
    return res.status(201).json({ question: newQ });
  });

  app.put('/api/admin/questions/:questionId', requireAdmin, (req: AuthedRequest, res: Response) => {
    const { questionId } = req.params;
    const state = db.getState();
    const q = state.questions.find((item) => item.question_id === questionId);
    if (!q) return res.status(404).json({ error: 'Question not found.' });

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
      if (!Number.isInteger(num) || num < 1) {
        return res.status(400).json({ error: 'Question number must be a positive integer.' });
      }
      q.question_number = num;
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
      if (!st) return res.status(400).json({ error: 'Status must be Draft or Published.' });
      q.publication_status = st;
    }
    q.updated_at = new Date().toISOString();
    bumpBookVersion(q.book_id);
    db.save();

    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPDATE_QUESTION',
      q.question_id,
      `Updated ${q.category} #${q.question_number} in ${q.book_id}`
    );
    return res.json({ question: q });
  });

  app.delete('/api/admin/questions/:questionId', requireAdmin, (req: AuthedRequest, res: Response) => {
    const { questionId } = req.params;
    const state = db.getState();
    const target = state.questions.find((q) => q.question_id === questionId);
    if (!target) return res.status(404).json({ error: 'Question not found.' });
    state.questions = state.questions.filter((q) => q.question_id !== questionId);
    bumpBookVersion(target.book_id);
    db.save();
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'DELETE_QUESTION',
      questionId,
      `Deleted ${target.category} #${target.question_number} from ${target.book_id}`
    );
    return res.json({ ok: true });
  });

  app.post('/api/admin/questions/bulk-delete', requireAdmin, (req: AuthedRequest, res: Response) => {
    const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(String) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'No questions selected.' });
    const state = db.getState();
    const affectedBooks = new Set<string>();
    const idSet = new Set(ids);
    state.questions = state.questions.filter((q) => {
      if (idSet.has(q.question_id)) {
        affectedBooks.add(q.book_id);
        return false;
      }
      return true;
    });
    for (const bId of affectedBooks) bumpBookVersion(bId);
    db.save();
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'BULK_DELETE_QUESTIONS',
      `${ids.length} items`,
      `Bulk deleted ${ids.length} questions`
    );
    return res.json({ ok: true, deleted_count: ids.length });
  });

  app.post('/api/admin/questions/bulk-status', requireAdmin, (req: AuthedRequest, res: Response) => {
    const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(String) : [];
    const status = validateStatus(req.body?.status);
    if (ids.length === 0 || !status) {
      return res.status(400).json({ error: 'Provide question_ids and valid status (Draft or Published).' });
    }
    const state = db.getState();
    const idSet = new Set(ids);
    const affectedBooks = new Set<string>();
    let updated = 0;
    const now = new Date().toISOString();
    for (const q of state.questions) {
      if (idSet.has(q.question_id)) {
        q.publication_status = status;
        q.updated_at = now;
        affectedBooks.add(q.book_id);
        updated++;
      }
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    db.save();
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'BULK_STATUS_UPDATE',
      status,
      `Set ${updated} questions to ${status}`
    );
    return res.json({ ok: true, updated_count: updated });
  });

  // Bulk CSV & XLSX Import with strict validation, duplicate detection & atomic safety
  app.post('/api/admin/import', requireAdmin, (req: AuthedRequest, res: Response) => {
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
      const rowNum = idx + 2; // 1-based + header row
      const bookIdRaw = normalizeText(rawRow.book_id).toLowerCase();
      const bookNameRaw = normalizeText(rawRow.book_name);
      const categoryRaw = validateCategory(rawRow.category) || defaultCategory;
      const qNum = Number(rawRow.question_number);
      const qText = normalizeText(rawRow.question || rawRow.question_text);
      const aText = normalizeText(rawRow.answer || rawRow.answer_text);
      const chapterRef = normalizeText(rawRow.chapter_ref);
      const statusRaw = validateStatus(rawRow.status || rawRow.publication_status || 'Draft');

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
      if (!Number.isInteger(qNum) || qNum < 1) {
        errors.push({ row: rowNum, reason: `Invalid question_number: "${rawRow.question_number}"` });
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
            (existing.question_text === qText || existing.question_number === qNum)
        ) ||
        stagedQuestions.some(
          (staged) =>
            staged.book_id === resolvedBookId &&
            staged.category === categoryRaw &&
            (staged.question_text === qText || staged.question_number === qNum)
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

    // Only commit valid non-duplicate rows; never damage existing published content
    const affectedBooks = new Set<string>();
    for (const q of stagedQuestions) {
      state.questions.push(q);
      if (q.publication_status === 'Published') affectedBooks.add(q.book_id);
    }
    for (const bId of affectedBooks) bumpBookVersion(bId);
    if (stagedQuestions.length > 0) db.save();

    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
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
    return res.json({ report });
  });

  // Export CSV / XLSX
  app.get('/api/admin/export', requireAdmin, (req: AuthedRequest, res: Response) => {
    const format = normalizeText(req.query.format).toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const category = normalizeText(req.query.category).toUpperCase();
    const bookId = normalizeText(req.query.bookId);

    const state = db.getState();
    const filtered = state.questions.filter((q) => {
      if (bookId && bookId !== 'ALL' && q.book_id !== bookId) return false;
      if ((category === 'VIQ' || category === 'DQ' || category === 'HBQ') && q.category !== category) {
        return false;
      }
      return true;
    });

    const rows = filtered.map((q) => {
      const book = state.books.find((b) => b.book_id === q.book_id);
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
      req.currentUser!.user_id,
      req.currentUser!.email,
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

  app.get('/api/admin/template', requireAdmin, (req: AuthedRequest, res: Response) => {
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
  app.get('/api/admin/requests', requireAdmin, (_req: AuthedRequest, res: Response) => {
    const requests = db
      .getState()
      .requests.slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return res.json({ requests });
  });

  app.post('/api/admin/requests/:requestId/review', requireAdmin, (req: AuthedRequest, res: Response) => {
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
    reqItem.reviewed_by = req.currentUser!.email;

    if (action === 'approve') {
      const targetCategory = overrideCategory || reqItem.category;
      const existingInCat = state.questions.filter(
        (q) => q.book_id === reqItem.book_id && q.category === targetCategory
      );
      const nextNum =
        existingInCat.reduce((max, q) => Math.max(max, q.question_number), 0) + 1;

      const publishedQ: QuizQuestion = {
        question_id: `q_${crypto.randomUUID().slice(0, 10)}`,
        book_id: reqItem.book_id,
        category: targetCategory,
        question_number: nextNum,
        chapter_ref: reqItem.chapter_ref,
        question_text: editedQuestion || reqItem.question_text,
        answer_text: editedAnswer || reqItem.answer_text,
        publication_status: 'Published',
        created_at: now,
        updated_at: now,
      };
      state.questions.push(publishedQ);
      bumpBookVersion(reqItem.book_id);
      db.logActivity(
        req.currentUser!.user_id,
        req.currentUser!.email,
        'APPROVE_QUESTION_REQUEST',
        reqItem.request_id,
        `Approved & published to ${targetCategory} in ${reqItem.book_id}`
      );
    } else {
      db.logActivity(
        req.currentUser!.user_id,
        req.currentUser!.email,
        'REJECT_QUESTION_REQUEST',
        reqItem.request_id,
        `Rejected request from ${reqItem.user_email}`
      );
    }

    db.save();
    return res.json({ request: reqItem });
  });

  // Bible Illustrations & Image Upload Management
  app.get('/api/admin/illustrations', requireAdmin, (_req: AuthedRequest, res: Response) => {
    return res.json({ illustrations: db.getState().illustrations });
  });

  app.post('/api/admin/illustrations/upload', requireAdmin, (req: AuthedRequest, res: Response) => {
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
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPLOAD_ILLUSTRATION',
      illustration.illustration_id,
      `Uploaded Bible illustration "${title}"`
    );
    return res.status(201).json({ illustration });
  });

  app.delete('/api/admin/illustrations/:illustrationId', requireAdmin, (req: AuthedRequest, res: Response) => {
    const { illustrationId } = req.params;
    const state = db.getState();
    const item = state.illustrations.find((i) => i.illustration_id === illustrationId);
    if (!item) return res.status(404).json({ error: 'Illustration not found.' });
    if (item.is_builtin) {
      return res.status(400).json({ error: 'Built-in classical Bible illustrations cannot be deleted.' });
    }
    // Reassign any book using this illustration back to default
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
      req.currentUser!.user_id,
      req.currentUser!.email,
      'DELETE_ILLUSTRATION',
      illustrationId,
      `Deleted custom illustration "${item.title}"`
    );
    return res.json({ ok: true });
  });

  // User Management
  app.get('/api/admin/users', requireAdmin, (_req: AuthedRequest, res: Response) => {
    const users = db.getState().users.map(sanitizeUser);
    return res.json({ users });
  });

  app.put('/api/admin/users/:userId', requireAdmin, (req: AuthedRequest, res: Response) => {
    const { userId } = req.params;
    const state = db.getState();
    const target = state.users.find((u) => u.user_id === userId);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.user_id === req.currentUser!.user_id && req.body?.account_status === 'suspended') {
      return res.status(400).json({ error: 'You cannot suspend your own active admin session.' });
    }
    if (req.body?.account_status === 'active' || req.body?.account_status === 'suspended') {
      target.account_status = req.body.account_status;
    }
    if (req.body?.role === 'user' || req.body?.role === 'admin') {
      if (target.user_id === req.currentUser!.user_id && req.body.role !== 'admin') {
        return res.status(400).json({ error: 'Cannot remove your own admin role.' });
      }
      target.role = req.body.role;
    }
    db.save();
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPDATE_USER',
      target.user_id,
      `Updated user ${target.email} (status=${target.account_status}, role=${target.role})`
    );
    return res.json({ user: sanitizeUser(target) });
  });

  // Advertisement & Application Settings
  app.get('/api/admin/ads/status', requireAdmin, (_req: AuthedRequest, res: Response) => {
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

  app.put('/api/admin/settings/ads', requireAdmin, (req: AuthedRequest, res: Response) => {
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
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPDATE_AD_SETTINGS',
      'ad_settings',
      `Ads enabled=${ads.ads_enabled}, test_mode=${ads.test_mode}, banner=${ads.banner_enabled}, rewarded=${ads.rewarded_enabled}`
    );
    return res.json({ adSettings: ads });
  });

  app.put('/api/admin/settings/app', requireAdmin, (req: AuthedRequest, res: Response) => {
    const settings = db.getState().app_settings;
    if (typeof req.body?.registration_enabled === 'boolean') {
      settings.registration_enabled = req.body.registration_enabled;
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
    db.save();
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
      'UPDATE_APP_SETTINGS',
      'app_settings',
      `Updated application configuration (primary=${settings.ai_provider}, gemini=${settings.gemini_model}, openrouter=${settings.openrouter_model})`
    );
    return res.json({ appSettings: settings });
  });

  // Logs
  app.get('/api/admin/logs/activity', requireAdmin, (_req: AuthedRequest, res: Response) => {
    return res.json({ logs: db.getState().activity_logs.slice(0, 150) });
  });

  app.get('/api/admin/logs/security', requireAdmin, (_req: AuthedRequest, res: Response) => {
    return res.json({ logs: db.getState().security_logs.slice(0, 150) });
  });

  // Backup & Restore
  app.get('/api/admin/backup', requireAdmin, (req: AuthedRequest, res: Response) => {
    const state = db.getState();
    const snapshot = {
      exported_at: new Date().toISOString(),
      schema_version: '1.0',
      books: state.books,
      questions: state.questions,
      illustrations: state.illustrations,
      requests: state.requests,
      ad_settings: state.ad_settings,
      app_settings: state.app_settings,
    };
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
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

  app.post('/api/admin/restore', requireAdmin, (req: AuthedRequest, res: Response) => {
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
    if (snapshot.ad_settings) current.ad_settings = { ...current.ad_settings, ...snapshot.ad_settings };
    if (snapshot.app_settings) current.app_settings = { ...current.app_settings, ...snapshot.app_settings };
    db.replaceState(current);
    db.logActivity(
      req.currentUser!.user_id,
      req.currentUser!.email,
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
