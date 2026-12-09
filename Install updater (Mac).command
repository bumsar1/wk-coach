#!/bin/zsh
# One-time setup on a Mac: after this, "Update now" in WK Coach updates it by itself.
# Double-click it in Finder. The first time macOS may refuse to open it: then
# right-click it, choose Open, and Open again.
cd "${0:A:h}" || exit 1
DIR="$(pwd -P)"
NAME="dk.wkcoach.updater"
HOSTDIR="$HOME/Library/Application Support/WK Coach"

# Brave gives an extension loaded from a folder an ID made from that folder's path.
ID=$(printf %s "$DIR" | shasum -a 256 | cut -c1-32 | tr 0-9a-f a-p)

mkdir -p "$HOSTDIR"
cp tools/updater-host.sh "$HOSTDIR/updater.sh"
chmod +x "$HOSTDIR/updater.sh" update.command 2>/dev/null
printf %s "$DIR" > "$HOSTDIR/dir.txt"

JSON="{
  \"name\": \"$NAME\",
  \"description\": \"WK Coach updater\",
  \"path\": \"$HOSTDIR/updater.sh\",
  \"type\": \"stdio\",
  \"allowed_origins\": [\"chrome-extension://$ID/\"]
}"

# Every Chromium browser that is on this Mac.
n=0
for b in "BraveSoftware/Brave-Browser" "Google/Chrome" "Chromium" "Microsoft Edge" "Arc/User Data" "Vivaldi"; do
  base="$HOME/Library/Application Support/$b"
  [ -d "$base" ] || continue
  mkdir -p "$base/NativeMessagingHosts"
  printf %s "$JSON" > "$base/NativeMessagingHosts/$NAME.json"
  n=$((n + 1))
done

echo
if [ $n -eq 0 ]; then
  echo "No Brave or Chrome found on this Mac. Install one and run this again."
else
  echo "Done. WK Coach can now update itself."
  echo "Press the reload arrow on WK Coach in brave://extensions once,"
  echo "then use 'Update now' in WK Coach from now on."
  echo
  echo "(Extension ID this was set up for: $ID)"
fi
echo
