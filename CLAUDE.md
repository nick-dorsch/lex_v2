# Lex (v2)

Android reading companion for language learners. Expo SDK 58 / React Native, TypeScript only.
Read `AGENTS.md` for Expo rules (Expo APIs change every SDK: check the docs, do not trust memory).

## Design

- Books (EPUB) come from a user-configured `BookSource` (S3-compatible first; Dropbox/Drive later),
  laid out `Author/Title/book.epub`. Import happens on-device: unzip, walk spine, split into sentences.
- No NLP and no lemmatisation. Words are tracked by normalised surface form (`normalizeWord`) per
  language, with status `seen | learning | known`. Tokens are computed at render time, never stored.
- Tapping a word shows the dictionary entry (offline SQLite built from Wiktionary by `tools/dictionary`)
  followed by an in-context hint streamed from Claude Haiku.
- Idioms and fixed expressions are the dictionary's multi-word entries, found in each sentence by
  `src/dictionary/phrases.ts` (no model involved). They are underlined, and tracked in the `words`
  table under the entry's key ("echar de menos"), so status and revision work as for a word.
- Learning language v1: Spanish; native language English. New languages = entry in
  `src/core/language.ts` + a dictionary build.

## Layout

- `src/app/` expo-router screens only. `src/core` shared types, `src/db` app store, `src/text`
  segmentation, `src/epub` parsing, `src/sources` book sources, `src/dictionary` lookup,
  `src/hints` Claude client, `src/backup` snapshot/merge of progress to the book storage, `src/theme` colours/typography, `tools/` Node-side build tools.
- All SQL goes through `SqlDriver` (`src/db/driver.ts`) so logic is unit-testable under Node.
- Code under `src/` (except `*.test.ts` and `src/db/drivers/node.ts`) runs on Hermes: no Node
  built-ins, no WebCrypto, no `Intl.Segmenter`, no DOM.

## Commands (inside `nix develop`)

- `npm test` (vitest, pure-TS modules), `npm run typecheck`
- Emulator: `emu start [--window]`, `emu shot`; Metro: `npx expo start`; rebuild native:
  `npx expo prebuild --platform android && (cd android && ./gradlew assembleDebug -PreactNativeArchitectures=x86_64)`
- Dev services: `tools/dev-s3/start.sh` + `seed.sh` (books and the built dictionary at `http://10.0.2.2:9000`, see `tools/dev-s3/env.sh`)
- Dictionary: `node tools/dictionary/build.ts --lang es --download --output .cache/dictionary/es-en.db`.
  The app downloads it from the user's book storage at `<folder>/lex/dictionaries/<lang>-en.db`.
