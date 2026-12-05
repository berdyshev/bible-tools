import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../../src/api.ts';
import { createBibleRepo } from '../../src/data/repo.ts';
import type { BibleRepo } from '../../src/data/repo.ts';
import { z } from 'zod/v4';
import { outputSchema as morphologyOutput } from '../../src/tools/explain-morphology.ts';
import { outputSchema as occurrencesOutput } from '../../src/tools/find-occurrences.ts';
import { outputSchema as originalOutput } from '../../src/tools/get-original.ts';
import { outputSchema as strongOutput } from '../../src/tools/lookup-strong.ts';
import { fixtureDbWith } from '../helpers/fixture-db.ts';
import { NUMBERS_13 } from '../helpers/numbers-fixture.ts';

// Consonants only: the order of points and accents in the source is not what these assertions check.
const consonants = (s: string): string => s.replace(/[^\u05D0-\u05EA/ ]/g, '');

// Hebrew Num 12:16-13:2 lets RST numbering reach the KJV slots of Num 13.
const api = createApi(createBibleRepo(fixtureDbWith([], NUMBERS_13)));

const get = async (path: string, init?: RequestInit) => {
  const response = api(new Request(`http://localhost${path}`, init));
  assert.ok(response, `no route for ${path}`);
  return response;
};

const json = async (path: string): Promise<unknown> => {
  const response = await get(path);
  assert.equal(response.status, 200, await response.clone().text());
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  return response.json();
};

const errorBody = z.object({ error: z.string(), message: z.string() });

const boom = (): never => {
  throw new Error('secret detail');
};

// Every method fails, as a broken database would.
const failingRepo: BibleRepo = {
  verseWords: boom,
  nameWords: boom,
  lexiconEntry: boom,
  senses: boom,
  verseBounds: boom,
  meta: boom,
  occurrences: boom,
  searchLexicon: boom,
  morphologyCode: boom,
  tipnr: boom,
  translations: boom,
  translationVerses: boom,
  strongsHebrew: boom,
  bdbArticles: boom,
  schemeIndex: boom,
};

// Expected values below are read from the STEPBible files and the theWord modules (see test/golden/).

void test('GET /api/v1/translation returns the verses of a version as JSON', async () => {
  const body = await json('/api/v1/translation?ref=Ruth%201:1&version=kjv');
  assert.deepEqual(body, {
    ref: 'Ruth 1:1',
    version: 'kjv',
    versification: 'kjv',
    verses: [
      {
        ref: '1:1',
        kjv: ['1:1'],
        text: 'Now it came to pass in the days when the judges ruled, that there was a famine in the land. And a certain man of Bethlehemjudah went to sojourn in the country of Moab, he, and his wife, and his two sons. ⸨ruled: Heb. judged⸩',
        ownRef: null,
      },
    ],
    truncated: false,
  });
});

void test('GET /api/v1/translation takes the versification parameter', async () => {
  const body = await json('/api/v1/translation?ref=Num%2013:2&version=rst&versification=rst');
  assert.deepEqual(body, {
    ref: 'Numbers 13:2',
    version: 'rst',
    versification: 'rst',
    verses: [{ ref: '13:2', kjv: ['13:1'], text: 'И сказал Господь Моисею, говоря:', ownRef: null }],
    truncated: false,
  });
});

void test('GET /api/v1/original returns the words of a verse with morphology', async () => {
  const body = originalOutput.parse(await json('/api/v1/original?ref=Ruth%201:1'));
  assert.equal(body.ref, 'Ruth 1:1');
  assert.equal(body.versification, 'eng');
  assert.equal(body.verses.length, 1);
  assert.equal(body.verses[0]?.ref, '1:1');
  assert.equal(body.verses[0]?.words.length, 19);
  const first = body.verses[0]?.words[0];
  assert.equal(consonants(first?.original ?? ''), 'ו/יהי');
  assert.deepEqual(first, {
    position: 1,
    original: first?.original,
    transliteration: 'va/y.Hi',
    gloss: 'and/ it was',
    strong: 'H1961',
    morph: 'Hc/Vqw3ms',
    isProperName: false,
    nameKind: null,
  });
});

void test('GET /api/v1/strong returns the lexicon entry', async () => {
  const body = strongOutput.parse(await json('/api/v1/strong?strong=H7704G'));
  assert.equal(body.kind, 'entry');
  assert.equal(consonants(body.entry?.lemma ?? ''), 'שדה');
});

void test('GET /api/v1/morphology explains a compound code part by part', async () => {
  const body = morphologyOutput.parse(await json('/api/v1/morphology?code=HC/Vqw3ms'));
  assert.deepEqual(
    body.parts.map((p) => p.code),
    ['HC', 'HVqw3ms'],
  );
});

void test('GET /api/v1/occurrences lists the verses of a Strong number', async () => {
  const body = occurrencesOutput.parse(
    await json('/api/v1/occurrences?strong=H7704G&scope=Ruth%202&limit=3'),
  );
  assert.equal(body.total, 8);
  assert.equal(body.verses, 7);
  assert.deepEqual(
    body.occurrences.map((o) => o.ref),
    ['Ruth 2:2', 'Ruth 2:3', 'Ruth 2:6'],
  );
  assert.equal(body.truncated, true);
});

void test('a successful answer may be cached, since the data never changes', async () => {
  const response = await get('/api/v1/strong?strong=H7704G');
  assert.match(response.headers.get('cache-control') ?? '', /max-age=\d+/);
});

void test('an invalid input is 400 with the error kind and the hint the tools give', async () => {
  const response = await get('/api/v1/translation?ref=Ruth%2099:1&version=kjv');
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: 'chapter_out_of_range',
    message: 'Ruth has no chapter 99. Use a chapter from 1 to 4',
  });
});

void test('a missing or invalid parameter is 400 invalid_arguments', async () => {
  for (const path of [
    '/api/v1/translation?ref=Ruth%201:1',
    '/api/v1/occurrences?strong=H1&limit=x',
    '/api/v1/original?ref=Ruth%201:1&morphology=yes',
  ]) {
    const response = await get(path);
    assert.equal(response.status, 400, path);
    assert.equal(errorBody.parse(await response.json()).error, 'invalid_arguments', path);
  }
});

void test('an unknown endpoint is 404 and a method other than GET is 405', async () => {
  assert.equal((await get('/api/v1/nothing')).status, 404);
  assert.equal((await get('/api/v1/strong?strong=H1', { method: 'POST' })).status, 405);
});

void test('a path outside /api/ is left to the other routes', () => {
  assert.equal(api(new Request('http://localhost/mcp')), null);
});

void test('a failing repository is 500 without details', async () => {
  const failing = createApi(failingRepo);
  const original = console.error;
  console.error = () => {};
  try {
    const response = failing(new Request('http://localhost/api/v1/strong?strong=H1'));
    assert.equal(response?.status, 500);
    assert.doesNotMatch(await response.text(), /secret/);
  } finally {
    console.error = original;
  }
});
