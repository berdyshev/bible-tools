import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBibleRepo } from '../../src/data/repo.ts';
import { getTranslation, outputSchema } from '../../src/tools/get-translation.ts';
import { fixtureDbWith } from '../helpers/fixture-db.ts';
import { PSALM_3 } from '../helpers/psalm-fixture.ts';
import { textOf } from '../helpers/tool-text.ts';

// TAHOT word lines, copied unchanged: `Mal.4.1(3.19)` is English (KJV) 4:1, Hebrew 3:19.
const MALACHI = [
  'Mal.4.1(3.19)#01=L\tכִּֽי\\־\tki-\tfor\t{H3588A}\\H9014\tHTc\t\t\tH3588A\t\t\t{H3588A=כִּי=for}\\H9014=־=link\t\t\t\t\t',
  'Mal.4.2(3.20)#01=L\tוְ/זָרְחָ֨ה\tve./za.re.Chah\tand/ it will rise\tH9001/{H2224}\tHc/Vqq3fs\t\t\tH2224\t\t\tH9001=ו=&/{H2224=זָרַח=to rise}\t\t\t\t\t',
];

const repo = createBibleRepo(fixtureDbWith([...PSALM_3, ...MALACHI]));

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

// The RST module marks Num 13:2 on the KJV slot 13:1.
void test('RST numbering finds the KJV slot that carries the RST number', () => {
  const rst = textOf(call('Num 13:2', 'rst', 'rst')).split('\n');
  assert.match(rst[0] ?? '', /^Numbers 13:2 — RST \(Russian Synodal\), Russian Synodal numbering/);
  assert.equal(rst[1], '13:2 И сказал Господь Моисею, говоря:');
  const kjv = textOf(call('Num 13:2', 'kjv', 'rst')).split('\n');
  assert.equal(kjv[1], '13:2 And the LORD spake unto Moses, saying,  [KJV 13:1]');
});

// Hebrew Ps 3:1 is the title and 3:2 the first line; KJV prints both as 3:1.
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
