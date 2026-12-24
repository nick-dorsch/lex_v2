# Shared by start.sh and seed.sh. Throwaway credentials for local development only.
export AWS_ACCESS_KEY_ID=lexdev
export AWS_SECRET_ACCESS_KEY=lexdevsecret
export AWS_DEFAULT_REGION=us-east-1
PORT=9000
BUCKET=lex-books
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$ROOT/.dev-s3"
