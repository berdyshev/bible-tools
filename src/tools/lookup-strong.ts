import { z } from 'zod/v4';
import type { InputError } from '../domain/errors.ts';
import { parseStrong, strongBase } from '../domain/strong.ts';
import { err, ok } from '../domain/result.ts';
import type { Result } from '../domain/result.ts';
import type { BdbArticle, BibleRepo, StrongsHebrew } from '../data/repo.ts';
import { MAX_CHARS } from './passage.ts';
import { defineTool, describeTool } from './shared.ts';
import type { DescriptionParts } from './shared.ts';

export const inputSchema = z.object({
  strong: z
    .string()
    .min(1)
    .describe(
      "Strong's number as shown by get_original, Hebrew or Greek: e.g. `H1254`, `H7704G` or `G3056` (the letter selects one sense; " +
        'zero-padding is optional). A bare number with several senses returns a menu of them.',
    ),
});

const senseSchema = z.object({ strong: z.string(), lemma: z.string(), gloss: z.string() });

export const outputSchema = z.object({
  kind: z.enum(['entry', 'menu']),
  entry: z
    .object({
      strong: z.string(),
      lemma: z.string(),
      transliteration: z.string(),
      morph: z.string(),
      gloss: z.string(),
      meaning: z.string(),
    })
    .optional(),
  senses: z.array(senseSchema),
  /** Set when the entry shown is the base entry of a sense that has none of its own. */
  note: z.string().optional(),
  /** Hebrew numbers H0001-H8674: Strong's own entry (Open Scriptures), null if there is none. */
  strongs: z
    .object({ strong: z.string(), definition: z.string(), derivation: z.string(), kjvUsage: z.string() })
    .nullable()
    .optional(),
  /**
   * Hebrew numbers H0001-H8674: the Brown-Driver-Briggs articles mapped to the number (unfoldingWord
   * BDB-Enhanced), whole; the one whose head word matches the lemma first.
   */
  bdb: z
    .array(
      z.object({
        id: z.string(),
        language: z.string(),
        headword: z.string(),
        pos: z.string(),
        primary: z.string(),
        article: z.string(),
      }),
    )
    .optional(),
});

export const descriptionParts: DescriptionParts = {
  what: "Returns the lexicon entry for one Hebrew or Greek Strong's number: lemma, transliteration, part of speech, short gloss and the other senses of the same word (STEPBible TBESH and TBESG). For a Hebrew number from H0001 to H8674 it adds Strong's own short meaning and KJV renderings and the full Brown-Driver-Briggs article (unfoldingWord BDB-Enhanced); for a Greek number it gives the TBESG meanings, based on Abbott-Smith. Prefix tags such as H9003 (`in`) are explained too.",
  when: 'Use it to explain the range of meanings of a Hebrew or Greek word and to justify a translation choice. Take the number from get_original output; accepts `H0376`, `H376`, `H7704G` and `G3056` (the letter selects one sense).',
  output: `A bare number that has several senses returns a menu, one line per sense: \`strong  lemma  «gloss»\`; pick the sense get_original shows for your verse and call again. A sense letter the lexicon does not list (for example \`G3700G\`) shows the entry of the base number, or the menu of the base number's senses when it has no entry of its own, under a note saying so. A very long entry or BDB article is cut at a line break to about ${MAX_CHARS} characters and ends with \`… (entry shortened)\`, followed by the other BDB articles of the number (\`Also in BDB:\`); the structured result keeps the full meaning and every article (for those Hebrew numbers \`meaning\` is Strong's short meaning and the articles are in \`bdb\`).`,
  not: 'It does not show where else the word occurs and does not decide the meaning in context.',
};

export const description = describeTool(descriptionParts);

export type LexiconSense = {
  readonly strong: string;
  readonly original: string;
  readonly gloss: string;
};

export type LexiconEntryView = LexiconSense & {
  readonly transliteration: string;
  readonly morph: string;
  readonly meaning: string;
};

/** TBESH meanings begin with the tail of the gloss (": country/field"); drop that separator. */
const cleanMeaning = (meaning: string): string => meaning.trim().replace(/^:\s*/, '');

const senseLine = (s: LexiconSense): string => `${s.strong}  ${s.original}  «${s.gloss}»`;

export const formatMenu = (base: string, senses: readonly LexiconSense[]): string =>
  [
    `${base} has ${senses.length} senses; pick the one get_original shows for your verse and call again:`,
    ...senses.map(senseLine),
  ].join('\n');

const SHORTENED = '… (entry shortened)';

/** `meaning` cut at the last line break that leaves room for the marker, so the result fits `budget`. */
const shorten = (meaning: string, budget: number): string => {
  if (meaning.length <= budget) return meaning;
  const room = Math.max(budget - SHORTENED.length - 1, 0);
  const lineBreak = meaning.lastIndexOf('\n', room);
  const kept = lineBreak > 0 ? meaning.slice(0, lineBreak) : meaning.slice(0, room);
  return `${kept.trimEnd()}\n${SHORTENED}`;
};

/** The entry as text, within `MAX_CHARS` unless the head, the note and the other senses alone exceed it. */
export const formatEntry = (
  entry: LexiconEntryView,
  others: readonly LexiconSense[],
  note?: string,
): string => {
  const head = `${entry.strong}  ${entry.original}  ${entry.transliteration}  [${entry.morph}]  «${entry.gloss}»`;
  const more = [
    ...(note === undefined ? [] : [note]),
    ...(others.length === 0
      ? []
      : [`Other senses: ${others.map((o) => `${o.strong} «${o.gloss}»`).join('; ')}`]),
  ];
  // The meaning shares the line budget with the head, the other senses and the line breaks around it.
  const budget = MAX_CHARS - [head, ...more].join('\n').length - 1;
  return [head, shorten(cleanMeaning(entry.meaning), budget), ...more].join('\n');
};

/** The last number of Strong's Hebrew dictionary; higher numbers are STEPBible's tags for prefixes and suffixes. */
const LAST_STRONG_HEBREW = 8674;

/** Hebrew lexicon data for a number in Strong's range: Strong's own entry and the BDB articles. */
export type HebrewLexicon = {
  readonly base: string;
  readonly strongs: StrongsHebrew | null;
  readonly bdb: readonly BdbArticle[];
};

const consonants = (s: string): string => s.replace(/[^\u05D0-\u05EA]/g, '');

/** The articles whose head word is the lemma come first; otherwise BDB order is kept. */
const byLemma = (articles: readonly BdbArticle[], lemma: string): BdbArticle[] => {
  const key = consonants(lemma);
  return articles.toSorted(
    (a, b) => Number(consonants(b.headword) === key) - Number(consonants(a.headword) === key),
  );
};

const sentence = (text: string): string => (/[.;:!?]$/.test(text) ? text : `${text}.`);

/** The entry as text with Strong's meaning and the first BDB article in place of the lexicon meaning. */
export const formatHebrewEntry = (
  entry: LexiconEntryView,
  lexicon: HebrewLexicon,
  others: readonly LexiconSense[],
  note?: string,
): string => {
  const head = `${entry.strong}  ${entry.original}  ${entry.transliteration}  [${entry.morph}]  «${entry.gloss}»`;
  const { base, strongs, bdb } = lexicon;
  const strongsLine =
    strongs === null
      ? []
      : [
          `Strong's ${base}: ${sentence(strongs.definition)}${strongs.kjvUsage === '' ? '' : ` KJV: ${strongs.kjvUsage}`}`,
        ];
  const [main, ...rest] = bdb;
  const missing =
    main !== undefined
      ? []
      : [strongs === null ? `No BDB article or Strong's entry for ${base}.` : `No BDB article for ${base}.`];
  const also =
    rest.length === 0
      ? []
      : [
          `Also in BDB: ${rest.map((a) => `${a.id} ${a.headword}${a.primary === '' ? '' : ` «${a.primary}»`}`).join('; ')}`,
        ];
  const more = [
    ...also,
    ...(note === undefined ? [] : [note]),
    ...(others.length === 0
      ? []
      : [`Other senses: ${others.map((o) => `${o.strong} «${o.gloss}»`).join('; ')}`]),
  ];
  if (main === undefined) return [head, ...strongsLine, ...missing, ...more].join('\n');
  const article = `BDB ${base} (${main.id}, ${main.language}): ${main.article}`;
  const budget = MAX_CHARS - [head, ...strongsLine, ...more].join('\n').length - 1;
  return [head, ...strongsLine, shorten(article, budget), ...more].join('\n');
};

const hebrewLexicon = (repo: BibleRepo, strong: string, lemma: string): HebrewLexicon | null => {
  const parsed = parseStrong(strong);
  if (!parsed.ok || parsed.value.lang !== 'H' || parsed.value.num > LAST_STRONG_HEBREW) return null;
  const base = strongBase(parsed.value.key);
  return { base, strongs: repo.strongsHebrew(base), bdb: byLemma(repo.bdbArticles(base), lemma) };
};

const sense = (s: LexiconSense) => ({ strong: s.strong, lemma: s.original, gloss: s.gloss });

const lookup = (
  input: string,
  repo: BibleRepo,
): Result<{ text: string; structured: z.infer<typeof outputSchema> }, InputError> => {
  const parsed = parseStrong(input);
  if (!parsed.ok) return parsed;
  const { key, sense: letter } = parsed.value;
  const base = strongBase(key);
  const senses = repo.senses(base);

  if (letter === undefined && senses.length > 1) {
    return ok({
      text: formatMenu(base, senses),
      structured: { kind: 'menu', senses: senses.map(sense) },
    });
  }
  const exact = letter === undefined ? (senses[0] ?? null) : repo.lexiconEntry(key);
  // TAGNT tags some words with a sense letter the lexicon does not list: G3700G, where the lexicon has
  // only the base number G3700, or H0430J, where it has the senses H0430G, H0430H and H0430I.
  const unlisted = exact === null && letter !== undefined;
  const baseEntry = unlisted ? (senses.find((s) => s.strong === base) ?? null) : null;
  if (unlisted && baseEntry === null && senses.length > 1) {
    const note = `${key} has no entry of its own; its base number ${base} has these senses.`;
    return ok({
      text: `${note}\n${formatMenu(base, senses)}`,
      structured: { kind: 'menu', senses: senses.map(sense), note },
    });
  }
  const entry = exact ?? baseEntry ?? (unlisted ? (senses[0] ?? null) : null);
  if (entry === null) return err({ kind: 'unknown_strong', input });
  const note = unlisted ? `${key} has no entry of its own; this is the entry of ${entry.strong}.` : undefined;
  const others = senses.filter((s) => s.strong !== entry.strong);
  // The TBESH meanings of Hebrew words come from the abridged BDB of Online Bible, which STEPBible says
  // needs its permission; Strong's own text and the full BDB replace them.
  const hebrew = hebrewLexicon(repo, entry.strong, entry.original);
  return ok({
    text: hebrew === null ? formatEntry(entry, others, note) : formatHebrewEntry(entry, hebrew, others, note),
    structured: {
      kind: 'entry',
      entry: {
        strong: entry.strong,
        lemma: entry.original,
        transliteration: entry.transliteration,
        morph: entry.morph,
        gloss: entry.gloss,
        meaning: hebrew === null ? cleanMeaning(entry.meaning) : (hebrew.strongs?.definition ?? ''),
      },
      senses: others.map(sense),
      ...(note === undefined ? {} : { note }),
      ...(hebrew === null
        ? {}
        : {
            strongs:
              hebrew.strongs === null
                ? null
                : {
                    strong: hebrew.strongs.strong,
                    definition: hebrew.strongs.definition,
                    derivation: hebrew.strongs.derivation,
                    kjvUsage: hebrew.strongs.kjvUsage,
                  },
            bdb: hebrew.bdb.map((a) => ({ ...a })),
          }),
    },
  });
};

export const lookupStrong = defineTool({
  name: 'lookup_strong',
  title: 'Lexicon entry',
  description,
  input: inputSchema,
  output: outputSchema,
  run: ({ strong }, repo) => lookup(strong, repo),
});
