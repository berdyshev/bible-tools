import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBibleRepo } from '../../src/data/repo.ts';
import { lookupStrong, outputSchema } from '../../src/tools/lookup-strong.ts';
import { MAX_CHARS } from '../../src/tools/passage.ts';
import { fixtureDb } from '../helpers/fixture-db.ts';
import { textOf } from '../helpers/tool-text.ts';

const repo = createBibleRepo(fixtureDb());

const consonants = (s: string | undefined): string => (s ?? '').replace(/[֑-ׇ]/g, '');

const lookup = (strong: string) => {
  const result = lookupStrong.call({ strong }, repo);
  assert.notEqual(result.isError, true, textOf(result));
  return { text: textOf(result), structured: outputSchema.parse(result.structuredContent) };
};

// Expected values come from the fixture files: Strong's own text in test/fixtures/raw/StrongHebrewG.xml, the
// BDB articles in test/fixtures/bdb/, the head line from TBESH.

void test("a Hebrew entry shows Strong's short meaning and the BDB article instead of the TBESH meaning", () => {
  const { text } = lookup('H7704G');
  const lines = text.split('\n');
  assert.match(lines[0] ?? '', /^H7704G {2}\S+ {2}sa\.deh {2}\[H:N-M\] {2}«land: country»$/);
  assert.equal(
    lines[1],
    "Strong's H7704: a field (as flat). KJV: country, field, ground, land, soil, [idiom] wild.",
  );
  assert.match(consonants(lines[2]), /^BDB H7704 \(BDB8171, Biblical Hebrew\): שדה \(318\) noun masculine/);
  assert.doesNotMatch(text, /1a\) open field, country/);
  assert.ok(text.length <= MAX_CHARS, `${text.length} characters`);
  assert.match(text, /… \(entry shortened\)\nAlso in BDB: BDB8170 \S+ «/);
  assert.match(lines.at(-1) ?? '', /^Other senses: H7704A «Sirion»/);
});

void test('the structured result has the full BDB articles, the one whose head word matches the lemma first', () => {
  const { structured } = lookup('H7704G');
  assert.equal(structured.entry?.meaning, 'a field (as flat)');
  assert.deepEqual(structured.strongs, {
    strong: 'H7704',
    definition: 'a field (as flat)',
    derivation: structured.strongs?.derivation,
    kjvUsage: 'country, field, ground, land, soil, [idiom] wild.',
  });
  assert.deepEqual(
    structured.bdb?.map((a) => a.id),
    ['BDB8171', 'BDB8170'],
  );
  assert.ok((structured.bdb?.[0]?.article.length ?? 0) > MAX_CHARS);
  assert.equal(structured.bdb?.[0]?.article.includes('entry shortened'), false);
});

void test('a short BDB article is shown whole', () => {
  const { text, structured } = lookup('H5281');
  assert.doesNotMatch(text, /entry shortened/);
  assert.doesNotMatch(text, /Also in BDB/);
  assert.deepEqual(
    structured.bdb?.map((a) => a.id),
    ['BDB5262'],
  );
  assert.ok(text.endsWith(`(BDB5262, Biblical Hebrew): ${structured.bdb?.[0]?.article ?? '?'}`), text);
});

void test('a Hebrew number without a BDB article keeps the head line and says so, without the TBESH meaning', () => {
  // The fixture has neither a BDB article nor a Strong's entry for H1961.
  const { text, structured } = lookup('H1961');
  assert.equal(
    text,
    ['H1961  הָיָה  ha.yah  [H:V]  «to be»', "No BDB article or Strong's entry for H1961."].join('\n'),
  );
  assert.equal(structured.entry?.meaning, '');
  assert.deepEqual(structured.bdb, []);
  assert.equal(structured.strongs, null);
});

void test('a STEPBible tag outside the Strong range and a Greek number keep the lexicon meaning', () => {
  assert.match(lookup('H9001').text, /Verbal vav: joined to verb/);
  const greek = lookup('G3056');
  assert.equal(greek.structured.bdb, undefined);
  assert.equal(greek.structured.strongs, undefined);
});
