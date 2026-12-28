# Lex

An Android reading companion for language learners. You read a book in the language you are
learning one sentence at a time; tapping a word shows its dictionary entry and a short hint
about what it means in that sentence. Lex keeps track of which words you know.

- Books are EPUBs in your own S3-compatible storage (Cloudflare R2, AWS S3, Backblaze B2…),
  laid out as `Author/Title/book.epub`, with an optional `cover.jpg` beside each book.
- Definitions come from an offline dictionary built from Wiktionary.
- Hints come from Claude Haiku, using your own Anthropic API key.
- Your words and progress are backed up to that same storage, at `lex/backup/`, when you leave
  the app (Settings → Backup). For this the storage key needs permission to write.
- Everything else stays on the phone: there is no server and no account.

The learning language is Spanish and the native language is English. See
[Adding a language](#adding-a-language) for others.

Lex is written in TypeScript with Expo and React Native.

## Development setup

All tools come from the Nix flake: Node, the JDK, the Android SDK and emulator, `sqlite`, the
`aws` CLI and a local S3 server. You need [Nix](https://nixos.org/download) with flakes
enabled, and nothing else.

```sh
nix develop        # or, with direnv and nix-direnv: direnv allow
npm install
```

With direnv allowed, the shell is entered automatically whenever you `cd` into the repository.
The commands below assume you are inside it.

### Checks

```sh
npm test           # unit tests (vitest)
npm run typecheck
```

### Running in the emulator

1. Build the dictionary once. This downloads the Wiktionary extract from kaikki.org, which is
   large.

   ```sh
   node tools/dictionary/build.ts --lang es --download --output .cache/dictionary/es-en.db
   ```

2. Start a local S3 server and fill it with a few public-domain books and the dictionary.

   ```sh
   tools/dev-s3/start.sh    # leave running
   tools/dev-s3/seed.sh     # in another shell
   ```

3. Start the emulator, then build and install the debug app.

   ```sh
   scripts/emu start --window
   npx expo prebuild --platform android
   (cd android && ./gradlew assembleDebug -PreactNativeArchitectures=x86_64)
   adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   ```

4. Start Metro and open the app.

   ```sh
   npx expo start
   ```

5. In the app, open Settings → Connection and enter the local server. These are throwaway
   credentials from `tools/dev-s3/env.sh`.

   | Field | Value |
   | --- | --- |
   | Endpoint | `http://10.0.2.2:9000` |
   | Bucket | `lex-books` |
   | Region | `us-east-1` |
   | Access key ID | `lexdev` |
   | Secret access key | `lexdevsecret` |

The native build only needs repeating when a native dependency changes. Changes to TypeScript
reload through Metro.

### Your own storage

Copy `.env.storage.example` to `.env.storage` and fill it in. The file is ignored by git: keep
it that way, since it holds your storage keys.

```sh
LEX_S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
LEX_S3_BUCKET=
LEX_S3_REGION=auto
LEX_S3_ACCESS_KEY_ID=
LEX_S3_SECRET_ACCESS_KEY=
LEX_S3_PREFIX=          # optional folder inside the bucket
ANTHROPIC_API_KEY=      # optional, only read by scripts/push-settings
```

The app reads the dictionary from the same storage as the books, at
`lex/dictionaries/<lang>-en.db`. If you keep your books in Calibre, one command uploads the
books of one language and the dictionary:

```sh
node --env-file=.env.storage tools/library/upload.ts --lang es --dictionary
```

It reads `~/Calibre Library` unless you pass `--library <dir>`, skips files already in the
bucket, and never deletes anything. Add `--dry-run` to see what it would do. Without Calibre,
upload the files with any S3 client in the layout described above.

### Installing on a phone

Turn on developer options and USB debugging on the phone, connect it over USB, and allow the
computer when the phone asks.

```sh
scripts/build-release --install
```

This builds a standalone APK at `build/lex-release.apk`, signs it and installs it. The first
run creates a signing key in `~/.config/lex-android/`. Back that folder up: Android only lets
an update replace the app, and keep its data, when the key matches.

### Sending your settings to the phone

After the first install the app has no storage settings. Rather than typing endpoints and keys
on the phone, send them from `.env.storage`:

```sh
scripts/push-settings              # or: scripts/push-settings <env-file>
```

The script opens a `lex://setup` link on the connected phone. Lex shows what it was sent and
saves nothing until you tap Apply. It sends the storage settings, and the Anthropic API key
too if `ANTHROPIC_API_KEY` is set in the file or the environment. On the phone, keys are kept
in the system's secure storage.

The settings can be changed later in Settings → Connection.

## Adding a language

Lex has no language pipeline to train or install. Words are tracked by their spelling, and all
that depends on the language is where sentences end and which dictionary to look words up in.
Definitions and hints are in English.

1. **Register the language** in `src/core/language.ts`. The abbreviations are those that end
   in a full stop without ending a sentence.

   ```ts
   export const LANGUAGES: Record<string, LanguageConfig> = {
     es: { … },
     fr: { code: 'fr', name: 'French', abbreviations: ['m', 'mme', 'mlle', 'dr', 'etc'] },
   };
   ```

2. **Add the dictionary source** in `tools/dictionary/languages.ts`. The name is the one
   kaikki.org uses in its download addresses.

   ```ts
   export const SOURCES: Record<string, SourceOptions> = {
     es: { … },
     fr: { code: 'fr', native: 'en', url: kaikki('French') },
   };
   ```

3. **Build the dictionary and upload it** to `lex/dictionaries/fr-en.db` in your storage.

   ```sh
   node tools/dictionary/build.ts --lang fr --download --output .cache/dictionary/fr-en.db
   node --env-file=.env.storage tools/library/upload.ts --lang fr --dictionary
   ```

   The upload tool knows the Calibre language codes for Spanish, English, French, German,
   Italian and Portuguese. For another language, add its code to `CALIBRE_CODES` in
   `tools/library/upload.ts`.

4. **Optionally, add fallback rules** in `src/dictionary/languages.ts` for words the
   dictionary does not list. Spanish uses this to look up a verb with pronouns attached, such
   as *tráemelo*, under the verb itself.

5. **Optionally, add rules for expressions** in the same file. The dictionary's multi-word
   entries (*echar de menos*, *a lo mejor*) are underlined in the text and tracked like words.
   Without rules they are only found written exactly as the dictionary lists them. Spanish
   adds `phraseWords`, which says which word of an expression is its verb, so that *echaba de
   menos* is found too, and leaves out entries that would be found everywhere, such as *ser de*.

A book's language is read from its EPUB metadata when it is imported. A book whose language is
missing or not registered is treated as Spanish (`DEFAULT_LANGUAGE` in
`src/services/importBook.ts`).

## Project layout

| Path | Contents |
| --- | --- |
| `src/app/` | Screens (expo-router) |
| `src/reader/` | The reading view |
| `src/epub/`, `src/text/` | EPUB parsing, sentence splitting and tokenising |
| `src/sources/` | Book storage; S3-compatible for now |
| `src/dictionary/`, `src/hints/` | Dictionary lookup and the Claude hint client |
| `src/db/` | The app's SQLite store |
| `src/backup/` | Backup and restore of words and progress |
| `tools/` | Node tools: dictionary build, library upload, local S3 |
| `scripts/` | Emulator, release build and settings helpers |

## Credits

Definitions are from [Wiktionary](https://en.wiktionary.org) contributors, extracted by
Wiktextract ([kaikki.org](https://kaikki.org)) and adapted for Lex. They are available under
the [Creative Commons Attribution-ShareAlike 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
licence.
