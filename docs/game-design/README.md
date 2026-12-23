# Game Design – Systemübersicht

Dieses Verzeichnis ist die **verbindliche Spezifikation aller Spielregeln** von *Drogendealer-Reboot*.
Jede Regel ist als Formel mit ID, Parametern, Grenzwerten und mindestens einer nachgerechneten
Beispielrechnung dokumentiert. Ein Entwickler soll jedes System allein anhand dieser Dateien
implementieren können – ohne Interpretationsspielraum.

| Dokument | System | Verantwortlichkeit | Formel-Präfix |
|---|---|---|---|
| [economy.md](economy.md) | Wirtschaft | Angebot, Nachfrage, Preise, Marktbewegungen | `F-ECO` |
| [trade.md](trade.md) | Handel | Einkauf, Verkauf, Lagerbestände | `F-TRD` |
| [cities.md](cities.md) | Städte | Bedarf, Warenverfügbarkeit, Besonderheiten, Heat | `F-CTY` |
| [travel.md](travel.md) | Reisen | Fahrzeuge, Treibstoff, Reisekosten, Kapazität, Kontrollen | `F-TRV` |
| [professions.md](professions.md) | Berufe | Die fünf Betätigungsfelder (keine Klassen) | `F-PRF` |
| [combat.md](combat.md) | Kampf | Angriff, Verteidigung, Kampfkraft | `F-CMB` |
| [clans.md](clans.md) | Clans | Zusammenschlüsse, Hierarchien, Paten, Gebiete | `F-CLN` |
| [money-laundering.md](money-laundering.md) | Geldwäsche | Illegales und legales Vermögen | `F-ML` |
| [real-estate.md](real-estate.md) | Immobilien | Bordelle und weitere Geschäftsmodelle, Produktion | `F-RE` |
| [space.md](space.md) | Weltraum | Fortgeschrittene Spielwelt und besondere Waren | `F-SPC` |
| [npc.md](npc.md) | NPCs | NPC-Händler, Kuriere, Banden, Rückbau bei wachsender Spielerzahl | `F-NPC` |
| [fairness.md](fairness.md) | Fairness | Marktwissen aus Erfahrung (Ruf, Tendenz, Erinnerung, Ortskenntnis, Clan-Notizbuch), Verdachtsstufen, Türsteher-Kontrolle (ADR-026/027) | `F-FAIR` |

Ergänzend:

- [`parameters.toml`](parameters.toml) – **Single Source of Truth** für jeden Zahlenwert. In den Dokumenten
  werden Parameter als Schlüssel referenziert, z. B. `economy.elasticity` oder `goods.kokain.base_price`.
- [`tools/verify.py`](tools/verify.py) – Referenzimplementierung jeder Formel. Rechnet alle Beispiele nach,
  prüft Balancing-Invarianten und die Konsistenz zwischen Dokumenten und Parametern.

```bash
python3 docs/game-design/tools/verify.py
```

Die Prüfung läuft zusätzlich in der CI (`.github/workflows/design-check.yml`). **Eine Regeländerung ist erst
vollständig, wenn Dokument, `parameters.toml`, `verify.py` und die Beispielwerte übereinstimmen.**

---

## 1. Spielmodell

- **Multiplayer-Browserspiel.** Alle Spieler eines Servers teilen sich die Märkte: Kauft ein Spieler Kokain
  in Rotterdam, steigt der Preis für alle anderen.
- **Echtzeit-Ticks.** 1 Tick = `meta.tick_minutes` = 10 Minuten, 1 Tag = `meta.ticks_per_day` = 144 Ticks.
  Alle Raten in den Dokumenten gelten **pro Tick**, sofern nicht anders angegeben.
- **Aktionen sind sofort, Zustände entwickeln sich pro Tick.** Ein Kauf verändert den Marktbestand sofort;
  die Erholung des Marktes, Erträge, Heat-Zerfall usw. werden im Tick verarbeitet.
- **Keine Klassen.** Jeder Spieler kann jede Tätigkeit ausüben, siehe [professions.md](professions.md).
- **Start:** `player.start_cash_black` = 200 000 ct (2 000 €) Schwarzgeld, kein Fahrzeug,
  Rucksack mit `player.backpack_capacity` = 60 Volumeneinheiten.
- **Startstadt (T-125):** Ein neuer Spieler wählt **einmal** seine Startstadt frei unter allen Städten der Erde
  (`[city.*]`); Orte im Weltraum sind ausgeschlossen. Neue Städte sind automatisch wählbar. Danach ändert sich
  der Ort nur noch durch Reisen (User-Entscheidung 2026-12-11, TD-027).

### 1.1 Server-Rahmen (verbindliche Vorgaben des Product Owners)

| ID | Vorgabe | Folge für das Design |
|---|---|---|
| R-1 | Anfangs nur **wenige Spieler** pro Server (≈ 10–30) | Märkte und Kampfziele dürfen nicht von vielen Mitspielern abhängen |
| R-2 | **Keine Resets** der Welt, keine Saisons | Vermögen und Vorsprung wachsen unbegrenzt, wenn nichts dagegen wirkt |

Daraus folgen **Pflicht-Erweiterungen** (Status in Klammern):

1. **NPC-Händler** konkurrieren um profitable Routen (**spezifiziert**, [npc.md](npc.md), F-NPC-01).
2. **NPC-Ziele und -Gegner**: Kuriere und Banden (**spezifiziert**, F-NPC-02/03). Rückbau über die
   NPC-Intensität $k$, sobald genug Spieler aktiv sind (**spezifiziert**, F-NPC-04, Q12).
3. **Mit dem Vermögen wachsende Geldsenken** (progressiver Unterhalt, Ausbau, Clan, Weltraum), damit es ohne
   Resets nicht zu Inflation kommt (offen, T-505).
4. **Aufhol-XP** für Spieler unter dem Server-Median ([professions.md](professions.md); offen, T-505).
5. **Ranglisten nach Zuwachs** (z. B. „Aufsteiger der Woche/des Monats“) statt Saisons (offen, T-508).

Bereits umgesetzt gegen Ausnutzung bei wenigen Spielern: Beute-Tageslimit und Hehlerabschlag (F-CMB-05),
Vermögensband mit 7-Tage-Höchstwert (F-CMB-06).

### 1.2 Ton & Benennung (ADR-013, ADR-025)

- Zielgruppe ab 18. Der Ton darf schwarzhumorig sein; Jugendschutz gilt unverändert: keine Anleitungen und keine
  realistischen Details zu Herstellung oder Konsum, keine Verherrlichung. Produktion ist nur als Ausstoß und
  Materialkostenanteil modelliert (F-RE-06).
- **Echte Namen (ADR-025):** Städte, Drogen, Waffen, Rüstung, Crew und Fahrzeuge tragen reale Bezeichnungen
  (`name` in `parameters.toml`), z. B. Berlin, München, Kokain, Pistole. Ausgeschlossen sind **Markennamen**
  (Fahrzeug- und Waffentypen statt Modellen oder Herstellern) und **reale Personen**.
- **Fiktiv bleiben:** die Weltraum-Orte und -Waren, die Waschstufen und Firmen (fiktive Steueroasen nach ADR-023)
  sowie NPC-Figuren.
- **Reale Daten nur als Info:** Werte der Europäischen Drogenagentur (EUDA) oder der Big-Mac-Index werden mit Quelle
  angezeigt, beeinflussen die Spielmechanik aber nicht. Distanzen, Bevölkerung, Preise und Polizei in
  `parameters.toml` sind Spielwerte.
- **Schlüssel bleiben technisch stabil** (z. B. `city.berlin`, `goods.kokain`, ADR-021): Backend, Frontend und
  Simulation greifen nur über Schlüssel zu, sichtbar ist ausschließlich `name`.

## 2. Zahlen- und Rundungskonventionen

| Größe | Darstellung | Regel |
|---|---|---|
| Geld | `int64` in **Cent** (ct) | Niemals Float speichern. Zwischenrechnungen in `float64`, Rundung **nur am Ende** einer Formel. |
| Spieler zahlt | ⌈x⌉ | Aufrunden (Kaufkosten, Gebühren, Strafen, Treibstoff). |
| Spieler erhält | ⌊x⌋ | Abrunden (Verkaufserlöse, Erträge, Beute). Verhindert, dass Rundung Geld erzeugt. |
| Anzeigepreise | kaufmännisch | Nur für die UI, nie für Buchungen. |
| Mengen | `int` | Ganze Einheiten. Abgeleitete Mengen (Verderb, Produktion, Verluste) werden abgerundet, Crew-Verluste kaufmännisch gerundet. |
| Wahrscheinlichkeiten | `float64` in [0, 1] | Immer geklemmt. Ereignis tritt ein, wenn $U < p$. |
| Heat | `float64` in [0, `heat.max`] | Pro (Spieler, Stadt). |
| Laderaum | `int` in **Volumeneinheiten (VE)** | Abstrakte Einheit, **keine Gramm/Kilogramm**. Ware: `goods.<id>.volume` VE je Einheit; Kapazität: Rucksack `player.backpack_capacity` = 60 VE plus Fahrzeug `vehicles.<id>.capacity`. |
| Bestände | `float64` | Marktbestände sind kontinuierlich; Spielerbestände ganzzahlig. |

Für Float-Vergleiche bei Rundung gilt eine Toleranz von $10^{-9}$ (siehe `ceil_ct`/`floor_ct` in `verify.py`).

## 3. Zufall (deterministisch und auditierbar)

Jede Zufallsentscheidung muss reproduzierbar sein (Support, Cheat-Analyse, Replays). Daher kein globaler
RNG-Zustand, sondern ein Hash pro Entscheidung.

**F-GLB-01 – Gleichverteilung**

```math
U(\text{seed}, t, e, k) = \frac{\operatorname{int}_{64}\big(\operatorname{SHA256}(\texttt{"seed:t:e:k"})[0..8]\big)}{2^{64}} \in [0, 1)
```

- `seed` – geheimer Server-Seed, `t` – Tick, `e` – Entitäts-ID (z. B. `berlin/gras`, `fight/8812`),
  `k` – laufender Index, falls eine Entscheidung mehrere Zufallszahlen braucht.
- Bytes 0–7 des Digests als Big-Endian-Integer ohne Vorzeichen.

**F-GLB-02 – Standardnormalverteilung (Box-Muller)**

```math
Z = \sqrt{-2 \ln(1 - U_{2k})} \cdot \cos(2\pi \, U_{2k+1})
```

**EX-GLB-01 – Testvektor für Implementierungen**

| Eingabe | Ergebnis |
|---|---|
| $U(\texttt{demo-server}, 1, \texttt{berlin/gras}, 0)$ | 0,525072 |
| $Z(\texttt{demo-server}, 1, \texttt{berlin/gras}, 0)$ | −1,191398 |

Jede Implementierung (Server, Tests) muss exakt diese Werte liefern.

## 4. Tick-Reihenfolge

Die Reihenfolge ist verbindlich, weil Systeme voneinander abhängen. Alle Schritte eines Ticks verwenden
denselben Tick-Index `t`.

1. **Ereignisse** – Marktereignisse würfeln/auslaufen lassen (F-ECO-09).
   Danach **NPC-Händlerflüsse** (F-NPC-01).
2. **Märkte** – Rauschen (F-ECO-05), Bestand Richtung Ziel (F-ECO-04), Preis neu (F-ECO-06).
3. **Reisen** – Ankünfte verarbeiten; Kontrollen (F-TRV-04) und Piraten (F-SPC-04) werden **bei Abfahrt**
   pro Segment vorab gewürfelt und beim Erreichen des Segment-Ticks ausgelöst.
4. **Betriebe** – Erträge und Unterhalt (F-RE-01, F-RE-02), Produktion (F-RE-06), Razzien (F-RE-05).
5. **Geldwäsche** – Gutschriften (F-ML-01) und Entdeckung (F-ML-03).
6. **Clans** – Schutzgeld (F-CLN-04), Steuern (F-CLN-03), Kriegsstatus, Wahlen (F-CLN-08/09).
   Danach **NPC-Kuriere und -Banden** (F-NPC-02/03).
7. **Spielerzustand** – Crew-Unterhalt, HP-Regeneration (F-CMB-07), Heat-Zerfall (F-CTY-01).

Am Tageswechsel zusätzlich: NPC-Kennzahlen und Intensität $k$ (F-NPC-04).

Kein Schritt darf Zustand aus einem späteren Schritt desselben Ticks lesen.

## 5. Systemabhängigkeiten

```mermaid
flowchart LR
  ECO[Wirtschaft] --> TRD[Handel]
  CTY[Städte] --> ECO
  CTY --> TRV[Reisen]
  TRD --> HEAT((Heat))
  CMB[Kampf] --> HEAT
  ML[Geldwäsche] --> HEAT
  HEAT --> TRV
  HEAT --> RE[Immobilien]
  HEAT --> ML
  PRF[Berufe / Skills] --> TRD
  PRF --> TRV
  PRF --> CMB
  PRF --> ML
  PRF --> RE
  RE --> ML
  RE --> TRD
  CLN[Clans] --> CMB
  CLN --> CTY
  TRV --> SPC[Weltraum]
  ECO --> SPC
  CMB --> SPC
```

## 6. Zwei Geldarten

| | Schwarzgeld | Weißgeld |
|---|---|---|
| Herkunft | Warenverkauf, Beute, Schutzgeld | legale Betriebserträge, Geldwäsche |
| Aufbewahrung | Bargeld beim Spieler | Bankkonto |
| Plünderbar | ja (F-CMB-05) | nein |
| Bei Polizeikontrolle (ADR-023) | **vollständig beschlagnahmt** (F-TRV-06) | sicher |
| Verwendbar für | Waren, Waffen, Crew, Fahrzeuge, Bestechung, Treibstoff | alles; **exklusiv**: Immobilien, Clan-Gründung/-Ausbau, Raumschiffe |

Details in [money-laundering.md](money-laundering.md).

## 7. Nettovermögen

Wird für Anfängerschutz, Vermögensband (Kampf), die Weltraum-Freischaltung und die Rangliste (T-304) verwendet –
überall mit derselben Definition.

**F-GLB-03 – Nettovermögen**

```math
NW = \text{Schwarzgeld} + \text{Weißgeld} + \text{Sachwerte} + \sum_i q_i \cdot P_{base,i} + \Big\lfloor s \cdot \frac{\text{Clankasse}_{schwarz} + \text{Clankasse}_{weiß}}{\text{Mitglieder}} \Big\rfloor - \text{Restschuld}
```

- Sachwerte = Kaufpreise von Fahrzeugen, Raumschiffen, Waffen, Rüstung + Investition in Betriebe (Kaufpreis + Ausbau).
- Waren werden mit dem Basispreis bewertet (nicht mit dem Marktpreis), damit Marktbewegungen den Schutzstatus
  nicht flackern lassen.
- $s$ = `clans.networth_treasury_share` = 1,0: Jedes Mitglied trägt seinen Pro-Kopf-Anteil der Clankasse.
  So lässt sich Vermögen nicht in die Clankasse auslagern, um „arm“ zu wirken.
- Für das Vermögensband zählt beim Angreifer der Höchstwert der letzten 7 Tage (F-CMB-06).
- Restschuld = offener Rest des Kredithai-Kredits (F-ML-10, $K$ minus bisherige Tilgung), sonst 0. $NW$ kann damit
  **negativ** sein (Schuldenfalle B-14) und wird auch so angezeigt. Folge im Vermögensband: Ein Ziel mit $NW < 0$ ist
  für jeden Angreifer mit positivem Höchstwert tabu – Schuldner werden nicht weiter ausgeraubt.

**EX-GLB-02 – Nettovermögen**

Schwarzgeld 5 000 €, Weißgeld 20 000 €, Kleinwagen + Transporter (33 000 €), 40 Kokain, Clankasse 300 000 €
bei 12 Mitgliedern:
$500\,000 + 2\,000\,000 + 3\,300\,000 + 40 \cdot 8\,000 + 30\,000\,000/12 =$ **8 620 000 ct** (86 200 €).

**EX-GLB-03 – Nettovermögen mit Kredithai-Schuld**

Notkredit 2 000 € (`amount` · `repay_factor` = 200 000 · 1,0), noch nichts getilgt, 50 € Schwarzgeld, keine Ware.
Mit Kleinwagen (8 000 €): $5\,000 + 800\,000 - 200\,000 =$ **605 000 ct** (6 050 €). Ohne Fahrzeug:
$5\,000 - 200\,000 =$ **−195 000 ct** (−1 950 €).

### 7.1 Kontolöschung (ADR-017)

Gelöschte Konten bleiben in Journalen als pseudonymisierte Spieler erhalten (Kampf-, Handels- und Waschprotokolle
bleiben auditierbar). Ihr Vermögen wird nach `account.deletion_policy` = `forfeit` behandelt:

| Bestandteil | Behandlung |
|---|---|
| Schwarzgeld, Weißgeld | verfällt ersatzlos (Geldsenke) |
| Inventar, Lagerhaus-Bestände, laufende Produktion | verfällt; Waren gehen **nicht** zurück in die Märkte (keine Preisbewegung) |
| Fahrzeuge, Raumschiffe, Waffen, Rüstung, Crew | verfallen, kein Wiederverkaufserlös |
| Betriebe | werden geschlossen und entfernt, kein Erlös |
| Schulden (negatives Weißgeld) | verfallen |
| Anteil an der Clankasse | bleibt im Clan (gehört dem Clan, nicht dem Spieler) |
| Rolle als Pate | löst eine Wahl aus (F-CLN-08); war es das letzte Mitglied, wird der Clan aufgelöst und die Kasse verfällt |
| Kontrollierte Viertel des Clans | bleiben beim Clan |

Da kein Geld erzeugt, sondern nur vernichtet wird, ist die Regel inflationsneutral bzw. leicht deflationär
(ADR-016: keine Resets). Ein Transfer an andere Spieler findet nicht statt, damit Kontolöschungen nicht als
Vermögensübertragung missbraucht werden können.

## 8. Glossar

| Begriff | Bedeutung |
|---|---|
| Tick | 10 Minuten Echtzeit, kleinste Zeiteinheit der Simulation |
| Markt | Kombination aus Stadt und Ware |
| Heat $H$ | Fahndungsdruck eines Spielers in einer Stadt, 0–100 |
| Polizei $\pi$ | Polizeistärke einer Stadt, 0–1 |
| Π | Fahndungsdruck $\pi \cdot (1 + H/100)$ (F-CTY-02) |
| $W$ | Wohlstand einer Stadt (1,0 = Durchschnitt) |
| Level $L$ | Fähigkeitsstufe in einem Betätigungsfeld, 0–20 |
| Ausbaustufe $A$ | Ausbau eines Betriebs, 0–5 |
| Clanstufe | 1–5 |
| ct | Cent, interne Geldeinheit |

## 9. Konventionen für Änderungen

1. Wert in `parameters.toml` ändern (bei Bedarf Wertebereich in `[bounds]` ergänzen).
2. Formel in `verify.py` anpassen, falls sich die Regel ändert.
3. `python3 docs/game-design/tools/verify.py --print` ausführen und die betroffenen Beispielwerte
   in Dokument **und** `EXPECTED` in `verify.py` aktualisieren.
4. `python3 docs/game-design/tools/verify.py` muss mit „ALLE PRÜFUNGEN BESTANDEN“ enden.

## 10. Bilder (ADR-020)

Welches Bild zu welchem Spielobjekt gehört, steht ausschließlich in `parameters.toml`. Das Frontend liest die
Zuordnung von dort; im Code gibt es keine Bildpfade.

| Kategorie | Abschnitte | Beispiel | Platzhalter |
|---|---|---|---|
| Waren | `[goods.<schlüssel>]` | `goods.gras.image` = `goods/gras.webp` | `images.fallback.goods` |
| Fahrzeuge | `[vehicles.<schlüssel>]` | `vehicles.sportwagen.image` = `vehicles/sportwagen.webp` | `images.fallback.vehicles` |
| Waffen | `[weapons.<schlüssel>]` | `weapons.pistole.image` = `weapons/pistole.webp` | `images.fallback.weapons` |
| Schutzausrüstung | `[armor.<schlüssel>]` | `armor.weste.image` = `armor/weste.webp` | `images.fallback.armor` |
| Crew | `[crew.<schlüssel>]` | `crew.profi.image` = `crew/profi.webp` | `images.fallback.crew` |
| Raumschiffe | `[ships.<schlüssel>]` | `ships.shuttle.image` = `ships/shuttle.webp` | `images.fallback.ships` |

- Pfade sind relativ zu `images.base_dir` = `frontend/public/images/`.
- **Dateiname = Schlüssel** (nur `a–z`, `0–9`, `_`, `-`). Erlaubte Endungen: `images.allowed_extensions`
  (`.webp`, `.png`, `.svg`).
- `image` ist optional. Fehlt das Feld oder die Datei, oder lässt sich das Bild nicht laden, zeigt das Frontend den
  Platzhalter der Kategorie (`_fallback.svg`; Dateien mit `_` am Anfang gehören dem Frontend).
- Anzeigename (`name`) und Bild sind nur über den Schlüssel verknüpft; Schlüssel erscheinen nie in der Oberfläche (T-112).

**Prüfung DOC-03** in `verify.py`:

| Regel | Ergebnis bei Verstoß |
|---|---|
| Pfad relativ, ohne `..`, `.`, leere Segmente oder Backslash | Fehler |
| erstes Segment = Kategorie, Endung erlaubt | Fehler |
| Dateiname = Schlüssel (Platzhalter: beginnt mit `_`) | Fehler |
| Platzhalter für jede der sechs Kategorien eingetragen | Fehler |
| Datei existiert nicht unter `frontend/public/images/` | nur Warnung (`[WARN]`), weil der Platzhalter greift |

Neue Bilder: Datei nach den Regeln in `frontend/public/images/README.md` hochladen; ist der Pfad nach der
Konvention bereits eingetragen, erscheint das Bild ohne weitere Änderung.

## 11. Umsetzungsstand (Stand 2026-12-12)

Die Tabelle zeigt, welche Regeln schon im Spiel sind und welche noch auf ihre Umsetzung warten. Meilensteine und
Tasks stehen in [ROADMAP.md](../../ROADMAP.md) und [TASKS.md](../../TASKS.md). Alle Systeme sind vollständig
spezifiziert; „Backend“ heißt, die Formeln sind als reine Funktionen in `backend/src/domain/` portiert und gegen die
Golden Vectors aus `verify.py` getestet.

| Dokument | Präfix | Meilenstein / Task | Backend | Oberfläche |
|---|---|---|---|---|
| [economy.md](economy.md) | `F-ECO` | M1 (T-103, T-104) | ✅ Preise, Tick, Journal | ✅ Markt (T-302) |
| [trade.md](trade.md) | `F-TRD` | M1 (T-106) | ✅ Kaufen/Verkaufen | ✅ Handel mit Preisvorschau (T-302) |
| [cities.md](cities.md) | `F-CTY` | M1 (T-102), W (T-127, T-129) | ✅ Startstadt (T-125); 16 Erdstädte (T-127); Kalender-Events (T-129) mit Wirkung auf Nachfrage und Kontrollen sowie `GET /calendar-events` (T-131); Heat-Zerfall lazy mit π_eff je Tag (T-133); Anzeige (T-132) | ✅ Startstadt-Wahl |
| [travel.md](travel.md) | `F-TRV` | M2 (T-201, T-202, T-204) | ✅ Reisen, Kontrollen, Beschlagnahme; Fahrzeugkauf offen | ✅ Reise, Kontrolle, Countdown (T-303) |
| [professions.md](professions.md) | `F-PRF` | M2 (T-205), M5 (T-505 Aufhol-XP) | ✅ Funktionen; Anzeige in der API offen | offen |
| [money-laundering.md](money-laundering.md) | `F-ML` | M1 (T-120, T-121), M5 (W2 mit T-501) | ✅ W0/W1/W3/W4, Kredithai | offen (T-122) |
| [combat.md](combat.md) | `F-CMB` | M4 (T-401, T-404) | offen (nur Ausrüstung lesen) | offen |
| [clans.md](clans.md) | `F-CLN` | M4 (T-402, T-309) | offen (nur Clans lesen) | offen |
| [real-estate.md](real-estate.md) | `F-RE` | M5 (T-501) | offen | offen |
| [npc.md](npc.md) | `F-NPC` | M5 (T-506) | offen | offen |
| [space.md](space.md) | `F-SPC` | M7 (T-701 – T-703) | offen | offen |
| [fairness.md](fairness.md) | `F-FAIR` | M6 (T-801 Regeln; T-802 – T-809) | offen | offen |

Pflicht-Erweiterungen aus §1.1, die noch offen sind: Geldsenken und Aufhol-XP (T-505), Ranglisten nach Zuwachs
(T-508). Großevents (T-129) wirken über das Ereignissystem (T-502) als Multiplikatoren auf Nachfrage (Agent 5) und
Polizei (Agent 2); die Formel dazu folgt mit T-129 in [cities.md](cities.md).
