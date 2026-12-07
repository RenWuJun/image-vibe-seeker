#!/bin/bash
cd -- "$(dirname -- "$0")" || exit 1
bash scripts/start-source.sh "$@"
result=$?
if [ "$result" -ne 0 ]; then
  printf '\nImage Vibe Seeker could not start. See the message above.\n'
  read -r -p 'Press Enter to close… ' _
fi
exit "$result"
