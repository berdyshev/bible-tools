import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApi } from '../../src/api.ts';
import { openDb } from '../../src/data/db.ts';
import { createBibleRepo } from '../../src/data/repo.ts';
import { outputSchema as morphologyOutput } from '../../src/tools/explain-morphology.ts';
import { outputSchema as occurrencesOutput } from '../../src/tools/find-occurrences.ts';
import { outputSchema as originalOutput } from '../../src/tools/get-original.ts';
import { outputSchema as translationOutput } from '../../src/tools/get-translation.ts';
import { outputSchema as strongOutput } from '../../src/tools/lookup-strong.ts';

const dbPath = process.env['BIBLE_DB'] ?? fileURLToPath(new URL('../../data/bible.sqlite', import.meta.url));
const skip = existsSync(dbPath) ? false : `no database at ${dbPath}; run pnpm data:fetch && pnpm data:build`;
const api = skip === false ? createApi(createBibleRepo(openDb(dbPath))) : null;

const get = async (path: string): Promise<unknown> => {
  assert.ok(api);
  const response = api(new Request(`http://localhost/api/v1/${path}`));
  assert.ok(response);
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};

const translation = async (ref: string, version: string, versification: string) =>
  translationOutput.parse(
    await get(`translation?ref=${encodeURIComponent(ref)}&version=${version}&versification=${versification}`),
  );

// Known divergent places. The texts are the theWord modules' (public domain); the numbering facts are those of
// the Hebrew Bible (BHS), the KJV and the Synodal Bible.
const PLACES = [
  // Hebrew Malachi has three chapters; KJV and RST split off 3:19-24 as chapter 4.
  {
    ref: 'Mal 3:19',
    scheme: 'heb',
    kjv: '4:1',
    starts: { kjv: 'For, behold, the day cometh', rst: 'Ибо вот, придет день' },
  },
  {
    ref: 'Mal 4:1',
    scheme: 'rst',
    kjv: '4:1',
    starts: { kjv: 'For, behold, the day cometh', rst: 'Ибо вот, придет день' },
  },
  // Hebrew Joel 3:1-5 is KJV and RST 2:28-32; Hebrew Joel 4 is KJV and RST Joel 3.
  {
    ref: 'Joel 3:1',
    scheme: 'heb',
    kjv: '2:28',
    starts: { kjv: 'And it shall come to pass afterward', rst: 'И будет после того' },
  },
  {
    ref: 'Joel 4:1',
    scheme: 'heb',
    kjv: '3:1',
    starts: { kjv: 'For, behold, in those days', rst: 'Ибо вот, в те дни' },
  },
  {
    ref: 'Joel 2:28',
    scheme: 'rst',
    kjv: '2:28',
    starts: { kjv: 'And it shall come to pass afterward', rst: 'И будет после того' },
  },
  // Psalm 51: two title verses in Hebrew; the Synodal Psalter numbers it 50.
  {
    ref: 'Ps 51:3',
    scheme: 'heb',
    kjv: '51:1',
    starts: { kjv: 'Have mercy upon me, O God', rst: 'Помилуй меня, Боже' },
  },
  {
    ref: 'Ps 50:3',
    scheme: 'rst',
    kjv: '51:1',
    starts: { kjv: 'Have mercy upon me, O God', rst: 'Помилуй меня, Боже' },
  },
] as const;

for (const place of PLACES) {
  void test(
    `${place.ref} (${place.scheme}) is KJV ${place.kjv} in every comparison text`,
    { skip },
    async () => {
      for (const version of ['kjv', 'rst', 'darby', 'ohienko'] as const) {
        const out = await translation(place.ref, version, place.scheme);
        assert.equal(out.verses.length, 1, version);
        const verse = out.verses[0];
        assert.deepEqual(verse?.kjv, [place.kjv], version);
        assert.ok((verse?.text ?? '') !== '', version);
        if (version === 'kjv' || version === 'rst') {
          assert.ok((verse?.text ?? '').includes(place.starts[version]), `${version}: ${verse?.text ?? ''}`);
        }
      }
    },
  );
}

void test('Hebrew Malachi has no chapter 4 and RST Malachi no verse 3:19', { skip }, () => {
  assert.ok(api);
  for (const path of [
    'translation?ref=Mal%204:1&version=rst&versification=heb',
    'translation?ref=Mal%203:19&version=rst&versification=rst',
  ]) {
    assert.equal(api(new Request(`http://localhost/api/v1/${path}`))?.status, 400, path);
  }
});

void test('the original words of OT verses come with gloss, Strong and morphology', { skip }, async () => {
  for (const [ref, versification, count] of [
    ['Gen 1:1', 'heb', 7],
    ['Mal 3:19', 'heb', 26],
    ['Num 30:3', 'heb', 19],
  ] as const) {
    const out = originalOutput.parse(
      await get(`original?ref=${encodeURIComponent(ref)}&versification=${versification}`),
    );
    const words = out.verses[0]?.words ?? [];
    assert.equal(words.length, count, ref);
    assert.ok(
      words.every((w) => w.original !== '' && w.transliteration !== '' && w.morph !== ''),
      ref,
    );
  }
});

void test(
  "Strong's lookup gives the Open Scriptures meaning and the BDB-Enhanced article for sample numbers",
  { skip },
  async () => {
    for (const [strong, definition, bdb] of [
      ['H1254A', 'to create', 'BDB1300'],
      ['H7704G', 'a field (as flat)', 'BDB8171'],
      ['H5088', 'a promise (to God)', 'BDB5007'],
      ['H0632', 'an obligation or vow (of abstinence)', 'BDB641'],
    ] as const) {
      const out = strongOutput.parse(await get(`strong?strong=${strong}`));
      assert.ok(
        (out.strongs?.definition ?? '').includes(definition),
        `${strong}: ${out.strongs?.definition ?? ''}`,
      );
      assert.equal(out.bdb?.[0]?.id, bdb, strong);
      assert.ok((out.bdb?.[0]?.article.length ?? 0) > 100, strong);
    }
  },
);

void test('morphology and occurrences answer for sample codes and numbers', { skip }, async () => {
  const morph = morphologyOutput.parse(await get('morphology?code=HVqp3ms'));
  assert.match(morph.parts[0]?.summary ?? '', /Qal/);
  const occ = occurrencesOutput.parse(await get('occurrences?strong=H5088&scope=Num%2030&versification=heb'));
  assert.ok(occ.total >= 9, String(occ.total));
  assert.ok(occ.occurrences.every((o) => o.ref.startsWith('Numbers 30:')));
});
