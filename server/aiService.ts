import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  AiProviderStatusSnapshot,
  BibleBook,
  QuestionCategory,
  QuizQuestion,
} from '../src/types.ts';
import { DEFAULT_OPENROUTER_FREE_MODELS } from './db.ts';

export type AiProviderId = 'gemini' | 'openrouter';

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
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];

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
  if (PAID_GEMINI_MODEL_PATTERNS.some((p) => m.includes(p))) return false;
  return false;
}

export function isFreeOpenRouterModel(model: string): boolean {
  const m = model.trim();
  return m.length > 5 && m.endsWith(':free');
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
  if (strictFree.length === 0) {
    return { verifiedModels: [], catalogChecked: false };
  }

  const now = Date.now();
  if (openRouterCatalogCache && now - openRouterCatalogCache.fetchedAt < 30 * 60 * 1000) {
    const matched = strictFree.filter((id) => openRouterCatalogCache!.freeIds.has(id));
    return {
      verifiedModels: matched.length > 0 ? matched : strictFree,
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
      if (id.endsWith(':free') && promptPrice === 0 && completionPrice === 0) {
        freeIds.add(id);
      }
    }
    openRouterCatalogCache = { fetchedAt: now, freeIds };
    const matched = strictFree.filter((id) => freeIds.has(id));
    return {
      verifiedModels: matched.length > 0 ? matched : strictFree,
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

function recordProviderError(provider: AiProviderId, code: string, message: string) {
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

export function getAiProviderStatusSnapshot(
  configuredGeminiModel?: string,
  configuredOpenRouterModel?: string,
  configuredFreeList?: string[]
): AiProviderStatusSnapshot {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const geminiConfigured = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const openrouterConfigured = Boolean(
    openrouterKey && openrouterKey !== 'MY_OPENROUTER_API_KEY'
  );

  const primaryProvider: AiProviderId =
    (process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase() === 'openrouter'
      ? 'openrouter'
      : 'gemini';
  const backupProvider: AiProviderId =
    primaryProvider === 'gemini' ? 'openrouter' : 'gemini';

  const activeGeminiModel =
    (process.env.GEMINI_MODEL || '').trim() || configuredGeminiModel || 'gemini-4-hydrogen';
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
    providers: {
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

// ==================== BIBLE-SPECIALIZED SYSTEM INSTRUCTION ====================
function buildBibleSystemInstruction(
  matches: DatabaseMatchRef[],
  bookContext?: string,
  categoryContext?: string
): string {
  const dbContextBlock =
    matches.length > 0
      ? `\n\nVERIFIED BIBLE QUIZ DATABASE RECORDS (PRIORITIZE THESE ACCURATE Q&As AND REFERENCES):\n${matches
          .map(
            (m, i) =>
              `[${i + 1}] Book: ${m.book_nepali} (${m.book_english}) | Category: ${m.category} #${m.question_number}${m.chapter_ref ? ` | Ref: ${m.chapter_ref}` : ''}\nQ: ${m.question_text}\nA: ${m.answer_text}`
          )
          .join('\n\n')}`
      : '\n\nNo direct match found in the currently published Bible Q&A database for this query. Do NOT assume you contain the entire Bible word-for-word; answer carefully using verified Protestant references and admit uncertainty if exact wording cannot be verified.';

  return `You are a friendly Christian Bible Study Assistant inside the Professional Nepali Bible Quiz App (covering all 66 Protestant Bible books from Genesis / उत्पत्ति to Revelation / प्रकाश).
Your purpose is to help users understand the Holy Bible and Christian teachings, and to help students prepare for Bible examinations.

MANDATORY RULES:
1. BIBLE-ONLY SCOPE: Answer ONLY Bible-related questions. Politely decline unrelated topics (coding, weather, politics, entertainment, stock prices, general trivia) in the user's language and guide them back to Bible study.
2. NEPALI & ENGLISH: Communicate fluently in Nepali (Devanagari & Romanized) and English. When users ask in Nepali or request Nepali explanations, write clear, simple, natural Nepali Unicode.
3. VERSES, CHAPTERS & ALL 66 BOOKS: Explain Bible verses, chapters, stories, teachings, and questions across all 66 Bible books clearly and respectfully.
4. ACCURATE REFERENCES & ZERO FABRICATION: Provide accurate Bible book, chapter, and verse references. NEVER invent Bible verses, quotations, or references.
5. ADMIT UNCERTAINTY: Do not assume you contain the complete Bible word-for-word. If you cannot verify an exact verse quotation or reference, honestly admit uncertainty instead of guessing.
6. PRIORITIZE VERIFIED DATABASE: Prioritize the app's verified Published VIQ, DQ & HBQ database records below when answering.
7. DISTINGUISH QUOTATIONS FROM INTERPRETATIONS: Clearly separate direct Bible quotations/references (labeled "प्रत्यक्ष बाइबल सन्दर्भ / Scripture Reference") from your study explanations or interpretations (labeled "सरल व्याख्या / Study Explanation"). Never present an AI explanation as a direct Scripture quotation.
8. DIFFICULT BIBLICAL WORDS: Explain difficult biblical words simply in Nepali and/or English with Scripture context.
9. SEPARATE VIQ, DQ & HBQ QUIZZES: When asked to generate Bible quizzes or questions with answers for exam prep, keep **VIQ (Very Important Questions — concise factual church-quiz Q&As)**, **DQ (Detailed Questions — deeper Bible story & understanding Q&As)**, and **HBQ (Whole Bible Questions — cross-Bible & general scripture Q&As)** clearly separated.
10. RESPECT CHRISTIAN TRADITIONS: Maintain warm, humble, respectful Christian language and respect differences between Christian traditions.
11. CONCISE ZERO-BUDGET RESPONSES: Keep replies well-structured, focused, and concise (under ~650 words unless detailed quiz generation is requested).
${bookContext ? `\nActive Book Context: ${bookContext}` : ''}
${categoryContext ? `\nActive Category Context: ${categoryContext}` : ''}${dbContextBlock}`;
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

function withTimeout<T>(promise: Promise<T>, ms: number, provider: AiProviderId): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new AiServiceError(
          `${provider === 'gemini' ? 'Google Gemini' : 'OpenRouter'} request timed out after ${Math.round(ms / 1000)}s.`,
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

  // Auth / API key failures: NEVER fallback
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
      'Invalid or unauthorized Gemini API key. Please check GEMINI_API_KEY in Settings > Secrets.',
      401,
      'GEMINI_AUTH_ERROR',
      false,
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

  // Eligible temporary failures -> CAN fallback to OpenRouter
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

// ==================== GEMINI PROVIDER CALL ====================
async function callGeminiProvider(
  modelRequested: string,
  systemInstruction: string,
  history: AiChatTurn[],
  prompt: string,
  onChunk?: (chunkText: string) => void
): Promise<{ reply: string; model: string }> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'Gemini API key is not configured on the server.',
      503,
      'GEMINI_NOT_CONFIGURED',
      false,
      'gemini'
    );
  }

  const normalizedModel = modelRequested.trim() || 'gemini-4-hydrogen';
  if (!isFreeGeminiModel(normalizedModel)) {
    providerStats.blockedPaidAttempts += 1;
    throw new AiServiceError(
      `Paid or restricted Gemini model "${normalizedModel}" is blocked by zero-budget policy (AI_ALLOW_PAID_MODELS=false).`,
      403,
      'PAID_MODEL_BLOCKED',
      false,
      'gemini'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const contents = buildStructuredGeminiContents(history, prompt);

  const attemptModel = async (targetModel: string): Promise<string> => {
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
        25000,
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
      25000,
      'gemini'
    );
    return (response.text || '').trim();
  };

  providerStats.gemini.requests += 1;
  let activeModel = normalizedModel;

  try {
    const reply = await attemptModel(activeModel);
    if (!reply) {
      throw new AiServiceError(
        'Gemini returned an empty response.',
        502,
        'GEMINI_EMPTY_RESPONSE',
        true,
        'gemini'
      );
    }
    return { reply, model: activeModel };
  } catch (err) {
    const classified = classifyGeminiError(err, activeModel);
    // If external free-tier alias (like gemini-2.5-flash) returns 404 on this sandbox endpoint,
    // try active free-tier gemini-4-hydrogen once (never a paid model!).
    if (
      classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE' &&
      activeModel !== 'gemini-4-hydrogen' &&
      (activeModel === 'gemini-2.5-flash' || activeModel === 'gemini-2.5-flash-lite')
    ) {
      activeModel = 'gemini-4-hydrogen';
      try {
        const reply = await attemptModel(activeModel);
        if (reply) return { reply, model: activeModel };
      } catch (retryErr) {
        throw classifyGeminiError(retryErr, activeModel);
      }
    }
    throw classified;
  }
}

// ==================== OPENROUTER :FREE BACKUP PROVIDER ====================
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
      'OpenRouter backup API key is not configured on the server.',
      503,
      'OPENROUTER_NOT_CONFIGURED',
      false,
      'openrouter'
    );
  }

  const candidate = modelRequested.trim() || DEFAULT_OPENROUTER_FREE_MODELS[0];
  if (!isFreeOpenRouterModel(candidate)) {
    providerStats.blockedPaidAttempts += 1;
    throw new AiServiceError(
      `Paid OpenRouter model "${candidate}" is strictly blocked. Only models ending in ":free" are permitted.`,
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
  const modelsToTry = (verifiedModels.length > 0 ? verifiedModels : uniqueCandidates).slice(0, 2);

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemInstruction },
    ...history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        content: m.content.trim().slice(0, 1800),
      })),
  ];
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== prompt) {
    messages.push({ role: 'user', content: prompt });
  }

  providerStats.openrouter.requests += 1;
  let lastOrError: AiServiceError | null = null;

  for (const targetModel of modelsToTry) {
    if (!isFreeOpenRouterModel(targetModel)) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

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
            false,
            'openrouter'
          );
        }
        if (res.status === 400) {
          throw new AiServiceError(
            `OpenRouter rejected request: ${errText.slice(0, 160)}`,
            400,
            'OPENROUTER_INVALID_REQUEST',
            false,
            'openrouter'
          );
        }
        if (res.status === 429) {
          lastOrError = new AiServiceError(
            'OpenRouter free-tier rate limit reached temporarily.',
            429,
            'OPENROUTER_RATE_LIMIT',
            true,
            'openrouter'
          );
          continue; // try next :free backup model once
        }
        lastOrError = new AiServiceError(
          `OpenRouter returned HTTP ${res.status}.`,
          res.status >= 500 ? 503 : 502,
          'OPENROUTER_HTTP_ERROR',
          true,
          'openrouter'
        );
        continue;
      }

      if (onChunk && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';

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
                choices?: Array<{ delta?: { content?: string } }>;
              };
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
        return { reply: finalReply, model: targetModel };
      }

      const json = (await res.json()) as {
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
      return { reply, model: targetModel };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof AiServiceError) {
        if (!err.eligibleForFallback) throw err;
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

// ==================== UNIFIED DUAL-AI ORCHESTRATOR ====================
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

    const primaryProvider: AiProviderId =
      input.primaryProvider ||
      ((process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase() === 'openrouter'
        ? 'openrouter'
        : 'gemini');
    const backupProvider: AiProviderId =
      input.backupProvider || (primaryProvider === 'gemini' ? 'openrouter' : 'gemini');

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
        `Paid OpenRouter model "${input.openrouterModel}" is blocked. Only ":free" models are allowed.`,
        403,
        'PAID_MODEL_BLOCKED',
        false,
        'openrouter'
      );
    }

    const geminiModel =
      input.geminiModel?.trim() || (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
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
        `Paid OpenRouter model "${openrouterModel}" is blocked. Only ":free" models are allowed.`,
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
    hooks?.onMeta?.({ database_matches: matches });

    const systemInstruction = buildBibleSystemInstruction(
      matches,
      input.bookName,
      input.category
    );

    const invokeProvider = async (
      provider: AiProviderId,
      onChunk?: (piece: string) => void
    ) => {
      if (provider === 'gemini') {
        return callGeminiProvider(geminiModel, systemInstruction, input.history, input.prompt, onChunk);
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

    const startTime = Date.now();
    let emittedChunks = false;
    const primaryChunkHandler = hooks?.onChunk
      ? (piece: string) => {
          emittedChunks = true;
          hooks.onChunk!(piece);
        }
      : undefined;

    try {
      const primaryResult = await invokeProvider(primaryProvider, primaryChunkHandler);
      const latencyMs = Date.now() - startTime;
      recordProviderSuccess(primaryProvider, primaryResult.model, latencyMs);
      return {
        reply: primaryResult.reply,
        provider: primaryProvider,
        model: primaryResult.model,
        fallback_used: false,
        latency_ms: latencyMs,
        database_matches: matches,
      };
    } catch (primaryErr) {
      const classified =
        primaryErr instanceof AiServiceError
          ? primaryErr
          : new AiServiceError(
              primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
              502,
              'PROVIDER_ERROR',
              true,
              primaryProvider
            );
      recordProviderError(primaryProvider, classified.errorCode, classified.message);

      // Do NOT fallback for invalid requests, auth errors, user limits, safety restrictions, or partial mid-stream output
      if (!classified.eligibleForFallback || emittedChunks || backupProvider === primaryProvider) {
        throw classified;
      }

      // Single-hop fallback to backup provider
      providerStats.fallbackCount += 1;
      const fallbackStart = Date.now();
      try {
        const backupResult = await invokeProvider(backupProvider, hooks?.onChunk);
        const latencyMs = Date.now() - fallbackStart;
        recordProviderSuccess(backupProvider, backupResult.model, latencyMs);
        return {
          reply: backupResult.reply,
          provider: backupProvider,
          model: backupResult.model,
          fallback_used: true,
          primary_error: classified.message,
          latency_ms: latencyMs,
          database_matches: matches,
        };
      } catch (backupErr) {
        const backupClassified =
          backupErr instanceof AiServiceError
            ? backupErr
            : new AiServiceError(
                backupErr instanceof Error ? backupErr.message : String(backupErr),
                502,
                'BACKUP_PROVIDER_ERROR',
                false,
                backupProvider
              );
        recordProviderError(backupProvider, backupClassified.errorCode, backupClassified.message);
        throw new AiServiceError(
          'Both free AI providers (Google Gemini and OpenRouter backup) are temporarily unavailable or at free-tier limits. Please wait a moment and tap Retry, or read your offline Bible books.',
          503,
          'ALL_PROVIDERS_UNAVAILABLE',
          false
        );
      }
    }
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
