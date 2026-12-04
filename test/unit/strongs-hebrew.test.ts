import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStrongsHebrew } from '../../src/ingest/strongs-hebrew.ts';

// Entries copied from openscriptures/strongs hebrew/StrongHebrewG.xml (public domain); the list of
// outline senses is shortened.
const XML = `<?xml version="1.0" encoding="utf-8"?>
<osis><osisText><div type="glossary">
      <div type="entry" n="2">
        <w gloss="2553" lemma="אַב" morph="n-m" POS="ab" xlit="ʼab" ID="H2" xml:lang="arc">אב</w>
        <list>
          <item>1) father</item>
        </list>
        <note type="exegesis">(Aramaic) corresponding to <w lemma="אָב" POS="awb" src="1" xlit="ʼâb"/></note>
        <note type="explanation"><hi>father</hi></note>
        <note type="translation">father.</note>
      </div>
      <div type="entry" n="1254">
        <w gloss="278" lemma="בָּרָא" morph="v" POS="baw-raw'" xlit="bârâʼ" ID="H1254" xml:lang="heb">ברא</w>
        <foreign xml:lang="grc">
          <w gloss="G:757" />
        </foreign>
        <list>
          <item>1) to create,  shape,  form</item>
        </list>
        <note type="exegesis">a primitive root;</note>
        <note type="explanation">(absolutely) <hi>to create</hi>; (qualified) <hi>to cut down</hi> (a wood), <hi>select</hi>, <hi>feed</hi> (as formative processes)</note>
        <note type="translation">choose, create (creator), cut down, dispatch, do, make (fat).</note>
      </div>
</div></osisText></osis>
`;

void test('each entry gives its number, lemma, transliteration and the three notes of Strong', () => {
  assert.deepEqual(parseStrongsHebrew(XML), [
    {
      strong: 'H0002',
      lemma: 'אַב',
      transliteration: 'ʼab',
      pronunciation: 'ab',
      morph: 'n-m',
      derivation: '(Aramaic) corresponding to אָב (ʼâb, H0001)',
      definition: 'father',
      kjvUsage: 'father.',
    },
    {
      strong: 'H1254',
      lemma: 'בָּרָא',
      transliteration: 'bârâʼ',
      pronunciation: "baw-raw'",
      morph: 'v',
      derivation: 'a primitive root;',
      definition:
        '(absolutely) to create; (qualified) to cut down (a wood), select, feed (as formative processes)',
      kjvUsage: 'choose, create (creator), cut down, dispatch, do, make (fat).',
    },
  ]);
});

void test('an entry without notes has empty strings, and entities are decoded', () => {
  const xml = `<div type="entry" n="9"><w lemma="א" xlit="a" ID="H9" POS="p" morph="x">א</w>
    <note type="explanation">this &amp; that</note></div>`;
  assert.deepEqual(parseStrongsHebrew(xml), [
    {
      strong: 'H0009',
      lemma: 'א',
      transliteration: 'a',
      pronunciation: 'p',
      morph: 'x',
      derivation: '',
      definition: 'this & that',
      kjvUsage: '',
    },
  ]);
});
