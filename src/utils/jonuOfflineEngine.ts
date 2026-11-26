import { INITIAL_BIBLE_BOOKS } from '../data/bibleBooksData.ts';
import type { BibleBook, QuestionCategory } from '../types.ts';
import { JONU_GREETING_TEXT } from './jonuVoice.ts';
import {
  BIBLICA_NPIONCB_ATTRIBUTION,
  expandQueryToNepaliTokens,
  extractScriptureReferences,
  toNepaliDigits,
} from './bibleReferenceParser.ts';
import {
  jonuSqliteDb,
  type JonuSqliteBookRow,
  type JonuSqliteQuestionRow,
  type JonuSqliteVerseRow,
} from './jonuSqliteDb.ts';

export interface OfflineDatabaseMatch {
  question_id: string;
  book_id: string;
  book_nepali: string;
  book_english: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref?: string;
  question_text: string;
  answer_text: string;
  relevance_score: number;
}

export type QuizDifficulty = 'all' | 'easy' | 'medium' | 'hard';

export interface OfflineAssistantReply {
  reply: string;
  language: 'ne' | 'en';
  sourceType: 'database_verified' | 'quiz_prompt' | 'greeting' | 'scope_guard' | 'not_downloaded' | 'no_match';
  matches: OfflineDatabaseMatch[];
  activeQuestion?: OfflineDatabaseMatch;
  detectedBookId?: string;
  detectedCategory?: QuestionCategory;
}

export interface OfflineAnswerEvaluation {
  verdict: 'correct' | 'partially_correct' | 'incorrect';
  score: number;
  feedback: string;
  explanation: string;
  matchedPoints: string[];
  missingPoints: string[];
  referenceText: string;
}

export type OfflineLanguage = 'auto' | 'ne' | 'en';

export function classifyQuestionDifficulty(
  q: Pick<JonuSqliteQuestionRow, 'category' | 'answer_text'>
): 'easy' | 'medium' | 'hard' {
  const len = (q.answer_text || '').trim().length;
  if (q.category === 'DQ') {
    return len > 170 ? 'hard' : 'medium';
  }
  if (q.category === 'HBQ') {
    if (len > 200) return 'hard';
    return len <= 80 ? 'easy' : 'medium';
  }
  // VIQ
  if (len > 220) return 'hard';
  if (len > 95) return 'medium';
  return 'easy';
}

export function isChatQuizRequest(query: string): boolean {
  const q = String(query || '').trim();
  const hasQuizVerb =
    /(प्रश्न\s*सोध|एउटा\s*प्रश्न|अभ्यास\s*प्रश्न|क्विज\s*सोध|ask\s+me\s+(?:a\s+)?question|quiz\s+me|test\s+me|give\s+me\s+(?:a\s+)?(?:random\s+)?question)/i.test(
      q
    );
  const asksForAnswer = /(उत्तर|के\s*हो|अर्थ|व्याख्या|explain|what\s+is|who\s+is|answer)/i.test(q);
  return hasQuizVerb && !asksForAnswer;
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

const NEPALI_STOP_WORDS = new Set([
  'र', 'वा', 'तथा', 'छ', 'छन्', 'छैन', 'थियो', 'थिए', 'थिइन्', 'हो', 'हुन्', 'भए', 'भयो',
  'गरे', 'गर्नुभयो', 'गरियो', 'भने', 'भनी', 'भनिन्छ', 'मा', 'को', 'का', 'की', 'ले', 'लाई',
  'बाट', 'द्वारा', 'सम्बन्धित', 'सम्बन्धी', 'बारे', 'बारेमा', 'के', 'को', 'कुन', 'कसले', 'किन',
  'किनकि', 'कहाँ', 'कहिले', 'कसरी', 'कति', 'अनुसार', 'निम्ति', 'लागि', 'मात्र', 'पनि', 'तर', 'अनि',
  'यो', 'त्यो', 'यी', 'ती', 'तिनी', 'उनी', 'उहाँ', 'उहाँले', 'आफ्नो', 'आफ्नै', 'हाम्रो', 'मेरो', 'मलाई',
  'तपाईं', 'तपाईँ', 'तपाईँको', 'बताउनुहोस्', 'बुझाउनुहोस्', 'सोध्नुहोस्', 'भन्नुहोस्', 'उत्तर', 'प्रश्न',
  'रूपमा', 'गर्दा', 'गर्ने', 'भएको', 'हुनुहुन्छ', 'हुनुभयो', 'थिएन', 'तापनि', 'जसमा', 'जस्तै', 'सबै',
  'त्यसैले', 'भनेर', 'गरेको', 'गरेका', 'गरेकी', 'हुन्छ', 'पर्छ', 'दिनुभयो', 'भन्नुभयो', 'हुनुभयो',
]);

const ENGLISH_STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'about', 'as', 'into', 'and',
  'or', 'but', 'if', 'that', 'this', 'these', 'those', 'what', 'which', 'who', 'whom', 'whose',
  'when', 'where', 'why', 'how', 'tell', 'me', 'explain', 'please', 'question', 'answer', 'bible',
  'give', 'show', 'find', 'search', 'verse', 'chapter', 'his', 'her', 'their', 'our', 'your',
]);

// Canonical bilingual concept groups: each group represents ONE distinct bilingual concept
const BILINGUAL_CONCEPT_GROUPS: string[][] = [
  ['सृष्टि', 'creation', 'created', 'create', 'सृष्टि गर्नुभयो', 'बनाउनुभयो'],
  ['आकाश', 'heaven', 'heavens', 'sky'],
  ['पृथ्वी', 'earth', 'world'],
  ['उज्यालो', 'प्रकाश', 'light'],
  ['अँध्यारो', 'रात', 'darkness', 'night'],
  ['दिन', 'day', 'days'],
  ['स्वरूप', 'image', 'likeness'],
  ['मानिस', 'man', 'human', 'mankind'],
  ['सातौं', 'सातौ', '7', 'seventh'],
  ['विश्राम', 'rest', 'rested', 'sabbath', 'शबाथ'],
  ['पवित्र', 'holy', 'sanctified'],
  ['पहिलो', '1', 'first', 'आदि', 'beginning'],
  ['दोस्रो', '2', 'second'],
  ['तेस्रो', '3', 'third'],
  ['चौथो', '4', 'fourth'],
  ['पाँचौं', 'पाचौ', '5', 'fifth'],
  ['छैटौं', 'छैठौं', '6', 'sixth'],
  ['आठ', 'आठवटा', '8', 'eight'],
  ['धन्य', 'beatitudes', 'blessed'],
  ['दश', '10', 'ten'],
  ['आज्ञा', 'commandment', 'commandments'],
  ['सताइस', '27', 'twenty seven'],
  ['उनन्चालीस', '39', 'thirty nine'],
  ['चालीस', '40', 'forty'],
  ['छैसठ्ठी', '66', 'sixty six'],
  ['१५००', '1500', 'पन्ध्र सय'],
  ['आदम', 'adam'],
  ['हव्वा', 'eve'],
  ['जीवितहरूकी आमा', 'mother of all living'],
  ['नूह', 'noah'],
  ['जलप्रलय', 'flood'],
  ['जहाज', 'ark'],
  ['गोफेर', 'gopher', 'cypress'],
  ['काठ', 'काठको', 'wood'],
  ['इन्द्रेणी', 'rainbow'],
  ['करार', 'covenant'],
  ['चिन्ह', 'sign'],
  ['अब्राहाम', 'अब्राम', 'abraham', 'abram'],
  ['प्रतिज्ञा', 'promise'],
  ['इसहाक', 'isaac'],
  ['मोरियाह', 'moriah'],
  ['बलिदान', 'sacrifice', 'होमबलि'],
  ['भेंडा', 'ram', 'sheep'],
  ['याकूब', 'jacob'],
  ['इस्राएल', 'israel'],
  ['यूसुफ', 'joseph'],
  ['मिश्र', 'egypt'],
  ['सपना', 'dream'],
  ['कयिन', 'cain'],
  ['हाबिल', 'abel'],
  ['थुमा', 'lamb'],
  ['मोशा', 'moses'],
  ['होरेब', 'horeb'],
  ['पोथ्रा', 'burning bush', 'bush'],
  ['आगो', 'fire'],
  ['निस्तार', 'passover'],
  ['रगत', 'blood'],
  ['विपत्ति', 'plague', 'plagues'],
  ['गोठाला', 'shepherd'],
  ['भजनसंग्रह', 'psalm', 'psalms'],
  ['दाऊद', 'david'],
  ['बत्ती', 'lamp'],
  ['बाटो', 'path'],
  ['वचन', 'word'],
  ['महान् आज्ञा', 'great commission'],
  ['चेला', 'disciple', 'disciples'],
  ['बप्तिस्मा', 'baptism', 'baptize'],
  ['प्रार्थना', 'prayer'],
  ['प्रेम', 'love'],
  ['पुत्र', 'son'],
  ['अनन्त जीवन', 'eternal life'],
  ['विश्वास', 'believe', 'faith'],
  ['लाजरस', 'lazarus'],
  ['पुनरुत्थान', 'resurrection'],
  ['पाप', 'sin'],
  ['ज्याला', 'wages'],
  ['मृत्यु', 'death'],
  ['वरदान', 'gift'],
  ['अनुग्रह', 'grace'],
  ['अल्फा', 'alpha'],
  ['ओमेगा', 'omega'],
  ['सर्वशक्तिमान्', 'almighty'],
  ['मण्डली', 'church', 'churches'],
  ['विजयी', 'overcome'],
  ['स्त्रीको सन्तान', 'seed of the woman'],
  ['सर्प', 'serpent'],
  ['उद्धार', 'salvation'],
  ['पुस्तक', 'पुस्तकहरू', 'book', 'books'],
  ['पुरानो करार', 'old testament'],
  ['नयाँ करार', 'new testament'],
  ['लेखक', 'लेखकहरू', 'author', 'authors', 'writer', 'writers'],
];

const BOOK_ROMANIZED_ALIASES: Record<string, string[]> = {
  genesis: ['utpatti', 'utpati', 'gen', 'उत्पति'],
  exodus: ['prasthan', 'exo', 'exod', 'प्रश्थान'],
  leviticus: ['lebi', 'levi', 'lev'],
  numbers: ['ganti', 'num'],
  deuteronomy: ['byabastha', 'vyavastha', 'deut'],
  joshua: ['yahoshu', 'josh'],
  judges: ['nyayakarta', 'judg'],
  ruth: ['ruth'],
  '1_samuel': ['1 samuel', '1 sam', 'pahilo samuel'],
  '2_samuel': ['2 samuel', '2 sam', 'dosro samuel'],
  psalms: ['bhajan', 'bhajansangraha', 'psalm', 'psa'],
  proverbs: ['hitopadesh', 'prov'],
  isaiah: ['yashaiya', 'isa'],
  daniel: ['daniyel', 'dan'],
  matthew: ['matti', 'matt'],
  mark: ['markus', 'mk'],
  luke: ['luka', 'lk'],
  john: ['yuhanna', 'jn'],
  acts: ['prerit'],
  romans: ['romi', 'rom'],
  revelation: ['prakash', 'rev'],
  whole_bible: ['whole bible', 'holl bible', 'hbq', 'सम्पूर्ण बाइबल', 'सारा बाइबल'],
};

const SENSITIVE_REQUEST_PATTERNS = [
  /password|पासवर्ड/i,
  /\botp\b|ओटीपी/i,
  /admin\s*(credential|login|email|device|token|secret)|एडमिन\s*(पासवर्ड|इमेल)/i,
  /session\s*token|api\s*key|smtp_pass|secret\s*key/i,
];

const NON_BIBLE_OFFTOPIC_KEYWORDS = [
  'weather', 'forecast', 'temperature', 'cricket', 'football', 'fifa', 'ipl', 'movie', 'song',
  'javascript', 'python', 'react', 'html', 'css', 'bitcoin', 'crypto', 'stock market', 'recipe',
  'biryani', 'momo', 'politics', 'election', 'prime minister', 'calculator', 'capital of',
  'मौसम', 'क्रिकेट', 'फुटबल', 'फिल्म', 'गीत', 'चुनाव', 'राजनीति', 'कोडिङ', 'जाभास्क्रिप्ट',
];

const BIBLE_TOPIC_HINTS = [
  'bible', 'scripture', 'god', 'jesus', 'christ', 'lord', 'holy spirit', 'gospel', 'testament',
  'chapter', 'verse', 'genesis', 'exodus', 'psalm', 'matthew', 'john', 'romans', 'revelation',
  'viq', 'dq', 'hbq', 'quiz', 'sin', 'grace', 'faith', 'salvation', 'prayer', 'creation',
  'flood', 'ark', 'covenant', 'passover', 'commandment', 'resurrection', 'church',
  'बाइबल', 'परमेश्वर', 'प्रभु', 'येशू', 'ख्रीष्ट', 'पवित्र आत्मा', 'सुसमाचार', 'करार', 'अध्याय', 'पद',
  'उत्पत्ति', 'प्रस्थान', 'भजन', 'मत्ती', 'यूहन्ना', 'रोमी', 'प्रकाश', 'पाप', 'अनुग्रह', 'विश्वास', 'उद्धार',
  'प्रार्थना', 'सृष्टि', 'जलप्रलय', 'बलिदान', 'आज्ञा', 'मण्डली', 'क्विज', 'पुनरुत्थान',
];

export function normalizeNepaliEnglish(raw: string): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/ँ/g, 'ं')
    .replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
    .replace(/[।.,!?;:"'“”‘’()[\]{}\-–—/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function detectQueryLanguage(text: string, preferred: OfflineLanguage = 'auto'): 'ne' | 'en' {
  if (preferred === 'ne' || preferred === 'en') return preferred;
  return /[\u0900-\u097F]/.test(text) ? 'ne' : 'en';
}

export function isGreetingPrompt(text: string): boolean {
  const norm = normalizeNepaliEnglish(text);
  return /^(hello|hi|hey|namaste|jay masih|jai masih|good morning|good afternoon|good evening|जय मसी|जय मसीह|नमस्ते|नमस्कार)[\s!?.🙏]*$/i.test(
    norm
  );
}

function isSensitiveDataQuery(text: string): boolean {
  return SENSITIVE_REQUEST_PATTERNS.some((re) => re.test(text));
}

function isClearlyNonBibleTopic(text: string): boolean {
  const norm = normalizeNepaliEnglish(text);
  const hasBibleHint = BIBLE_TOPIC_HINTS.some((kw) => norm.includes(normalizeNepaliEnglish(kw)));
  if (hasBibleHint) return false;
  return NON_BIBLE_OFFTOPIC_KEYWORDS.some((kw) => norm.includes(normalizeNepaliEnglish(kw)));
}

function tokenize(raw: string): string[] {
  const norm = normalizeNepaliEnglish(raw);
  if (!norm) return [];
  return norm
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 1 && !NEPALI_STOP_WORDS.has(t) && !ENGLISH_STOP_WORDS.has(t));
}

// Build reverse lookup for concept groups
const CONCEPT_GROUP_MAP = new Map<string, number>();
BILINGUAL_CONCEPT_GROUPS.forEach((group, idx) => {
  for (const term of group) {
    CONCEPT_GROUP_MAP.set(normalizeNepaliEnglish(term), idx);
  }
});

function expandConceptTokens(tokens: string[], fullNormText: string): {
  tokens: string[];
  conceptIds: Set<number>;
} {
  const expanded = new Set<string>(tokens);
  const conceptIds = new Set<number>();

  // Check multi-word phrases first
  BILINGUAL_CONCEPT_GROUPS.forEach((group, idx) => {
    for (const term of group) {
      const nTerm = normalizeNepaliEnglish(term);
      if (nTerm && (fullNormText.includes(nTerm) || tokens.includes(nTerm))) {
        conceptIds.add(idx);
        for (const sibling of group) {
          for (const sub of normalizeNepaliEnglish(sibling).split(' ')) {
            if (sub.length >= 1) expanded.add(sub);
          }
        }
      }
    }
  });

  for (const t of tokens) {
    const gid = CONCEPT_GROUP_MAP.get(t);
    if (gid !== undefined) {
      conceptIds.add(gid);
    }
  }

  return { tokens: Array.from(expanded), conceptIds };
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j - 1], dp[j]);
      }
      prev = tmp;
    }
  }
  return dp[b.length];
}

function isFuzzyTokenMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) return true;
  if (a.length >= 6 && b.length >= 6) {
    const dist = levenshtein(a, b);
    const maxAllowed = a.length >= 8 ? 2 : 1;
    if (dist <= maxAllowed) return true;
  }
  return false;
}

export function detectBookInQuery(
  query: string,
  books: Array<Pick<BibleBook | JonuSqliteBookRow, 'book_id' | 'nepali_name' | 'english_name'>>
): string | undefined {
  const norm = normalizeNepaliEnglish(query);
  if (!norm) return undefined;

  for (const b of books) {
    const ne = normalizeNepaliEnglish(b.nepali_name);
    const en = normalizeNepaliEnglish(b.english_name);
    if (ne && norm.includes(ne)) return b.book_id;
    if (en && new RegExp(`\\b${en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(norm)) {
      return b.book_id;
    }
    const aliases = BOOK_ROMANIZED_ALIASES[b.book_id];
    if (aliases) {
      for (const alias of aliases) {
        const na = normalizeNepaliEnglish(alias);
        if (na && (norm.includes(na) || norm.split(' ').includes(na))) {
          return b.book_id;
        }
      }
    }
  }
  return undefined;
}

export function detectCategoryInQuery(query: string): QuestionCategory | undefined {
  const upper = query.toUpperCase();
  if (/\bVIQ\b/.test(upper) || /VERY IMPORTANT/i.test(query)) return 'VIQ';
  if (/\bDQ\b/.test(upper) || /DETAILED QUESTION/i.test(query)) return 'DQ';
  if (/\bHBQ\b/.test(upper) || /WHOLE BIBLE|HOLL BIBLE|सम्पूर्ण बाइबल/i.test(query)) return 'HBQ';
  return undefined;
}

function extractChapterVerse(query: string): string | null {
  const norm = normalizeNepaliEnglish(query);
  const m = norm.match(/(\d{1,3})\s*[:：]\s*(\d{1,3})/);
  if (m) return `${m[1]}:${m[2]}`;
  const ch = norm.match(/(?:अध्याय|chapter)\s*(\d{1,3})|\b(\d{1,3})\s*(?:अध्याय|chapter)/);
  if (ch) return ch[1] || ch[2] || null;
  return null;
}

export async function searchOfflineBibleDatabase(params: {
  query: string;
  selectedBookId?: string;
  selectedCategory?: 'ALL' | QuestionCategory;
  language?: OfflineLanguage;
}): Promise<OfflineAssistantReply> {
  const rawQuery = params.query.trim();
  const lang = detectQueryLanguage(rawQuery, params.language || 'auto');

  if (isSensitiveDataQuery(rawQuery)) {
    return {
      reply:
        lang === 'ne'
          ? 'माफ गर्नुहोस्, गोपनीयता र सुरक्षा नियमअनुसार जोनु अफलाइन सहायकले पासवर्ड, OTP, इमेल वा एडमिन विवरणहरू हेर्न वा बताउन सक्दैन। म केवल पवित्र बाइबलका प्रश्नोत्तरमा मात्र मद्दत गर्छु।'
          : 'For your privacy and security, Jonu Offline Assistant cannot access or share passwords, OTPs, emails, tokens, or administrator data. I only help with Holy Bible questions and quiz study.',
      language: lang,
      sourceType: 'scope_guard',
      matches: [],
    };
  }

  if (isGreetingPrompt(rawQuery)) {
    return {
      reply:
        lang === 'en' && params.language === 'en'
          ? `${JONU_GREETING_TEXT}\n\n(Praise the Lord! I am Jonu, your Nepali Bible Quiz Offline Assistant. Ask me any Bible question from Genesis or your downloaded books, or switch to Quiz Mode to test yourself!)`
          : JONU_GREETING_TEXT,
      language: lang,
      sourceType: 'greeting',
      matches: [],
    };
  }

  if (isClearlyNonBibleTopic(rawQuery)) {
    return {
      reply:
        lang === 'ne'
          ? 'जय मसी! म केवल पवित्र बाइबल र नेपाली बाइबल क्विजसँग सम्बन्धित प्रश्नहरूको मात्र उत्तर दिन्छु। कृपया बाइबलका पुस्तक, पद, वा क्विज (VIQ / DQ / HBQ) बारे सोध्नुहोस्।'
          : 'I am dedicated exclusively to the Holy Bible and the Nepali Bible Quiz App, so I cannot answer unrelated general topics. Please ask a Bible question, Scripture reference, or start a VIQ / DQ / HBQ quiz!',
      language: lang,
      sourceType: 'scope_guard',
      matches: [],
    };
  }

  await jonuSqliteDb.init();
  const allBooks = await jonuSqliteDb.getAllBooks();
  const bookMap = new Map<string, JonuSqliteBookRow>(allBooks.map((b) => [b.book_id, b]));
  if (allBooks.length === 0) {
    for (const b of INITIAL_BIBLE_BOOKS) {
      bookMap.set(b.book_id, {
        book_id: b.book_id,
        book_order: b.book_order,
        nepali_name: b.nepali_name,
        english_name: b.english_name,
        testament: b.testament,
        is_free: b.is_free ? 1 : 0,
        downloaded: b.is_free ? 1 : 0,
        content_version: b.content_version,
        updated_at: b.updated_at,
      });
    }
  }

  const detectedBookId = detectBookInQuery(rawQuery, Array.from(bookMap.values()));
  const detectedCategory = detectCategoryInQuery(rawQuery);
  const effectiveBookId =
    detectedBookId || (params.selectedBookId && params.selectedBookId !== 'ALL' ? params.selectedBookId : undefined);
  const effectiveCategory =
    detectedCategory || (params.selectedCategory && params.selectedCategory !== 'ALL' ? params.selectedCategory : undefined);

  const chapterVerse = extractChapterVerse(rawQuery);
  const baseTokens = tokenize(rawQuery);
  const normQuery = normalizeNepaliEnglish(rawQuery);
  const { tokens: expandedTokens, conceptIds: queryConcepts } = expandConceptTokens(baseTokens, normQuery);

  // Check if user asked a direct Scripture reference or topic across all 66 Bible books
  const explicitRefs = extractScriptureReferences(rawQuery, INITIAL_BIBLE_BOOKS, effectiveBookId);
  const directVerses: Array<JonuSqliteVerseRow & { book_nepali: string; book_english: string }> = [];
  const seenVerseIds = new Set<string>();

  if (!isChatQuizRequest(rawQuery)) {
    for (const ref of explicitRefs) {
      const rows = await jonuSqliteDb.getVersesByReference(
        ref.book_id,
        ref.chapter,
        ref.verseStart,
        ref.verseEnd
      );
      const bObj = bookMap.get(ref.book_id);
      for (const r of rows) {
        if (seenVerseIds.has(r.verse_id)) continue;
        seenVerseIds.add(r.verse_id);
        directVerses.push({
          ...r,
          book_nepali: bObj?.nepali_name || r.book_id,
          book_english: bObj?.english_name || r.book_id,
        });
      }
    }
  }

  // Pull SQLite Q&A candidates using LIKE prefilter, plus fallback to book/category pool
  let candidates: JonuSqliteQuestionRow[] = await jonuSqliteDb.searchQuestionsByLike(
    [...baseTokens, ...expandedTokens.slice(0, 4)],
    {
      bookId: effectiveBookId,
      category: effectiveCategory || 'ALL',
      limit: 120,
    }
  );

  // If user asked about a specific book + category without matching keywords (e.g., "उत्पत्ति पुस्तकबाट प्रश्न सोध"),
  // return questions from that book/category directly from SQLite!
  if (candidates.length === 0 && (effectiveBookId || effectiveCategory)) {
    candidates = await jonuSqliteDb.getQuestions({
      bookId: effectiveBookId || 'ALL',
      category: effectiveCategory || 'ALL',
    });
  }

  // If still empty with specific filters, broaden search across all downloaded questions
  if (candidates.length === 0) {
    candidates = await jonuSqliteDb.getQuestions({});
  }

  const scored: OfflineDatabaseMatch[] = [];
  const strongQuestionMatchIds = new Set<string>();
  for (const q of candidates) {
    const bInfo = bookMap.get(q.book_id);
    const qNorm = normalizeNepaliEnglish(`${q.question_text} ${q.chapter_ref || ''}`);
    const aNorm = normalizeNepaliEnglish(q.answer_text);
    const combinedNorm = `${qNorm} ${aNorm}`;
    const qTokens = tokenize(combinedNorm);
    const { conceptIds: rowConcepts } = expandConceptTokens(qTokens, combinedNorm);

    let score = 0;

    if (effectiveBookId && q.book_id === effectiveBookId) score += 22;
    if (effectiveCategory && q.category === effectiveCategory) score += 16;

    if (chapterVerse) {
      const refNorm = normalizeNepaliEnglish(q.chapter_ref || '');
      if (refNorm.includes(chapterVerse)) {
        score += 45;
      } else if (chapterVerse.includes(':')) {
        const chOnly = chapterVerse.split(':')[0];
        if (refNorm.includes(`${chOnly}:`) || refNorm.includes(`${chOnly}–`) || refNorm.includes(`${chOnly}-`)) {
          score += 18;
        }
      }
    }

    // Exact phrase bonus
    if (normQuery.length >= 4 && combinedNorm.includes(normQuery)) {
      score += 40;
    }

    // Base token overlap
    let tokenHits = 0;
    for (const qt of baseTokens) {
      if (qt.length < 2) continue;
      if (combinedNorm.includes(qt) || qTokens.some((rt) => isFuzzyTokenMatch(qt, rt))) {
        tokenHits += 1;
      }
    }
    score += tokenHits * 14;

    // Cross-lingual concept match bonus
    let conceptHits = 0;
    for (const cid of queryConcepts) {
      if (rowConcepts.has(cid)) conceptHits += 1;
    }
    score += conceptHits * 15;

    const exactPhraseHit = normQuery.length >= 4 && combinedNorm.includes(normQuery);
    // If user simply asked "ask me a question from Genesis / VIQ / DQ", allow direct book/category matches
    const isBrowseIntent =
      /सोध|प्रश्न|quiz|practice|अभ्यास|बनाउनुहोस्|देखाउनुहोस्|question/i.test(rawQuery);
    if (score > 0 && (tokenHits > 0 || conceptHits > 0 || chapterVerse || (isBrowseIntent && (effectiveBookId || effectiveCategory)))) {
      if (exactPhraseHit || tokenHits >= 3) {
        strongQuestionMatchIds.add(q.question_id);
      }
      scored.push({
        question_id: q.question_id,
        book_id: q.book_id,
        book_nepali: bInfo?.nepali_name || (q.book_id === 'whole_bible' ? 'सम्पूर्ण बाइबल' : q.book_id),
        book_english: bInfo?.english_name || (q.book_id === 'whole_bible' ? 'Whole Bible' : q.book_id),
        category: q.category,
        question_number: q.question_number,
        chapter_ref: q.chapter_ref || undefined,
        question_text: q.question_text,
        answer_text: q.answer_text,
        relevance_score: score,
      });
    }
  }

  scored.sort((a, b) => b.relevance_score - a.relevance_score || a.question_number - b.question_number);
  const topMatches = scored.slice(0, 5);
  const topIsStrongQuestionMatch =
    topMatches.length > 0 && strongQuestionMatchIds.has(topMatches[0].question_id);

  // If user asked a direct Scripture reference (e.g., "John 3:16" / "भजनसंग्रह २३") and not an exact VIQ/DQ question, return verses first
  if (directVerses.length > 0 && !isChatQuizRequest(rawQuery) && !topIsStrongQuestionMatch) {
    const firstV = directVerses[0];
    const headerRefNe = `${firstV.book_nepali} ${toNepaliDigits(firstV.chapter)}${
      directVerses.length === 1
        ? `:${toNepaliDigits(firstV.verse)}`
        : `:${toNepaliDigits(firstV.verse)}–${toNepaliDigits(directVerses[directVerses.length - 1].verse)}`
    }`;
    const headerRefEn = `${firstV.book_english} ${firstV.chapter}${
      directVerses.length === 1
        ? `:${firstV.verse}`
        : `:${firstV.verse}-${directVerses[directVerses.length - 1].verse}`
    }`;

    const lines: string[] = [];
    if (lang === 'ne') {
      lines.push(`${headerRefNe} (${headerRefEn}):`);
      for (const v of directVerses.slice(0, 8)) {
        lines.push(`${toNepaliDigits(v.chapter)}:${toNepaliDigits(v.verse)} ${v.text}`);
      }
      lines.push(`\n(${BIBLICA_NPIONCB_ATTRIBUTION})`);
    } else {
      lines.push(`${headerRefEn} (${headerRefNe}):`);
      for (const v of directVerses.slice(0, 8)) {
        lines.push(`${v.chapter}:${v.verse} ${v.text}`);
      }
      lines.push(`\n(${BIBLICA_NPIONCB_ATTRIBUTION})`);
    }

    return {
      reply: lines.join('\n'),
      language: lang,
      sourceType: 'database_verified',
      matches: topMatches,
      detectedBookId: firstV.book_id,
      detectedCategory,
    };
  }

  // Topical Bible verse search across all 66 books (used when no exact citation or to support Q&As)
  let topicVerses: Array<JonuSqliteVerseRow & { book_nepali: string; book_english: string; score: number }> = [];
  if (!isChatQuizRequest(rawQuery)) {
    const searchTokens = expandQueryToNepaliTokens(rawQuery);
    if (searchTokens.length > 0) {
      const candidateVerses = await jonuSqliteDb.searchBibleVersesByTerms(searchTokens, {
        bookId: effectiveBookId,
        limit: 120,
      });
      topicVerses = candidateVerses
        .map((v) => {
          const bObj = bookMap.get(v.book_id);
          let vScore = 0;
          for (const tok of searchTokens) {
            if (v.normalized_text.includes(tok)) {
              vScore += tok.length >= 4 ? 4 : 2;
            }
          }
          if (effectiveBookId && v.book_id === effectiveBookId) vScore += 5;
          return {
            ...v,
            book_nepali: bObj?.nepali_name || v.book_id,
            book_english: bObj?.english_name || v.book_id,
            score: vScore,
          };
        })
        .filter((v) => v.score > 0)
        .sort((a, b) => b.score - a.score || a.chapter - b.chapter || a.verse - b.verse)
        .slice(0, 5);
    }
  }

  // If user asked for a specific book whose VIQ/DQ quiz bundle isn't downloaded yet AND no topic verses found
  if (effectiveBookId && topMatches.length === 0 && topicVerses.length === 0) {
    const bookQuestions = await jonuSqliteDb.getQuestions({ bookId: effectiveBookId });
    const verseTotal = await jonuSqliteDb.getBibleVersesCount();
    if (bookQuestions.length === 0 && verseTotal === 0) {
      const targetBook = bookMap.get(effectiveBookId);
      const bookLabel = targetBook
        ? `${targetBook.nepali_name} (${targetBook.english_name})`
        : effectiveBookId;
      return {
        reply:
          lang === 'ne'
            ? `📚 "${bookLabel}" पुस्तक अहिले तपाईंको डिभाइसमा अफलाइन डाउनलोड गरिएको छैन। कृपया "All Bible Books" बाट "${bookLabel}" डाउनलोड गर्नुहोस्।`
            : `📚 "${bookLabel}" quiz bundle has not been downloaded offline yet. Please download "${bookLabel}" from "All Bible Books".`,
        language: lang,
        sourceType: 'not_downloaded',
        matches: [],
        detectedBookId: effectiveBookId,
        detectedCategory,
      };
    }
  }

  // If no strong VIQ/DQ/HBQ quiz match (or only a weak <22 single-token hit while Scripture has strong multi-keyword match),
  // answer using verified Nepali Bible verses across all 66 books!
  const shouldPreferTopicalVerses =
    !isChatQuizRequest(rawQuery) &&
    topicVerses.length > 0 &&
    (topMatches.length === 0 || (topMatches[0].relevance_score < 22 && topicVerses[0].score >= 8));

  if (shouldPreferTopicalVerses || topMatches.length === 0) {
    if (topicVerses.length > 0) {
      const bestV = topicVerses[0];
      const rawText = bestV.text.trim();
      let focused = rawText;
      if (rawText.length > 180) {
        const clauses = rawText.split(/(?<=[।;?!])\s+/).filter(Boolean);
        const searchTerms = expandQueryToNepaliTokens(rawQuery);
        if (clauses.length > 1 && searchTerms.length > 0) {
          let bestClause = clauses[0];
          let bestClauseScore = -1;
          for (const cl of clauses) {
            const clNorm = normalizeNepaliEnglish(cl);
            let sc = 0;
            for (const term of searchTerms) {
              if (clNorm.includes(normalizeNepaliEnglish(term))) sc += 1;
            }
            if (sc > bestClauseScore) {
              bestClauseScore = sc;
              bestClause = cl;
            }
          }
          focused = bestClause;
        }
      }
      const refLine =
        lang === 'ne'
          ? `(सन्दर्भ: ${bestV.book_nepali} ${toNepaliDigits(bestV.chapter)}:${toNepaliDigits(bestV.verse)})`
          : `(Ref: ${bestV.book_english} ${bestV.chapter}:${bestV.verse} · ${bestV.book_nepali})`;

      return {
        reply: `${focused}\n\n${refLine}`,
        language: lang,
        sourceType: 'database_verified',
        matches: [],
        detectedBookId: bestV.book_id,
        detectedCategory,
      };
    }

    return {
      reply:
        lang === 'ne'
          ? 'जय मसी! तपाईंको प्रश्नसँग मिल्ने पद वा उत्तर अहिले स्थानीय SQLite डाटाबेसमा भेटिएन। कृपया पुस्तक र अध्याय:पद (जस्तै: यूहन्ना ३:१६, भजनसंग्रह २३, उत्पत्ति १:१, रोमी ८:२८) वा नेपाली/अङ्ग्रेजी बाइबल शब्द लेखेर सोध्नुहोस्।'
          : 'No exact verse or quiz match was found in local SQLite for that phrasing. Try any Bible reference across all 66 books (e.g. John 3:16, Psalm 23, Romans 8:28, Genesis 1:1) or Nepali/English Bible keywords!',
      language: lang,
      sourceType: 'no_match',
      matches: [],
      detectedBookId: effectiveBookId,
      detectedCategory,
    };
  }

  const best = topMatches[0];

  // If user asked Jonu to quiz/test them in chat, pose a question without spoiling the answer
  if (isChatQuizRequest(rawQuery)) {
    const picked = topMatches[Math.floor(Math.random() * topMatches.length)] || best;
    const diff = classifyQuestionDifficulty(picked);
    const diffLabel =
      lang === 'ne'
        ? diff === 'easy'
          ? 'सजिलो (Easy)'
          : diff === 'medium'
          ? 'मध्यम (Medium)'
          : 'कठिन (Hard)'
        : diff === 'easy'
        ? 'Easy'
        : diff === 'medium'
        ? 'Medium'
        : 'Hard';

    const promptLines =
      lang === 'ne'
        ? [
            `📝 [क्विज प्रश्न · ${picked.book_nepali} (${picked.book_english}) · ${picked.category} #${picked.question_number} · ${diffLabel}]`,
            '',
            `प्रश्न: ${picked.question_text}`,
            '',
            'कृपया तल आफ्नो उत्तर लेखेर पठाउनुहोस् — म तपाईंको उत्तर जाँच गरी सही/आंशिक मूल्याङ्कन, बाइबल सन्दर्भ र व्याख्या दिनेछु!',
          ]
        : [
            `📝 [Quiz Question · ${picked.book_english} (${picked.book_nepali}) · ${picked.category} #${picked.question_number} · ${diffLabel}]`,
            '',
            `Question: ${picked.question_text}`,
            '',
            'Type your answer below — I will check it offline, grade partial answers, and show the Scripture reference & explanation!',
          ];

    return {
      reply: promptLines.join('\n'),
      language: lang,
      sourceType: 'quiz_prompt',
      matches: [picked],
      activeQuestion: picked,
      detectedBookId: effectiveBookId,
      detectedCategory,
    };
  }

  const refText = best.chapter_ref || `${best.category} #${best.question_number}`;
  const conciseReply =
    lang === 'ne'
      ? `${best.answer_text}\n\n(सन्दर्भ: ${best.book_nepali} · ${refText})`
      : `${best.answer_text}\n\n(Ref: ${best.book_english} · ${refText})`;

  return {
    reply: conciseReply,
    language: lang,
    sourceType: 'database_verified',
    matches: topMatches,
    detectedBookId: effectiveBookId,
    detectedCategory,
  };
}

export function generateOfflineExplanation(params: {
  question: Pick<JonuSqliteQuestionRow, 'question_text' | 'answer_text' | 'book_id' | 'category' | 'question_number'> & {
    chapter_ref?: string;
  };
  bookNameNepali?: string;
  bookNameEnglish?: string;
  language?: 'ne' | 'en';
}): string {
  const lang = params.language || 'ne';
  const bookLabel = `${params.bookNameNepali || params.question.book_id} (${params.bookNameEnglish || params.question.book_id})`;
  const catDescNe =
    params.question.category === 'VIQ'
      ? 'अति महत्वपूर्ण संक्षिप्त प्रश्न (VIQ)'
      : params.question.category === 'DQ'
      ? 'विस्तृत व्याख्यात्मक प्रश्न (DQ)'
      : 'सम्पूर्ण बाइबल क्विज (HBQ)';
  const catDescEn =
    params.question.category === 'VIQ'
      ? 'Very Important Short Fact (VIQ)'
      : params.question.category === 'DQ'
      ? 'Detailed Study Question (DQ)'
      : 'Whole Bible Overview (HBQ)';
  const refNote = params.question.chapter_ref
    ? lang === 'ne'
      ? `यस उत्तरको बाइबल आधार ${params.question.chapter_ref} मा आधारित छ।`
      : `This verified answer is grounded directly in ${params.question.chapter_ref}.`
    : lang === 'ne'
    ? `यो प्रमाणित उत्तर ${bookLabel} को स्थानीय प्रश्न बैंकमा सुरक्षित छ।`
    : `This verified answer is stored in your local ${bookLabel} question bank.`;

  return lang === 'ne'
    ? `${bookLabel} · ${catDescNe} #${params.question.question_number}। ${refNote} मुख्य बुँदा: ${params.question.answer_text}`
    : `${bookLabel} · ${catDescEn} #${params.question.question_number}. ${refNote} Verified Summary: ${params.question.answer_text}`;
}

export function evaluateOfflineAnswer(params: {
  userAnswer: string;
  question: Pick<JonuSqliteQuestionRow, 'question_text' | 'answer_text' | 'book_id' | 'category' | 'question_number'> & {
    chapter_ref?: string;
  };
  bookNameNepali?: string;
  bookNameEnglish?: string;
  language?: 'ne' | 'en';
}): OfflineAnswerEvaluation {
  const lang = params.language || detectQueryLanguage(params.userAnswer, 'auto');
  const userNorm = normalizeNepaliEnglish(params.userAnswer);
  const refNorm = normalizeNepaliEnglish(params.question.answer_text);
  const refText = params.question.chapter_ref
    ? `${params.bookNameNepali || params.question.book_id} (${params.bookNameEnglish || params.question.book_id}) · ${params.question.chapter_ref}`
    : `${params.bookNameNepali || params.question.book_id} (${params.bookNameEnglish || params.question.book_id}) · ${params.question.category} #${params.question.question_number}`;
  const explanation = generateOfflineExplanation({
    question: params.question,
    bookNameNepali: params.bookNameNepali,
    bookNameEnglish: params.bookNameEnglish,
    language: lang,
  });

  if (!userNorm || userNorm.length < 1) {
    return {
      verdict: 'incorrect',
      score: 0,
      feedback: lang === 'ne' ? 'कृपया उत्तर लेख्नुहोस्।' : 'Please enter an answer.',
      explanation,
      matchedPoints: [],
      missingPoints: [],
      referenceText: refText,
    };
  }

  // Exact or strong normalized containment check
  if (userNorm === refNorm || (userNorm.length >= 8 && refNorm.includes(userNorm) && userNorm.length >= refNorm.length * 0.65)) {
    return {
      verdict: 'correct',
      score: 100,
      feedback:
        lang === 'ne'
          ? 'उत्कृष्ट! तपाईंको उत्तर पूर्ण रूपमा सही छ।'
          : 'Excellent! Your answer is completely correct.',
      explanation,
      matchedPoints: [params.question.answer_text],
      missingPoints: [],
      referenceText: refText,
    };
  }

  const userBaseTokens = tokenize(params.userAnswer);
  const coreAnswerText = params.question.answer_text.replace(/\([^)]*\)/g, ' ');
  const coreBaseTokens = tokenize(coreAnswerText);
  const refBaseTokens = coreBaseTokens.length >= 1 ? coreBaseTokens : tokenize(params.question.answer_text);

  // Deduplicate key reference tokens (excluding words already repeated verbatim in the question text)
  const questionTokensSet = new Set(tokenize(params.question.question_text));
  const coreRefTokens = refBaseTokens.filter((t) => !questionTokensSet.has(t));
  const targetTokens = coreRefTokens.length >= 1 ? coreRefTokens : refBaseTokens;

  // Also check parenthetical explanatory synonyms (e.g. "गोफेर (सल्ला वा देवदारु जस्तो मजबुत)" -> accepts सल्ला/देवदारु)
  const parenNotes: string[] = [];
  const parenRegex = /\(([^)]+)\)/g;
  let pMatch: RegExpExecArray | null = parenRegex.exec(params.question.answer_text);
  while (pMatch) {
    parenNotes.push(...tokenize(pMatch[1]));
    pMatch = parenRegex.exec(params.question.answer_text);
  }

  const { tokens: userExpanded, conceptIds: userConcepts } = expandConceptTokens(userBaseTokens, userNorm);
  const matchedPoints: string[] = [];
  const missingPoints: string[] = [];

  for (const rt of Array.from(new Set(targetTokens))) {
    const rtConcepts = CONCEPT_GROUP_MAP.get(rt);
    const directMatch =
      userNorm.includes(rt) ||
      userExpanded.some((ut) => isFuzzyTokenMatch(ut, rt));
    const conceptMatch = rtConcepts !== undefined && userConcepts.has(rtConcepts);

    if (directMatch || conceptMatch) {
      matchedPoints.push(rt);
    } else {
      missingPoints.push(rt);
    }
  }

  // If user gave a recognized parenthetical alternative/explanation when target wasn't matched directly
  if (matchedPoints.length === 0 && parenNotes.length > 0 && userBaseTokens.length > 0) {
    const parenHits = userBaseTokens.filter((ut) => parenNotes.some((pn) => isFuzzyTokenMatch(ut, pn)));
    if (parenHits.length >= 1) {
      matchedPoints.push(...parenHits);
    }
  }

  const uniqueRefCount = Math.max(1, Array.from(new Set(targetTokens)).length);
  let coverage = matchedPoints.length / uniqueRefCount;

  // Small tolerance when user hits almost all key points (e.g. 2/3 -> ~75%) with concise alternative wording
  if (uniqueRefCount >= 3 && matchedPoints.length >= 2 && coverage >= 0.66) {
    coverage = Math.max(coverage, 0.78);
  }

  const score = Math.min(100, Math.round(coverage * 100));

  if (score >= 75) {
    return {
      verdict: 'correct',
      score,
      feedback:
        lang === 'ne'
          ? 'स्याबास! तपाईंको उत्तर सही छ (वैकल्पिक शब्दावली वा मुख्य तथ्य मिलेको छ)।'
          : 'Well done! Your answer matches the core biblical fact (alternative wording accepted).',
      explanation,
      matchedPoints,
      missingPoints,
      referenceText: refText,
    };
  }

  if (
    score >= 30 ||
    (matchedPoints.length >= 2 && score >= 25) ||
    (matchedPoints.length >= 1 && uniqueRefCount <= 5 && score >= 20)
  ) {
    return {
      verdict: 'partially_correct',
      score: Math.max(35, score),
      feedback:
        lang === 'ne'
          ? `आंशिक रूपमा सही! तपाईंले मुख्य कुरा बुझ्नुभएको छ, तर पूर्ण उत्तरका केही बुँदाहरू छुटेका छन्।`
          : `Partially correct! You got key part(s) right, though a few details from the full answer were missed.`,
      explanation,
      matchedPoints,
      missingPoints: missingPoints.slice(0, 6),
      referenceText: refText,
    };
  }

  return {
    verdict: 'incorrect',
    score,
    feedback:
      lang === 'ne'
        ? 'यो उत्तर मिलेन। तल दिइएको प्रमाणित उत्तर, व्याख्या र बाइबल सन्दर्भ हेर्नुहोस्।'
        : 'Not quite right. Please review the verified answer, explanation, and Scripture reference below.',
    explanation,
    matchedPoints,
    missingPoints: missingPoints.slice(0, 6),
    referenceText: refText,
  };
}

export function generateOfflineHint(params: {
  question: Pick<JonuSqliteQuestionRow, 'book_id' | 'category' | 'chapter_ref' | 'answer_text'>;
  level: 1 | 2;
  bookNameNepali?: string;
  bookNameEnglish?: string;
  language?: 'ne' | 'en';
}): string {
  const lang = params.language || 'ne';
  const bookLabel = `${params.bookNameNepali || params.question.book_id} (${params.bookNameEnglish || params.question.book_id})`;

  if (params.level === 1) {
    if (params.question.chapter_ref) {
      return lang === 'ne'
        ? `संकेत १ (सन्दर्भ): पुस्तक ${bookLabel} · ${params.question.category} · बाइबल सन्दर्भ: ${params.question.chapter_ref}`
        : `Hint 1 (Reference): Book ${bookLabel} · ${params.question.category} · Scripture: ${params.question.chapter_ref}`;
    }
    return lang === 'ne'
      ? `संकेत १: यो प्रश्न ${bookLabel} (${params.question.category}) बाट हो।`
      : `Hint 1: This question is from ${bookLabel} (${params.question.category}).`;
  }

  // Level 2: Show masked clue keywords from official answer
  const tokens = tokenize(params.question.answer_text).slice(0, 4);
  const clues = tokens.map((tok) => {
    const chars = Array.from(tok);
    if (chars.length <= 2) return `${chars[0]}…`;
    return `${chars.slice(0, 2).join('')}${'•'.repeat(Math.min(4, chars.length - 2))}`;
  });

  return lang === 'ne'
    ? `संकेत २ (शब्द संकेत): ${clues.join('  ')} (जम्मा मुख्य शब्द: ${tokenize(params.question.answer_text).length})`
    : `Hint 2 (Word Clue): ${clues.join('  ')} (${tokenize(params.question.answer_text).length} key words)`;
}
