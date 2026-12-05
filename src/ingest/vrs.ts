// Paratext versification files (`.vrs`): `org.vrs` (the Hebrew Bible, BHS) and `rsc.vrs` (the canonical,
// Protestant edition of the Russian Synodal Bible). A book line gives the last verse of each chapter; a
// mapping line reads `RST ref = BHS ref`, each side one verse or a range in one chapter.

export type Vrs = {
  /** Last verse of each chapter, by Paratext book code. */
  readonly counts: ReadonlyMap<string, readonly number[]>;
  /** The mapping lines, comments removed. */
  readonly maps: readonly string[];
};

/** A verse of RST numbering and one Hebrew verse it holds; null when it holds none. */
export type RstVerse = {
  readonly book: string;
  readonly chapter: number;
  readonly verse: number;
  readonly hebChapter: number | null;
  readonly hebVerse: number | null;
};

/** Paratext codes of the Old Testament books, by OSIS id. */
const PARATEXT: Readonly<Record<string, string>> = {
  Gen: 'GEN',
  Exod: 'EXO',
  Lev: 'LEV',
  Num: 'NUM',
  Deut: 'DEU',
  Josh: 'JOS',
  Judg: 'JDG',
  Ruth: 'RUT',
  '1Sam': '1SA',
  '2Sam': '2SA',
  '1Kgs': '1KI',
  '2Kgs': '2KI',
  '1Chr': '1CH',
  '2Chr': '2CH',
  Ezra: 'EZR',
  Neh: 'NEH',
  Esth: 'EST',
  Job: 'JOB',
  Ps: 'PSA',
  Prov: 'PRO',
  Eccl: 'ECC',
  Song: 'SNG',
  Isa: 'ISA',
  Jer: 'JER',
  Lam: 'LAM',
  Ezek: 'EZK',
  Dan: 'DAN',
  Hos: 'HOS',
  Joel: 'JOL',
  Amos: 'AMO',
  Obad: 'OBA',
  Jonah: 'JON',
  Mic: 'MIC',
  Nah: 'NAM',
  Hab: 'HAB',
  Zeph: 'ZEP',
  Hag: 'HAG',
  Zech: 'ZEC',
  Mal: 'MAL',
};
const OSIS = new Map(Object.entries(PARATEXT).map(([osis, code]) => [code, osis]));

/**
 * Hebrew verses that canonical RST does not number. Song 1:1, the superscription, is left out of rsc.vrs
 * (RST 1:1-16 = Hebrew 1:2-17); it joins RST 1:1 so that every Hebrew verse has an RST number.
 */
const UNNUMBERED: readonly { book: string; heb: [number, number]; rst: [number, number] }[] = [
  { book: 'Song', heb: [1, 1], rst: [1, 1] },
];

/**
 * RST verses with no Hebrew verse. The Hebrew text has no Neh 7:68; rsc.vrs maps RST 7:68 onto 7:67 only by
 * convention, which would show 7:67 twice.
 */
const WITHOUT_HEBREW: readonly { book: string; rst: [number, number] }[] = [{ book: 'Neh', rst: [7, 68] }];

export const parseVrs = (text: string): Vrs => {
  const counts = new Map<string, number[]>();
  const maps: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = (raw.split('#')[0] ?? '').trim();
    if (line === '') continue;
    if (line.includes('=')) {
      maps.push(line.replace(/\s+/g, ' '));
      continue;
    }
    const [book = '', ...chapters] = line.split(/\s+/);
    const list: number[] = [];
    for (const c of chapters) {
      const m = /^(\d+):(\d+)$/.exec(c);
      if (m === null) throw new Error(`bad verse count "${c}" in "${line}"`);
      list[Number(m[1]) - 1] = Number(m[2]);
    }
    counts.set(book, list);
  }
  return { counts, maps };
};

type Side = { readonly book: string; readonly chapter: number; readonly verses: readonly number[] };

/** `PSA 86:2-7` as book, chapter and verses; verse 0, text before verse 1 (a psalm title), is verse 1. */
const side = (ref: string, line: string): Side => {
  const m = /^(\w+) (\d+):(\d+)(?:-(\d+))?$/.exec(ref.trim());
  if (m === null) throw new Error(`bad reference in "${line}"`);
  const from = Number(m[3]);
  const to = m[4] === undefined ? from : Number(m[4]);
  return {
    book: m[1] ?? '',
    chapter: Number(m[2]),
    verses: Array.from({ length: to - from + 1 }, (_, i) => Math.max(from + i, 1)),
  };
};

const at = (chapter: number, verse: number): string => `${chapter}:${verse}`;

/** The Hebrew verses behind each listed RST verse of one book, keyed `chapter:verse`. */
const listed = (rsc: Vrs, book: string): Map<string, [number, number][]> => {
  const out = new Map<string, [number, number][]>();
  for (const line of rsc.maps) {
    const [left = '', right = ''] = line.split('=');
    const rst = side(left, line);
    if (OSIS.get(rst.book) !== book) continue;
    const heb = side(right, line);
    if (heb.book !== rst.book) throw new Error(`mapping across books: "${line}"`);
    if (rst.verses.length !== heb.verses.length && rst.verses.length !== 1 && heb.verses.length !== 1)
      throw new Error(`ranges of different lengths: "${line}"`);
    for (let i = 0; i < Math.max(rst.verses.length, heb.verses.length); i++) {
      const r = rst.verses[rst.verses.length === 1 ? 0 : i] ?? 1;
      const h = heb.verses[heb.verses.length === 1 ? 0 : i] ?? 1;
      const k = at(rst.chapter, r);
      const list = out.get(k) ?? [];
      if (!list.some(([c, v]) => c === heb.chapter && v === h)) list.push([heb.chapter, h]);
      out.set(k, list);
    }
  }
  return out;
};

const byPlace = (a: RstVerse, b: RstVerse): number =>
  [
    a.chapter - b.chapter,
    a.verse - b.verse,
    (a.hebChapter ?? 0) - (b.hebChapter ?? 0),
    (a.hebVerse ?? 0) - (b.hebVerse ?? 0),
  ].find((d) => d !== 0) ?? 0;

/**
 * Every RST verse of the given books with the Hebrew verses it holds, from rsc.vrs; verses it does not list
 * hold the Hebrew verse of the same number. `hebCounts` are the Hebrew verse counts per chapter by OSIS id.
 * Throws when the mapping names a Hebrew verse that does not exist or leaves a Hebrew verse without an RST one.
 */
export const rstVerses = (rsc: Vrs, hebCounts: ReadonlyMap<string, readonly number[]>): RstVerse[] => {
  const all: RstVerse[] = [];
  const problems: string[] = [];
  const unmapped: string[] = [];
  for (const [book, counts] of hebCounts) {
    const code = PARATEXT[book] ?? book;
    const rstCounts = rsc.counts.get(code);
    if (rstCounts === undefined) throw new Error(`rsc.vrs has no verse counts for ${code}`);
    const map = listed(rsc, book);
    const covered = new Set<string>();
    const rows: RstVerse[] = [];
    const add = (chapter: number, verse: number, heb: readonly [number, number] | null): void => {
      rows.push({ book, chapter, verse, hebChapter: heb?.[0] ?? null, hebVerse: heb?.[1] ?? null });
      if (heb !== null) covered.add(at(heb[0], heb[1]));
    };
    for (const u of UNNUMBERED) if (u.book === book) add(u.rst[0], u.rst[1], u.heb);
    rstCounts.forEach((last, ci) => {
      for (let v = 1; v <= last; v++) {
        if (WITHOUT_HEBREW.some((w) => w.book === book && w.rst[0] === ci + 1 && w.rst[1] === v)) {
          add(ci + 1, v, null);
          continue;
        }
        for (const heb of map.get(at(ci + 1, v)) ?? [[ci + 1, v]]) {
          if (heb[1] > (counts[heb[0] - 1] ?? 0))
            problems.push(
              `RST ${book} ${at(ci + 1, v)} maps to Hebrew ${at(heb[0], heb[1])}, which does not exist`,
            );
          else add(ci + 1, v, heb);
        }
      }
    });
    counts.forEach((last, ci) => {
      for (let v = 1; v <= last; v++)
        if (!covered.has(at(ci + 1, v))) unmapped.push(`${book} ${at(ci + 1, v)}`);
    });
    all.push(...rows.toSorted(byPlace));
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  if (unmapped.length > 0) throw new Error(`Hebrew verses without an RST verse: ${unmapped.join(', ')}`);
  return all;
};

/** The books whose Hebrew verse counts differ from org.vrs. */
export const countMismatches = (org: Vrs, hebCounts: ReadonlyMap<string, readonly number[]>): string[] =>
  [...hebCounts]
    .filter(([book, counts]) => {
      const expected = org.counts.get(PARATEXT[book] ?? book);
      return expected === undefined || expected.join() !== counts.join();
    })
    .map(([book]) => book);
