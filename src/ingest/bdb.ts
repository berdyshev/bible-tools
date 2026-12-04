/** One article of Brown-Driver-Briggs (unfoldingWord BDB-Enhanced), as plain text. */
export type BdbEntry = {
  /** e.g. "BDB1300". */
  readonly id: string;
  /** "Biblical Hebrew" or "Biblical Aramaic". */
  readonly language: string;
  readonly headword: string;
  /** Part of speech, e.g. "verb" or "noun feminine"; empty if the article names none. */
  readonly pos: string;
  /** The primary gloss, e.g. "shape, create"; empty if the article marks none. */
  readonly primary: string;
  /** The article: its first line is the head, then one line per stem and per sense. */
  readonly article: string;
};

/** One row of `bdbToStrongsMapping.csv`. */
export type BdbMapping = { readonly bdb: string; readonly strong: string };

const ID_RE = /bdbid\('(BDB\d+)'\)/;

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

const decode = (s: string): string =>
  s.replace(/&(#\d+|\w+);/g, (all, name: string) =>
    name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1))) : (ENTITIES.get(name) ?? all),
  );

const first = (html: string, tag: string): string => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(html);
  return m === null ? '' : toText(m[1] ?? '').replace(/\n/g, ' ');
};

/** Plain text of article markup: stems and senses start a line, words in other scripts become `[…]`. */
const toText = (html: string): string =>
  decode(
    html
      // Line breaks in the source are layout; lines come from the stem and sense blocks only.
      .replace(/\s+/g, ' ')
      // Words in Arabic, Syriac and other scripts are images in the source, not text.
      .replace(/<placeholder\d+\s*\/>/g, '[…]')
      // The number of occurrences after the head word.
      .replace(/<sub>\s*([^<]*?)\s*<\/sub>/g, ' ($1)')
      .replace(/<sup>\s*([^<]*?)\s*<\/sup>/g, ' $1')
      .replace(/<div\b[^>]*>/g, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((line) =>
      line
        .replace(/\s+/g, ' ')
        // Markup boundaries leave a space before punctuation: `Gen 1:1 .`, `form, fashion ;`.
        .replace(/ ([.,;:)])/g, '$1')
        .replace(/\( /g, '(')
        .trim(),
    )
    .filter((line) => line !== '')
    .join('\n');

/**
 * The article of one `Entries/BDB*.html` file; null if the file has no entry id. Only the text before the
 * first rule is the article: what follows are cross-reference stubs of the next head words.
 */
export const parseBdbEntry = (html: string): BdbEntry | null => {
  const id = ID_RE.exec(html)?.[1];
  if (id === undefined) return null;
  const headEnd = html.indexOf('</h1>');
  const afterHead = headEnd < 0 ? html : html.slice(headEnd + '</h1>'.length);
  const language = first(afterHead, 'language');
  const body = afterHead.replace(/<language>[\s\S]*?<\/language>/, '').split(/<hr\s*\/?>/)[0] ?? '';
  return {
    id,
    language,
    headword: first(body, 'bdbheb'),
    pos: first(body, 'pos'),
    primary: first(body, 'primary'),
    article: toText(body),
  };
};

const MAPPING_RE = /^(BDB\d+),(H\d+[a-z]?),/;

/** The rows of `bdbToStrongsMapping.csv` (`bdb,strongs,LemmaGuess`), in file order. */
export const parseBdbMapping = (csv: string): BdbMapping[] =>
  csv.split('\n').flatMap((line) => {
    const m = MAPPING_RE.exec(line);
    return m === null ? [] : [{ bdb: m[1] ?? '', strong: m[2] ?? '' }];
  });
