import type { DatabaseSync } from 'node:sqlite';
import type { Version } from '../domain/versions.ts';
import type { ParseIssue, ParseOutcome } from './issue.ts';
import { parseMorphologyCodes, type MorphologyCode } from './morphology.ts';
import { baseText, parseTagntLine } from './tagnt.ts';
import { parseTahotLine, type TahotWord } from './tahot.ts';
import { parseTbeshLine } from './tbesh.ts';
import { cleanVerse, nativeRange, type ModuleRules } from './theword.ts';
import { parseTipnr } from './tipnr.ts';
import { parseBdbEntry, parseBdbMapping } from './bdb.ts';
import { parseStrongsHebrew } from './strongs-hebrew.ts';
import { BOOKS } from '../domain/books.ts';
import type { RstVerse } from './vrs.ts';

export type LoadInput = {
  /** Hebrew Old Testament word lines (TAHOT). */
  readonly tahot: Iterable<string>;
  /** Greek New Testament word lines (TAGNT); loaded after the Old Testament. */
  readonly tagnt?: Iterable<string>;
  /** Lexicon lines: TBESH, TBESG or both. */
  readonly tbesh: Iterable<string>;
  readonly tipnr: Iterable<string>;
  /** Hebrew morphology code lines (TEHMC). */
  readonly hebrewMorphology?: Iterable<string>;
  /** Greek morphology code lines (TEGMC). */
  readonly greekMorphology?: Iterable<string>;
  /** Strong's Hebrew dictionary, Open Scriptures `StrongHebrewG.xml`. */
  readonly strongsHebrew?: string;
  /** The `Entries/BDB*.html` files of BDB-Enhanced, one string per file. */
  readonly bdbEntries?: Iterable<string>;
  /** BDB-Enhanced `bdbToStrongsMapping.csv`. */
  readonly bdbMapping?: string;
};

export type LoadReport = {
  readonly counts: {
    readonly words: number;
    readonly lexicon: number;
    readonly names: number;
    readonly morphology: number;
    readonly strongsHebrew: number;
    readonly bdb: number;
  };
  readonly issues: readonly ParseIssue[];
  /** Root Strong's numbers used in words that have no lexicon entry: not their own, not the base number's, no sense of the base. Sorted. */
  readonly unlistedStrongs: readonly string[];
  /** Hebrew Strong's numbers (H0001-H8674) used in the words that no BDB article is mapped to. Sorted. */
  readonly withoutBdb: readonly string[];
};

export const createSchema = (db: DatabaseSync): void => {
  db.exec(`
CREATE TABLE words (
  id INTEGER PRIMARY KEY,
  book TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  heb_chapter INTEGER NOT NULL,
  heb_verse INTEGER NOT NULL,
  position INTEGER NOT NULL,
  text_type TEXT NOT NULL,
  original TEXT NOT NULL,
  transliteration TEXT NOT NULL,
  gloss TEXT NOT NULL,
  strong_raw TEXT NOT NULL,
  strong TEXT,
  strong_base TEXT,
  prefixes TEXT NOT NULL,
  suffixes TEXT NOT NULL,
  conjoined INTEGER NOT NULL,
  morph_raw TEXT NOT NULL,
  morph TEXT,
  lemma TEXT,
  lemma_gloss TEXT,
  expanded_raw TEXT NOT NULL,
  name_id TEXT,
  is_proper_name INTEGER NOT NULL,
  name_kind TEXT
);
CREATE INDEX idx_words_ref ON words(book, chapter, verse, position);
CREATE INDEX idx_words_href ON words(book, heb_chapter, heb_verse, position);
CREATE INDEX idx_words_strong ON words(strong);
CREATE INDEX idx_words_base ON words(strong_base);

CREATE TABLE lexicon (
  id INTEGER PRIMARY KEY,
  estrong TEXT NOT NULL,
  dstrong TEXT NOT NULL,
  relation TEXT NOT NULL,
  ustrong TEXT NOT NULL,
  original TEXT NOT NULL,
  transliteration TEXT NOT NULL,
  morph TEXT NOT NULL,
  gloss TEXT NOT NULL,
  meaning_html TEXT NOT NULL,
  meaning TEXT NOT NULL
);
CREATE INDEX idx_lex_d ON lexicon(dstrong);
CREATE INDEX idx_lex_e ON lexicon(estrong);

CREATE TABLE names (
  unique_name TEXT NOT NULL,
  dstrong TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL
);
CREATE INDEX idx_names_u ON names(unique_name);
CREATE INDEX idx_names_d ON names(dstrong);

CREATE TABLE morphology (
  code TEXT PRIMARY KEY,
  language TEXT NOT NULL,
  parsing TEXT NOT NULL,
  summary TEXT NOT NULL,
  meaning TEXT NOT NULL,
  example TEXT NOT NULL
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE strongs_hebrew (
  strong TEXT PRIMARY KEY,
  lemma TEXT NOT NULL,
  transliteration TEXT NOT NULL,
  pronunciation TEXT NOT NULL,
  morph TEXT NOT NULL,
  derivation TEXT NOT NULL,
  definition TEXT NOT NULL,
  kjv_usage TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE bdb (
  id TEXT PRIMARY KEY,
  ord INTEGER NOT NULL,
  language TEXT NOT NULL,
  headword TEXT NOT NULL,
  pos TEXT NOT NULL,
  primary_gloss TEXT NOT NULL,
  article TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE bdb_strong (
  strong TEXT NOT NULL,
  bdb_id TEXT NOT NULL,
  PRIMARY KEY (strong, bdb_id)
) WITHOUT ROWID;

CREATE TABLE translation_verses (
  version TEXT NOT NULL,
  book TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  native_ref TEXT,
  text TEXT NOT NULL,
  PRIMARY KEY (version, book, chapter, verse)
) WITHOUT ROWID;

CREATE TABLE translation_meta (
  version TEXT PRIMARY KEY,
  bracket_meaning TEXT,
  has_notes INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);

-- Russian Synodal numbering of the Old Testament (Paratext rsc.vrs): each RST verse with the Hebrew verses
-- it holds; a verse that holds none has NULLs.
CREATE TABLE rst_verses (
  book TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  heb_chapter INTEGER,
  heb_verse INTEGER
);
CREATE UNIQUE INDEX idx_rst_verses ON rst_verses(book, chapter, verse, heb_chapter, heb_verse);
`);
};

/** One verse slot of a translation module: its KJV reference and the raw line. */
export type TranslationLine = {
  readonly book: string;
  readonly chapter: number;
  readonly verse: number;
  readonly line: string;
};

export type TranslationInput = {
  readonly version: Version;
  readonly rules: ModuleRules;
  /** sha256 of the module file the lines come from. */
  readonly sha256: string;
  readonly lines: Iterable<TranslationLine>;
};

// A slot the module leaves empty, Darby's `- - -` for a verse it omits, or the Elberfelder module editor's
// remark in place of an omitted verse (Matt 23:14, Acts 8:37).
const ABSENT_RE = /^(?:-(?: -)*|\(Dieser Vers gehört nicht zum ursprünglichen Text [^()]*\)\.?)?$/u;

/**
 * Stores a translation's verses, cleaned, with each line's own verse number when the module marks one that
 * differs from the KJV slot. Slots without text are not stored. Returns the number of verses stored.
 */
export const loadTranslation = (db: DatabaseSync, input: TranslationInput): number => {
  const { version, rules } = input;
  const insVerse = db.prepare(
    `INSERT INTO translation_verses (version, book, chapter, verse, native_ref, text)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  return inTransaction(db, () => {
    let count = 0;
    let brackets = false;
    let notes = false;
    for (const { book, chapter, verse, line } of input.lines) {
      const clean = cleanVerse(line, rules);
      if (ABSENT_RE.test(clean.text)) continue;
      brackets ||= clean.text.includes('[');
      notes ||= clean.text.includes('⸨');
      // A number equal to the KJV slot tells the reader nothing.
      const own = nativeRange(clean);
      const nativeRef = own === `${chapter}:${verse}` ? null : own;
      insVerse.run(version.id, book, chapter, verse, nativeRef, clean.text);
      count++;
    }
    // Names and licence stay in versions.ts; the database keeps what the text itself shows.
    db.prepare(
      'INSERT INTO translation_meta (version, bracket_meaning, has_notes, sha256) VALUES (?, ?, ?, ?)',
    ).run(version.id, brackets ? rules.bracketMeaning : null, notes ? 1 : 0, input.sha256);
    return count;
  });
};

/** Stores the RST numbering of the Old Testament (see src/ingest/vrs.ts). Returns the number of rows. */
export const loadRstNumbering = (db: DatabaseSync, rows: Iterable<RstVerse>): number => {
  const ins = db.prepare(
    'INSERT OR IGNORE INTO rst_verses (book, chapter, verse, heb_chapter, heb_verse) VALUES (?, ?, ?, ?, ?)',
  );
  return inTransaction(db, () => {
    let count = 0;
    for (const r of rows)
      count += Number(ins.run(r.book, r.chapter, r.verse, r.hebChapter, r.hebVerse).changes);
    return count;
  });
};

/** The Hebrew verse counts per chapter of each Old Testament book in the words, by OSIS id. */
export const hebrewVerseCounts = (db: DatabaseSync): Map<string, number[]> => {
  const counts = new Map<string, number[]>();
  const rows = db
    .prepare(
      'SELECT book, heb_chapter AS c, max(heb_verse) AS v FROM words GROUP BY book, heb_chapter ORDER BY min(id)',
    )
    .all();
  for (const r of rows) {
    const book = String(r['book']);
    if (BOOKS.find((b) => b.id === book)?.testament !== 'OT') continue;
    const list = counts.get(book) ?? [];
    list[Number(r['c']) - 1] = Number(r['v']);
    counts.set(book, list);
  }
  return counts;
};

const inTransaction = <T>(db: DatabaseSync, body: () => T): T => {
  db.exec('BEGIN');
  try {
    const value = body();
    db.exec('COMMIT');
    return value;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};

/** Feeds every line to `parse`; records unparsable lines as issues and returns the number of records stored. */
const eachRecord = <T>(
  lines: Iterable<string>,
  parse: (line: string) => ParseOutcome<T>,
  issues: ParseIssue[],
  store: (record: T) => void,
): number => {
  let count = 0;
  for (const line of lines) {
    const outcome = parse(line);
    if (!outcome.ok) issues.push(outcome.error);
    else if (outcome.value !== null) {
      store(outcome.value);
      count++;
    }
  }
  return count;
};

/**
 * Feeds the Greek lines to `store`, keeping per verse only the words of the base text. Words are grouped by
 * consecutive reference; returns the number of words stored.
 */
const eachBaseWord = (
  lines: Iterable<string>,
  issues: ParseIssue[],
  store: (word: TahotWord) => void,
): number => {
  let count = 0;
  let verseKey = '';
  let verse: TahotWord[] = [];
  const flush = (): void => {
    for (const word of baseText(verse)) {
      store(word);
      count++;
    }
    verse = [];
  };
  for (const line of lines) {
    const outcome = parseTagntLine(line);
    if (!outcome.ok) issues.push(outcome.error);
    else if (outcome.value !== null) {
      const key = `${outcome.value.book} ${outcome.value.chapter}:${outcome.value.verse}`;
      if (key !== verseKey) flush();
      verseKey = key;
      verse.push(outcome.value);
    }
  }
  flush();
  return count;
};

export const load = (
  db: DatabaseSync,
  input: LoadInput,
  meta: Readonly<Record<string, string>>,
): LoadReport => {
  const issues: ParseIssue[] = [];
  const insWord = db.prepare(
    `INSERT INTO words (book, chapter, verse, heb_chapter, heb_verse, position, text_type, original,
       transliteration, gloss, strong_raw, strong, strong_base, prefixes, suffixes, conjoined, morph_raw,
       morph, lemma, lemma_gloss, expanded_raw, name_id, is_proper_name, name_kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insLex = db.prepare(
    `INSERT INTO lexicon (estrong, dstrong, relation, ustrong, original, transliteration, morph, gloss,
       meaning_html, meaning)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insName = db.prepare(
    'INSERT INTO names (unique_name, dstrong, category, description) VALUES (?, ?, ?, ?)',
  );
  const insMorph = db.prepare(
    'INSERT INTO morphology (code, language, parsing, summary, meaning, example) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');

  const storeWord = (w: TahotWord): void => {
    insWord.run(
      w.book,
      w.chapter,
      w.verse,
      w.hebChapter,
      w.hebVerse,
      w.position,
      w.textType,
      w.original,
      w.transliteration,
      w.gloss,
      w.strongRaw,
      w.strong,
      w.strongBase,
      JSON.stringify(w.prefixes),
      JSON.stringify(w.suffixes),
      w.conjoined ? 1 : 0,
      w.morphRaw,
      w.morph,
      w.lemma,
      w.lemmaGloss,
      w.expandedRaw,
      w.nameId,
      w.isProperName ? 1 : 0,
      w.nameKind,
    );
  };
  // Old Testament first: rows are read back in id order, which must be canonical book order.
  const words = inTransaction(
    db,
    () =>
      eachRecord(input.tahot, parseTahotLine, issues, storeWord) +
      eachBaseWord(input.tagnt ?? [], issues, storeWord),
  );

  const lexicon = inTransaction(db, () =>
    eachRecord(input.tbesh, parseTbeshLine, issues, (e) => {
      insLex.run(
        e.estrong,
        e.dstrong,
        e.relation,
        e.ustrong,
        e.original,
        e.transliteration,
        e.morph,
        e.gloss,
        e.meaningHtml,
        e.meaning,
      );
    }),
  );

  const names = inTransaction(db, () => {
    const parsed = parseTipnr(input.tipnr);
    for (const n of parsed) insName.run(n.uniqueName, n.dstrong, n.category, n.description);
    return parsed.length;
  });

  const morphology = inTransaction(db, () => {
    const codes: MorphologyCode[] = [
      ...parseMorphologyCodes(input.hebrewMorphology ?? [], 'hebrew'),
      ...parseMorphologyCodes(input.greekMorphology ?? [], 'greek'),
    ];
    for (const c of codes) insMorph.run(c.code, c.language, c.parsing, c.summary, c.meaning, c.example);
    return codes.length;
  });

  inTransaction(db, () => {
    for (const [key, value] of Object.entries(meta)) insMeta.run(key, value);
  });

  const strongsHebrew = inTransaction(db, () => {
    const ins = db.prepare(
      `INSERT INTO strongs_hebrew (strong, lemma, transliteration, pronunciation, morph, derivation, definition,
         kjv_usage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const entries = parseStrongsHebrew(input.strongsHebrew ?? '');
    for (const e of entries) {
      ins.run(
        e.strong,
        e.lemma,
        e.transliteration,
        e.pronunciation,
        e.morph,
        e.derivation,
        e.definition,
        e.kjvUsage,
      );
    }
    return entries.length;
  });

  const bdb = inTransaction(db, () => {
    const insEntry = db.prepare(
      'INSERT INTO bdb (id, ord, language, headword, pos, primary_gloss, article) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    let count = 0;
    for (const html of input.bdbEntries ?? []) {
      const e = parseBdbEntry(html);
      if (e === null) continue;
      insEntry.run(e.id, Number(e.id.slice(3)), e.language, e.headword, e.pos, e.primary, e.article);
      count++;
    }
    // The mapping lists some pairs twice; the primary key keeps one.
    const insMap = db.prepare('INSERT OR IGNORE INTO bdb_strong (strong, bdb_id) VALUES (?, ?)');
    for (const m of parseBdbMapping(input.bdbMapping ?? '')) insMap.run(m.strong, m.bdb);
    return count;
  });

  const unlistedStrongs = db
    .prepare(
      `SELECT DISTINCT strong FROM words
       WHERE strong IS NOT NULL
         AND strong NOT IN (SELECT dstrong FROM lexicon)
         AND strong_base NOT IN (SELECT dstrong FROM lexicon)
         AND NOT EXISTS (SELECT 1 FROM lexicon WHERE dstrong GLOB words.strong_base || '[A-Za-z]')
       ORDER BY strong`,
    )
    .all()
    .map((row) => String(row['strong']));

  const withoutBdb = db
    .prepare(
      `SELECT DISTINCT strong_base FROM words
       WHERE strong_base GLOB 'H[0-8][0-9][0-9][0-9]' AND strong_base <= 'H8674'
         AND strong_base NOT IN (SELECT strong FROM bdb_strong)
       ORDER BY strong_base`,
    )
    .all()
    .map((row) => String(row['strong_base']));

  return {
    counts: { words, lexicon, names, morphology, strongsHebrew, bdb },
    issues,
    unlistedStrongs,
    withoutBdb,
  };
};
