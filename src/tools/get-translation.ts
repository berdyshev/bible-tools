import { z } from 'zod/v4';
import type { BibleRepo, TranslationMeta, TranslationVerse } from '../data/repo.ts';
import { BOOKS } from '../domain/books.ts';
import { formatSpan, parsePassage, spanOf, spanVerses } from '../domain/ref.ts';
import type { Span, VerseRef } from '../domain/ref.ts';
import { kjvIndex, SCHEMES } from '../domain/versification.ts';
import type { Scheme, SchemeIndex, Slot } from '../domain/versification.ts';
import type { InputError } from '../domain/errors.ts';
import { err, ok } from '../domain/result.ts';
import { VERSION_IDS, VERSIONS, type VersionId } from '../domain/versions.ts';
import { MAX_CHARS, MAX_VERSES, cappedBlocks } from './passage.ts';
import { defineTool, describeTool } from './shared.ts';
import type { DescriptionParts } from './shared.ts';

const versionList = VERSIONS.map((v) => `"${v.id}" (${v.title})`).join(', ');

export const inputSchema = z.object({
  ref: z
    .string()
    .min(1)
    .describe(
      'English book name or OSIS id + a verse (`Ruth 1:2`, `John 1:1`), a verse range ' +
        `(\`Ruth 1:1-5\`, up to ${MAX_VERSES} verses; \`Ruth 1:20-2:3\` crosses chapters) or a whole chapter ` +
        '(`Ruth 1`; long passages are cut off with a hint for the next call), in KJV numbering.',
    ),
  version: z
    .enum(VERSION_IDS, { error: `version must be one of ${versionList}` })
    .describe(`The translation: ${versionList}. One version per call.`),
  versification: z
    .enum(SCHEMES, {
      error: 'versification must be "kjv" (default), "heb" (Hebrew/Leningrad) or "rst" (Russian Synodal)',
    })
    .optional()
    .describe(
      'The numbering `ref` is in: "kjv" (default), "heb" (Hebrew/Leningrad; Old Testament only, the New Testament keeps KJV numbering) or "rst" (Russian Synodal, canonical edition). The text is the same; only the numbers differ, e.g. Hebrew Malachi 3:19 is KJV Malachi 4:1 and RST Psalm 50:3 is KJV Psalm 51:1.',
    ),
});

export const outputSchema = z.object({
  ref: z.string(),
  version: z.enum(VERSION_IDS),
  versification: z.enum(SCHEMES),
  verses: z.array(
    z.object({
      /** `chapter:verse` in the requested numbering. */
      ref: z.string(),
      /** The KJV verses that hold it. */
      kjv: z.array(z.string()),
      /** Null if the translation lacks the verse or showed its text at an earlier verse. */
      text: z.string().nullable(),
      /** The translation's own number where it differs from `ref`. */
      ownRef: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
});

export const descriptionParts: DescriptionParts = {
  what:
    'Returns the text of a verse, verse range or chapter in one public-domain or freely licensed translation: King James Version, Darby, Elberfelder 1905 (German), Ohienko (Ukrainian) or Russian Synodal, ' +
    'in KJV verse numbering, or in Hebrew (Leningrad) or Russian Synodal numbering with `versification`; where the translation numbers a verse differently, its own number is added at the end of the line.',
  when: 'Use it to compare how a translation renders a passage; call it once per version you need, since each call returns a single version.',
  output:
    'Output: a header line `Ruth 1:1-3 — KJV (King James Version), KJV numbering` (or `Hebrew numbering`, `Russian Synodal numbering`) with a legend for the markers the version uses, then one line per verse `1:2 text`, with the own number at the end (`13:1 text  [RST 13:2]`); a verse the version lacks or joins to another is a line with the number only (`8:37`), and the legend then says so. ' +
    '`[…]` means words added by the translators, except in Elberfelder 1905 where it marks readings of the traditional text that the critical text omits; `⸨…⸩` is a note of the module (KJV marginal notes). Elberfelder 1905 shows no verse numbers of its own: its module marks them inconsistently; use get_original with versification "heb" for the Hebrew numbering. ' +
    `A range is capped at ${MAX_VERSES} verses and about ${MAX_CHARS} characters: a longer passage ends with \`truncated — call get_translation again with "Ruth 1:11-22"\`. ` +
    'KJV numbering differs from the English (NRSV) numbering of get_original in a few places: Psalm titles are verse 0 there but part of verse 1 here, and 2 Corinthians 13:12-14, 3 John 1:14-15 and Revelation 12:17-18/13:1 are divided differently.',
  not: "It does not return the original-language words, Strong's numbers or definitions: use get_original for the Hebrew or Greek words, then lookup_strong.",
};

export const description = describeTool(descriptionParts);

const legend = (meta: TranslationMeta, hasEmpty: boolean): string =>
  [
    ...(meta.bracketMeaning === null ? [] : [`[..] = ${meta.bracketMeaning}`]),
    ...(meta.hasNotes ? ['⸨..⸩ = note'] : []),
    ...(meta.markers === null ? [] : [meta.markers]),
    ...(hasEmpty ? ['a verse number with no text = a verse this translation omits or joins to another'] : []),
  ]
    .map((entry) => `; ${entry}`)
    .join('');

const SCHEME_LABEL: Readonly<Record<Scheme, string>> = {
  kjv: 'KJV numbering',
  heb: 'Hebrew numbering',
  rst: 'Russian Synodal numbering',
};

const header = (span: Span, meta: TranslationMeta, scheme: Scheme, hasEmpty: boolean): string =>
  `${formatSpan(span)} — ${meta.label} (${meta.title}), ${SCHEME_LABEL[scheme]}${legend(meta, hasEmpty)}`;

/** One verse of the requested numbering, with the text of the KJV slots that hold it. */
export type PlacedVerse = {
  readonly ref: VerseRef;
  /** The KJV slots that hold the verse, `chapter:verse`. */
  readonly kjv: readonly string[];
  /** The text, or null if the translation lacks it or has already shown it for an earlier verse. */
  readonly text: string | null;
  /** The translation's own number for the verse where it differs from the requested one; null otherwise. */
  readonly ownRef: string | null;
};

const at = (chapter: number, verse: number): string => `${chapter}:${verse}`;

/** The last verse of a ref that may be a range: `20:4` of `20:2-4`, `4:2` of `3:31-4:2`. */
const endOf = (ref: string): string => {
  const [start = '', end] = ref.split('-');
  if (end === undefined) return start;
  return end.includes(':') ? end : `${start.split(':')[0] ?? ''}:${end}`;
};

/** `3:1`, `3:1-2` or `3:31-4:2`: from the start of the first of `refs` to the end of the last. */
const joinRefs = (refs: readonly string[]): string | null => {
  const firstRef = refs[0];
  const lastRef = refs.at(-1);
  if (firstRef === undefined || lastRef === undefined) return null;
  const first = firstRef.split('-')[0] ?? '';
  const last = endOf(lastRef);
  if (first === last) return first;
  const [firstChapter] = first.split(':');
  const [lastChapter, lastVerse] = last.split(':');
  return firstChapter === lastChapter ? `${first}-${lastVerse ?? ''}` : `${first}-${last}`;
};

/**
 * The verses of `span` in the numbering of `index`, each with the text of its KJV slots; a slot's text is
 * shown once, at the first verse that holds it.
 */
export const placeVerses = (
  span: Span,
  index: SchemeIndex,
  rows: readonly TranslationVerse[],
): PlacedVerse[] => {
  const byRef = new Map(rows.map((v) => [at(v.chapter, v.verse), v]));
  const shown = new Set<string>();
  return Array.from(spanVerses(span, index.bounds), (ref): PlacedVerse => {
    const slots = index.slots(ref.chapter, ref.verse).map((s) => at(s.chapter, s.verse));
    const present = slots.flatMap((slot) => {
      const row = byRef.get(slot);
      return row === undefined ? [] : [{ slot, row }];
    });
    const fresh = present.filter((p) => !shown.has(p.slot));
    for (const p of fresh) shown.add(p.slot);
    const own = joinRefs(present.map((p) => p.row.nativeRef ?? p.slot));
    return {
      ref,
      kjv: slots,
      text: fresh.length === 0 ? null : fresh.map((p) => p.row.text).join(' '),
      ownRef: own === at(ref.chapter, ref.verse) ? null : own,
    };
  });
};

// The requested number starts the line and the translation's own number ends it, so the requested number is
// always read first.
const verseLine = (verse: PlacedVerse, label: string): string => {
  const number = at(verse.ref.chapter, verse.ref.verse);
  const own = verse.ownRef === null ? '' : `  [${label} ${verse.ownRef}]`;
  return verse.text === null ? `${number}${own}` : `${number} ${verse.text}${own}`;
};

/** The passage as text and the verses it shows; a cut passage ends with the call that returns the rest. */
const render = (
  span: Span,
  meta: TranslationMeta,
  scheme: Scheme,
  verses: readonly PlacedVerse[],
): { readonly text: string; readonly shown: readonly PlacedVerse[] } => {
  const hasEmpty = verses.some((v) => v.text === null);
  const { text, shown } = cappedBlocks(
    'get_translation',
    span,
    header(span, meta, scheme, hasEmpty),
    verses.map((v) => ({ ref: v.ref, text: verseLine(v, meta.label) })),
    // The next call reads the reference in KJV numbering unless it is told otherwise.
    scheme === 'kjv' ? '' : `, versification "${scheme}"`,
  );
  return { text, shown: verses.slice(0, shown) };
};

/**
 * A passage in one translation, in KJV numbering, one line per verse, within the verse and character caps; a
 * cut passage ends with the call that returns the rest.
 */
export const formatTranslation = (
  span: Span,
  meta: TranslationMeta,
  verses: readonly TranslationVerse[],
): string => render(span, meta, 'kjv', placeVerses(span, kjvIndex(span.book), verses)).text;

/**
 * Where a verse that KJV numbering lacks stands in it; the cases where the English numbering of get_original
 * has it. A psalm has a verse 0 there only when it has a title.
 */
const kjvNote = (e: InputError, repo: BibleRepo): InputError => {
  if (e.kind !== 'verse_out_of_range') return e;
  const ref = `${e.book} ${e.chapter}:${e.verse}`;
  const psalms = BOOKS.find((b) => b.id === 'Ps');
  const titled = (chapter: number): boolean =>
    psalms !== undefined &&
    repo.verseBounds({ kind: 'verse', book: psalms, chapter, verse: 1, versification: 'eng' })?.first === 0;
  if (e.book === 'Psalms' && e.verse === 0 && titled(e.chapter))
    return {
      ...e,
      note: `In KJV numbering a psalm title is part of verse 1: use "${e.book} ${e.chapter}:1"`,
    };
  if (ref === 'Revelation 12:18')
    return { ...e, note: 'In KJV numbering this sentence opens Revelation 13:1: use "Revelation 13:1"' };
  if (ref === '3 John 1:15')
    return { ...e, note: 'In KJV numbering this verse is part of 3 John 1:14: use "3 John 1:14"' };
  return e;
};

const metaOf = (repo: BibleRepo, version: VersionId): TranslationMeta => {
  const meta = repo.translations().find((m) => m.id === version);
  if (meta === undefined) throw new Error(`translation "${version}" is not in the database`);
  return meta;
};

export const getTranslation = defineTool({
  name: 'get_translation',
  title: 'Verse text in a translation',
  description,
  input: inputSchema,
  output: outputSchema,
  run: ({ ref, version, versification }, repo) => {
    const requested = versification ?? 'kjv';
    const parsed = parsePassage(ref, requested === 'heb' ? 'heb' : 'eng');
    if (!parsed.ok) return parsed;
    // The New Testament has no Hebrew numbering; it is read, and labelled, as KJV.
    const scheme = requested === 'heb' && parsed.value.book.testament === 'NT' ? 'kjv' : requested;
    const index = repo.schemeIndex(parsed.value.book, scheme);
    const span = spanOf(parsed.value, index.bounds);
    if (!span.ok) return err(scheme === 'kjv' ? kjvNote(span.error, repo) : span.error);
    const meta = metaOf(repo, version);
    const placed = placeVerses(span.value, index, slotRows(repo, version, span.value, index));
    // Asked in its own numbering, a translation's number is the one asked for, whatever its module marks.
    const verses = scheme === version ? placed.map((v) => ({ ...v, ownRef: null })) : placed;
    const { text, shown } = render(span.value, meta, scheme, verses);
    return ok({
      text,
      structured: {
        ref: formatSpan(span.value),
        version,
        versification: scheme,
        verses: shown.map((v) => ({
          ref: at(v.ref.chapter, v.ref.verse),
          kjv: [...v.kjv],
          text: v.text,
          ownRef: v.ownRef,
        })),
        truncated: shown.length < verses.length,
      },
    });
  },
});

/** The stored verses of every KJV slot the passage's verses sit on. */
const slotRows = (
  repo: BibleRepo,
  version: VersionId,
  span: Span,
  index: SchemeIndex,
): TranslationVerse[] => {
  const slots = Array.from(spanVerses(span, index.bounds)).flatMap((r) => index.slots(r.chapter, r.verse));
  const first = slots.reduce<Slot | undefined>(
    (a, s) => (a === undefined || before(s, a) ? s : a),
    undefined,
  );
  const last = slots.reduce<Slot | undefined>((a, s) => (a === undefined || before(a, s) ? s : a), undefined);
  if (first === undefined || last === undefined) return [];
  return repo.translationVerses(version, { ...span, start: first, end: last });
};

const before = (a: Slot, b: Slot): boolean =>
  a.chapter < b.chapter || (a.chapter === b.chapter && a.verse < b.verse);
