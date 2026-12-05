// Downloads the Paratext versification files org.vrs (the Hebrew Bible, BHS) and rsc.vrs (Russian Synodal,
// canonical edition) from SIL libpalaso at a pinned commit into data/raw/vrs/. Their licence is not
// confirmed, so they are only downloaded, never committed; the commit is recorded in
// data/raw/versification.json for scripts/build-db.ts.
// Usage: node scripts/fetch-versification.ts
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const REPO = 'sillsdev/libpalaso';
const COMMIT = '52360e007d7b92b613189bf7ea0e3cba161467e5';
const FILES = ['org', 'rsc'] as const;

const RAW_DIR = fileURLToPath(new URL('../data/raw/', import.meta.url));
const VRS_DIR = `${RAW_DIR}vrs/`;

await mkdir(VRS_DIR, { recursive: true });
for (const name of FILES) {
  const url = `https://raw.githubusercontent.com/${REPO}/${COMMIT}/SIL.Scripture/Resources/${name}.vrs.txt`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  await writeFile(`${VRS_DIR}${name}.vrs`, text);
  console.log(`vrs/${name}.vrs  ${text.split('\n').length} lines`);
}
await writeFile(
  `${RAW_DIR}versification.json`,
  `${JSON.stringify({ repo: REPO, commit: COMMIT }, null, 2)}\n`,
);
console.log('wrote data/raw/versification.json');
