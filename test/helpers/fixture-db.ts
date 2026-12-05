import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { VERSIONS } from '../../src/domain/versions.ts';
import {
  createSchema,
  load,
  loadRstNumbering,
  loadTranslation,
  type TranslationLine,
} from '../../src/ingest/load.ts';
import type { RstVerse } from '../../src/ingest/vrs.ts';
import { MODULE_RULES, VERSION_MODULE } from '../../src/ingest/theword.ts';

const RAW = fileURLToPath(new URL('../fixtures/raw/', import.meta.url));
const BDB = fileURLToPath(new URL('../fixtures/bdb/', import.meta.url));
const THEWORD = fileURLToPath(new URL('../fixtures/theword/', import.meta.url));
const lines = (name: string): string[] => readFileSync(`${RAW}${name}`, 'utf8').split('\n');

/** The rows of a `book chapter verse raw-line` excerpt of a theWord module. */
const translationLines = (version: string): TranslationLine[] =>
  readFileSync(`${THEWORD}${version}.tsv`, 'utf8')
    .split('\n')
    .filter((row) => row !== '')
    .map((row) => {
      const [book = '', chapter = '', verse = '', ...rest] = row.split('\t');
      return { book, chapter: Number(chapter), verse: Number(verse), line: rest.join('\t') };
    });

/** The BDB-Enhanced excerpt: its entry files and its mapping. */
export const bdbFixture = (): { entries: string[]; mapping: string } => ({
  entries: readdirSync(`${BDB}Entries`)
    .filter((f) => f.endsWith('.html'))
    .toSorted()
    .map((f) => readFileSync(`${BDB}Entries/${f}`, 'utf8')),
  mapping: readFileSync(`${BDB}bdbToStrongsMapping.csv`, 'utf8'),
});

/** RST verses of `chapter` from `first` to `last` holding the Hebrew verses `hebChapter`:`hebFirst`… */
const rstRun = (
  book: string,
  [chapter, first, last]: [number, number, number],
  [hebChapter, hebFirst]: [number, number] = [chapter, first],
): RstVerse[] =>
  Array.from({ length: last - first + 1 }, (_, i) => ({
    book,
    chapter,
    verse: first + i,
    hebChapter,
    hebVerse: hebFirst + i,
  }));

/** The RST numbering of the fixture's Hebrew places, as rsc.vrs gives it. */
const RST_NUMBERING: readonly RstVerse[] = [
  ...rstRun('Num', [13, 1, 1], [12, 16]),
  ...rstRun('Num', [13, 2, 3], [13, 1]),
  ...[22, 23, 18, 22].flatMap((last, i) => rstRun('Ruth', [i + 1, 1, last])),
  ...rstRun('Ps', [3, 1, 9]),
  ...rstRun('Mal', [4, 1, 2], [3, 19]),
];

const populate = (
  db: DatabaseSync,
  extraTahot: readonly string[] = [],
  earlierTahot: readonly string[] = [],
): DatabaseSync => {
  createSchema(db);
  const bdb = bdbFixture();
  const report = load(
    db,
    {
      tahot: [...earlierTahot, ...lines('TAHOT-Ruth.txt'), ...extraTahot],
      tagnt: lines('TAGNT-John1.txt'),
      tbesh: [...lines('TBESH.txt'), ...lines('TBESG.txt')],
      tipnr: lines('TIPNR.txt'),
      hebrewMorphology: lines('TEHMC.txt'),
      greekMorphology: lines('TEGMC.txt'),
      strongsHebrew: readFileSync(`${RAW}StrongHebrewG.xml`, 'utf8'),
      bdbEntries: bdb.entries,
      bdbMapping: bdb.mapping,
    },
    { stepbible_commit: 'fixture' },
  );
  if (report.issues.length > 0) throw new Error(`fixture data has unparsable lines: ${report.issues.length}`);
  loadRstNumbering(db, RST_NUMBERING);
  for (const version of VERSIONS) {
    loadTranslation(db, {
      version,
      rules: MODULE_RULES[VERSION_MODULE[version.id]],
      sha256: 'fixture',
      lines: translationLines(version.id),
    });
  }
  return db;
};

/** In-memory database with the Ruth and John 1 fixtures and the translation excerpts; build it once per test file. */
export const fixtureDb = (): DatabaseSync => populate(new DatabaseSync(':memory:'));

/**
 * The fixture database plus TAHOT word lines after Ruth and before it (each in canonical book order), for the
 * places where the Hebrew numbering differs from the English one.
 */
export const fixtureDbWith = (
  extraTahot: readonly string[],
  earlierTahot: readonly string[] = [],
): DatabaseSync => populate(new DatabaseSync(':memory:'), extraTahot, earlierTahot);

/** Writes the fixture database to `<dir>/fixture.sqlite` and returns its path. */
export const buildFixtureDbFile = (dir: string): string => {
  const path = `${dir}/fixture.sqlite`;
  const db = new DatabaseSync(path);
  populate(db).close();
  return path;
};
