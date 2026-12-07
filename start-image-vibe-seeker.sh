#!/bin/sh
cd -- "$(dirname -- "$0")" || exit 1
bash scripts/start-source.sh "$@"
result=$?
if [ "$result" -ne 0 ] && [ -t 0 ]; then
  printf '\nImage Vibe Seeker could not start. Press Enter to close… '
  read -r _
fi
exit "$result"
