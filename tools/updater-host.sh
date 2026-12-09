#!/bin/zsh
# WK Coach updater (Mac). Brave starts this when you press "Update now" in WK Coach
# (Chrome's "native messaging"): it reads one message, fetches the newest WK Coach
# from GitHub into the extension's folder, and answers. Installed by
# "Install updater (Mac).command"; the folder it updates is in dir.txt next to it.
export PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin
export LC_ALL=C
HERE="${0:A:h}"
DIR="$(cat "$HERE/dir.txt" 2>/dev/null)"
REPO_ZIP="https://codeload.github.com/bumsar1/wk-coach/zip/refs/heads/master"

# Messages are 4 bytes of length (little-endian) and then JSON.
reply() {
  local s="$1" n
  n=$(printf %s "$s" | wc -c | tr -d ' ')
  printf "\\$(printf %03o $((n & 255)))\\$(printf %03o $(((n >> 8) & 255)))\\$(printf %03o $(((n >> 16) & 255)))\\$(printf %03o $(((n >> 24) & 255)))"
  printf %s "$s"
}
clean() { printf %s "$1" | tr '\n\r\t"\\' '     ' | cut -c1-300; }

len=$(dd bs=1 count=4 2>/dev/null | od -An -tu4 | tr -d ' \n')
msg=""
[ -n "$len" ] && [ "$len" -gt 0 ] && msg=$(dd bs=1 count="$len" 2>/dev/null)

if [[ "$msg" != *'"update"'* ]]; then
  reply '{"ok":true,"helper":1}'
  exit 0
fi

if [ -z "$DIR" ] || [ ! -f "$DIR/manifest.json" ]; then
  reply "{\"ok\":false,\"error\":\"$(clean "WK Coach folder not found: $DIR. Run Install updater (Mac).command again.")\"}"
  exit 0
fi

# A git checkout updates with git (only if the developer tools are there: without them
# /usr/bin/git pops up an install dialog). Anything else gets the zip from GitHub.
if [ -d "$DIR/.git" ] && xcode-select -p >/dev/null 2>&1; then
  if out=$(git -C "$DIR" pull --ff-only 2>&1); then
    reply '{"ok":true,"how":"git"}'
  else
    reply "{\"ok\":false,\"error\":\"$(clean "git pull failed: $out")\"}"
  fi
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if ! out=$(curl -fsSL "$REPO_ZIP" -o "$tmp/wk.zip" 2>&1); then
  reply "{\"ok\":false,\"error\":\"$(clean "Download failed: $out")\"}"
  exit 0
fi
if ! out=$(unzip -q "$tmp/wk.zip" -d "$tmp/x" 2>&1); then
  reply "{\"ok\":false,\"error\":\"$(clean "Unzip failed: $out")\"}"
  exit 0
fi
src=$(ls -d "$tmp"/x/*/ | head -1)
if [ ! -f "$src/manifest.json" ]; then
  reply '{"ok":false,"error":"The download did not look like WK Coach."}'
  exit 0
fi
if out=$(rsync -a --exclude .git "$src" "$DIR/" 2>&1); then
  reply '{"ok":true,"how":"zip"}'
else
  reply "{\"ok\":false,\"error\":\"$(clean "Copy failed: $out")\"}"
fi
