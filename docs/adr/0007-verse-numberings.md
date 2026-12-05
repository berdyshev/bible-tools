# 0007. Verse numberings of get_translation

## Status

Accepted

## Context

Translations are stored on KJV verse slots (ADR 0006). Translators work in the Hebrew numbering of the
original and in the numbering of their reference translation, often the Russian Synodal (RST). The two
part from KJV in many places: Hebrew Mal 3:19 is KJV 4:1, Hebrew Joel 3:1 is KJV 2:28, psalm titles are
verses of their own in Hebrew and RST, and the RST Psalter is shifted by one psalm from Ps 10 to Ps 147.

The theWord RST module marks its own numbers on the KJV slots (`(13:2)`), but not everywhere correctly:
Song 1 lacks the superscription and every line carries the number of the next, Isa 3:19-26 holds 25 RST
verses on 26 KJV slots with no markers, and Ps 90:1-6 has numbers on lines that hold other verses.

## Decision

- `get_translation` takes `versification`: `kjv` (default), `heb` or `rst`. Each verse of the requested
  numbering is shown with the text of the KJV slots that hold it; a slot's text is shown once, at the
  first verse that holds it, and later verses on it are a bare number.
- **Hebrew → KJV** comes from the TAHOT word references: each Hebrew word carries its English verse, so a
  Hebrew verse sits on the English verses of its words (psalm verse 0 is KJV verse 1). KJV Neh 7:68 has no
  Hebrew verse: TAHOT tags the end of Hebrew 7:67 with it, and that pair is dropped.
- **RST → KJV**, in the Old Testament, goes through the Hebrew verses: the Paratext versification file
  `rsc.vrs` (canonical RST) maps each RST verse to the Hebrew (BHS) verses it holds, and those sit on KJV
  slots as above. `org.vrs` checks that the Hebrew verses of TAHOT are those of BHS; the build fails if
  any book's verse counts differ. Choices the files do not make: Song 1:1, the superscription RST does not
  number, joins RST 1:1; RST Neh 7:68 holds no Hebrew verse (rsc.vrs maps it onto 7:67 only by
  convention) and sits on KJV slot 7:68. In the New Testament RST numbering still comes from the module's
  markers.
- `org.vrs` and `rsc.vrs` are downloaded by `pnpm data:fetch` from SIL libpalaso at a pinned commit and
  are not committed, as their licence is not confirmed; only the derived verse correspondences go into
  the database (`rst_verses`).
- The RST module's markers stay an independent check: `test/realdb/rst-numbering.test.ts` compares every
  group of RST verses and KJV slots that the numbering joins with the markers the module puts on those
  slots, outside the three defects above.
- A translation asked in its own numbering (RST in `rst`) shows no second number: the number asked for is
  its own, whatever the module marks.

## Consequences

- A Hebrew verse that RST splits (Hebrew Ps 87:1 is RST 86:1-2) is held by both RST verses, so RST 86:2
  shows the KJV text of 87:1 and 87:2: a KJV slot cannot be split.
- A new `rsc.vrs` revision changes the numbering only through a deliberate change of the pinned commit.
