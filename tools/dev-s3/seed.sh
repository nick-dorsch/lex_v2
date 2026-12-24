#!/usr/bin/env bash
# Uploads a few public-domain Spanish books to the running dev server.
# Downloads are cached in .dev-s3/downloads; without network, a test fixture is used instead.
set -euo pipefail
source "$(dirname "$0")/env.sh"

CACHE="$STATE/downloads"
mkdir -p "$CACHE"

fetch() { # url file
  [[ -s "$2" ]] || { curl -fsSL --max-time 120 -o "$2.part" "$1" && mv "$2.part" "$2"; }
}

upload() { # file key
  aws --endpoint-url "http://127.0.0.1:$PORT" s3 cp --only-show-errors "$1" "s3://$BUCKET/$2"
  echo "  $2"
}

gutenberg() { # id author title [cover]
  local url="https://www.gutenberg.org/cache/epub/$1/pg$1" file="$CACHE/pg$1"
  if ! fetch "$url.epub" "$file.epub"; then
    echo "  skipped $3: download failed" >&2
    return
  fi
  upload "$file.epub" "$2/$3/book.epub"
  seeded=$((seeded + 1))
  if [[ "${4:-}" == cover ]] && fetch "$url.cover.medium.jpg" "$file.jpg"; then
    upload "$file.jpg" "$2/$3/cover.jpg"
  fi
}

echo "Seeding s3://$BUCKET"
seeded=0
gutenberg 13507 "Horacio Quiroga" "Cuentos de Amor de Locura y de Muerte" cover
gutenberg 17340 "Benito Pérez Galdós" "Marianela" cover
gutenberg 49836 "Miguel de Unamuno" "Niebla (Nivola)"
gutenberg 2000 "Miguel de Cervantes Saavedra" "Don Quijote"

if [[ $seeded == 0 ]]; then
  upload "$ROOT/test/fixtures/epubs/el_principito.epub" "Antoine de Saint-Exupéry/El principito/book.epub"
fi

# The app installs its dictionary from the same storage as the books.
for db in "$ROOT"/.cache/dictionary/*-*.db; do
  [[ -f "$db" ]] && upload "$db" "lex/dictionaries/$(basename "$db")"
done
