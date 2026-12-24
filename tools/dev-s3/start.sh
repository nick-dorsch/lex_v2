#!/usr/bin/env bash
# S3-compatible dev server on 0.0.0.0:9000 (http://10.0.2.2:9000 from the Android emulator).
# Buckets are plain directories under .dev-s3/data.
set -euo pipefail
source "$(dirname "$0")/env.sh"

mkdir -p "$STATE/data/$BUCKET"
exec versitygw --access "$AWS_ACCESS_KEY_ID" --secret "$AWS_SECRET_ACCESS_KEY" \
  --region "$AWS_DEFAULT_REGION" --port "0.0.0.0:$PORT" posix "$STATE/data"
