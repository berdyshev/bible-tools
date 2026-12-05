import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApi } from '../../src/api.ts';
import { openDb } from '../../src/data/db.ts';
import { createBibleRepo } from '../../src/data/repo.ts';
import { BOOKS } from '../../src/domain/books.ts';
import { outputSchema } from '../../src/tools/get-translation.ts';

const dbPath = process.env['BIBLE_DB'] ?? fileURLToPath(new URL('../../data/bible.sqlite', import.meta.url));
const skip = existsSync(dbPath) ? false : `no database at ${dbPath}; run pnpm data:fetch && pnpm data:build`;
const full = skip === false ? openDb(dbPath) : null;
const repo = full === null ? null : createBibleRepo(full);
const api = repo === null ? null : createApi(repo);

const translation = async (ref: string, version: string, versification: string) => {
  assert.ok(api);
  const path = `translation?ref=${encodeURIComponent(ref)}&version=${version}&versification=${versification}`;
  const response = api(new Request(`http://localhost/api/v1/${path}`));
  assert.ok(response);
  assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`);
  return outputSchema.parse(await response.json());
};

// Where the Hebrew, KJV and Synodal numberings part. The expected KJV slots are those of the versification
// mapping that the Paratext files (org.vrs, rsc.vrs) and the TAHOT word references give; the texts are the
// public-domain theWord modules.
const PLACES = [
  // RST does not number the superscription: RST 1:1 is Hebrew 1:1 (title) + 1:2, RST 1:2 is Hebrew 1:3.
  { ref: 'Song 1:1', scheme: 'rst', kjv: [['1:1', '1:2']], rst: 'Да лобзает он меня' },
  { ref: 'Song 1:2', scheme: 'rst', kjv: [['1:3']], rst: 'От благовония мастей' },
  { ref: 'Song 1:1', scheme: 'heb', kjv: [['1:1']], rst: null },
  // RST Isa 3 has 25 verses: RST 3:19 is Hebrew and KJV 3:19-20, RST 3:20-25 is 3:21-26.
  { ref: 'Isa 3:19-20', scheme: 'rst', kjv: [['3:19', '3:20'], ['3:21']], rst: 'серьги, и ожерелья' },
  { ref: 'Isa 3:25', scheme: 'rst', kjv: [['3:26']], rst: 'И будут воздыхать' },
  // Hebrew Ps 87:1 (title and first line) is RST 86:1-2; Hebrew 87:2 joins RST 86:2.
  { ref: 'Ps 87:1-2', scheme: 'heb', kjv: [['87:1'], ['87:2']], rst: 'Сынов Кореевых' },
  { ref: 'Ps 86:1-2', scheme: 'rst', kjv: [['87:1'], ['87:1', '87:2']], rst: 'Сынов Кореевых' },
  // Hebrew Ps 90:1 is RST 89:1-2; RST 89:6 is Hebrew 90:5-6.
  { ref: 'Ps 89:1-2', scheme: 'rst', kjv: [['90:1'], ['90:1']], rst: 'Молитва Моисея' },
  { ref: 'Ps 89:6', scheme: 'rst', kjv: [['90:5', '90:6']], rst: 'наводнением уносишь' },
  // Hebrew Malachi has three chapters, RST four; Hebrew Joel four, RST three.
  { ref: 'Mal 4:1', scheme: 'rst', kjv: [['4:1']], rst: 'Ибо вот, придет день' },
  { ref: 'Joel 3:1', scheme: 'rst', kjv: [['3:1']], rst: 'Ибо вот, в те дни' },
  { ref: 'Joel 2:28', scheme: 'rst', kjv: [['2:28']], rst: 'И будет после того' },
  // The Hebrew text has no Neh 7:68 (KJV and RST do): Hebrew 7:67 is KJV 7:67 only, Hebrew 7:68 is KJV 7:69.
  { ref: 'Neh 7:68', scheme: 'rst', kjv: [['7:68']], rst: 'Коней у них было' },
  { ref: 'Neh 7:67-68', scheme: 'heb', kjv: [['7:67'], ['7:69']], rst: 'кроме рабов их' },
] as const;

for (const place of PLACES) {
  void test(
    `${place.ref} (${place.scheme}) sits on KJV ${place.kjv.map((s) => s.join('+')).join(', ')}`,
    { skip },
    async () => {
      for (const version of ['kjv', 'rst'] as const) {
        const out = await translation(place.ref, version, place.scheme);
        assert.deepEqual(
          out.verses.map((v) => v.kjv),
          place.kjv.map((s) => [...s]),
          version,
        );
        if (version === 'rst' && place.rst !== null) {
          assert.ok((out.verses[0]?.text ?? '').includes(place.rst), out.verses[0]?.text ?? '');
          if (place.scheme === 'rst')
            assert.ok(
              out.verses.every((v) => v.ownRef === null),
              'RST in its own numbering shows no second number',
            );
        }
      }
    },
  );
}

void test('verses that canonical RST does not have are errors', { skip }, () => {
  assert.ok(api);
  for (const path of [
    'translation?ref=Isa%203:26&version=rst&versification=rst',
    'translation?ref=Song%201:17&version=rst&versification=rst',
    'translation?ref=Joel%204:1&version=rst&versification=rst',
    'translation?ref=Mal%203:19&version=rst&versification=rst',
  ]) {
    assert.equal(api(new Request(`http://localhost/api/v1/${path}`))?.status, 400, path);
  }
});

type Ref = { readonly chapter: number; readonly verse: number };
const at = (r: Ref): string => `${r.chapter}:${r.verse}`;

/** The RST numbers a stored `native_ref` names (`13:2`, `3:1-2`, `12:18-13:1`); the slot's own when null. */
const markers = (slot: Ref, nativeRef: string | null): string[] => {
  if (nativeRef === null) return [at(slot)];
  const m = /^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/.exec(nativeRef);
  assert.ok(m, nativeRef);
  const [c, v] = [Number(m[1]), Number(m[2])];
  const [c2, v2] = [m[3] === undefined ? c : Number(m[3]), m[4] === undefined ? v : Number(m[4])];
  if (c2 === c) return Array.from({ length: v2 - v + 1 }, (_, i) => `${c}:${v + i}`);
  return [`${c}:${v}`, ...Array.from({ length: v2 }, (_, i) => `${c2}:${i + 1}`)];
};

/**
 * Where the RST module's own markers are wrong: Song 1 lacks the superscription and every line carries the
 * number of the next; Isa 3:19-26 holds 25 RST verses on 26 KJV slots with no markers; Ps 90:1-6 has numbers
 * on lines that hold other verses.
 */
const moduleDefect = (book: string, slot: Ref): boolean =>
  (book === 'Song' && slot.chapter === 1) ||
  (book === 'Isa' && slot.chapter === 3 && slot.verse >= 19) ||
  (book === 'Ps' && slot.chapter === 90 && slot.verse <= 6);

// The markers of the theWord RST module are an independent record of the same numbering: on every group of
// KJV slots and RST verses that the numbering joins, the module marks exactly those RST verses.
void test('the RST numbering agrees with the RST module markers outside its known defects', { skip }, () => {
  assert.ok(full && repo);
  const marked = full.prepare(
    `SELECT chapter, verse, native_ref AS nativeRef FROM translation_verses WHERE version = 'rst' AND book = ?`,
  );
  const mismatches: string[] = [];
  let groups = 0;
  for (const book of BOOKS.filter((b) => b.testament === 'OT')) {
    const index = repo.schemeIndex(book, 'rst');
    const moduleRefs = new Map<string, string[]>();
    for (const r of marked.all(book.id)) {
      const slot = { chapter: Number(r['chapter']), verse: Number(r['verse']) };
      const own = r['nativeRef'];
      moduleRefs.set(at(slot), markers(slot, typeof own === 'string' ? own : null));
    }
    // RST verses and KJV slots joined by the numbering, as groups.
    const slotsOf = new Map<string, string[]>();
    const versesOf = new Map<string, string[]>();
    for (let chapter = 1; index.bounds(chapter) !== null; chapter++) {
      const b = index.bounds(chapter);
      for (let verse = b?.first ?? 1; verse <= (b?.last ?? 0); verse++) {
        const slots = index.slots(chapter, verse).map(at);
        slotsOf.set(`${chapter}:${verse}`, slots);
        for (const s of slots) versesOf.set(s, [...(versesOf.get(s) ?? []), `${chapter}:${verse}`]);
      }
    }
    const seen = new Set<string>();
    for (const start of slotsOf.keys()) {
      if (seen.has(start)) continue;
      const verses = new Set<string>();
      const slots = new Set<string>();
      const pending = [start];
      for (let v = pending.pop(); v !== undefined; v = pending.pop()) {
        if (verses.has(v)) continue;
        verses.add(v);
        for (const s of slotsOf.get(v) ?? []) {
          slots.add(s);
          pending.push(...(versesOf.get(s) ?? []));
        }
      }
      for (const v of verses) seen.add(v);
      const slotRefs = [...slots].map((s) => {
        const [chapter = 0, verse = 0] = s.split(':').map(Number);
        return { chapter, verse };
      });
      if (slotRefs.some((s) => moduleDefect(book.id, s))) continue;
      groups++;
      const fromModule = [...new Set(slotRefs.flatMap((s) => moduleRefs.get(at(s)) ?? []))].toSorted();
      const fromNumbering = [...verses].toSorted();
      if (fromModule.join() !== fromNumbering.join())
        mismatches.push(`${book.id} RST ${fromNumbering.join(' ')}: module ${fromModule.join(' ')}`);
    }
  }
  assert.deepEqual(mismatches, []);
  assert.ok(groups > 23_000, String(groups));
});
