# WK Fejlcoach

Browser-extension til WaniKani (Brave / Chrome / Edge). Når du svarer forkert
på en review, finder den ud af **hvad du forvekslede det med** og viser reglen:

| Mønster | Eksempel |
|---|---|
| Transitiv / intransitiv-par | 交じる ↔ 交ぜる — "～じる/～ぜる: ぜる er transitiv" |
| Kanji der ligner hinanden | 未 ↔ 末 (fra WaniKani's egen liste over ens kanji) |
| Samme kanji, anden endelse | 上る ↔ 上がる |
| Kanji ≠ ord | du skrev kanjiets betydning i stedet for ordets |
| On'yomi / kun'yomi | こうじる for 交じる |
| Lydændringer | lille っ, rendaku, lange vokaler, ゃゅょ |
| Særlige læsninger | 今日 きょう |
| Endelser | ～的, ～化, ～人 (じん/にん), ～中 (ちゅう/じゅう) … |

Hver fejl gemmes. Bliver du ved med at ramme det samme, står der "3. gang" på
kortet, og mønstret kommer op på oversigtssiden (klik på ikonet).

- **Før du svarer** viser en gul påmindelse nederst til venstre hvad du skal
  tænke over (makker-verbum, hvad du skrev forkert sidst, on/kun, っ …) —
  aldrig selve svaret.
- **Forsiden på WaniKani** viser en "Husk før du starter"-liste med det du
  fejlede senest (sidste 14 dage). Kan skjules resten af dagen.
- **Oversigten** har dine seneste fejl øverst. Klik på et ord for at se det
  rigtige svar, dine forkerte svar, hvorfor, og hvordan ordet bøjes (godan /
  ichidan / する / い- og な-adjektiver, med parret side om side).
Med dit API-token bruger oversigten også hele din fejl-historik fra WaniKani.

## Installér

1. Åbn `brave://extensions` (eller `chrome://extensions`).
2. Slå **Developer mode** til (øverst til højre).
3. **Load unpacked** → vælg denne mappe.
4. Oversigten åbner af sig selv. Indsæt et **read-only** API-token fra
   wanikani.com → Settings → API Tokens (lad alle flueben være tomme).

Tokenet gemmes kun i browseren og sendes kun til `api.wanikani.com`.

## Filer

- `relay.js` — kører i WaniKani's side og lytter på det interne
  `didAnswerQuestion`-event; falder tilbage til at se på svarfeltet, hvis
  WaniKani ændrer eventet.
- `content.js` + `render.js` — hint-kortet nederst til højre.
- `background.js` — henter emner + statistik fra API'et, logger fejl.
- `engine.js` — al analysen (ren JS, ingen browser-API'er).
- `overview.*` — oversigtssiden.

## Test

```bash
node test/engine.test.js
```

Bruger en lokal kopi af WaniKani's emner (`~/.keiko/wanikani/subjects.json`)
hvis den findes. `test/review-harness.html` og `test/overview-harness.html` kører
hele extensionen i en almindelig side med en falsk WaniKani (kør først
`node test/make-fixture.js` og serv mappen over http).
