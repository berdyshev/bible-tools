import type { Book } from './books.ts';
import { kjvBounds } from './kjv.ts';
import type { VerseBounds } from './ref.ts';

/**
 * The verse numberings a translation can be asked in: KJV (the numbering the translations are stored in),
 * Hebrew (Leningrad, the numbering of the original) and Russian Synodal.
 */
export const SCHEMES = ['kjv', 'heb', 'rst'] as const;
export type Scheme = (typeof SCHEMES)[number];

/** A verse in KJV numbering, where every translation is stored. */
export type Slot = { readonly chapter: number; readonly verse: number };

/** How one book's verses in some numbering sit on KJV slots. */
export type SchemeIndex = {
  /** The KJV slots that hold the verse, in text order; empty if the numbering has no such verse. */
  readonly slots: (chapter: number, verse: number) => readonly Slot[];
  /** The lowest and highest verse of a chapter in this numbering; null if it has none. */
  readonly bounds: (chapter: number) => VerseBounds | null;
};

const key = (chapter: number, verse: number): string => `${chapter}:${verse}`;

/** An index over `(own verse → KJV slot)` pairs, which may repeat and come in text order. */
const indexOf = (pairs: Iterable<readonly [own: Slot, kjv: Slot]>): SchemeIndex => {
  const slots = new Map<string, Slot[]>();
  const bounds = new Map<number, { first: number; last: number }>();
  for (const [own, kjv] of pairs) {
    const k = key(own.chapter, own.verse);
    const list = slots.get(k) ?? [];
    if (!list.some((s) => s.chapter === kjv.chapter && s.verse === kjv.verse)) list.push(kjv);
    slots.set(k, list);
    const b = bounds.get(own.chapter);
    bounds.set(
      own.chapter,
      b === undefined
        ? { first: own.verse, last: own.verse }
        : { first: Math.min(b.first, own.verse), last: Math.max(b.last, own.verse) },
    );
  }
  return {
    slots: (chapter, verse) => slots.get(key(chapter, verse)) ?? [],
    bounds: (chapter) => bounds.get(chapter) ?? null,
  };
};

/** One TAHOT word's verse in Hebrew and in English numbering. */
export type VersePair = {
  readonly hebChapter: number;
  readonly hebVerse: number;
  readonly chapter: number;
  readonly verse: number;
};

/**
 * Hebrew numbering from the words of the original: a Hebrew verse sits on the English verses its words
 * carry. English (NRSV) numbering equals KJV in the Old Testament except for psalm titles, which are verse 0
 * in English and part of verse 1 in KJV.
 */
export const hebIndex = (pairs: Iterable<VersePair>): SchemeIndex =>
  indexOf(
    (function* () {
      for (const p of pairs) {
        yield [
          { chapter: p.hebChapter, verse: p.hebVerse },
          { chapter: p.chapter, verse: Math.max(p.verse, 1) },
        ] as const;
      }
    })(),
  );

/** A stored verse of a translation: its KJV slot and the module's own number where it differs. */
export type NativeRow = {
  readonly chapter: number;
  readonly verse: number;
  readonly nativeRef: string | null;
};

/** Verses `from` to `to` of chapter `c`. */
const run = (c: number, from: number, to: number): Slot[] =>
  Array.from({ length: Math.max(to - from + 1, 0) }, (_, i) => ({ chapter: c, verse: from + i }));

const NATIVE_RE = /^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/;

/**
 * The own numbers a stored `native_ref` names: `13:2`, `3:1-2` for two verses on one slot, or `3:31-4:2`
 * across chapters (its first verse and the verses of its last chapter: the first chapter's end is unknown).
 */
const ownVerses = (row: NativeRow): Slot[] => {
  if (row.nativeRef === null) return [{ chapter: row.chapter, verse: row.verse }];
  const m = NATIVE_RE.exec(row.nativeRef);
  if (m === null) return [];
  const chapter = Number(m[1]);
  const first = Number(m[2]);
  const endChapter = m[3] === undefined ? chapter : Number(m[3]);
  const last = m[4] === undefined ? first : Number(m[4]);
  return endChapter === chapter
    ? run(chapter, first, last)
    : [{ chapter, verse: first }, ...run(endChapter, 1, last)];
};

/** A translation's own numbering, from the numbers its module marks on the KJV slots. */
export const nativeIndex = (rows: Iterable<NativeRow>): SchemeIndex =>
  indexOf(
    (function* () {
      for (const row of rows) {
        for (const own of ownVerses(row)) yield [own, { chapter: row.chapter, verse: row.verse }] as const;
      }
    })(),
  );

/** KJV numbering: every verse is its own slot. */
export const kjvIndex = (book: Book): SchemeIndex => {
  const bounds = kjvBounds(book);
  return {
    slots: (chapter, verse) => {
      const b = bounds(chapter);
      return b !== null && Number.isInteger(verse) && verse >= b.first && verse <= b.last
        ? [{ chapter, verse }]
        : [];
    },
    bounds,
  };
};
