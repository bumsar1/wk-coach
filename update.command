#!/bin/sh
# Fetches the newest WK Coach from GitHub into this folder (double-click it in Finder).
# Your settings and logged mistakes live in Brave, not here, so nothing is lost.
cd "$(dirname "$0")" || exit 1
if [ -d .git ] && git pull --ff-only; then
  :
else
  tmp=$(mktemp -d)
  if curl -fsSL https://github.com/bumsar1/wk-coach/archive/refs/heads/master.zip -o "$tmp/wk-coach.zip" \
     && unzip -q "$tmp/wk-coach.zip" -d "$tmp"; then
    cp -R "$tmp/wk-coach-master/." .
  else
    echo "Could not download the update. Check your internet connection and try again."
  fi
  rm -rf "$tmp"
fi
echo
echo "Done. Click 'Load the new version' in WK Coach, or the reload arrow in brave://extensions."
