import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const USFM_TO_BOOK_ID: Record<string, string> = {
  GEN: 'genesis',
  EXO: 'exodus',
  LEV: 'leviticus',
  NUM: 'numbers',
  DEU: 'deuteronomy',
  JOS: 'joshua',
  JDG: 'judges',
  RUT: 'ruth',
  '1SA': '1_samuel',
  '2SA': '2_samuel',
  '1KI': '1_kings',
  '2KI': '2_kings',
  '1CH': '1_chronicles',
  '2CH': '2_chronicles',
  EZR: 'ezra',
  NEH: 'nehemiah',
  EST: 'esther',
  JOB: 'job',
  PSA: 'psalms',
  PRO: 'proverbs',
  ECC: 'ecclesiastes',
  SOL: 'song_of_solomon',
  SNG: 'song_of_solomon',
  ISA: 'isaiah',
  JER: 'jeremiah',
  LAM: 'lamentations',
  EZE: 'ezekiel',
  EZK: 'ezekiel',
  DAN: 'daniel',
  HOS: 'hosea',
  JOE: 'joel',
  JOL: 'joel',
  AMO: 'amos',
  OBA: 'obadiah',
  JON: 'jonah',
  MIC: 'micah',
  NAH: 'nahum',
  NAM: 'nahum',
  HAB: 'habakkuk',
  ZEP: 'zephaniah',
  HAG: 'haggai',
  ZEC: 'zechariah',
  MAL: 'malachi',
  MAT: 'matthew',
  MAR: 'mark',
  MRK: 'mark',
  LUK: 'luke',
  JOH: 'john',
  JHN: 'john',
  ACT: 'acts',
  ROM: 'romans',
  '1CO': '1_corinthians',
  '2CO': '2_corinthians',
  GAL: 'galatians',
  EPH: 'ephesians',
  PHI: 'philippians',
  PHP: 'philippians',
  COL: 'colossians',
  '1TH': '1_thessalonians',
  '2TH': '2_thessalonians',
  '1TI': '1_timothy',
  '2TI': '2_timothy',
  TIT: 'titus',
  PHM: 'philemon',
  HEB: 'hebrews',
  JAM: 'james',
  JAS: 'james',
  '1PE': '1_peter',
  '2PE': '2_peter',
  '1JO': '1_john',
  '1JN': '1_john',
  '2JO': '2_john',
  '2JN': '2_john',
  '3JO': '3_john',
  '3JN': '3_john',
  JUD: 'jude',
  REV: 'revelation',
};

export const BIBLICA_ATTRIBUTION =
  'Biblica® नेपाली समकालीन सर्वसुलभ संस्करण™ · प्रतिलिपि अधिकार © 1998, 2006, 2021, 2024 Biblica, Inc. · CC BY-SA 4.0 · www.biblica.com · open.bible';

const LICENSE_TEXT = `Biblica® नेपाली समकालीन सर्वसुलभ संस्करण™ (Biblica® Open Nepali Contemporary Version™)
Copyright © 1998, 2006, 2021, 2024 Biblica, Inc.
Source: https://ebible.org/find/details.php?id=npioncb (www.biblica.com and open.bible)
License: Creative Commons Attribution-ShareAlike 4.0 International License (CC BY-SA 4.0)
https://creativecommons.org/licenses/by-sa/4.0/

Terms observed:
- Unmodified canonical Nepali Bible text preserved verbatim across all 66 Protestant books (1,189 chapters, 31,094 verses).
- Original title, copyright, trademark notice ("Biblica" registered trademark of Biblica, Inc.), and source links preserved.
- Derivative collections or redistributions share the same CC BY-SA 4.0 license.
`;

async function main() {
  const probeZip = '/tmp/nep_probe/npioncb_vpl.zip';
  if (!fs.existsSync(probeZip)) {
    throw new Error(`Expected verified CC BY-SA archive at ${probeZip}`);
  }

  const rawTxt = execFileSync('unzip', ['-p', probeZip, 'npioncb_vpl.txt'], {
    maxBuffer: 32 * 1024 * 1024,
    encoding: 'utf8',
  });

  const lines = rawTxt.split(/\r?\n/);
  const verses: Array<{ b: string; c: number; v: number; t: string }> = [];
  const bookSet = new Set<string>();
  const chapterSet = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([1-3]?[A-Z]{2,3})\s+(\d+):(\d+)\s+(.+)$/);
    if (!match) {
      throw new Error(`Unrecognized VPL line format: ${trimmed.slice(0, 120)}`);
    }
    const [, usfmCode, chapStr, verseStr, verseText] = match;
    const bookId = USFM_TO_BOOK_ID[usfmCode];
    if (!bookId) {
      throw new Error(`Unmapped USFM code: ${usfmCode}`);
    }
    const chapter = Number(chapStr);
    const verse = Number(verseStr);
    const cleanText = verseText.trim();
    verses.push({ b: bookId, c: chapter, v: verse, t: cleanText });
    bookSet.add(bookId);
    chapterSet.add(`${bookId}:${chapter}`);
  }

  if (bookSet.size !== 66) {
    throw new Error(`Expected 66 books, got ${bookSet.size}`);
  }

  const dataDir = path.resolve(process.cwd(), 'data');
  const publicDataDir = path.resolve(process.cwd(), 'public', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(publicDataDir, { recursive: true });

  const jsonPayload = {
    translation_id: 'npioncb',
    title_ne: 'Biblica® नेपाली समकालीन सर्वसुलभ संस्करण™',
    title_en: 'Biblica® Open Nepali Contemporary Version™',
    license: 'CC BY-SA 4.0',
    attribution: BIBLICA_ATTRIBUTION,
    source_url: 'https://ebible.org/find/details.php?id=npioncb',
    imported_at: new Date().toISOString(),
    total_books: bookSet.size,
    total_chapters: chapterSet.size,
    total_verses: verses.length,
    verses,
  };

  const jsonOutPath = path.join(dataDir, 'nepali_bible_verses.json');
  fs.writeFileSync(jsonOutPath, JSON.stringify(jsonPayload), 'utf8');
  fs.writeFileSync(path.join(dataDir, 'nepali_bible_LICENSE.txt'), LICENSE_TEXT, 'utf8');

  // Compact TSV for ultra-fast browser/Android offline SQLite ingestion
  const tsvLines = [`#attribution=${BIBLICA_ATTRIBUTION}`];
  for (const row of verses) {
    tsvLines.push(`${row.b}\t${row.c}\t${row.v}\t${row.t.replace(/[\r\n\t]+/g, ' ')}`);
  }
  const gzBuffer = zlib.gzipSync(Buffer.from(tsvLines.join('\n'), 'utf8'), { level: 9 });
  const gzOutPath = path.join(publicDataDir, 'nepali_bible_npioncb.tsv.gz');
  fs.writeFileSync(gzOutPath, gzBuffer);

  console.log(
    `Imported ${bookSet.size} books, ${chapterSet.size} chapters, ${verses.length} verses.\n` +
      `Backend JSON: ${jsonOutPath} (${(fs.statSync(jsonOutPath).size / 1024 / 1024).toFixed(2)} MB)\n` +
      `Offline Gzip TSV: ${gzOutPath} (${(gzBuffer.length / 1024 / 1024).toFixed(2)} MB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
