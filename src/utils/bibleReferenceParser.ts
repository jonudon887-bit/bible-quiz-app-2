import { INITIAL_BIBLE_BOOKS } from '../data/bibleBooksData.ts';
import type { BibleBook } from '../types.ts';

export const BIBLICA_NPIONCB_ATTRIBUTION =
  'Biblica® नेपाली समकालीन सर्वसुलभ संस्करण™ · प्रतिलिपि अधिकार © 1998, 2006, 2021, 2024 Biblica, Inc. · CC BY-SA 4.0 · www.biblica.com · open.bible';

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

export function toAsciiDigits(text: string): string {
  return String(text || '').replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

export function toNepaliDigits(num: number | string): string {
  return String(num).replace(/\d/g, (d) => DEVANAGARI_DIGITS[Number(d)] || d);
}

export function normalizeNepaliSearchString(text: string): string {
  return toAsciiDigits(String(text || '').normalize('NFC'))
    .replace(/[\u200c\u200d]/g, '')
    .replace(/[।.,!?;:"'“”‘’()[\]{}\-–—/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const EXTRA_BOOK_ALIASES: Record<string, string[]> = {
  genesis: ['gen', 'उत्पत्ती'],
  exodus: ['exo', 'exod', 'प्रस्थान'],
  leviticus: ['lev', 'लेवी', 'लेवीको'],
  numbers: ['num', 'गन्ती'],
  deuteronomy: ['deu', 'deut', 'व्यवस्था'],
  joshua: ['jos', 'josh', 'यहोशु', 'यहोशू'],
  judges: ['jdg', 'judg', 'न्यायकर्ता', 'न्यायकर्ताहरू'],
  ruth: ['rut', 'रूथ', 'रुथ'],
  '1_samuel': ['1sa', '1 sam', '1 samuel', '१ शमुएल', '१ शमूएल', 'पहिलो शमूएल'],
  '2_samuel': ['2sa', '2 sam', '2 samuel', '२ शमुएल', '२ शमूएल', 'दोस्रो शमूएल'],
  '1_kings': ['1ki', '1 kgs', '1 kings', '१ राजा', '१ राजाहरू', 'पहिलो राजा'],
  '2_kings': ['2ki', '2 kgs', '2 kings', '२ राजा', '२ राजाहरू', 'दोस्रो राजा'],
  '1_chronicles': ['1ch', '1 chr', '1 chronicles', '१ इतिहास', 'पहिलो इतिहास'],
  '2_chronicles': ['2ch', '2 chr', '2 chronicles', '२ इतिहास', 'दोस्रो इतिहास'],
  ezra: ['ezr', 'एज्रा'],
  nehemiah: ['neh', 'नहेम्याह'],
  esther: ['est', 'एस्तर'],
  job: ['job', 'अय्यूब', 'अय्युब'],
  psalms: ['psa', 'ps', 'psalm', 'psalms', 'भजन', 'भजनसंग्रह', 'भजनसङ्ग्रह', 'भजन संग्रह'],
  proverbs: ['pro', 'prov', 'हितोपदेश'],
  ecclesiastes: ['ecc', 'eccl', 'उपदेशक'],
  song_of_solomon: ['sol', 'sng', 'song of songs', 'श्रेष्ठगीत', 'सोलोमनको गीत'],
  isaiah: ['isa', 'यशैया'],
  jeremiah: ['jer', 'यर्मिया'],
  lamentations: ['lam', 'विलाप', 'विलापगीत'],
  ezekiel: ['eze', 'ezk', 'इजकिएल'],
  daniel: ['dan', 'दानियल'],
  hosea: ['hos', 'होशे'],
  joel: ['joe', 'jol', 'योएल'],
  amos: ['amo', 'आमोस'],
  obadiah: ['oba', 'ओबदिया'],
  jonah: ['jon', 'योना'],
  micah: ['mic', 'मीका'],
  nahum: ['nah', 'nam', 'नहूम', 'नहुम'],
  habakkuk: ['hab', 'हबकूक', 'हबकुक'],
  zephaniah: ['zep', 'सपन्याह'],
  haggai: ['hag', 'हाग्गै'],
  zechariah: ['zec', 'zech', 'जकरिया'],
  malachi: ['mal', 'मलाकी'],
  matthew: ['mat', 'matt', 'मत्ती'],
  mark: ['mar', 'mrk', 'मर्कूस', 'मर्कुस'],
  luke: ['luk', 'लूका', 'लुका'],
  john: ['joh', 'jhn', 'यूहन्ना', 'युहन्ना'],
  acts: ['act', 'प्रेरित', 'प्रेरितका काम', 'प्रेरितहरूको काम'],
  romans: ['rom', 'रोमी'],
  '1_corinthians': ['1co', '1 cor', '1 corinthians', '१ कोरिन्थी', '१ कोरिन्थीहरू'],
  '2_corinthians': ['2co', '2 cor', '2 corinthians', '२ कोरिन्थी', '२ कोरिन्थीहरू'],
  galatians: ['gal', 'गलाती'],
  ephesians: ['eph', 'एफिसी'],
  philippians: ['phi', 'php', 'phil', 'फिलिप्पी'],
  colossians: ['col', 'कलस्सी'],
  '1_thessalonians': ['1th', '1 thess', '1 thessalonians', '१ थेसलोनिकी'],
  '2_thessalonians': ['2th', '2 thess', '2 thessalonians', '२ थेसलोनिकी'],
  '1_timothy': ['1ti', '1 tim', '1 timothy', '१ तिमोथी'],
  '2_timothy': ['2ti', '2 tim', '2 timothy', '२ तिमोथी'],
  titus: ['tit', 'तीतस', 'तितस'],
  philemon: ['phm', 'phlm', 'फिलेमोन'],
  hebrews: ['heb', 'हिब्रू', 'हिब्रु'],
  james: ['jam', 'jas', 'याकूब', 'याकुब'],
  '1_peter': ['1pe', '1 pet', '1 peter', '१ पत्रुस'],
  '2_peter': ['2pe', '2 pet', '2 peter', '२ पत्रुस'],
  '1_john': ['1jo', '1jn', '1 jn', '1 john', '१ यूहन्ना', '१ युहन्ना'],
  '2_john': ['2jo', '2jn', '2 jn', '2 john', '२ यूहन्ना', '२ युहन्ना'],
  '3_john': ['3jo', '3jn', '3 jn', '3 john', '३ यूहन्ना', '३ युहन्ना'],
  jude: ['jud', 'यहूदा', 'यहुदा'],
  revelation: ['rev', 'प्रकाश', 'प्रकाशको पुस्तक'],
};

interface BookAliasEntry {
  book_id: string;
  alias: string;
}

let cachedAliases: BookAliasEntry[] | null = null;

function getSortedBookAliases(books: BibleBook[] = INITIAL_BIBLE_BOOKS): BookAliasEntry[] {
  if (cachedAliases && books === INITIAL_BIBLE_BOOKS) return cachedAliases;
  const entries: BookAliasEntry[] = [];
  for (const b of books) {
    if (b.book_id === 'whole_bible') continue;
    const rawSet = new Set<string>([
      toAsciiDigits(b.nepali_name.toLowerCase()),
      b.english_name.toLowerCase(),
      b.book_id.replace(/_/g, ' '),
      ...(EXTRA_BOOK_ALIASES[b.book_id] || []).map((a) => toAsciiDigits(a.toLowerCase())),
    ]);
    for (const alias of rawSet) {
      if (alias.trim().length >= 2) {
        entries.push({ book_id: b.book_id, alias: alias.trim() });
      }
    }
  }
  entries.sort((a, b) => b.alias.length - a.alias.length);
  if (books === INITIAL_BIBLE_BOOKS) cachedAliases = entries;
  return entries;
}

export interface ParsedScriptureRef {
  book_id: string;
  chapter: number;
  verseStart?: number;
  verseEnd?: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts all explicit Bible references from a Nepali or English query, e.g.:
 * - "John 3:16" / "यूहन्ना ३:१६"
 * - "Psalm 23:1-6" / "भजन २३"
 * - "1 Corinthians 13" / "१ कोरिन्थी १३:४-७"
 * - "Romans 8 verse 28"
 */
export function extractScriptureReferences(
  query: string,
  books: BibleBook[] = INITIAL_BIBLE_BOOKS,
  preferredBookId?: string
): ParsedScriptureRef[] {
  const norm = toAsciiDigits(String(query || '').normalize('NFC').replace(/[\u200c\u200d]/g, '').toLowerCase());
  const aliases = getSortedBookAliases(books);
  const results: ParsedScriptureRef[] = [];
  const seen = new Set<string>();

  for (const { book_id, alias } of aliases) {
    // Match "<alias> [अध्याय|chapter]? <chap>[:|.|,|पद|verse <v1>[-<v2>]]"
    const boundaryBefore = /^[a-z0-9]/.test(alias) ? '(?:^|[^a-z0-9])' : '(?:^|\\s|["\'(])';
    const re = new RegExp(
      `${boundaryBefore}${escapeRegExp(alias)}(?:को|मा|अध्याय)?\\s*(?:अध्याय|chapter|ch\\.?)?\\s*(\\d{1,3})(?:\\s*[:.,]\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?|\\s+(?:पद|verse|v\\.?)\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?)?`,
      'gi'
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm)) !== null) {
      const chapter = Number(m[1]);
      if (!chapter || chapter < 1 || chapter > 150) continue;
      const vStartRaw = m[2] || m[4];
      const vEndRaw = m[3] || m[5];
      const verseStart = vStartRaw ? Number(vStartRaw) : undefined;
      const verseEnd = vEndRaw ? Number(vEndRaw) : verseStart;
      const key = `${book_id}:${chapter}:${verseStart || 0}:${verseEnd || 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ book_id, chapter, verseStart, verseEnd });
      }
    }
  }

  // If user already selected a specific book context and typed bare "3:16" or "अध्याय १ पद ५"
  if (results.length === 0 && preferredBookId && preferredBookId !== 'ALL' && preferredBookId !== 'whole_bible') {
    const bareMatch = norm.match(/\b(\d{1,3})\s*[:.]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\b/);
    if (bareMatch) {
      const chapter = Number(bareMatch[1]);
      const verseStart = Number(bareMatch[2]);
      const verseEnd = bareMatch[3] ? Number(bareMatch[3]) : verseStart;
      if (chapter >= 1 && chapter <= 150) {
        results.push({ book_id: preferredBookId, chapter, verseStart, verseEnd });
      }
    } else {
      const chapOnly = norm.match(/(?:अध्याय|chapter)\s*(\d{1,3})/i);
      if (chapOnly) {
        const chapter = Number(chapOnly[1]);
        if (chapter >= 1 && chapter <= 150) {
          results.push({ book_id: preferredBookId, chapter });
        }
      }
    }
  }

  return results;
}

export function detectBookMention(
  query: string,
  books: BibleBook[] = INITIAL_BIBLE_BOOKS
): string | undefined {
  const norm = toAsciiDigits(String(query || '').normalize('NFC').replace(/[\u200c\u200d]/g, '').toLowerCase());
  for (const { book_id, alias } of getSortedBookAliases(books)) {
    const boundaryBefore = /^[a-z0-9]/.test(alias) ? '(?:^|[^a-z0-9])' : '(?:^|\\s|["\'(।,])';
    const boundaryAfter = /^[a-z0-9]/.test(alias) ? '(?:$|[^a-z0-9])' : '(?:$|\\s|[।,?.!:"\')कोमा])';
    const re = new RegExp(`${boundaryBefore}${escapeRegExp(alias)}${boundaryAfter}`, 'i');
    if (re.test(norm)) {
      return book_id;
    }
  }
  return undefined;
}

// Bilingual English -> Nepali Bible vocabulary map so English topical questions retrieve Nepali Bible verses accurately
export const EN_TO_NE_BIBLE_TERMS: Array<[string, string[]]> = [
  ['god', ['परमेश्वर', 'परमप्रभु']],
  ['lord', ['प्रभु', 'परमप्रभु']],
  ['jesus', ['येशू', 'ख्रीष्ट']],
  ['christ', ['ख्रीष्ट', 'मसीह']],
  ['holy spirit', ['पवित्र आत्मा']],
  ['spirit', ['आत्मा']],
  ['love', ['प्रेम']],
  ['faith', ['विश्वास']],
  ['grace', ['अनुग्रह']],
  ['mercy', ['कृपा', 'दया']],
  ['salvation', ['मुक्ति', 'उद्धार']],
  ['savior', ['मुक्तिदाता']],
  ['sin', ['पाप']],
  ['forgive', ['क्षमा']],
  ['forgiveness', ['क्षमा']],
  ['repent', ['पश्चात्ताप']],
  ['prayer', ['प्रार्थना']],
  ['pray', ['प्रार्थना']],
  ['peace', ['शान्ति']],
  ['joy', ['आनन्द']],
  ['hope', ['आशा']],
  ['heaven', ['स्वर्ग', 'आकाशमण्डल']],
  ['earth', ['पृथ्वी']],
  ['kingdom', ['राज्य']],
  ['shepherd', ['गोठाला', 'गोठालो']],
  ['sheep', ['भेडा']],
  ['light', ['उज्यालो', 'ज्योति']],
  ['truth', ['सत्य']],
  ['word', ['वचन']],
  ['law', ['व्यवस्था']],
  ['commandment', ['आज्ञा']],
  ['creation', ['सृष्टि']],
  ['created', ['सृष्टि']],
  ['flood', ['जलप्रलय', 'बाढी']],
  ['ark', ['जहाज', 'सन्दुक']],
  ['covenant', ['करार']],
  ['cross', ['क्रूस']],
  ['resurrection', ['पुनरुत्थान']],
  ['eternal life', ['अनन्त जीवन']],
  ['eternal', ['अनन्त']],
  ['wisdom', ['बुद्धि']],
  ['righteous', ['धार्मिक']],
  ['righteousness', ['धार्मिकता']],
  ['commandments', ['आज्ञाहरू', 'आज्ञा']],
  ['beatitudes', ['धन्य']],
  ['blessed', ['धन्य']],
  ['baptism', ['बप्तिस्मा']],
  ['abraham', ['अब्राहाम']],
  ['moses', ['मोशा']],
  ['david', ['दाऊद']],
  ['noah', ['नूह']],
  ['paul', ['पावल']],
  ['peter', ['पत्रुस']],
  ['mary', ['मरियम']],
  ['adam', ['आदम']],
  ['eve', ['हव्वा']],
  ['elijah', ['एलिया']],
  ['daniel', ['दानियल']],
  ['solomon', ['सोलोमन']],
  ['jerusalem', ['यरूशलेम']],
  ['israel', ['इस्राएल']],
  ['church', ['मण्डली']],
  ['prophet', ['अगमवक्ता']],
  ['angel', ['स्वर्गदूत']],
  ['miracle', ['चमत्कार']],
  ['armor', ['हातहतियार']],
  ['fruit', ['फल']],
  ['fasting', ['उपवास']],
];

export function expandQueryToNepaliTokens(query: string): string[] {
  const norm = toAsciiDigits(String(query || '').normalize('NFC').replace(/[\u200c\u200d]/g, '').toLowerCase());
  const out = new Set<string>();

  // Extract meaningful Nepali Devanagari tokens
  const devTokens = norm.match(/[\u0900-\u097F]{2,}/g) || [];
  const stopNe = new Set([
    'के', 'को', 'का', 'की', 'मा', 'ले', 'लाई', 'बाट', 'छ', 'छन्', 'थियो', 'थिए', 'हो', 'हुन्',
    'भने', 'भनी', 'अनि', 'तर', 'र', 'वा', 'यो', 'त्यो', 'कुन', 'कसरी', 'किन', 'कति', 'सबै',
    'गरे', 'भयो', 'गर्नुभयो', 'दिनुभयो', 'भन्नुभयो', 'हुनुभयो', 'हुनुहुन्छ', 'गर्ने', 'भएको',
    'अनुसार', 'बारे', 'बारेमा', 'बताउनुहोस्', 'बुझाउनुहोस्', 'भन्नुहोस्', 'पद', 'अध्याय', 'पुस्तक',
  ]);
  for (const tok of devTokens) {
    if (stopNe.has(tok)) continue;
    out.add(tok);
    const stem = tok.replace(/(लाई|बाट|माथि|हरू|को|का|की|ले|मा)$/, '');
    if (stem.length >= 3 && stem !== tok && !stopNe.has(stem)) {
      out.add(stem);
    }
  }

  // Expand English biblical terms into Nepali Devanagari keywords
  for (const [enTerm, neEquivs] of EN_TO_NE_BIBLE_TERMS) {
    const re = new RegExp(`\\b${escapeRegExp(enTerm)}\\b`, 'i');
    if (re.test(norm)) {
      for (const ne of neEquivs) out.add(ne);
    }
  }

  return Array.from(out).slice(0, 12);
}
