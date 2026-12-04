// Downloads the Hebrew lexicons at pinned commits into data/raw/:
// - unfoldingWord Brown-Driver-Briggs-Enhanced (BDB text public domain, markup CC BY): the entries and the
//   Strong's mapping, into data/raw/bdb/;
// - Open Scriptures Strong's Hebrew dictionary (public domain), into data/raw/StrongHebrewG.xml.
// The commits are recorded in data/raw/lexicons.json for scripts/build-db.ts.
// Usage: node scripts/fetch-lexicons.ts   (needs tar on the PATH)
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BDB_REPO = 'unfoldingWord/Brown-Driver-Briggs-Enhanced';
const BDB_COMMIT = '5a7a632d6923641c4a71dbf23df719711e3d2041';
const STRONGS_REPO = 'openscriptures/strongs';
const STRONGS_COMMIT = '0acd2f251c2d35ff8db2dece4e0593979d3ac223';

const RAW_DIR = fileURLToPath(new URL('../data/raw/', import.meta.url));
const BDB_DIR = `${RAW_DIR}bdb/`;

const download = async (url: string): Promise<Buffer> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
};

await mkdir(RAW_DIR, { recursive: true });

const strongs = await download(
  `https://raw.githubusercontent.com/${STRONGS_REPO}/${STRONGS_COMMIT}/hebrew/StrongHebrewG.xml`,
);
await writeFile(`${RAW_DIR}StrongHebrewG.xml`, strongs);
console.log(`StrongHebrewG.xml  ${(strongs.length / 1e6).toFixed(1)} MB`);

// One archive instead of ten thousand requests; only the entries and the mapping are kept.
const archive = await download(`https://codeload.github.com/${BDB_REPO}/tar.gz/${BDB_COMMIT}`);
const work = await mkdtemp(join(tmpdir(), 'bdb-'));
try {
  const file = join(work, 'bdb.tar.gz');
  await writeFile(file, archive);
  await rm(BDB_DIR, { recursive: true, force: true });
  await mkdir(BDB_DIR, { recursive: true });
  const root = `Brown-Driver-Briggs-Enhanced-${BDB_COMMIT}`;
  execFileSync('tar', [
    '-xzf',
    file,
    '-C',
    BDB_DIR,
    '--strip-components=1',
    `${root}/Entries`,
    `${root}/bdbToStrongsMapping.csv`,
  ]);
} finally {
  await rm(work, { recursive: true, force: true });
}
console.log(`bdb/  ${(archive.length / 1e6).toFixed(1)} MB archive`);

await writeFile(
  `${RAW_DIR}lexicons.json`,
  `${JSON.stringify(
    {
      bdb: { repo: BDB_REPO, commit: BDB_COMMIT },
      strongs: { repo: STRONGS_REPO, commit: STRONGS_COMMIT },
    },
    null,
    2,
  )}\n`,
);
console.log('wrote data/raw/lexicons.json');
