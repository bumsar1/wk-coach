# WK Coach

A browser extension for WaniKani (Brave / Chrome / Edge). When you answer a
review wrong, it works out **what you mixed it up with** and tells you the rule.
English and Danish — pick the language at the top of the overview page.

| Pattern | Example |
|---|---|
| Transitive / intransitive pairs | 交じる ↔ 交ぜる — "～じる/～ぜる: the ぜる form is transitive" |
| Look-alike kanji | 未 ↔ 末 (from WaniKani's own list of visually similar kanji) |
| Same kanji, different ending | 上る ↔ 上がる |
| Kanji ≠ word | you gave the kanji's meaning instead of the word's |
| On'yomi / kun'yomi | こうじる for 交じる |
| Sound changes | small っ, rendaku, long vowels, ゃゅょ |
| Special readings | 今日 きょう |
| Suffixes | ～的, ～化, ～人 (じん/にん), ～中 (ちゅう/じゅう) … |

What it does:

- **Before you answer**, a yellow note under the answer box says what to watch
  for on that item (a transitivity partner, what you got wrong last time,
  on/kun, small っ …) — never the answer itself.
- **When you answer wrong**, a card explains the mix-up. Transitive/intransitive
  mix-ups get a full guide (right answer, both verbs side by side with が/を,
  how to tell them apart) that stays open until you close it.
- **On WaniKani's front page**, a "Remember before you start" list shows what you
  missed in the last 14 days.
- **The overview** lives on wanikani.com itself: click **Coach** in WaniKani's
  menu (next to Levels / Kanji / Vocabulary), or the extension icon, or go to
  `wanikani.com/dashboard#coach`. It puts your recent mistakes first.
  Click one for the right answer, your wrong answers, why, and how the word
  conjugates (godan / ichidan / する / い- and な-adjectives, pair side by side).
  Patterns you keep hitting, and the ones WaniKani's own statistics show, are
  listed below.

- **Review breaks** (off until you turn them on): now and then WK Coach stops you
  on another website and only lets you continue once you've done 3–15 reviews.
  It only happens when you have reviews waiting. You choose roughly how often,
  how many, and which sites. After 60 seconds you can skip it once.
  With an API token that may submit reviews (`reviews:create`), you do the
  reviews right on the break screen, WaniKani-style (romaji turns into kana,
  missed questions come back, the coach explains each mistake, and words are
  read aloud with WaniKani's own recordings), and they are
  sent to WaniKani as real reviews. With a read-only token it sends you to
  WaniKani instead.
  **Working mode** turns them off during working hours (08–16 Monday to
  Friday by default; the times and weekdays can be changed). A break already
  going is dropped when work starts, and the next one comes a while after.

- **Badge**: the number of reviews waiting sits on the toolbar icon. It is
  checked every 15 minutes, just after each hour (when WaniKani releases
  reviews), while you review, and when you open the popup.
- **Toolbar popup**: click the WK Coach icon for your friends at a glance (level,
  progress to 60, reviews waiting, add one with their token) and the everyday
  settings. "Open overview" opens the full overview in its own tab.
- **Friends**: add a friend with their read-only WaniKani API token (made with
  no permission boxes ticked; tokens that may write are refused) and compare
  level, days on the level, accuracy, reviews waiting, SRS spread, items learned
  and the items each of you finds hardest. Everything is fetched straight from
  api.wanikani.com and kept in your browser; no server.
  On top sits **the race**: one track from level 1 to 60 with everyone placed at
  their level plus how far into it they are (point at someone for their next
  review, run of days and pace). Below the table: **the climb so far** (level
  against time), **who showed up** (eight weeks of days with something reaching
  Guru) and **the shelf** (everything across the five SRS stages). Borrowed from
  the Together page of wanikani-jiten.
- **Dark mode**: light, dark, or like your computer, chosen at the top of the
  overview. It covers WK Coach and, unless you untick it, wanikani.com itself:
  WaniKani's own colour variables are switched to dark versions, while the
  kanji pink, vocabulary purple and radical blue stay.

## Install

1. Open `brave://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode** (top right).
3. **Load unpacked** → pick this folder.
4. The overview opens by itself. Paste an API token from wanikani.com →
   Settings → API Tokens. Leave every box unticked for a read-only token, or
   tick only **reviews:create** to do review breaks on the break screen.

The token is stored only in the browser and only sent to `api.wanikani.com`.

Review breaks need Brave's OK to run on other websites; it asks when you turn
them on. Nothing is read or sent from those sites; only the site's name is
checked against your list.

## Update

**Mac, one button:** double-click **`Install updater (Mac).command`** in the
WK Coach folder once (if macOS refuses to open it: right-click → Open → Open),
then press ↻ on WK Coach in `brave://extensions`. From then on, **Update now**
in the popup or on the overview fetches the new version and reloads WK Coach.
It installs a small helper in `~/Library/Application Support/WK Coach/` that
Brave/Chrome may start for WK Coach only (native messaging); it does nothing
but update the folder WK Coach was installed from.

**Windows, one button:** the same with **`Install updater (Windows).bat`**
(if Windows warns: More info → Run anyway). The helper goes in
`%LOCALAPPDATA%\WK Coach\` and is registered for Brave, Chrome and Edge.

Both installers look up the ID the browser gave WK Coach in the browser's own
settings, and print it at the end; it should match the ID shown in
`brave://extensions`.

**Otherwise:** double-click **`update.bat`** (Windows) or **`update.command`** (Mac) in the
WK Coach folder. It fetches the newest version from GitHub into the same
folder (with `git pull` if the folder is a git clone, otherwise as a zip).
Then click **Load the new version** on the overview, or ↻ in
`brave://extensions`. Your settings and mistakes stay. The overview shows a
notice when a new version is out.

## Files

- `relay.js` — runs in WaniKani's page and listens to its internal
  `didAnswerQuestion` event; falls back to watching the answer box if WaniKani
  changes the event.
- `content.js` + `render.js` — the reminder, the hint card and the front-page list.
- `background.js` — fetches subjects + review statistics from the API, logs mistakes.
- `engine.js` — all the analysis (plain JS, no browser APIs).
- `i18n.js`, `overview-text.js` — English / Danish texts (and the light/dark check).
- `wkdark.js` — dark mode for wanikani.com.
- `gate.js`, `offscreen.*` — the review break and its audio.
- `overview.*` — the overview page. `popup.*` — the toolbar popup.
- `tools/updater-host.sh`, `tools/updater-host.ps1`, `tools/install-updater.ps1` — the update helpers for Mac and Windows (installed by the two `Install updater` files).

## Tests

```bash
node test/engine.test.js
WK_LANG=da node test/engine.test.js
```

They use a local copy of WaniKani's subjects (`~/.keiko/wanikani/subjects.json`)
when one exists. `test/review-harness.html`, `test/overview-harness.html` and
`test/dashboard-harness.html` run the whole extension in an ordinary page against
a fake WaniKani (run `node test/make-fixture.js` first and serve the folder over http).
