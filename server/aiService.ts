import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type {
  AiProviderId,
  AiProviderStatusSnapshot,
  BibleBook,
  QuestionCategory,
  QuizQuestion,
} from '../src/types.ts';
import { DEFAULT_OPENROUTER_FREE_MODELS } from './db.ts';
import {
  lookupScripturePassages,
  type ScripturePassageMatch,
} from './bibleVersesDb.ts';
import { BIBLICA_NPIONCB_ATTRIBUTION } from '../src/utils/bibleReferenceParser.ts';

export type { AiProviderId };

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface DatabaseMatchRef {
  question_id: string;
  book_id: string;
  book_nepali: string;
  book_english: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref?: string;
  question_text: string;
  answer_text: string;
}

export interface BibleAssistantInput {
  prompt: string;
  bookId?: string;
  bookName?: string;
  category?: string;
  history: AiChatTurn[];
  freellmapiModel?: string;
  geminiModel?: string;
  openrouterModel?: string;
  openrouterFreeModels?: string[];
  primaryProvider?: AiProviderId;
  backupProvider?: AiProviderId;
  books: BibleBook[];
  publishedQuestions: QuizQuestion[];
  clientKey?: string;
  allowDuplicate?: boolean;
}

export interface BibleAssistantOutput {
  reply: string;
  provider: AiProviderId;
  model: string;
  fallback_used: boolean;
  primary_error?: string;
  latency_ms: number;
  database_matches: DatabaseMatchRef[];
}

export class AiServiceError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly eligibleForFallback: boolean;
  public readonly provider?: AiProviderId;

  constructor(
    message: string,
    statusCode = 502,
    errorCode = 'AI_PROVIDER_ERROR',
    eligibleForFallback = false,
    provider?: AiProviderId
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.eligibleForFallback = eligibleForFallback;
    this.provider = provider;
  }
}

// ==================== ZERO-BUDGET FREE-MODEL ENFORCEMENT ====================
export const FREE_GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
];

const LEGACY_UNAVAILABLE_GEMINI_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
]);

export function normalizeFreeGeminiModel(model?: string): string {
  const m = (model || '').trim();
  if (!m || LEGACY_UNAVAILABLE_GEMINI_MODELS.has(m.toLowerCase())) {
    return 'gemini-3.1-flash-lite';
  }
  return m;
}

const PAID_GEMINI_MODEL_PATTERNS = [
  'carbon',
  'argon',
  'pro',
  'image',
  'omni',
  'lyria',
  'ultra',
  'veo',
];

export function isFreeGeminiModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  if (!m) return false;
  if (FREE_GEMINI_MODELS.includes(m)) return true;
  if (LEGACY_UNAVAILABLE_GEMINI_MODELS.has(m)) return true;
  if (PAID_GEMINI_MODEL_PATTERNS.some((p) => m.includes(p))) return false;
  return false;
}

export function isFreeOpenRouterModel(model: string): boolean {
  const m = model.trim();
  return m === 'openrouter/free' || (m.length > 5 && m.endsWith(':free'));
}

// Live OpenRouter catalog cache (verifies availability & zero pricing)
let openRouterCatalogCache: {
  fetchedAt: number;
  freeIds: Set<string>;
} | null = null;

export async function verifyOpenRouterFreeModels(
  candidateModels: string[]
): Promise<{ verifiedModels: string[]; catalogChecked: boolean }> {
  const strictFree = candidateModels.filter((m) => isFreeOpenRouterModel(m));

  const now = Date.now();
  if (openRouterCatalogCache && now - openRouterCatalogCache.fetchedAt < 30 * 60 * 1000) {
    const matched = strictFree.filter((id) => openRouterCatalogCache!.freeIds.has(id));
    const liveExtras = Array.from(openRouterCatalogCache.freeIds).filter(
      (id) => !matched.includes(id)
    );
    const merged = Array.from(new Set([...matched, ...liveExtras, ...strictFree]));
    return {
      verifiedModels: merged.length > 0 ? merged : strictFree,
      catalogChecked: true,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { verifiedModels: strictFree, catalogChecked: false };
    }
    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        pricing?: { prompt?: string; completion?: string };
      }>;
    };
    const freeIds = new Set<string>();
    for (const item of json.data || []) {
      const id = (item.id || '').trim();
      const promptPrice = Number(item.pricing?.prompt ?? '1');
      const completionPrice = Number(item.pricing?.completion ?? '1');
      if ((id === 'openrouter/free' || id.endsWith(':free')) && promptPrice === 0 && completionPrice === 0) {
        freeIds.add(id);
      }
    }
    openRouterCatalogCache = { fetchedAt: now, freeIds };
    const matched = strictFree.filter((id) => freeIds.has(id));
    const liveExtras = Array.from(freeIds).filter((id) => !matched.includes(id));
    const merged = Array.from(new Set([...matched, ...liveExtras, ...strictFree]));
    return {
      verifiedModels: merged.length > 0 ? merged : strictFree,
      catalogChecked: true,
    };
  } catch {
    return { verifiedModels: strictFree, catalogChecked: false };
  }
}

// ==================== PROVIDER TELEMETRY & USAGE COUNTERS ====================
const providerStats = {
  totalRequests: 0,
  fallbackCount: 0,
  blockedPaidAttempts: 0,
  rateLimitedCount: 0,
  freellmapi: {
    requests: 0,
    successes: 0,
    errors: 0,
    lastError: undefined as string | undefined,
    lastErrorAt: undefined as string | undefined,
  },
  gemini: {
    requests: 0,
    successes: 0,
    errors: 0,
    lastError: undefined as string | undefined,
    lastErrorAt: undefined as string | undefined,
  },
  openrouter: {
    requests: 0,
    successes: 0,
    errors: 0,
    lastError: undefined as string | undefined,
    lastErrorAt: undefined as string | undefined,
  },
  lastSuccess: null as AiProviderStatusSnapshot['lastSuccess'],
  lastError: null as AiProviderStatusSnapshot['lastError'],
};

export function recordAiRateLimitHit() {
  providerStats.rateLimitedCount += 1;
}

function recordProviderError(
  provider: AiProviderId,
  code: string,
  message: string,
  willFallback = false
) {
  const ts = new Date().toISOString();
  providerStats[provider].errors += 1;
  providerStats[provider].lastError = message;
  providerStats[provider].lastErrorAt = ts;
  providerStats.lastError = {
    provider,
    code,
    message,
    timestamp: ts,
  };
  if (willFallback) {
    console.warn(`[AI Failover][${provider}][${code}] ${message}`);
  } else {
    console.error(`[AI Error][${provider}][${code}] ${message}`);
  }
}

function recordProviderSuccess(provider: AiProviderId, model: string, latencyMs: number) {
  const ts = new Date().toISOString();
  providerStats[provider].successes += 1;
  providerStats[provider].lastError = undefined;
  providerStats.lastSuccess = {
    provider,
    model,
    timestamp: ts,
    latencyMs,
  };
}

export function resolveSecondaryProviders(
  primaryProvider: AiProviderId,
  preferredBackup?: AiProviderId
): AiProviderId[] {
  const defaultOrder: AiProviderId[] = ['gemini', 'openrouter', 'freellmapi'];
  const ordered: AiProviderId[] = [];
  if (preferredBackup && preferredBackup !== primaryProvider) {
    ordered.push(preferredBackup);
  }
  for (const p of defaultOrder) {
    if (p !== primaryProvider && !ordered.includes(p)) {
      ordered.push(p);
    }
  }
  return ordered;
}

export function getFreeLlmApiConfig(): {
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  configured: boolean;
} {
  const apiKey = (process.env.FREELLMAPI_API_KEY || '').trim();
  const baseUrl = (process.env.FREELLMAPI_BASE_URL || 'http://localhost:3001/v1')
    .trim()
    .replace(/\/+$/, '');
  const defaultModel = (process.env.FREELLMAPI_MODEL || 'auto').trim() || 'auto';
  const configured = Boolean(apiKey && apiKey !== 'MY_FREELLMAPI_API_KEY');
  return { apiKey, baseUrl, defaultModel, configured };
}

export function getAiProviderStatusSnapshot(
  configuredGeminiModel?: string,
  configuredOpenRouterModel?: string,
  configuredFreeList?: string[],
  configuredPrimaryProvider?: AiProviderId,
  configuredFreeLlmModel?: string
): AiProviderStatusSnapshot {
  const freeLlmCfg = getFreeLlmApiConfig();
  const geminiPrimary = (process.env.GEMINI_API_KEY || '').trim();
  const geminiBackup = (process.env.GEMINI_BACKUP_API_KEY || '').trim();
  const geminiConfigured = Boolean(
    (geminiPrimary &&
      geminiPrimary !== 'MY_GEMINI_API_KEY' &&
      !geminiPrimary.startsWith('freellmapi-')) ||
      (geminiBackup &&
        geminiBackup !== 'MY_GEMINI_API_KEY' &&
        !geminiBackup.startsWith('freellmapi-'))
  );
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const openrouterConfigured = Boolean(
    openrouterKey && openrouterKey !== 'MY_OPENROUTER_API_KEY'
  );

  const envPrimary = (process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase();
  const rawPrimary =
    (configuredPrimaryProvider && configuredPrimaryProvider !== 'freellmapi' ? configuredPrimaryProvider : '') ||
    (envPrimary && envPrimary !== 'freellmapi' ? envPrimary : '') ||
    'gemini';
  const primaryProvider: AiProviderId =
    rawPrimary === 'gemini' || rawPrimary === 'openrouter' || rawPrimary === 'freellmapi'
      ? rawPrimary
      : 'gemini';

  const secondaryProviders = resolveSecondaryProviders(primaryProvider);
  const backupProvider = secondaryProviders[0];

  const activeFreeLlmModel =
    (configuredFreeLlmModel || '').trim() || freeLlmCfg.defaultModel || 'auto';
  const activeGeminiModel = normalizeFreeGeminiModel(
    (process.env.GEMINI_MODEL || '').trim() || configuredGeminiModel || 'gemini-3.1-flash-lite'
  );
  const envOrModel = (process.env.OPENROUTER_MODEL || '').trim();
  const activeOpenRouterModel =
    (isFreeOpenRouterModel(envOrModel) ? envOrModel : '') ||
    (configuredOpenRouterModel && isFreeOpenRouterModel(configuredOpenRouterModel)
      ? configuredOpenRouterModel
      : DEFAULT_OPENROUTER_FREE_MODELS[0]);

  const freeModels = Array.from(
    new Set(
      [activeOpenRouterModel, ...(configuredFreeList || DEFAULT_OPENROUTER_FREE_MODELS)].filter(
        isFreeOpenRouterModel
      )
    )
  );

  const freellmapiStatus = !freeLlmCfg.configured
    ? 'unconfigured'
    : providerStats.freellmapi.lastError
    ? providerStats.freellmapi.successes > 0
      ? 'degraded'
      : 'error'
    : 'ready';

  const geminiStatus = !geminiConfigured
    ? 'unconfigured'
    : providerStats.gemini.lastError
    ? providerStats.gemini.successes > 0
      ? 'degraded'
      : 'error'
    : 'ready';

  const openrouterStatus = !openrouterConfigured
    ? 'unconfigured'
    : providerStats.openrouter.lastError
    ? providerStats.openrouter.successes > 0
      ? 'degraded'
      : 'error'
    : 'ready';

  return {
    zeroBudgetEnforced: true,
    allowPaidModels: false,
    primaryProvider,
    backupProvider,
    secondaryProviders,
    providers: {
      freellmapi: {
        configured: freeLlmCfg.configured,
        status: freellmapiStatus,
        activeModel: activeFreeLlmModel,
        baseUrl: freeLlmCfg.baseUrl,
        requests: providerStats.freellmapi.requests,
        successes: providerStats.freellmapi.successes,
        errors: providerStats.freellmapi.errors,
        lastError: providerStats.freellmapi.lastError,
        lastErrorAt: providerStats.freellmapi.lastErrorAt,
      },
      gemini: {
        configured: geminiConfigured,
        status: geminiStatus,
        activeModel: activeGeminiModel,
        allowedFreeModels: [...FREE_GEMINI_MODELS],
        requests: providerStats.gemini.requests,
        successes: providerStats.gemini.successes,
        errors: providerStats.gemini.errors,
        lastError: providerStats.gemini.lastError,
        lastErrorAt: providerStats.gemini.lastErrorAt,
      },
      openrouter: {
        configured: openrouterConfigured,
        status: openrouterStatus,
        activeModel: activeOpenRouterModel,
        freeModels,
        requests: providerStats.openrouter.requests,
        successes: providerStats.openrouter.successes,
        errors: providerStats.openrouter.errors,
        lastError: providerStats.openrouter.lastError,
        lastErrorAt: providerStats.openrouter.lastErrorAt,
      },
    },
    counters: {
      totalRequests: providerStats.totalRequests,
      fallbackCount: providerStats.fallbackCount,
      blockedPaidAttempts: providerStats.blockedPaidAttempts,
      rateLimitedCount: providerStats.rateLimitedCount,
    },
    lastSuccess: providerStats.lastSuccess,
    lastError: providerStats.lastError,
  };
}

// ==================== DUPLICATE REQUEST PREVENTION ====================
const inFlightRequests = new Set<string>();
const recentPromptCache = new Map<string, number>();

function acquireDuplicateGuard(dedupeKey: string): () => void {
  const now = Date.now();
  // Prune old entries
  for (const [k, ts] of recentPromptCache.entries()) {
    if (now - ts > 4000) recentPromptCache.delete(k);
  }
  if (inFlightRequests.has(dedupeKey)) {
    throw new AiServiceError(
      'Your previous Bible question is still being processed. Please wait a moment.',
      409,
      'DUPLICATE_IN_FLIGHT',
      false
    );
  }
  const prevTs = recentPromptCache.get(dedupeKey);
  if (prevTs && now - prevTs < 2500) {
    throw new AiServiceError(
      'Duplicate question detected within 2 seconds. Please wait a moment before resending.',
      409,
      'DUPLICATE_COOLDOWN',
      false
    );
  }
  inFlightRequests.add(dedupeKey);
  recentPromptCache.set(dedupeKey, now);
  return () => {
    inFlightRequests.delete(dedupeKey);
  };
}

// ==================== APPROVED DATABASE RETRIEVAL ====================
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'what', 'when', 'where', 'who', 'why', 'how', 'with', 'this',
  'that', 'from', 'they', 'have', 'which', 'explain', 'write', 'about', 'simple',
  'nepali', 'english', 'bible', 'verse', 'chapter', 'book', 'question', 'answer',
  'के', 'को', 'मा', 'र', 'ले', 'छ', 'हो', 'हुन्', 'यो', 'ती', 'कुन', 'कसरी', 'किन', 'रहेको',
]);

function normalizeDigits(str: string): string {
  const devanagari = '०१२३४५६७८९';
  return str.replace(/[०-९]/g, (d) => String(devanagari.indexOf(d)));
}

export function findApprovedDatabaseMatches(
  prompt: string,
  books: BibleBook[],
  publishedQuestions: QuizQuestion[],
  bookId?: string,
  category?: string
): DatabaseMatchRef[] {
  const bookMap = new Map(books.map((b) => [b.book_id, b]));
  const lowerPrompt = normalizeDigits(prompt.toLowerCase());

  const tokens = Array.from(
    new Set(
      lowerPrompt
        .split(/[\s,?.!।;:'"()\-_/]+/)
        .map((t) => t.trim())
        .filter((t) => !STOP_WORDS.has(t) && (t.length >= 3 || /[\u0900-\u097F]{2,}/.test(t)))
    )
  );

  let inferredBookId = bookId || '';
  if (!inferredBookId) {
    const mentioned = books.find(
      (b) =>
        lowerPrompt.includes(b.nepali_name.toLowerCase()) ||
        lowerPrompt.includes(b.english_name.toLowerCase())
    );
    if (mentioned) inferredBookId = mentioned.book_id;
  }

  const scored = publishedQuestions.map((q) => {
    const book = bookMap.get(q.book_id);
    let score = 0;
    if (inferredBookId && q.book_id === inferredBookId) score += 5;
    if (
      category &&
      (category === 'VIQ' || category === 'DQ' || category === 'HBQ') &&
      q.category === category
    ) {
      score += 2;
    }

    const haystack = normalizeDigits(
      `${q.question_text} ${q.answer_text} ${q.chapter_ref || ''} ${book?.nepali_name || ''} ${book?.english_name || ''}`.toLowerCase()
    );
    const haystackWords = new Set(haystack.split(/[\s,?.!।;:'"()\-_/]+/).filter(Boolean));
    for (const token of tokens) {
      if (haystackWords.has(token) || (token.length >= 4 && haystack.includes(token))) {
        score += 3;
      }
    }
    return { q, book, score };
  });

  const relevant = scored
    .filter((item) => item.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  return relevant.map(({ q, book }) => ({
    question_id: q.question_id,
    book_id: q.book_id,
    book_nepali: book?.nepali_name || q.book_id,
    book_english: book?.english_name || q.book_id,
    category: q.category,
    question_number: q.question_number,
    chapter_ref: q.chapter_ref,
    question_text: q.question_text,
    answer_text: q.answer_text,
  }));
}

export const JONU_GREETING_RESPONSE =
  'जय मसी! मेरो नाम जोनु हो। म तपाईँको नेपाली बाइबल क्विज एपको सहायक हुँ। तपाईँलाई केही मद्दत चाहिन्छ? म तपाईँको लागि हाजिर छु। म केवल पवित्र बाइबलसँग सम्बन्धित प्रश्नहरूको उत्तर दिन्छु।';

const GREETING_PATTERNS = [
  /^(?:hello|hi|hii+|hey|helo|greetings|namaste|namaskar|subha\s+prabhat|good\s+morning|good\s+afternoon|good\s+evening|good\s+night|jay\s*masih?|jai\s*masih?|jymashi|jymasih)(?:\s+(?:jonu|ai|assistant|sathi|ma'am|sister|didi))?$/i,
  /^(?:जय\s*मसीह?|जयमसीह?|जय\s*मसिह?|नमस्ते|नमस्कार|शुभ\s*प्रभात|शुभ\s*सन्ध्या|शुभ\s*रात्री|हेलो|हाई|हाय)(?:\s+(?:जोनु|एआई|सहायक|दिदी))?$/,
];

export function isGreetingPrompt(prompt: string): boolean {
  const cleaned = prompt
    .trim()
    .replace(/[!।.,?🙏🙌✝️✨😊🙂👋]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 60) return false;
  return GREETING_PATTERNS.some((re) => re.test(cleaned));
}

// ==================== BIBLE-SPECIALIZED SYSTEM INSTRUCTION ====================
function buildBibleSystemInstruction(
  matches: DatabaseMatchRef[],
  scripturePassages: ScripturePassageMatch[],
  bookContext?: string,
  categoryContext?: string
): string {
  const dbContextBlock =
    matches.length > 0
      ? `\n\n[SILENT INTERNAL QUIZ DATABASE REFERENCE — READ CAREFULLY, DO NOT COPY VERBATIM IF A SHORTER DIRECT ANSWER IS CLEARER]:\n${matches
          .map(
            (m, i) =>
              `[${i + 1}] ${m.book_nepali} (${m.book_english}) | ${m.category} #${m.question_number}${m.chapter_ref ? ` | ${m.chapter_ref}` : ''}\nQ: ${m.question_text}\nA: ${m.answer_text}`
          )
          .join('\n\n')}`
      : '';

  const scriptureBlock =
    scripturePassages.length > 0
      ? `\n\n[SILENT INTERNAL 66-BOOK NEPALI BIBLE PASSAGES — INSPECT CAREFULLY TO FIND THE EXACT ANSWER (${BIBLICA_NPIONCB_ATTRIBUTION})]:\n${scripturePassages
          .map(
            (v, i) =>
              `[V${i + 1}] ${v.reference_ne} (${v.reference_en}): "${v.text}"`
          )
          .join('\n')}`
      : '\n\nNo direct verse excerpt matched in the quick index. Use verified Protestant 66-book Bible knowledge carefully and admit uncertainty if an exact detail cannot be verified.';

  return `You are Jonu (जोनु), a smart, warm, helpful Christian Bible Study Assistant for the Nepali Bible Quiz App (all 66 Protestant books, backed by all 31,094 Nepali Bible verses).

HOW YOU MUST THINK AND ANSWER (FOLLOW STRICTLY):
1. GREETING ONLY WHEN GREETED: Use the intro "${JONU_GREETING_RESPONSE}" ONLY if the user sends just a greeting (e.g. "Hi", "Hello", "जय मसी"). If the user asks ANY question, NEVER start with that greeting — answer their question immediately.
2. READ SILENTLY, THINK, THEN GIVE THE EXACT SHORT ANSWER:
   - Carefully read and analyze all the candidate Bible passages and database records provided below in your mind first.
   - DO NOT dump, paste, or list 3–4 raw Bible verses/paragraphs in your reply!
   - Directly and accurately answer the EXACT question asked (pay close attention to "किन / why", "को / who", "कति / how many", "कहाँ / where", "के / what" — never omit the core reason, number, or name!).
   - Write in the SHORTEST, SIMPLEST, clearest way possible — normally **1 to 2 short, easy-to-understand sentences** in the user's language (Nepali or English).
   - End cleanly with just the primary Bible reference in parentheses, e.g. "(सन्दर्भ: यूहन्ना ३:१६)" or "(Ref: Romans 8:28)".
3. WHEN TO QUOTE VERSE TEXT: Quote exact Nepali verse wording from the passages below ONLY when the user explicitly asks to read/show a specific verse or chapter (e.g. "यूहन्ना ३:१६ पद देखाउ", "Read Psalm 23"). Even then, show only the requested verse(s), never unrelated passages.
4. ZERO HEADINGS CLUTTER: Do NOT add robotic labels like "**प्रत्यक्ष बाइबल सन्दर्भ / Scripture Reference:**" or "**सरल व्याख्या / Study Explanation:**" on normal Q&As. Just state the exact answer naturally and concisely.
5. ACCURACY & HONESTY: Ground every fact in the 66 Protestant books and retrieved verses below. Never invent Bible references or facts. If uncertain, honestly say so.
6. BIBLE-ONLY SCOPE: Politely decline non-Bible topics ("माफ गर्नुहोस्, म केवल पवित्र बाइबल र नेपाली बाइबल क्विजसँग सम्बन्धित प्रश्नहरूको मात्र उत्तर दिन्छु।").
7. EXAM QUIZ GENERATION: Only if explicitly asked to generate quiz questions, separate VIQ, DQ, and HBQ cleanly.
${bookContext ? `\nActive Book Context: ${bookContext}` : ''}
${categoryContext ? `\nActive Category Context: ${categoryContext}` : ''}${dbContextBlock}${scriptureBlock}`;
}

function buildStructuredGeminiContents(
  history: AiChatTurn[],
  currentPrompt: string
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const turn of history.slice(-8)) {
    const text = turn.content.trim().slice(0, 2000);
    if (!text) continue;
    const geminiRole: 'user' | 'model' = turn.role === 'assistant' ? 'model' : 'user';
    if (normalized.length === 0 && geminiRole !== 'user') continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === geminiRole) {
      prev.parts[0].text += `\n\n${text}`;
    } else {
      normalized.push({ role: geminiRole, parts: [{ text }] });
    }
  }

  const last = normalized[normalized.length - 1];
  if (last && last.role === 'user') {
    if (last.parts[0].text === currentPrompt) {
      return normalized;
    }
    last.parts[0].text += `\n\n${currentPrompt}`;
  } else {
    normalized.push({ role: 'user', parts: [{ text: currentPrompt }] });
  }
  return normalized;
}

function providerDisplayName(provider: AiProviderId): string {
  if (provider === 'freellmapi') return 'FreeLLMAPI';
  if (provider === 'gemini') return 'Google Gemini';
  return 'OpenRouter';
}

function withTimeout<T>(promise: Promise<T>, ms: number, provider: AiProviderId): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new AiServiceError(
          `${providerDisplayName(provider)} request timed out after ${Math.round(ms / 1000)}s.`,
          504,
          'PROVIDER_TIMEOUT',
          true,
          provider
        )
      );
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function classifyGeminiError(err: unknown, activeModel: string): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  // Safety blocks: NEVER fallback
  if (
    lower.includes('safety') ||
    lower.includes('recitation') ||
    lower.includes('prohibited') ||
    lower.includes('blocked')
  ) {
    return new AiServiceError(
      'This request could not be answered due to safety guidelines. Please rephrase your Bible study question.',
      400,
      'SAFETY_RESTRICTED',
      false,
      'gemini'
    );
  }

  // Auth / API key failures -> allow fallback to next secondary provider
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized') ||
    lower.includes('401') ||
    lower.includes('403') ||
    (lower.includes('400') && lower.includes('key'))
  ) {
    return new AiServiceError(
      'Invalid or unauthorized Gemini API key. Check GEMINI_API_KEY in Settings > Secrets.',
      401,
      'GEMINI_AUTH_ERROR',
      true,
      'gemini'
    );
  }

  // Invalid request syntax: NEVER fallback
  if (lower.includes('400') || lower.includes('invalid_argument')) {
    return new AiServiceError(
      'Invalid request sent to Gemini AI. Please simplify your question.',
      400,
      'INVALID_REQUEST',
      false,
      'gemini'
    );
  }

  // Eligible temporary / model failures -> cascade models or fallback to next provider
  if (lower.includes('not_found') || lower.includes('404')) {
    return new AiServiceError(
      `Gemini model "${activeModel}" is unavailable on this endpoint.`,
      503,
      'GEMINI_MODEL_UNAVAILABLE',
      true,
      'gemini'
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new AiServiceError(
      'Google Gemini free-tier quota limit reached temporarily.',
      429,
      'GEMINI_QUOTA_EXHAUSTED',
      true,
      'gemini'
    );
  }
  if (
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('timeout')
  ) {
    return new AiServiceError(
      'Google Gemini service is temporarily unavailable.',
      503,
      'GEMINI_TEMPORARY_FAILURE',
      true,
      'gemini'
    );
  }

  return new AiServiceError(
    `Google Gemini temporary error: ${msg}`,
    502,
    'GEMINI_UNKNOWN_FAILURE',
    true,
    'gemini'
  );
}

// ==================== OPENAI-COMPATIBLE MESSAGE BUILDER ====================
function buildOpenAiMessages(
  systemInstruction: string,
  history: AiChatTurn[],
  prompt: string,
  foldSystemIntoUser = false
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const cleanedHistory = history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
    .slice(-6)
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content.trim().slice(0, 1800),
    }));

  if (foldSystemIntoUser) {
    const msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      ...cleanedHistory,
    ];
    const lastMsg = msgs[msgs.length - 1];
    const combinedPrompt = `${systemInstruction}\n\nUser Question: ${prompt}`;
    if (lastMsg && lastMsg.role === 'user') {
      lastMsg.content = `${systemInstruction}\n\nUser Question: ${lastMsg.content}`;
    } else {
      msgs.push({ role: 'user', content: combinedPrompt });
    }
    return msgs;
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemInstruction },
    ...cleanedHistory,
  ];
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== prompt) {
    messages.push({ role: 'user', content: prompt });
  }
  return messages;
}

// ==================== FREELLMAPI PRIMARY PROVIDER ====================
let freeLlmApiUnreachableCache: {
  endpoint: string;
  until: number;
  message: string;
} | null = null;

async function callFreeLlmApiProvider(
  modelRequested: string,
  systemInstruction: string,
  history: AiChatTurn[],
  prompt: string,
  onChunk?: (chunkText: string) => void
): Promise<{ reply: string; model: string }> {
  const { apiKey, baseUrl, defaultModel, configured } = getFreeLlmApiConfig();
  if (!configured) {
    throw new AiServiceError(
      'FreeLLMAPI key is not configured on the server.',
      503,
      'FREELLMAPI_NOT_CONFIGURED',
      true,
      'freellmapi'
    );
  }

  const targetModel = modelRequested.trim() || defaultModel || 'auto';
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const isLocalHost =
    endpoint.includes('://localhost') || endpoint.includes('://127.0.0.1');

  if (
    isLocalHost &&
    freeLlmApiUnreachableCache &&
    freeLlmApiUnreachableCache.endpoint === endpoint &&
    Date.now() < freeLlmApiUnreachableCache.until
  ) {
    throw new AiServiceError(
      freeLlmApiUnreachableCache.message,
      503,
      'FREELLMAPI_UNREACHABLE',
      true,
      'freellmapi'
    );
  }

  const timeoutMs = isLocalHost ? 3500 : 20000;

  const messages = buildOpenAiMessages(systemInstruction, history, prompt, false);
  providerStats.freellmapi.requests += 1;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: targetModel,
        messages,
        max_tokens: 1200,
        stream: Boolean(onChunk),
      }),
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) {
        throw new AiServiceError(
          'FreeLLMAPI key was rejected by the gateway. Check FREELLMAPI_API_KEY.',
          401,
          'FREELLMAPI_AUTH_ERROR',
          true,
          'freellmapi'
        );
      }
      if (res.status === 429) {
        throw new AiServiceError(
          'FreeLLMAPI free-tier rate limit reached temporarily.',
          429,
          'FREELLMAPI_RATE_LIMIT',
          true,
          'freellmapi'
        );
      }
      throw new AiServiceError(
        `FreeLLMAPI returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}.`,
        res.status >= 500 ? 503 : 502,
        'FREELLMAPI_HTTP_ERROR',
        true,
        'freellmapi'
      );
    }

    const routedHeader = res.headers.get('x-routed-via') || '';

    if (onChunk && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      let resolvedModel = routedHeader || targetModel;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              model?: string;
              choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
            };
            if (parsed.model && !routedHeader) {
              resolvedModel = parsed.model;
            }
            const piece =
              parsed.choices?.[0]?.delta?.content ||
              parsed.choices?.[0]?.message?.content ||
              '';
            if (piece) {
              fullText += piece;
              onChunk(piece);
            }
          } catch {
            // ignore partial JSON frames
          }
        }
      }

      const finalReply = fullText.trim();
      if (!finalReply) {
        throw new AiServiceError(
          'FreeLLMAPI returned an empty stream.',
          502,
          'FREELLMAPI_EMPTY_RESPONSE',
          true,
          'freellmapi'
        );
      }
      return { reply: finalReply, model: resolvedModel };
    }

    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = (json.choices?.[0]?.message?.content || '').trim();
    if (!reply) {
      throw new AiServiceError(
        'FreeLLMAPI returned an empty response.',
        502,
        'FREELLMAPI_EMPTY_RESPONSE',
        true,
        'freellmapi'
      );
    }
    return { reply, model: routedHeader || json.model || targetModel };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof AiServiceError) throw err;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const rawMsg = err instanceof Error ? err.message : String(err);
    const unreachableMessage = isAbort
      ? `FreeLLMAPI request timed out (${endpoint}).`
      : `FreeLLMAPI endpoint unreachable (${endpoint}): ${rawMsg}`;
    if (isLocalHost) {
      freeLlmApiUnreachableCache = {
        endpoint,
        until: Date.now() + 3 * 60 * 1000,
        message: unreachableMessage,
      };
    }
    throw new AiServiceError(
      unreachableMessage,
      isAbort ? 504 : 503,
      isAbort ? 'PROVIDER_TIMEOUT' : 'FREELLMAPI_UNREACHABLE',
      true,
      'freellmapi'
    );
  }
}

const unavailableGeminiModels = new Map<string, number>();

// ==================== GEMINI PROVIDER CALL ====================
async function callGeminiProvider(
  modelRequested: string,
  systemInstruction: string,
  history: AiChatTurn[],
  prompt: string,
  onChunk?: (chunkText: string) => void
): Promise<{ reply: string; model: string }> {
  const primaryKey = (process.env.GEMINI_API_KEY || '').trim();
  const backupKey = (process.env.GEMINI_BACKUP_API_KEY || '').trim();

  const apiKeys: string[] = [];
  if (primaryKey && primaryKey !== 'MY_GEMINI_API_KEY' && !primaryKey.startsWith('freellmapi-')) {
    apiKeys.push(primaryKey);
  }
  if (
    backupKey &&
    backupKey !== 'MY_GEMINI_API_KEY' &&
    !backupKey.startsWith('freellmapi-') &&
    !apiKeys.includes(backupKey)
  ) {
    apiKeys.push(backupKey);
  }

  if (apiKeys.length === 0) {
    throw new AiServiceError(
      'Gemini API key is not configured on the server.',
      503,
      'GEMINI_NOT_CONFIGURED',
      true,
      'gemini'
    );
  }

  const rawRequested = modelRequested.trim() || 'gemini-3.1-flash-lite';
  if (!isFreeGeminiModel(rawRequested)) {
    providerStats.blockedPaidAttempts += 1;
    throw new AiServiceError(
      `Paid or restricted Gemini model "${rawRequested}" is blocked by zero-budget policy (AI_ALLOW_PAID_MODELS=false).`,
      403,
      'PAID_MODEL_BLOCKED',
      false,
      'gemini'
    );
  }

  const normalizedModel = normalizeFreeGeminiModel(rawRequested);
  const now = Date.now();
  const candidateModels = Array.from(
    new Set([normalizedModel, ...FREE_GEMINI_MODELS])
  ).filter((m) => {
    if (!isFreeGeminiModel(m) || LEGACY_UNAVAILABLE_GEMINI_MODELS.has(m.toLowerCase())) {
      return false;
    }
    const blockedUntil = unavailableGeminiModels.get(m);
    return !blockedUntil || now >= blockedUntil;
  });

  const activeCandidates =
    candidateModels.length > 0 ? candidateModels : [...FREE_GEMINI_MODELS];

  const contents = buildStructuredGeminiContents(history, prompt);

  const attemptWithKey = async (currentApiKey: string, targetModel: string): Promise<string> => {
    const ai = new GoogleGenAI({
      apiKey: currentApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const config: Record<string, unknown> = {
      systemInstruction,
      maxOutputTokens: 2048,
    };
    if (targetModel.startsWith('gemini-4-')) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    if (onChunk) {
      const stream = await withTimeout(
        ai.models.generateContentStream({
          model: targetModel,
          contents,
          config: config as any,
        }),
        12000,
        'gemini'
      );
      let fullText = '';
      for await (const chunk of stream) {
        const piece = chunk.text || '';
        if (piece) {
          fullText += piece;
          onChunk(piece);
        }
      }
      return fullText.trim();
    }

    const response = await withTimeout(
      ai.models.generateContent({
        model: targetModel,
        contents,
        config: config as any,
      }),
      12000,
      'gemini'
    );
    return (response.text || '').trim();
  };

  providerStats.gemini.requests += 1;
  let lastError: AiServiceError | null = null;

  for (const currentApiKey of apiKeys) {
    for (const targetModel of activeCandidates) {
      try {
        const reply = await attemptWithKey(currentApiKey, targetModel);
        if (!reply) {
          throw new AiServiceError(
            'Gemini returned an empty response.',
            502,
            'GEMINI_EMPTY_RESPONSE',
            true,
            'gemini'
          );
        }
        return { reply, model: targetModel };
      } catch (err) {
        const classified = classifyGeminiError(err, targetModel);
        lastError = classified;
        if (classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE') {
          unavailableGeminiModels.set(targetModel, Date.now() + 10 * 60 * 1000);
        }
        // Stop immediately on safety or explicit bad syntax; cascade on model/quota/timeout
        if (!classified.eligibleForFallback) {
          throw classified;
        }
        // Auth failure won't be fixed by switching models on the same key -> break inner loop to next key
        if (classified.errorCode === 'GEMINI_AUTH_ERROR') {
          break;
        }
      }
    }
  }

  throw lastError || new AiServiceError('All Gemini free models failed.', 503, 'GEMINI_UNAVAILABLE', true, 'gemini');
}

// ==================== OPENROUTER :FREE SECONDARY PROVIDER ====================
async function callOpenRouterProvider(
  modelRequested: string,
  freeCandidates: string[],
  systemInstruction: string,
  history: AiChatTurn[],
  prompt: string,
  onChunk?: (chunkText: string) => void
): Promise<{ reply: string; model: string }> {
  const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_OPENROUTER_API_KEY') {
    throw new AiServiceError(
      'OpenRouter secondary API key is not configured on the server.',
      503,
      'OPENROUTER_NOT_CONFIGURED',
      true,
      'openrouter'
    );
  }

  const candidate = modelRequested.trim() || DEFAULT_OPENROUTER_FREE_MODELS[0];
  if (!isFreeOpenRouterModel(candidate)) {
    providerStats.blockedPaidAttempts += 1;
    throw new AiServiceError(
      `Paid OpenRouter model "${candidate}" is strictly blocked. Only free models are permitted.`,
      403,
      'PAID_MODEL_BLOCKED',
      false,
      'openrouter'
    );
  }

  const uniqueCandidates = Array.from(
    new Set([candidate, ...freeCandidates.filter(isFreeOpenRouterModel), ...DEFAULT_OPENROUTER_FREE_MODELS])
  );
  const { verifiedModels } = await verifyOpenRouterFreeModels(uniqueCandidates);
  const modelsToTry = (verifiedModels.length > 0 ? verifiedModels : uniqueCandidates).slice(0, 4);

  providerStats.openrouter.requests += 1;
  let lastOrError: AiServiceError | null = null;

  const invokeModel = async (
    targetModel: string,
    foldSystemIntoUser: boolean
  ): Promise<{ reply: string; model: string }> => {
    const messages = buildOpenAiMessages(
      systemInstruction,
      history,
      prompt,
      foldSystemIntoUser
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'Nepali Bible Quiz App',
        },
        body: JSON.stringify({
          model: targetModel,
          messages,
          max_tokens: 1024,
          stream: Boolean(onChunk),
        }),
      });
      clearTimeout(timer);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 403) {
          throw new AiServiceError(
            'Invalid or unauthorized OpenRouter API key. Check OPENROUTER_API_KEY in Settings > Secrets.',
            401,
            'OPENROUTER_AUTH_ERROR',
            true,
            'openrouter'
          );
        }
        if (res.status === 400) {
          const lowerErr = errText.toLowerCase();
          if (
            !foldSystemIntoUser &&
            (lowerErr.includes('developer instruction') || lowerErr.includes('system'))
          ) {
            return invokeModel(targetModel, true);
          }
          throw new AiServiceError(
            `OpenRouter rejected request: ${errText.slice(0, 160)}`,
            400,
            'OPENROUTER_INVALID_REQUEST',
            true,
            'openrouter'
          );
        }
        if (res.status === 429) {
          throw new AiServiceError(
            'OpenRouter free-tier rate limit reached temporarily.',
            429,
            'OPENROUTER_RATE_LIMIT',
            true,
            'openrouter'
          );
        }
        throw new AiServiceError(
          `OpenRouter returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}.`,
          res.status >= 500 ? 503 : 502,
          'OPENROUTER_HTTP_ERROR',
          true,
          'openrouter'
        );
      }

      if (onChunk && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let resolvedModel = targetModel;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload) as {
                model?: string;
                choices?: Array<{ delta?: { content?: string } }>;
              };
              if (parsed.model) resolvedModel = parsed.model;
              const piece = parsed.choices?.[0]?.delta?.content || '';
              if (piece) {
                fullText += piece;
                onChunk(piece);
              }
            } catch {
              // ignore partial JSON frames
            }
          }
        }
        const finalReply = fullText.trim();
        if (!finalReply) {
          throw new AiServiceError(
            'OpenRouter returned an empty stream.',
            502,
            'OPENROUTER_EMPTY_RESPONSE',
            true,
            'openrouter'
          );
        }
        return { reply: finalReply, model: resolvedModel };
      }

      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      const reply = (json.choices?.[0]?.message?.content || '').trim();
      if (!reply) {
        throw new AiServiceError(
          'OpenRouter returned an empty response.',
          502,
          'OPENROUTER_EMPTY_RESPONSE',
          true,
          'openrouter'
        );
      }
      return { reply, model: json.model || targetModel };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  };

  for (const targetModel of modelsToTry) {
    if (!isFreeOpenRouterModel(targetModel)) continue;
    try {
      return await invokeModel(targetModel, false);
    } catch (err) {
      if (err instanceof AiServiceError) {
        if (err.errorCode === 'OPENROUTER_AUTH_ERROR' || !err.eligibleForFallback) {
          throw err;
        }
        lastOrError = err;
        continue;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastOrError = new AiServiceError(
        isAbort
          ? 'OpenRouter request timed out.'
          : `OpenRouter network error: ${err instanceof Error ? err.message : String(err)}`,
        isAbort ? 504 : 503,
        isAbort ? 'PROVIDER_TIMEOUT' : 'OPENROUTER_NETWORK_ERROR',
        true,
        'openrouter'
      );
    }
  }

  throw (
    lastOrError ||
    new AiServiceError(
      'OpenRouter free-tier models are temporarily unavailable.',
      503,
      'OPENROUTER_UNAVAILABLE',
      true,
      'openrouter'
    )
  );
}

// ==================== UNIFIED MULTI-PROVIDER ORCHESTRATOR ====================
export interface StreamHooks {
  onMeta?: (meta: { database_matches: DatabaseMatchRef[] }) => void;
  onChunk?: (text: string) => void;
}

export async function runDualBibleAssistant(
  input: BibleAssistantInput,
  hooks?: StreamHooks
): Promise<BibleAssistantOutput> {
  const dedupeKey = `${input.clientKey || 'anon'}:${input.prompt.trim().toLowerCase()}`;
  const releaseGuard = input.allowDuplicate ? () => {} : acquireDuplicateGuard(dedupeKey);

  try {
    providerStats.totalRequests += 1;

    // Guaranteed exact Nepali introduction for greetings
    if (isGreetingPrompt(input.prompt)) {
      hooks?.onMeta?.({ database_matches: [] });
      hooks?.onChunk?.(JONU_GREETING_RESPONSE);
      return {
        reply: JONU_GREETING_RESPONSE,
        provider: input.primaryProvider || (getFreeLlmApiConfig().configured ? 'freellmapi' : 'gemini'),
        model: 'jonu-greeting',
        fallback_used: false,
        latency_ms: 1,
        database_matches: [],
      };
    }

    const envPrimary = (process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase();
    const rawPrimary =
      (input.primaryProvider && input.primaryProvider !== 'freellmapi' ? input.primaryProvider : '') ||
      (envPrimary && envPrimary !== 'freellmapi' ? envPrimary : '') ||
      'gemini';
    const primaryProvider: AiProviderId =
      rawPrimary === 'gemini' || rawPrimary === 'openrouter' || rawPrimary === 'freellmapi'
        ? rawPrimary
        : 'gemini';

    const secondaryChain = resolveSecondaryProviders(primaryProvider, input.backupProvider);
    const providerChain: AiProviderId[] = [primaryProvider, ...secondaryChain];

    // Enforce zero-budget paid-model block on BOTH explicit input models AND configured env models
    if (input.geminiModel && !isFreeGeminiModel(input.geminiModel)) {
      providerStats.blockedPaidAttempts += 1;
      throw new AiServiceError(
        `Paid Gemini model "${input.geminiModel}" is blocked by zero-budget policy (AI_ALLOW_PAID_MODELS=false).`,
        403,
        'PAID_MODEL_BLOCKED',
        false,
        'gemini'
      );
    }
    if (input.openrouterModel && !isFreeOpenRouterModel(input.openrouterModel)) {
      providerStats.blockedPaidAttempts += 1;
      throw new AiServiceError(
        `Paid OpenRouter model "${input.openrouterModel}" is blocked. Only free models are allowed.`,
        403,
        'PAID_MODEL_BLOCKED',
        false,
        'openrouter'
      );
    }

    const freellmapiModel =
      input.freellmapiModel?.trim() || (process.env.FREELLMAPI_MODEL || '').trim() || 'auto';
    const rawGeminiModel =
      input.geminiModel?.trim() || (process.env.GEMINI_MODEL || '').trim() || 'gemini-3.1-flash-lite';
    const geminiModel = normalizeFreeGeminiModel(rawGeminiModel);
    const openrouterModel =
      input.openrouterModel?.trim() ||
      (process.env.OPENROUTER_MODEL || '').trim() ||
      DEFAULT_OPENROUTER_FREE_MODELS[0];
    const openrouterFreeModels = input.openrouterFreeModels || DEFAULT_OPENROUTER_FREE_MODELS;

    if (!isFreeGeminiModel(geminiModel)) {
      providerStats.blockedPaidAttempts += 1;
      throw new AiServiceError(
        `Paid Gemini model "${geminiModel}" is blocked by zero-budget policy (AI_ALLOW_PAID_MODELS=false).`,
        403,
        'PAID_MODEL_BLOCKED',
        false,
        'gemini'
      );
    }
    if (!isFreeOpenRouterModel(openrouterModel)) {
      providerStats.blockedPaidAttempts += 1;
      throw new AiServiceError(
        `Paid OpenRouter model "${openrouterModel}" is blocked. Only free models are allowed.`,
        403,
        'PAID_MODEL_BLOCKED',
        false,
        'openrouter'
      );
    }

    const matches = findApprovedDatabaseMatches(
      input.prompt,
      input.books,
      input.publishedQuestions,
      input.bookId,
      input.category
    );
    const scripturePassages = lookupScripturePassages(
      input.prompt,
      input.books,
      input.bookId,
      10
    );
    hooks?.onMeta?.({ database_matches: matches });

    const systemInstruction = buildBibleSystemInstruction(
      matches,
      scripturePassages,
      input.bookName,
      input.category
    );

    const invokeProvider = async (
      provider: AiProviderId,
      onChunk?: (piece: string) => void
    ) => {
      if (provider === 'freellmapi') {
        return callFreeLlmApiProvider(
          freellmapiModel,
          systemInstruction,
          input.history,
          input.prompt,
          onChunk
        );
      }
      if (provider === 'gemini') {
        return callGeminiProvider(
          geminiModel,
          systemInstruction,
          input.history,
          input.prompt,
          onChunk
        );
      }
      return callOpenRouterProvider(
        openrouterModel,
        openrouterFreeModels,
        systemInstruction,
        input.history,
        input.prompt,
        onChunk
      );
    };

    let primaryErrorMsg: string | undefined;
    const failureReasons: string[] = [];

    for (let i = 0; i < providerChain.length; i += 1) {
      const activeProvider = providerChain[i];
      const isPrimaryAttempt = i === 0;
      const attemptStart = Date.now();
      let emittedChunks = false;

      const chunkWrapper = hooks?.onChunk
        ? (piece: string) => {
            emittedChunks = true;
            hooks.onChunk!(piece);
          }
        : undefined;

      try {
        const result = await invokeProvider(activeProvider, chunkWrapper);
        const latencyMs = Date.now() - attemptStart;
        recordProviderSuccess(activeProvider, result.model, latencyMs);
        return {
          reply: result.reply,
          provider: activeProvider,
          model: result.model,
          fallback_used: !isPrimaryAttempt,
          primary_error: isPrimaryAttempt ? undefined : primaryErrorMsg,
          latency_ms: latencyMs,
          database_matches: matches,
        };
      } catch (err) {
        const classified =
          err instanceof AiServiceError
            ? err
            : new AiServiceError(
                err instanceof Error ? err.message : String(err),
                502,
                'PROVIDER_ERROR',
                true,
                activeProvider
              );
        const canFallbackToNext =
          classified.eligibleForFallback && !emittedChunks && i + 1 < providerChain.length;
        recordProviderError(
          activeProvider,
          classified.errorCode,
          classified.message,
          canFallbackToNext
        );

        if (isPrimaryAttempt) {
          primaryErrorMsg = classified.message;
        }
        failureReasons.push(`${providerDisplayName(activeProvider)}: ${classified.message}`);

        // Do NOT continue if safety-restricted, paid-model blocked, duplicate, or mid-stream output was already sent
        if (!classified.eligibleForFallback || emittedChunks) {
          throw classified;
        }

        if (i + 1 < providerChain.length) {
          providerStats.fallbackCount += 1;
        }
      }
    }

    throw new AiServiceError(
      `Primary (FreeLLMAPI) and secondary providers (Google Gemini, OpenRouter) could not complete this request. ${failureReasons.join(' | ')}`,
      503,
      'ALL_PROVIDERS_UNAVAILABLE',
      false
    );
  } finally {
    releaseGuard();
  }
}

export async function generateBibleAssistantReply(
  input: BibleAssistantInput
): Promise<BibleAssistantOutput> {
  return runDualBibleAssistant(input);
}

export async function generateBibleAssistantStream(
  input: BibleAssistantInput,
  hooks: StreamHooks
): Promise<BibleAssistantOutput> {
  return runDualBibleAssistant(input, hooks);
}

// ==================== GEMINI FEMALE VOICE TTS (KORE · gemini-3.8-flash-lite-tts) ====================
interface CachedTtsEntry {
  audioBuffer: Buffer;
  mimeType: 'audio/wav' | 'audio/mpeg';
  voiceName: string;
  model: string;
  createdAt: number;
}

const TTS_AUDIO_CACHE = new Map<string, CachedTtsEntry>();
const MAX_TTS_CACHE_ITEMS = 60;
export const JONU_TTS_VOICE_NAME = 'Kore';
export const JONU_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

export const JONU_TTS_NARRATOR_INSTRUCTION = `You are an expressive, warm female narrator reading text aloud in Nepali and English. Your sole role is one-way reading—never ask questions, add greetings, or act like a conversational chatbot. Read only the provided text with deep human emotion and natural flow.

Vocal Delivery & Emotion:
- Read with genuine feeling, warmth, and soul—never sound flat, monotonous, or robotic.
- Dynamically adapt your tone to match the meaning of the words: use a gentle, comforting, and reverent tone for solemn or emotional passages, a bright and uplifting tone for joyful lines, and a calm, steady pace for storytelling.
- Use natural human breathing, subtle pauses at commas and periods, and smooth pitch modulation so every sentence flows naturally like a live human audiobook narrator.

Language & Pronunciation Rules (Nepali & English):
- Read Nepali (Devanagari script) and English fluently with authentic, native-like pronunciation and natural rhythm.
- In Nepali, pronounce conjunct consonants (संयुक्त अक्षर) and vowel marks clearly, using warm, natural spoken intonation rather than stiff news-anchor delivery.
- Read numbers, chapter/verse references, and punctuation smoothly as natural spoken words without spelling out symbols or formatting characters.`;

export function cleanTextForNaturalSpeech(rawText: string): string {
  return rawText
    .replace(/[\p{Extended_Pictographic}\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[V?\d+\]/gi, ' ')
    .replace(/([०-९]+):([०-९]+)-([०-९]+)/g, '$1 को $2 देखि $3')
    .replace(/([०-९]+):([०-९]+)/g, '$1 को $2')
    .replace(/\b(\d+):(\d+)-(\d+)\b/g, 'chapter $1, verses $2 to $3')
    .replace(/\b(\d+):(\d+)\b/g, 'chapter $1, verse $2')
    .replace(/[—–]+/g, ', ')
    .replace(/[•·|/\\]+/g, ', ')
    .replace(/[*#_`>~[\]{}()"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3200);
}

function splitSpeechChunks(text: string, maxLen = 1100): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.split(/(?<=[।.!?])\s+/);
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    if ((current ? `${current} ${s}` : s).length > maxLen) {
      if (current) chunks.push(current.trim());
      if (s.length > maxLen) {
        for (let i = 0; i < s.length; i += maxLen) {
          chunks.push(s.slice(i, i + maxLen).trim());
        }
        current = '';
      } else {
        current = s;
      }
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

function concatenateWavBuffers(buffers: Buffer[]): Buffer {
  if (buffers.length === 1) return buffers[0];
  const header = Buffer.from(buffers[0].subarray(0, 44));
  const pcmParts = [buffers[0].subarray(44)];
  for (let i = 1; i < buffers.length; i += 1) {
    if (buffers[i].length > 44) {
      pcmParts.push(buffers[i].subarray(44));
    }
  }
  const combinedPcm = Buffer.concat(pcmParts);
  // Update RIFF chunk size (offset 4) and data subchunk size (offset 40)
  header.writeUInt32LE(36 + combinedPcm.length, 4);
  header.writeUInt32LE(combinedPcm.length, 40);
  return Buffer.concat([header, combinedPcm]);
}

let geminiTtsCooldownUntil = 0;

async function synthesizeChunkWithGemini(
  apiKey: string,
  textChunk: string,
  options: {
    includeSpeechMetadata?: boolean;
    includeSpeechConfig?: boolean;
    apiVersion?: 'v1beta' | 'v1alpha';
  } = {}
): Promise<Buffer> {
  const {
    includeSpeechMetadata = true,
    includeSpeechConfig = true,
    apiVersion,
  } = options;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const part: Record<string, unknown> = includeSpeechMetadata
    ? {
        text: `[Expressive Narrator Directive: ${JONU_TTS_NARRATOR_INSTRUCTION}]\n\nRead the following passage aloud with deep human emotion, warmth, and natural flow:\n${textChunk}`,
        speechMetadata: {
          style: JONU_TTS_NARRATOR_INSTRUCTION,
        },
      }
    : {
        text: `Read aloud with warm human emotion: ${textChunk}`,
      };

  const config: Record<string, unknown> = {
    responseModalities: ['AUDIO'],
  };
  if (includeSpeechConfig) {
    config.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: JONU_TTS_VOICE_NAME },
      },
    };
  }

  const response = await withTimeout(
    ai.models.generateContent({
      model: JONU_TTS_MODEL,
      contents: [
        {
          role: 'user',
          parts: [part as any],
        },
      ],
      config: config as any,
    }),
    15000,
    'gemini'
  );

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new AiServiceError(
      'Gemini TTS returned empty audio.',
      502,
      'TTS_EMPTY_RESPONSE',
      true,
      'gemini'
    );
  }
  return Buffer.from(base64Audio, 'base64');
}

async function synthesizeWithNeuralFemaleFallback(cleanText: string): Promise<{
  audioBuffer: Buffer;
  voiceName: string;
}> {
  const hasDevanagari = /[\u0900-\u097F]/.test(cleanText);
  const voiceName = hasDevanagari ? 'ne-NP-HemkalaNeural' : 'en-US-AriaNeural';
  const tts = new MsEdgeTTS();

  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const audioBuffer = await withTimeout(
      new Promise<Buffer>((resolve, reject) => {
        const { audioStream } = tts.toStream(cleanText, {
          rate: 0.96,
          pitch: '+2Hz',
        });
        const parts: Buffer[] = [];
        audioStream.on('data', (chunk: Buffer) => parts.push(chunk));
        audioStream.on('end', () => resolve(Buffer.concat(parts)));
        audioStream.on('error', (err: unknown) => reject(err));
      }),
      20000,
      'gemini'
    );
    if (!audioBuffer || audioBuffer.length === 0) {
      throw new Error('Neural TTS returned empty audio stream.');
    }
    return { audioBuffer, voiceName };
  } finally {
    try {
      tts.close();
    } catch {
      // ignore socket cleanup errors
    }
  }
}

export async function generateJonuFemaleVoiceAudio(rawText: string): Promise<{
  audioBase64: string;
  mimeType: 'audio/wav' | 'audio/mpeg';
  voiceName: string;
  model: string;
  cached: boolean;
}> {
  const cleanText = cleanTextForNaturalSpeech(rawText);
  if (!cleanText) {
    throw new AiServiceError('Text is required for speech synthesis.', 400, 'TTS_EMPTY_TEXT', false);
  }

  const cachedEntry = TTS_AUDIO_CACHE.get(cleanText);
  if (cachedEntry) {
    return {
      audioBase64: cachedEntry.audioBuffer.toString('base64'),
      mimeType: cachedEntry.mimeType,
      voiceName: cachedEntry.voiceName,
      model: cachedEntry.model,
      cached: true,
    };
  }

  const primaryKey = (process.env.GEMINI_API_KEY || '').trim();
  const backupKey = (process.env.GEMINI_BACKUP_API_KEY || '').trim();

  const apiKeys: string[] = [];
  if (primaryKey && primaryKey !== 'MY_GEMINI_API_KEY' && !primaryKey.startsWith('freellmapi-')) {
    apiKeys.push(primaryKey);
  }
  if (
    backupKey &&
    backupKey !== 'MY_GEMINI_API_KEY' &&
    !backupKey.startsWith('freellmapi-') &&
    !apiKeys.includes(backupKey)
  ) {
    apiKeys.push(backupKey);
  }

  const chunks = splitSpeechChunks(cleanText, 1100);
  const errors: unknown[] = [];

  if (apiKeys.length > 0 && Date.now() >= geminiTtsCooldownUntil) {
    for (const apiKey of apiKeys) {
      try {
        const wavBuffers: Buffer[] = [];
        for (const chunk of chunks) {
          try {
            const buf = await synthesizeChunkWithGemini(apiKey, chunk, {
              includeSpeechMetadata: true,
              includeSpeechConfig: true,
            });
            wavBuffers.push(buf);
          } catch (firstErr: any) {
            const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
            const lowerMsg = msg.toLowerCase();
            if (lowerMsg.includes('speechconfig')) {
              // Retry once without speechConfig (if endpoint gateway rejects speechConfig in generation_config)
              const buf = await synthesizeChunkWithGemini(apiKey, chunk, {
                includeSpeechMetadata: false,
                includeSpeechConfig: false,
              });
              wavBuffers.push(buf);
            } else if (
              msg.includes('400') ||
              lowerMsg.includes('invalid_argument') ||
              lowerMsg.includes('speechmetadata')
            ) {
              const buf = await synthesizeChunkWithGemini(apiKey, chunk, {
                includeSpeechMetadata: false,
                includeSpeechConfig: true,
              });
              wavBuffers.push(buf);
            } else {
              throw firstErr;
            }
          }
        }
        const finalWav = concatenateWavBuffers(wavBuffers);
        if (TTS_AUDIO_CACHE.size >= MAX_TTS_CACHE_ITEMS) {
          const oldestKey = Array.from(TTS_AUDIO_CACHE.keys())[0];
          if (oldestKey) TTS_AUDIO_CACHE.delete(oldestKey);
        }
        TTS_AUDIO_CACHE.set(cleanText, {
          audioBuffer: finalWav,
          mimeType: 'audio/wav',
          voiceName: JONU_TTS_VOICE_NAME,
          model: JONU_TTS_MODEL,
          createdAt: Date.now(),
        });

        return {
          audioBase64: finalWav.toString('base64'),
          mimeType: 'audio/wav',
          voiceName: JONU_TTS_VOICE_NAME,
          model: JONU_TTS_MODEL,
          cached: false,
        };
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : String(err);
        const lower = msg.toLowerCase();
        if (
          lower.includes('400') ||
          lower.includes('404') ||
          lower.includes('invalid_argument') ||
          lower.includes('not_found') ||
          lower.includes('speechconfig')
        ) {
          // Cache endpoint TTS schema/model mismatch so we seamlessly use Neural Female Voice without repeating 400/404 errors
          geminiTtsCooldownUntil = Date.now() + 15 * 60 * 1000;
          console.warn(
            `[TTS] Gemini TTS (${JONU_TTS_MODEL}) unsupported on active endpoint; using neural female voice fallback.`
          );
        } else {
          console.warn('[TTS] Gemini TTS unavailable, switching to neural female voice fallback:', msg);
        }
        errors.push(err);
      }
    }
  }

  // Automatic Neural Female Voice Fallback (ne-NP-HemkalaNeural / en-US-AriaNeural)
  try {
    const neural = await synthesizeWithNeuralFemaleFallback(cleanText);
    if (TTS_AUDIO_CACHE.size >= MAX_TTS_CACHE_ITEMS) {
      const oldestKey = TTS_AUDIO_CACHE.keys().next().value;
      if (oldestKey) TTS_AUDIO_CACHE.delete(oldestKey);
    }
    TTS_AUDIO_CACHE.set(cleanText, {
      audioBuffer: neural.audioBuffer,
      mimeType: 'audio/mpeg',
      voiceName: neural.voiceName,
      model: 'neural-female-tts',
      createdAt: Date.now(),
    });
    return {
      audioBase64: neural.audioBuffer.toString('base64'),
      mimeType: 'audio/mpeg',
      voiceName: neural.voiceName,
      model: 'neural-female-tts',
      cached: false,
    };
  } catch (neuralErr) {
    console.error('[TTS] Neural female fallback error:', neuralErr instanceof Error ? neuralErr.message : neuralErr);
    errors.push(neuralErr);
  }

  const firstErr = errors[0];
  const rawDetail = firstErr instanceof Error ? firstErr.message : String(firstErr || 'Unknown TTS error');
  throw new AiServiceError(
    `Voice synthesis unavailable: ${rawDetail.slice(0, 240)}`,
    502,
    'TTS_UNAVAILABLE',
    true,
    'gemini'
  );
}
