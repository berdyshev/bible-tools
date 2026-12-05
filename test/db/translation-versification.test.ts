import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBibleRepo } from '../../src/data/repo.ts';
import { getTranslation, outputSchema, placeVerses } from '../../src/tools/get-translation.ts';
import { normalizeBook } from '../../src/domain/books.ts';
import { spanOf } from '../../src/domain/ref.ts';
import { cappedBlocks } from '../../src/tools/passage.ts';
import { nativeIndex } from '../../src/domain/versification.ts';
import { fixtureDbWith } from '../helpers/fixture-db.ts';
import { NUMBERS_13 } from '../helpers/numbers-fixture.ts';
import { PSALM_3 } from '../helpers/psalm-fixture.ts';
import { textOf } from '../helpers/tool-text.ts';

// TAHOT word lines, copied unchanged: `Mal.4.1(3.19)` is English (KJV) 4:1, Hebrew 3:19.
const MALACHI = [
  'Mal.4.1(3.19)#01=L\tכִּֽי\\־\tki-\tfor\t{H3588A}\\H9014\tHTc\t\t\tH3588A\t\t\t{H3588A=כִּי=for}\\H9014=־=link\t\t\t\t\t',
  'Mal.4.2(3.20)#01=L\tוְ/זָרְחָ֨ה\tve./za.re.Chah\tand/ it will rise\tH9001/{H2224}\tHc/Vqq3fs\t\t\tH2224\t\t\tH9001=ו=&/{H2224=זָרַח=to rise}\t\t\t\t\t',
];

const kingsBook = normalizeBook('1Kgs');
assert.ok(kingsBook.ok);
const kings = kingsBook.value;

const repo = createBibleRepo(fixtureDbWith([...PSALM_3, ...MALACHI], NUMBERS_13));

const call = (ref: string, version: 'kjv' | 'rst' | 'darby', versification?: 'kjv' | 'heb' | 'rst') =>
  getTranslation.call(versification === undefined ? { ref, version } : { ref, version, versification }, repo);

const structured = (result: ReturnType<typeof call>) => {
  assert.notEqual(result.isError, true, textOf(result));
  return outputSchema.parse(result.structuredContent);
};

void test('Hebrew Malachi 3:19 is the KJV verse Malachi 4:1', () => {
  const result = call('Mal 3:19', 'kjv', 'heb');
  const lines = textOf(result).split('\n');
  assert.match(lines[0] ?? '', /^Malachi 3:19 — KJV \(King James Version\), Hebrew numbering/);
  assert.match(
    lines[1] ?? '',
    /^3:19 For, behold, the day cometh, that shall burn as an oven;.*  \[KJV 4:1\]$/,
  );
  const out = structured(result);
  assert.equal(out.versification, 'heb');
  assert.deepEqual(
    out.verses.map((v) => ({ ref: v.ref, kjv: v.kjv, own: v.ownRef })),
    [{ ref: '3:19', kjv: ['4:1'], own: '4:1' }],
  );
  assert.match(out.verses[0]?.text ?? '', /^For, behold, the day cometh/);
});

void test('without versification the reference is read in KJV numbering, as before', () => {
  const lines = textOf(call('Mal 4:1', 'kjv')).split('\n');
  assert.match(lines[0] ?? '', /, KJV numbering/);
  assert.match(lines[1] ?? '', /^4:1 For, behold/);
  assert.doesNotMatch(lines[1] ?? '', /\[KJV/);
});

// rsc.vrs: RST Num 13:1 is Hebrew (and KJV) 12:16, RST 13:2 is 13:1.
void test('RST numbering goes through the Hebrew verses to their KJV slots', () => {
  const rst = textOf(call('Num 13:2', 'rst', 'rst')).split('\n');
  assert.match(rst[0] ?? '', /^Numbers 13:2 — RST \(Russian Synodal\), Russian Synodal numbering/);
  assert.equal(rst[1], '13:2 И сказал Господь Моисею, говоря:');
  const kjv = textOf(call('Num 13:2', 'kjv', 'rst')).split('\n');
  assert.equal(kjv[1], '13:2 And the LORD spake unto Moses, saying,  [KJV 13:1]');
});

// Hebrew Ps 3:1 is the title and 3:2 the first line; KJV prints both as 3:1.
void test('the RST translation asked in RST numbering shows no second number', () => {
  const rst = textOf(call('Num 13:2-3', 'rst', 'rst')).split('\n');
  assert.deepEqual(rst.slice(1), [
    '13:2 И сказал Господь Моисею, говоря:',
    '13:3 пошли от себя людей, чтобы они высмотрели землю Ханаанскую, которую Я даю сынам Израилевым; по одному человеку от колена отцов их пошлите, главных из них.',
  ]);
});

void test('two Hebrew verses on one KJV verse show its text once, then a bare number', () => {
  const result = call('Ps 3:1-2', 'kjv', 'heb');
  const lines = textOf(result).split('\n');
  assert.match(
    lines[0] ?? '',
    /a verse number with no text = a verse this translation omits or joins to another/,
  );
  assert.match(
    lines[1] ?? '',
    /^3:1 A Psalm of David, when he fled from Absalom his son\. LORD, how are they increased/,
  );
  assert.equal(lines[2], '3:2  [KJV 3:1]');
  assert.deepEqual(
    structured(result).verses.map((v) => ({ ref: v.ref, text: v.text === null ? null : 'text' })),
    [
      { ref: '3:1', text: 'text' },
      { ref: '3:2', text: null },
    ],
  );
});

void test('a single Hebrew verse that shares a KJV verse still gets its text', () => {
  const lines = textOf(call('Ps 3:2', 'kjv', 'heb')).split('\n');
  assert.match(lines[1] ?? '', /^3:2 A Psalm of David.*  \[KJV 3:1\]$/);
});

void test('a verse the numbering does not have is an error with its range', () => {
  const result = call('Mal 3:25', 'kjv', 'heb');
  assert.equal(result.isError, true);
  assert.match(textOf(result), /Malachi 3 has no verse 25/);
});

// Ohienko marks KJV 1Kgs 20:2 as its own 20:2-3; Hebrew 20:3 sits on KJV 20:2 and 20:3.
void test('the own number of a verse on several slots runs from the first start to the last end', () => {
  const index = nativeIndex([
    { chapter: 20, verse: 2, nativeRef: null },
    { chapter: 20, verse: 3, nativeRef: null },
  ]);
  const span = spanOf(
    { kind: 'verse', book: kings, chapter: 20, verse: 3, versification: 'eng' },
    index.bounds,
  );
  assert.ok(span.ok);
  const placed = placeVerses(
    span.value,
    {
      slots: () => [
        { chapter: 20, verse: 2 },
        { chapter: 20, verse: 3 },
      ],
      bounds: index.bounds,
    },
    [
      { chapter: 20, verse: 2, nativeRef: '20:2-3', text: 'a' },
      { chapter: 20, verse: 3, nativeRef: '20:4', text: 'b' },
    ],
  );
  assert.equal(placed[0]?.ownRef, '20:2-4');
});

void test('a cut passage in another numbering says which numbering the next call takes', () => {
  const span = spanOf({ kind: 'chapter', book: kings, chapter: 1, versification: 'eng' }, () => ({
    first: 1,
    last: 12,
  }));
  assert.ok(span.ok);
  const blocks = Array.from({ length: 12 }, (_, i) => ({
    ref: { kind: 'verse', book: kings, chapter: 1, verse: i + 1, versification: 'eng' } as const,
    text: `1:${i + 1} x`,
  }));
  const { text, shown } = cappedBlocks('get_translation', span.value, 'h', blocks, ', versification "heb"');
  assert.equal(shown, 10);
  assert.equal(
    text.split('\n').at(-1),
    'truncated — call get_translation again with "1 Kings 1:11-12", versification "heb"',
  );
});

void test('a New Testament passage asked in Hebrew numbering is labelled KJV numbering', () => {
  const result = getTranslation.call({ ref: 'Rom 16:25', version: 'rst', versification: 'heb' }, repo);
  assert.match(textOf(result).split('\n')[0] ?? '', /, KJV numbering/);
  assert.equal(outputSchema.parse(result.structuredContent).versification, 'kjv');
});
