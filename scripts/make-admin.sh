#!/usr/bin/env bash
# Grants admin rights to a user.
# Usage: scripts/make-admin.sh <username> [--env production]
set -euo pipefail

usage() {
  echo "Usage: $0 <username> [--env production]" >&2
  exit 1
}

[ $# -ge 1 ] || usage
username="$1"
shift

db="null-chat-dev"
if [ $# -gt 0 ]; then
  [ "$1" = "--env" ] && [ $# -eq 2 ] && [ "$2" = "production" ] || usage
  db="null-chat"
fi

if ! [[ "$username" =~ ^[a-z0-9-]+$ ]]; then
  echo "Invalid username: only a-z, 0-9 and - are allowed" >&2
  exit 1
fi

npx wrangler d1 execute "$db" --remote --command \
  "UPDATE users SET is_admin = 1 WHERE username = '$username'"
