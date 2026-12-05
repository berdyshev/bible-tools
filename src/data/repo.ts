import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { z } from 'zod/v4';
import { normalizeBook, BOOKS } from '../domain/books.ts';
import type { Span, VerseBounds, VerseRef, Scope, Versification } from '../domain/ref.ts';
import type { Strong } from '../domain/strong.ts';
import { VERSION_IDS, VERSIONS, type Version, type VersionId } from '../domain/versions.ts';
import { hebIndex, KJV_WITHOUT_HEBREW, kjvIndex, nativeIndex, rstIndex } from '../domain/versification.ts';
import type { Scheme, SchemeIndex } from '../domain/versification.ts';
import type { Book } from '../domain/books.ts';

const bool = z.number().transform((n) => n === 1);
const tags = z
  .string()
  .transform((s): unknown => JSON.parse(s))
  .pipe(z.array(z.string()));

const wordRow = z.object({
  book: z.string(),
  chapter: z.number(),
  verse: z.number(),
  hebChapter: z.number(),
  hebVerse: z.number(),
  position: z.number(),
  textType: z.string(),
  original: z.string(),
  transliteration: z.string(),
  gloss: z.string(),
  strongRaw: z.string(),
  strong: z.string().nullable(),
  strongBase: z.string().nullable(),
  prefixes: tags,
  suffixes: tags,
  conjoined: bool,
  morph: z.string().nullable(),
  morphRaw: z.string(),
  lemma: z.string().nullable(),
  lemmaGloss: z.string().nullable(),
  nameId: z.string().nullable(),
  isProperName: bool,
  nameKind: z.enum(['person', 'place', 'gentilic', 'other']).nullable(),
});

const lexiconRow = z.object({
  strong: z.string(),
  extendedStrong: z.string(),
  unifiedStrong: z.string(),
  relation: z.string(),
  original: z.string(),
  transliteration: z.string(),
  morph: z.string(),
  gloss: z.string(),
  meaning: z.string(),
});

const tipnrRow = z.object({
  uniqueName: z.string(),
  dstrong: z.string(),
  category: z.enum(['person', 'place', 'other']),
  description: z.string(),
});

const morphologyRow = z.object({
  code: z.string(),
  language: z.enum(['hebrew', 'greek']),
  parsing: z.string(),
  summary: z.string(),
  meaning: z.string(),
  example: z.string(),
});

const occurrenceRow = z.object({
  book: z.string().transform((id, ctx) => {
    const book = normalizeBook(id);
    if (book.ok) return book.value;
    ctx.addIssue({ code: 'custom', message: `unknown book id "${id}" in the database` });
    return z.NEVER;
  }),
  chapter: z.number(),
  verse: z.number(),
  position: z.number(),
  transliteration: z.string(),
  original: z.string(),
  strong: z.string(),
});

const translationMetaRow = z.object({
  version: z.enum(VERSION_IDS),
  bracketMeaning: z.string().nullable(),
  hasNotes: bool,
});

const translationVerseRow = z.object({
  chapter: z.number(),
  verse: z.number(),
  nativeRef: z.string().nullable(),
  text: z.string(),
});

/** A translation loaded into the database: its names and licence, and the markers its text uses. */
export type TranslationMeta = Version & {
  readonly bracketMeaning: string | null;
  readonly hasNotes: boolean;
};
/** One verse of a translation, in KJV numbering, with the module's own number when it differs. */
export type TranslationVerse = z.infer<typeof translationVerseRow>;

/** One word of the Hebrew text (TAHOT), in English and Hebrew numbering. */
export type Word = z.infer<typeof wordRow>;
const strongsHebrewRow = z.object({
  strong: z.string(),
  lemma: z.string(),
  transliteration: z.string(),
  pronunciation: z.string(),
  morph: z.string(),
  derivation: z.string(),
  definition: z.string(),
  kjvUsage: z.string(),
});

const bdbRow = z.object({
  id: z.string(),
  language: z.string(),
  headword: z.string(),
  pos: z.string(),
  primary: z.string(),
  article: z.string(),
});

/** An entry of Strong's Hebrew dictionary (Open Scriptures, public domain). */
export type StrongsHebrew = z.infer<typeof strongsHebrewRow>;
/** A Brown-Driver-Briggs article (unfoldingWord BDB-Enhanced). */
export type BdbArticle = z.infer<typeof bdbRow>;

/** One TBESH lexicon entry. */
export type LexiconEntry = z.infer<typeof lexiconRow>;
/** One full morphology code with its explanation (TEHMC, TEGMC). */
export type MorphologyEntry = z.infer<typeof morphologyRow>;
/** One TIPNR proper-name record. */
export type TipnrRecord = z.infer<typeof tipnrRow>;

/** One occurrence of a Strong's number: where it stands, numbered in the requested versification. */
export type Occurrence = {
  readonly ref: VerseRef;
  readonly position: number;
  readonly transliteration: string;
  readonly original: string;
  /** Disambiguated key of the sense at this word, e.g. "H7704G". */
  readonly strong: string;
};

export interface BibleRepo {
  /** Words of a verse in text order, numbered by the reference's versification; empty if there are none. */
  verseWords(ref: VerseRef): Word[];
  /** Words of a verse that are proper names (persons, places, gentilics, divine names). */
  nameWords(ref: VerseRef): Word[];
  /** Entry for an exact disambiguated key such as "H7704G"; null if unknown. */
  lexiconEntry(key: string): LexiconEntry | null;
  /** Every sense of a base number such as "H7704", in file order. */
  senses(base: string): LexiconEntry[];
  /** Lowest and highest verse number the text has in the reference's chapter; null if the chapter has none. */
  verseBounds(ref: VerseRef): VerseBounds | null;
  /** Value stored under `key` when the database was built, e.g. "stepbible_commit"; null if absent. */
  meta(key: string): string | null;
  /**
   * Words carrying `strong` within `scope`, in text order. A key with a sense letter matches that
   * sense only; a bare number matches every sense.
   */
  occurrences(strong: Strong, scope: Scope, versification: Versification): Occurrence[];
  /**
   * Entries whose gloss or meaning mentions the English `query`, best first: a whole-word match in
   * the gloss, then any match in the gloss, then a whole-word match in the meaning, then any match
   * there. `language` limits the entries to Hebrew or Greek; at most `limit` are returned.
   */
  searchLexicon(query: string, language: 'hebrew' | 'greek' | undefined, limit: number): LexiconEntry[];
  /** The explanation of a full morphology code such as "HVqw3ms" or "V-AAI-3S", matched exactly; null if unknown. */
  morphologyCode(code: string): MorphologyEntry | null;
  /** First TIPNR record for a disambiguated key; null if the key names no proper noun. */
  tipnr(dstrong: string): TipnrRecord | null;
  /** The translations in the database, in `VERSION_IDS` order. */
  translations(): readonly TranslationMeta[];
  /** The verses of `version` within `span` (KJV numbering) that the translation has, in text order. */
  translationVerses(version: VersionId, span: Span): TranslationVerse[];
  /**
   * How `book`'s verses in `scheme` sit on KJV slots: Hebrew numbering from the words of the original;
   * Russian Synodal through the Hebrew verses each RST verse holds (Paratext rsc.vrs) in the Old Testament
   * and from the numbers the RST module marks in the New. The New Testament has KJV numbering for "heb".
   */
  schemeIndex(book: Book, scheme: Scheme): SchemeIndex;
  /** Strong's own entry for a plain Hebrew number such as "H7704"; null if there is none. */
  strongsHebrew(strong: string): StrongsHebrew | null;
  /** The BDB articles mapped to a plain Hebrew number such as "H7704", in BDB order. */
  bdbArticles(strong: string): BdbArticle[];
}

const WORD_COLUMNS = `book, chapter, verse, heb_chapter AS hebChapter, heb_verse AS hebVerse, position,
  text_type AS textType, original, transliteration, gloss, strong_raw AS strongRaw, strong,
  strong_base AS strongBase, prefixes, suffixes, conjoined, morph, morph_raw AS morphRaw, lemma,
  lemma_gloss AS lemmaGloss, name_id AS nameId, is_proper_name AS isProperName, name_kind AS nameKind`;

const LEXICON_COLUMNS = `dstrong AS strong, estrong AS extendedStrong, ustrong AS unifiedStrong, relation,
  original, transliteration, morph, gloss, meaning`;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const testamentIds = (testament: 'OT' | 'NT'): string[] =>
  BOOKS.filter((b) => b.testament === testament).map((b) => b.id);

export const createBibleRepo = (db: DatabaseSync): BibleRepo => {
  const query = <T>(sql: string, schema: z.ZodType<T>) => {
    const stmt = db.prepare(sql);
    return (...params: SQLInputValue[]): T[] => z.array(schema).parse(stmt.all(...params));
  };

  const wordsEng = query(
    `SELECT ${WORD_COLUMNS} FROM words WHERE book = ? AND chapter = ? AND verse = ? ORDER BY id`,
    wordRow,
  );
  const wordsHeb = query(
    `SELECT ${WORD_COLUMNS} FROM words WHERE book = ? AND heb_chapter = ? AND heb_verse = ? ORDER BY id`,
    wordRow,
  );
  const namesEng = query(
    `SELECT ${WORD_COLUMNS} FROM words
     WHERE book = ? AND chapter = ? AND verse = ? AND is_proper_name = 1 ORDER BY id`,
    wordRow,
  );
  const namesHeb = query(
    `SELECT ${WORD_COLUMNS} FROM words
     WHERE book = ? AND heb_chapter = ? AND heb_verse = ? AND is_proper_name = 1 ORDER BY id`,
    wordRow,
  );
  const entryByKey = query(
    `SELECT ${LEXICON_COLUMNS} FROM lexicon WHERE dstrong = ? ORDER BY id LIMIT 1`,
    lexiconRow,
  );
  const sensesByBase = query(
    `SELECT ${LEXICON_COLUMNS} FROM lexicon WHERE dstrong = ? OR dstrong GLOB ? || '[A-Za-z]' ORDER BY id`,
    lexiconRow,
  );
  const boundsSchema = z.object({ first: z.number().nullable(), last: z.number().nullable() });
  const boundsEng = query(
    'SELECT min(verse) AS first, max(verse) AS last FROM words WHERE book = ? AND chapter = ?',
    boundsSchema,
  );
  const boundsHeb = query(
    'SELECT min(heb_verse) AS first, max(heb_verse) AS last FROM words WHERE book = ? AND heb_chapter = ?',
    boundsSchema,
  );
  const metaByKey = query('SELECT value FROM meta WHERE key = ?', z.object({ value: z.string() }));
  const tipnrByKey = query(
    `SELECT unique_name AS uniqueName, dstrong, category, description FROM names
     WHERE dstrong = ? ORDER BY rowid LIMIT 1`,
    tipnrRow,
  );

  const morphologyByCode = query(
    'SELECT code, language, parsing, summary, meaning, example FROM morphology WHERE code = ?',
    morphologyRow,
  );

  const lexiconSearch = query(
    `SELECT ${LEXICON_COLUMNS} FROM lexicon
     WHERE dstrong LIKE ? AND (instr(lower(gloss), ?) > 0 OR instr(lower(meaning), ?) > 0) ORDER BY id`,
    lexiconRow,
  );

  const translationMetas = query(
    'SELECT version, bracket_meaning AS bracketMeaning, has_notes AS hasNotes FROM translation_meta',
    translationMetaRow,
  );
  // A row-value range on the primary key (version, book, chapter, verse) is an index range scan.
  const translationRange = query(
    `SELECT chapter, verse, native_ref AS nativeRef, text FROM translation_verses
     WHERE version = ? AND book = ? AND (chapter, verse) BETWEEN (?, ?) AND (?, ?)
     ORDER BY chapter, verse`,
    translationVerseRow,
  );

  const occurrenceQuery = (exact: boolean, scope: Scope, versification: Versification) => {
    const heb = versification === 'heb';
    const chapterCol = heb ? 'heb_chapter' : 'chapter';
    const verseCol = heb ? 'heb_verse' : 'verse';
    const where = [exact ? 'strong = ?' : 'strong_base = ?'];
    if (scope.kind === 'testament') {
      where.push(
        `book IN (${testamentIds(scope.testament)
          .map(() => '?')
          .join(', ')})`,
      );
    } else where.push('book = ?');
    if (scope.kind === 'chapter') where.push(`${chapterCol} = ?`);
    // Rows are loaded in canonical book order, so id order is book, chapter, verse, position.
    return query(
      `SELECT book, ${chapterCol} AS chapter, ${verseCol} AS verse, position, transliteration, original, strong
       FROM words WHERE ${where.join(' AND ')} ORDER BY id`,
      occurrenceRow,
    );
  };

  const versePairs = query(
    `SELECT heb_chapter AS hebChapter, heb_verse AS hebVerse, chapter, verse FROM words WHERE book = ?
     GROUP BY heb_chapter, heb_verse, chapter, verse ORDER BY min(id)`,
    z.object({ hebChapter: z.number(), hebVerse: z.number(), chapter: z.number(), verse: z.number() }),
  );
  const nativeRows = query(
    `SELECT chapter, verse, native_ref AS nativeRef FROM translation_verses
     WHERE version = ? AND book = ? ORDER BY chapter, verse`,
    z.object({ chapter: z.number(), verse: z.number(), nativeRef: z.string().nullable() }),
  );
  const rstRows = query(
    `SELECT chapter, verse, heb_chapter AS hebChapter, heb_verse AS hebVerse FROM rst_verses WHERE book = ?
     ORDER BY chapter, verse, heb_chapter, heb_verse`,
    z.object({
      chapter: z.number(),
      verse: z.number(),
      hebChapter: z.number().nullable(),
      hebVerse: z.number().nullable(),
    }),
  );
  const strongsHebrewByKey = query(
    `SELECT strong, lemma, transliteration, pronunciation, morph, derivation, definition, kjv_usage AS kjvUsage
     FROM strongs_hebrew WHERE strong = ?`,
    strongsHebrewRow,
  );
  const bdbByStrong = query(
    `SELECT b.id, b.language, b.headword, b.pos, b.primary_gloss AS "primary", b.article
     FROM bdb_strong m JOIN bdb b ON b.id = m.bdb_id WHERE m.strong = ? ORDER BY b.ord`,
    bdbRow,
  );

  // The database is read-only, so an index is built once per book and numbering.
  const indexes = new Map<string, SchemeIndex>();
  const buildIndex = (book: Book, scheme: Scheme): SchemeIndex => {
    if (book.testament === 'NT')
      return scheme === 'rst' ? nativeIndex(nativeRows('rst', book.id)) : kjvIndex(book);
    if (scheme === 'kjv') return kjvIndex(book);
    const heb = hebIndex(versePairs(book.id), KJV_WITHOUT_HEBREW[book.id]);
    return scheme === 'heb' ? heb : rstIndex(rstRows(book.id), heb);
  };

  let translationList: readonly TranslationMeta[] | undefined;

  return {
    verseWords: (ref) =>
      (ref.versification === 'heb' ? wordsHeb : wordsEng)(ref.book.id, ref.chapter, ref.verse),
    nameWords: (ref) =>
      (ref.versification === 'heb' ? namesHeb : namesEng)(ref.book.id, ref.chapter, ref.verse),
    verseBounds: (ref) => {
      const row = (ref.versification === 'heb' ? boundsHeb : boundsEng)(ref.book.id, ref.chapter)[0];
      return row === undefined || row.first === null || row.last === null
        ? null
        : { first: row.first, last: row.last };
    },
    meta: (key) => metaByKey(key)[0]?.value ?? null,
    lexiconEntry: (key) => entryByKey(key)[0] ?? null,
    senses: (base) => sensesByBase(base, base),
    occurrences: (strong, scope, versification) => {
      const params: SQLInputValue[] = [strong.key];
      if (scope.kind === 'testament') params.push(...testamentIds(scope.testament));
      else params.push(scope.book.id);
      if (scope.kind === 'chapter') params.push(scope.chapter);
      return occurrenceQuery(
        strong.sense !== undefined,
        scope,
        versification,
      )(...params).map((r) => ({
        ref: { kind: 'verse', book: r.book, chapter: r.chapter, verse: r.verse, versification },
        position: r.position,
        transliteration: r.transliteration,
        original: r.original,
        strong: r.strong,
      }));
    },
    searchLexicon: (text, language, limit) => {
      const needle = text.trim().toLowerCase();
      if (needle === '') return [];
      const prefix = language === 'hebrew' ? 'H%' : language === 'greek' ? 'G%' : '%';
      const pattern = `(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`;
      const word = new RegExp(pattern, 'u');
      const words = new RegExp(pattern, 'gu');
      const rank = (e: LexiconEntry): number => {
        const gloss = e.gloss.toLowerCase();
        if (word.test(gloss)) return 0;
        if (gloss.includes(needle)) return 1;
        return word.test(e.meaning.toLowerCase()) ? 2 : 3;
      };
      return (
        lexiconSearch(prefix, needle, needle)
          .map((entry) => ({
            entry,
            rank: rank(entry),
            mentions: entry.meaning.toLowerCase().match(words)?.length ?? 0,
          }))
          // Within a rank, entries that dwell on the word beat those that mention it once.
          .toSorted((a, b) => (a.rank === b.rank ? b.mentions - a.mentions : a.rank - b.rank))
          .slice(0, limit)
          .map((r) => r.entry)
      );
    },
    morphologyCode: (code) => morphologyByCode(code)[0] ?? null,
    tipnr: (dstrong) => tipnrByKey(dstrong)[0] ?? null,
    translations: () => {
      // The database is read-only, so the list is read once.
      translationList ??= VERSIONS.flatMap((v) => {
        const row = translationMetas().find((m) => m.version === v.id);
        return row === undefined
          ? []
          : [{ ...v, bracketMeaning: row.bracketMeaning, hasNotes: row.hasNotes }];
      });
      return translationList;
    },
    translationVerses: (version, { book, start, end }) =>
      translationRange(version, book.id, start.chapter, start.verse, end.chapter, end.verse),
    strongsHebrew: (strong) => strongsHebrewByKey(strong)[0] ?? null,
    bdbArticles: (strong) => bdbByStrong(strong),
    schemeIndex: (book, scheme) => {
      const key = `${scheme} ${book.id}`;
      const cached = indexes.get(key);
      if (cached !== undefined) return cached;
      const index = buildIndex(book, scheme);
      indexes.set(key, index);
      return index;
    },
  };
};
