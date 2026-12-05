import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBibleRepo } from '../../src/data/repo.ts';
import { createSchema, load } from '../../src/ingest/load.ts';
import { bdbFixture, fixtureDb } from '../helpers/fixture-db.ts';

const RAW = fileURLToPath(new URL('../fixtures/raw/', import.meta.url));
const lines = (name: string): string[] => readFileSync(`${RAW}${name}`, 'utf8').split('\n');

const repo = createBibleRepo(fixtureDb());

// Consonants only: the order of points and accents in the source is not what these assertions check.
const consonants = (s: string | undefined): string => (s ?? '').replace(/[\u0591-\u05C7]/g, '');

// Expected values are read from the fixture files (test/fixtures/raw/StrongHebrewG.xml, test/fixtures/bdb/).

void test("Strong's own entry is found by the plain number", () => {
  const entry = repo.strongsHebrew('H7704');
  assert.equal(consonants(entry?.lemma), 'שדה');
  assert.equal(consonants(entry?.derivation), 'or שדי (sâday); from an unused root meaning to spread out;');
  assert.deepEqual(entry, {
    strong: 'H7704',
    lemma: entry?.lemma,
    transliteration: 'sâdeh',
    pronunciation: "saw-deh'",
    morph: 'n-m',
    derivation: entry?.derivation,
    definition: 'a field (as flat)',
    kjvUsage: 'country, field, ground, land, soil, [idiom] wild.',
  });
  assert.equal(repo.strongsHebrew('H9999'), null);
});

void test('the BDB articles of a number come in BDB order', () => {
  const articles = repo.bdbArticles('H7704');
  assert.deepEqual(
    articles.map((a) => [a.id, consonants(a.headword), a.pos]),
    [
      ['BDB8170', 'שדי', 'noun masculine'],
      ['BDB8171', 'שדה', 'noun masculine'],
    ],
  );
  assert.match(consonants(articles[1]?.article), /^שדה \(318\) noun masculine/);
  assert.deepEqual(repo.bdbArticles('H9999'), []);
});

void test('the load report counts the lexicons and lists the Hebrew numbers in the text without a BDB article', () => {
  const db = new DatabaseSync(':memory:');
  createSchema(db);
  const bdb = bdbFixture();
  const report = load(
    db,
    {
      tahot: lines('TAHOT-Ruth.txt'),
      tbesh: lines('TBESH.txt'),
      tipnr: [],
      strongsHebrew: readFileSync(`${RAW}StrongHebrewG.xml`, 'utf8'),
      bdbEntries: bdb.entries,
      bdbMapping: bdb.mapping,
    },
    {},
  );
  assert.equal(report.counts.strongsHebrew, 5);
  assert.equal(report.counts.bdb, 7);
  // Ruth has H7704 (field) and H4124 (Moab), which the fixture maps, and H1961 (to be), which it does not.
  assert.ok(report.withoutBdb.includes('H1961'));
  assert.ok(!report.withoutBdb.includes('H7704'));
  assert.ok(!report.withoutBdb.includes('H4124'));
  assert.ok(report.withoutBdb.every((s) => /^H\d{4}$/.test(s) && s < 'H9000'));
});
