import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeBook } from '../../src/domain/books.ts';
import type { Book } from '../../src/domain/books.ts';
import { hebIndex, kjvIndex, nativeIndex, rstIndex } from '../../src/domain/versification.ts';

const book = (id: string): Book => {
  const b = normalizeBook(id);
  assert.ok(b.ok);
  return b.value;
};

// The pairs below are TAHOT word references: `Mal.4.1(3.19)` is English 4:1, Hebrew 3:19.
void test('a Hebrew verse maps to the English verse its words carry, as a KJV slot', () => {
  const index = hebIndex([
    { hebChapter: 3, hebVerse: 18, chapter: 3, verse: 18 },
    { hebChapter: 3, hebVerse: 19, chapter: 4, verse: 1 },
    { hebChapter: 3, hebVerse: 19, chapter: 4, verse: 1 },
    { hebChapter: 3, hebVerse: 20, chapter: 4, verse: 2 },
  ]);
  assert.deepEqual(index.slots(3, 19), [{ chapter: 4, verse: 1 }]);
  assert.deepEqual(index.slots(3, 18), [{ chapter: 3, verse: 18 }]);
  assert.deepEqual(index.slots(4, 1), []);
  assert.deepEqual(index.bounds(3), { first: 18, last: 20 });
  assert.equal(index.bounds(4), null);
});

// `Psa.3.0(3.1)`: the title is English verse 0, which KJV prints as part of verse 1.
void test('a psalm title (English verse 0) falls into KJV verse 1', () => {
  const index = hebIndex([
    { hebChapter: 3, hebVerse: 1, chapter: 3, verse: 0 },
    { hebChapter: 3, hebVerse: 2, chapter: 3, verse: 1 },
  ]);
  assert.deepEqual(index.slots(3, 1), [{ chapter: 3, verse: 1 }]);
  assert.deepEqual(index.slots(3, 2), [{ chapter: 3, verse: 1 }]);
});

// `1Sa.20.42(21.1)`: Hebrew 21:1 is the tail of English 20:42.
void test('a Hebrew verse whose words span two English verses maps to both, in order', () => {
  const index = hebIndex([
    { hebChapter: 20, hebVerse: 42, chapter: 20, verse: 42 },
    { hebChapter: 21, hebVerse: 1, chapter: 20, verse: 42 },
    { hebChapter: 21, hebVerse: 2, chapter: 21, verse: 1 },
    { hebChapter: 21, hebVerse: 2, chapter: 21, verse: 2 },
  ]);
  assert.deepEqual(index.slots(21, 2), [
    { chapter: 21, verse: 1 },
    { chapter: 21, verse: 2 },
  ]);
});

// The theWord RST module marks its own number on the KJV slot: KJV Num 12:16 is RST 13:1, KJV 13:1 is RST 13:2.
void test("a module's own numbers map back to the KJV slots that carry them", () => {
  const index = nativeIndex([
    { chapter: 12, verse: 15, nativeRef: null },
    { chapter: 12, verse: 16, nativeRef: '13:1' },
    { chapter: 13, verse: 1, nativeRef: '13:2' },
    { chapter: 13, verse: 2, nativeRef: '13:3' },
  ]);
  assert.deepEqual(index.slots(13, 1), [{ chapter: 12, verse: 16 }]);
  assert.deepEqual(index.slots(13, 2), [{ chapter: 13, verse: 1 }]);
  assert.deepEqual(index.slots(12, 15), [{ chapter: 12, verse: 15 }]);
  assert.deepEqual(index.slots(12, 16), []);
  assert.deepEqual(index.bounds(13), { first: 1, last: 3 });
  assert.deepEqual(index.bounds(12), { first: 15, last: 15 });
});

// RST Ps 3:1-2 (title and first line) are both on KJV Ps 3:1.
void test('a range of own numbers on one slot maps each number to that slot', () => {
  const index = nativeIndex([
    { chapter: 3, verse: 1, nativeRef: '3:1-2' },
    { chapter: 3, verse: 2, nativeRef: '3:3' },
  ]);
  assert.deepEqual(index.slots(3, 1), [{ chapter: 3, verse: 1 }]);
  assert.deepEqual(index.slots(3, 2), [{ chapter: 3, verse: 1 }]);
  assert.deepEqual(index.slots(3, 3), [{ chapter: 3, verse: 2 }]);
});

void test('KJV numbering maps every verse to itself within the KJV verse counts', () => {
  const index = kjvIndex(book('Mal'));
  assert.deepEqual(index.slots(4, 1), [{ chapter: 4, verse: 1 }]);
  assert.deepEqual(index.slots(3, 19), []);
  assert.deepEqual(index.bounds(4), { first: 1, last: 6 });
});

void test('an own range across chapters maps its first verse and the verses of the last chapter', () => {
  const index = nativeIndex([{ chapter: 3, verse: 31, nativeRef: '3:31-4:2' }]);
  for (const [c, v] of [
    [3, 31],
    [4, 1],
    [4, 2],
  ] as const) {
    assert.deepEqual(index.slots(c, v), [{ chapter: 3, verse: 31 }], `${c}:${v}`);
  }
});

// TAHOT tags the end of Hebrew Neh 7:67 as KJV 7:68, a verse the Hebrew text does not have.
void test('a KJV verse with no Hebrew verse is left out of the Hebrew numbering', () => {
  const index = hebIndex(
    [
      { hebChapter: 7, hebVerse: 67, chapter: 7, verse: 67 },
      { hebChapter: 7, hebVerse: 67, chapter: 7, verse: 68 },
      { hebChapter: 7, hebVerse: 68, chapter: 7, verse: 69 },
    ],
    [{ chapter: 7, verse: 68 }],
  );
  assert.deepEqual(index.slots(7, 67), [{ chapter: 7, verse: 67 }]);
  assert.deepEqual(index.slots(7, 68), [{ chapter: 7, verse: 69 }]);
});

// Hebrew Ps 87:1 is RST 86:1-2 (title and first line), Hebrew 87:2 joins RST 86:2.
void test('an RST verse sits on the KJV slots of the Hebrew verses it holds', () => {
  const heb = hebIndex([
    { hebChapter: 87, hebVerse: 1, chapter: 87, verse: 0 },
    { hebChapter: 87, hebVerse: 1, chapter: 87, verse: 1 },
    { hebChapter: 87, hebVerse: 2, chapter: 87, verse: 2 },
  ]);
  const index = rstIndex(
    [
      { chapter: 86, verse: 1, hebChapter: 87, hebVerse: 1 },
      { chapter: 86, verse: 2, hebChapter: 87, hebVerse: 1 },
      { chapter: 86, verse: 2, hebChapter: 87, hebVerse: 2 },
    ],
    heb,
  );
  assert.deepEqual(index.slots(86, 1), [{ chapter: 87, verse: 1 }]);
  assert.deepEqual(index.slots(86, 2), [
    { chapter: 87, verse: 1 },
    { chapter: 87, verse: 2 },
  ]);
  assert.deepEqual(index.slots(87, 1), []);
  assert.deepEqual(index.bounds(86), { first: 1, last: 2 });
});

void test('an RST verse with no Hebrew verse sits on the KJV slot of its own number', () => {
  const index = rstIndex([{ chapter: 7, verse: 68, hebChapter: null, hebVerse: null }], hebIndex([]));
  assert.deepEqual(index.slots(7, 68), [{ chapter: 7, verse: 68 }]);
});
