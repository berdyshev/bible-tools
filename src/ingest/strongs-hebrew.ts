/**
 * One entry of Strong's Hebrew dictionary (Open Scriptures `StrongHebrewG.xml`, public domain): Strong's own
 * text only. The outline of senses the file also carries (`<list>`) comes from the abridged BDB of Online
 * Bible and is not kept.
 */
export type StrongsHebrewEntry = {
  /** Padded to four digits, as in the words table: "H0002". */
  readonly strong: string;
  readonly lemma: string;
  readonly transliteration: string;
  readonly pronunciation: string;
  /** Strong's part-of-speech code, e.g. "n-m" or "v". */
  readonly morph: string;
  /** Where the word comes from: "a primitive root;", "from H0001". */
  readonly derivation: string;
  /** Strong's short meaning. */
  readonly definition: string;
  /** The KJV renderings of the word. */
  readonly kjvUsage: string;
};

const ENTRY_RE = /<div type="entry"[^>]*>([\s\S]*?)<\/div>/g;
const HEAD_RE = /<w\b([^>]*\bID="H(\d+)"[^>]*)>/;
const ATTR_RE = /(\w+)="([^"]*)"/g;

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

const decode = (s: string): string => s.replace(/&(\w+);/g, (all, name: string) => ENTITIES.get(name) ?? all);

const attributes = (text: string): ReadonlyMap<string, string> =>
  new Map(Array.from(text.matchAll(ATTR_RE), (m) => [m[1] ?? '', decode(m[2] ?? '')]));

const padded = (num: string): string => `H${num.padStart(4, '0')}`;

/** A cross-reference `<w lemma=… src="1" xlit=…/>` reads as `אָב (ʼâb, H0001)`. */
const crossReference = (attrs: string): string => {
  const a = attributes(attrs);
  const src = a.get('src');
  const details = [a.get('xlit'), src === undefined ? undefined : padded(src)].filter((d) => d !== undefined);
  const lemma = a.get('lemma') ?? '';
  return details.length === 0 ? lemma : `${lemma} (${details.join(', ')})`;
};

const plain = (xml: string): string =>
  decode(xml.replace(/<w\b([^>]*?)\/>/g, (_, attrs: string) => crossReference(attrs)).replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

const note = (body: string, type: string): string => {
  const m = new RegExp(`<note type="${type}">([\\s\\S]*?)</note>`).exec(body);
  return m === null ? '' : plain(m[1] ?? '');
};

/** The entries of the dictionary in file order; a `div` without a Hebrew head word is skipped. */
export const parseStrongsHebrew = (xml: string): StrongsHebrewEntry[] =>
  Array.from(xml.matchAll(ENTRY_RE)).flatMap((m) => {
    const body = m[1] ?? '';
    const head = HEAD_RE.exec(body);
    if (head === null) return [];
    const a = attributes(head[1] ?? '');
    return [
      {
        strong: padded(head[2] ?? ''),
        lemma: a.get('lemma') ?? '',
        transliteration: a.get('xlit') ?? '',
        pronunciation: a.get('POS') ?? '',
        morph: a.get('morph') ?? '',
        derivation: note(body, 'exegesis'),
        definition: note(body, 'explanation'),
        kjvUsage: note(body, 'translation'),
      },
    ];
  });
