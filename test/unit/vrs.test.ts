import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countMismatches, parseVrs, rstVerses, type RstVerse } from '../../src/ingest/vrs.ts';

// The snippets below are written in the Paratext .vrs format: a book line gives the last verse of each chapter,
// a mapping line reads `RST ref = Hebrew (BHS) ref`. Their numbers are made small; the shapes are those of
// rsc.vrs (Num 13, Ps 90, Isa 3, Song 1, Neh 7).

const row = (book: string, chapter: number, verse: number, heb: [number, number] | null): RstVerse => ({
  book,
  chapter,
  verse,
  hebChapter: heb?.[0] ?? null,
  hebVerse: heb?.[1] ?? null,
});

void test('a .vrs file gives the verse counts per chapter and the mapping lines, without comments', () => {
  const vrs = parseVrs(
    ['# Versification "x"', 'NUM 1:3 2:2', '', 'NUM 2:1 = NUM 1:3  # moved', 'PSA 1:2\r'].join('\n'),
  );
  assert.deepEqual(vrs.counts.get('NUM'), [3, 2]);
  assert.deepEqual(vrs.counts.get('PSA'), [2]);
  assert.deepEqual(vrs.maps, ['NUM 2:1 = NUM 1:3']);
});

void test('RST verses not listed are the Hebrew verses of the same number', () => {
  const rows = rstVerses(parseVrs('RUT 1:2 2:1'), new Map([['Ruth', [2, 1]]]));
  assert.deepEqual(rows, [row('Ruth', 1, 1, [1, 1]), row('Ruth', 1, 2, [1, 2]), row('Ruth', 2, 1, [2, 1])]);
});

void test('a listed range maps verse by verse, across chapters', () => {
  const rsc = parseVrs(['NUM 1:1 2:3', 'NUM 2:1 = NUM 1:2', 'NUM 2:2-3 = NUM 2:1-2'].join('\n'));
  assert.deepEqual(rstVerses(rsc, new Map([['Num', [2, 2]]])), [
    row('Num', 1, 1, [1, 1]),
    row('Num', 2, 1, [1, 2]),
    row('Num', 2, 2, [2, 1]),
    row('Num', 2, 3, [2, 2]),
  ]);
});

// rsc.vrs: `PSA 89:0-1 = PSA 90:0`, `PSA 89:2-6 = PSA 90:1-5`, `PSA 89:6 = PSA 90:6`.
void test('verse 0 (a psalm title) is verse 1, and one Hebrew verse may stand behind two RST verses', () => {
  const rsc = parseVrs(
    [
      'PSA 1:4',
      'PSA 1:0-1 = PSA 2:0',
      'PSA 1:2-3 = PSA 2:1-2',
      'PSA 1:3 = PSA 2:3',
      'PSA 1:4 = PSA 1:1',
    ].join('\n'),
  );
  assert.deepEqual(rstVerses(rsc, new Map([['Ps', [1, 3]]])), [
    row('Ps', 1, 1, [2, 1]),
    row('Ps', 1, 2, [2, 1]),
    row('Ps', 1, 3, [2, 2]),
    row('Ps', 1, 3, [2, 3]),
    row('Ps', 1, 4, [1, 1]),
  ]);
});

// rsc.vrs: `ISA 3:19 = ISA 3:19`, `ISA 3:19 = ISA 3:20`, `ISA 3:20-25 = ISA 3:21-26`.
void test('one RST verse may join two Hebrew verses', () => {
  const rsc = parseVrs(['ISA 1:2', 'ISA 1:1 = ISA 1:1', 'ISA 1:1 = ISA 1:2', 'ISA 1:2 = ISA 1:3'].join('\n'));
  assert.deepEqual(rstVerses(rsc, new Map([['Isa', [3]]])), [
    row('Isa', 1, 1, [1, 1]),
    row('Isa', 1, 1, [1, 2]),
    row('Isa', 1, 2, [1, 3]),
  ]);
});

// rsc.vrs: `SNG 1:1-16 = SNG 1:2-17`, so the superscription (Hebrew 1:1) has no RST number.
void test('the Song of Songs superscription, which RST does not number, joins RST 1:1', () => {
  const rsc = parseVrs(['SNG 1:2', 'SNG 1:1-2 = SNG 1:2-3'].join('\n'));
  assert.deepEqual(rstVerses(rsc, new Map([['Song', [3]]])), [
    row('Song', 1, 1, [1, 1]),
    row('Song', 1, 1, [1, 2]),
    row('Song', 1, 2, [1, 3]),
  ]);
});

// rsc.vrs: `NEH 7:68 = NEH 7:67`, a convention for a verse the Hebrew text does not have.
void test('RST Nehemiah 7:68 has no Hebrew verse', () => {
  const rsc = parseVrs(
    ['NEH 1:1 2:1 3:1 4:1 5:1 6:1 7:69', 'NEH 7:68 = NEH 7:67', 'NEH 7:69 = NEH 7:68'].join('\n'),
  );
  const rows = rstVerses(rsc, new Map([['Neh', [1, 1, 1, 1, 1, 1, 68]]])).filter(
    (r) => r.chapter === 7 && r.verse >= 67,
  );
  assert.deepEqual(rows, [row('Neh', 7, 67, [7, 67]), row('Neh', 7, 68, null), row('Neh', 7, 69, [7, 68])]);
});

void test('a mapping that names a missing Hebrew verse, or leaves one out, is refused', () => {
  assert.throws(
    () => rstVerses(parseVrs(['RUT 1:2', 'RUT 1:2 = RUT 1:3'].join('\n')), new Map([['Ruth', [2]]])),
    /RST Ruth 1:2 maps to Hebrew 1:3, which does not exist/,
  );
  assert.throws(
    () => rstVerses(parseVrs('RUT 1:1'), new Map([['Ruth', [2]]])),
    /Hebrew verses without an RST verse: Ruth 1:2/,
  );
  assert.throws(() => rstVerses(parseVrs('RUT 1:1'), new Map([['Job', [1]]])), /no verse counts for JOB/);
});

void test('the Hebrew verse counts are checked against org.vrs', () => {
  const org = parseVrs(['RUT 1:22 2:23', 'JOB 1:22'].join('\n'));
  assert.deepEqual(
    countMismatches(
      org,
      new Map([
        ['Ruth', [22, 23]],
        ['Job', [21]],
        ['Ps', [6]],
      ]),
    ),
    ['Job', 'Ps'],
  );
});
