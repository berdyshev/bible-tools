import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBdbEntry, parseBdbMapping } from '../../src/ingest/bdb.ts';

// Abridged from unfoldingWord Brown-Driver-Briggs-Enhanced, Entries/BDB1300.html (BDB text public domain,
// markup CC BY): the head, one stem, one sense, a placeholder for a word in Arabic script, and the
// cross-reference stub of the next head word after the rule, which belongs to another entry.
const BDB1300 = `<html><head><link rel="stylesheet" href="style.css"></head>
<h1>
    <entry onclick="bdbid('BDB1300')">BDB1300</entry> [<entry onclick="sn('H1254')">H1254</entry>]
</h1>
<language>Biblical Hebrew</language>
<p> I. <bdbheb>בָּרָא</bdbheb><sub>53</sub>
    <pos>verb</pos>
    <primary>shape, create</primary> (compare Arabic
    <placeholder688 /> probably loan-word, <highlight>form, fashion</highlight>; <lookup onclick="bdbabb('CIS')">CIS<sup>i. 347</sup></lookup>) —
<div class="stem">
    <stem>Qal</stem>
    <conj>Perfect</conj>
    <ref ref="Gen 1:1" b="1" cBegin="1" vBegin="1" cEnd="1" vEnd="1" onclick="bcv(1,1,1)">Gen 1:1</ref> + 19 t.; —
    <gloss>shape, fashion, create</gloss>, always of divine activity &amp; more.
    <div class="sense">
        <sense>1.</sense> object heaven and earth <ref ref="Gen 1:1" b="1" cBegin="1" vBegin="1" cEnd="1" vEnd="1"
            onclick="bcv(1,1,1)">Gen 1:1</ref>.
    </div>
</div>
</p>
<hr>
<p>
    <bdbheb>אֲגַרְטָל</bdbheb> see <bdbheb>
        <reflink>גרטל</reflink>
    </bdbheb>.
</p>
<hr>
</html>`;

void test('an entry gives its id, language, head word, part of speech, primary gloss and the article', () => {
  assert.deepEqual(parseBdbEntry(BDB1300), {
    id: 'BDB1300',
    language: 'Biblical Hebrew',
    headword: 'בָּרָא',
    pos: 'verb',
    primary: 'shape, create',
    article: [
      'I. בָּרָא (53) verb shape, create (compare Arabic […] probably loan-word, form, fashion; CIS i. 347) —',
      'Qal Perfect Gen 1:1 + 19 t.; — shape, fashion, create, always of divine activity & more.',
      '1. object heaven and earth Gen 1:1.',
    ].join('\n'),
  });
});

void test('an entry with only a head word has an empty part of speech and primary gloss', () => {
  const html = `<h1><entry onclick="bdbid('BDB1')">BDB1</entry></h1>
<language>Biblical Hebrew</language>
<p><bdbheb>א</bdbheb> Aleph, first letter</p>
<hr>`;
  assert.deepEqual(parseBdbEntry(html), {
    id: 'BDB1',
    language: 'Biblical Hebrew',
    headword: 'א',
    pos: '',
    primary: '',
    article: 'א Aleph, first letter',
  });
});

void test('a file without an entry id is not an entry', () => {
  assert.equal(parseBdbEntry('<html></html>'), null);
});

void test("the mapping pairs BDB ids with Strong's numbers and skips the header and blank lines", () => {
  const csv = 'bdb,strongs,LemmaGuess\nBDB1300,H1254,בָּרָא\nBDB1303,H1254,בָּרָא\nBDB3,H0003,אֵב\n\n';
  assert.deepEqual(parseBdbMapping(csv), [
    { bdb: 'BDB1300', strong: 'H1254' },
    { bdb: 'BDB1303', strong: 'H1254' },
    { bdb: 'BDB3', strong: 'H0003' },
  ]);
});
