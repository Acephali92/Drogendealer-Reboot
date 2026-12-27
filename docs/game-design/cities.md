# Städte – Bedarf, Warenverfügbarkeit, Besonderheiten

## 1. Zweck & Spielgefühl

Städte geben der Wirtschaft ihre **Geografie**: Amsterdam ist billig für Cannabisprodukte, Rotterdam und Hamburg sind
Häfen mit viel Kokain-Angebot, München zahlt Spitzenpreise, wird aber streng überwacht. Jede Stadt ist durch
wenige Kennzahlen vollständig beschrieben; alle Unterschiede zwischen Städten entstehen ausschließlich aus
diesen Parametern.

## 2. Zustandsvariablen

| Symbol | Bedeutung | Typ | Wertebereich |
|---|---|---|---|
| $H_{p,c}$ | Heat des Spielers $p$ in Stadt $c$ | float64 | $[0, 100]$ |
| Markt $(c, g)$ | Bestand, Rauschen, Ereignis | siehe [economy.md](economy.md) | – |
| Viertel $(c, 1..4)$ | kontrollierender Clan | Clan-ID / null | siehe [clans.md](clans.md) |

Stadtattribute selbst sind **statisch** (nur durch Content-Updates änderbar).

## 3. Parameter

### 3.1 Stadtattribute (`city.<id>.*`)

| Stadt | pop (Tsd.) | Wohlstand $W$ | Polizei $\pi$ | Treibstoff (ct/l) | Raumhafen | Angebot $m_s$ (≠ 1) | Nachfrage $m_d$ (≠ 1) |
|---|---:|---:|---:|---:|---|---|---|
| Berlin | 3 700 | 1,0 | 0,55 | 185 | – | Speed 1,5 · Ecstasy 1,5 | Speed 1,4 · Ecstasy 1,6 |
| Hamburg | 1 850 | 1,2 | 0,65 | 185 | – | Kokain 2,0 · Heroin 1,5 | – |
| München | 1 500 | 1,6 | 0,80 | 190 | – | Kokain 0,5 · Cannabis 0,6 · Haschisch 0,7 | Kokain 1,4 |
| Köln | 1 080 | 1,1 | 0,60 | 185 | – | – | Cannabis 1,5 |
| Frankfurt | 770 | 1,5 | 0,70 | 185 | **ja** | Heroin 2,0 · Crack 2,5 · Weltraumwaren 0,2 | Kokain 1,5 · Weltraumwaren 1,0 |
| Leipzig | 620 | 0,8 | 0,50 | 180 | – | Speed 2,5 | – |
| Amsterdam | 900 | 1,3 | 0,30 | 200 | – | Cannabis · Haschisch · Psilocybin-Pilze 3,0 · Ecstasy 2,0 | – |
| Rotterdam | 650 | 1,0 | 0,45 | 200 | – | Kokain 2,5 · Heroin 1,8 | – |
| Mailand | 1 370 | 1,5 | 0,70 | 185 | – | – | Kokain 1,4 · Haschisch 1,2 |
| Paris | 2 100 | 1,6 | 0,75 | 185 | – | – | Kokain 1,4 · Haschisch 1,3 · Ecstasy 1,2 · Crack 1,4 |
| Wien | 2 000 | 1,3 | 0,65 | 165 | – | – | Kokain 1,3 · Speed 1,3 |
| Barcelona | 1 650 | 1,1 | 0,50 | 160 | – | Haschisch 2,5 · Kokain 1,5 | Ecstasy 1,3 |
| Antwerpen | 540 | 1,1 | 0,50 | 180 | – | Kokain 2,0 | – |
| Prag | 1 350 | 0,9 | 0,45 | 160 | – | Speed 2,0 · Psilocybin-Pilze 1,3 | – |
| Lissabon | 550 | 0,9 | 0,30 | 175 | – | Kokain 1,8 · Haschisch 1,5 | – |
| Kopenhagen | 650 | 1,5 | 0,55 | 195 | – | Haschisch 1,8 | Kokain 1,3 · Cannabis 1,2 |

Die acht Städte ab Mailand kamen mit T-127 hinzu (vom PO bestätigt 2026-12-11; Angebot/Nachfrage: Agent 5).
Mit T-135 (ADR-027) kamen Crack (Frankfurt, Paris) hinzu, Frankfurt-Heroin 1,3 → 2,0 und Wien 1,2 → 1,3,
damit der Ruf der Stadt (F-FAIR-01) verlässlich ist. Kopenhagen-Haschisch 1,5 → 1,8 und Köln-Cannabis
(Nachfrage) 1,3 → 1,5 aus demselben Grund (Klischee-Treue im Markt 0,74 → 0,93 bzw. 0,73 → 0,87, Agent 5,
`docs/balancing/SIMULATION_RESULTS.md` §10.11).

Beispiel-Schlüssel: `city.muenchen.police`, `city.amsterdam.supply.gras`, `city.frankfurt.spaceport`.

### 3.2 Globale Parameter

| Symbol | Schlüssel | Default | Bedeutung |
|---|---|---|---|
| $\beta$ | `cities.demand_wealth_exponent` | 1,0 | Wohlstand erhöht Konsum |
| $\delta_0$ | `heat.decay_base` | 0,01 | Heat-Zerfall pro Tick |
| $d$ | `heat.police_decay_damping` | 0,5 | Polizei verlangsamt Zerfall |

## 4. Formeln

Nachfrage, Angebot und Preise einer Stadt folgen F-ECO-01 bis F-ECO-07. Zusätzlich:

**F-CTY-01 – Heat-Zerfall**

```math
H_{t+n} = H_t \cdot \big(1 - \delta_0 (1 - d\,\pi)\big)^n
```

Starke Polizei „vergisst“ langsamer. Halbwertszeit in München ($\pi = 0{,}8$): $\ln 0{,}5 / \ln 0{,}994 \approx 115$
Ticks (19 h); in Amsterdam ($\pi = 0{,}3$): ≈ 81 Ticks (13,5 h).

*Stückweise über Kalendertage (T-133).* Seit F-CTY-04 kann sich $\pi_{eff}$ von Tag zu Tag ändern. Gespeichert sind
$H$ und `heatTick` (der Tick, nach dem $H$ gilt); gelesen wird zum Tick $T$. Jeder Tick $k = \text{heatTick}+1 \ldots T$
zerfällt mit $\pi_{eff}$ seines Datums (Europe/Berlin zum Tick-Beginn, F-CTY-04). Aufeinanderfolgende Ticks gleichen
Datums bilden ein Segment mit $n_s$ Ticks:

```math
H_T = H \cdot \prod_{s} \big(1 - \delta_0 (1 - d\,\pi_{eff,s})\big)^{n_s} \quad \text{(chronologisch)}
```

Aufeinanderfolgende Tage mit gleichem $\pi_{eff}$ bilden einen Schritt (mathematisch gleich, numerisch bitgleich zur
Formel ohne Segmente). Ohne Wechsel von $\pi_{eff}$ im Intervall ist das also genau die Formel oben. Das $\pi_{eff}$ des Lesezeitpunkts für das ganze
Intervall zu nehmen ist falsch (EX-CTY-07). Wegen der Sommerzeit hat ein Kalendertag 138, 144 oder 150 Ticks; das Datum
wird aus der echten Zeit `epoch + k · tick_minutes` bestimmt, nicht aus einer Tickzahl pro Tag.
Referenz: `verify.py` `heat_decay_calendar`, `heat_decay_segments`, `tick_date`.

**F-CTY-02 – Fahndungsdruck**

```math
\Pi(\pi, H) = \pi \cdot \Big(1 + \frac{H}{100}\Big) \in [0, 2]
```

Wird von Kontrollen (F-TRV-04), Razzien auf Betriebe (F-RE-05) verwendet. Geldwäsche nutzt nur den Heat-Anteil.

**F-CTY-03 – Verfügbarkeitsanzeige**

Spieler sehen nicht den exakten Bestand, sondern eine Stufe aus $v = S / S_{ref}$:

| $v$ | < 0,5 | 0,5–0,8 | 0,8–1,25 | 1,25–2,0 | > 2,0 |
|---|---|---|---|---|---|
| Anzeige | knapp | gering | normal | gut | reichlich |

**F-CTY-04 – Kalender-Ereignisse (echte Großevents, T-129, ADR-025)**

Jährlich wiederkehrende Großevents aus `[calendar_events.<key>]`. Maßgeblich ist das **Kalenderdatum in
Europe/Berlin zum Tick-Beginn** (einheitliche Serverzeit, unabhängig von der Zeitzone der Stadt).

```math
\text{aktiv}(e, \text{Datum}) =
\begin{cases}
\text{from} \le \text{MM-DD} \le \text{to} & \text{anchor = fixed},\ \text{from} \le \text{to}\\
\text{MM-DD} \ge \text{from} \ \lor\ \text{MM-DD} \le \text{to} & \text{anchor = fixed},\ \text{to} < \text{from (Jahreswechsel)}\\
\text{from} \le (\text{Datum} - \text{Ostersonntag}) \le \text{to} & \text{anchor = easter (Tage)}
\end{cases}
```

Ostersonntag nach dem anonymen Algorithmus von Gauß/Meeus/Jones/Butcher (bewegliche Feste wie Karneval und
Pfingsten brauchen dadurch keine jährliche Pflege). Solange Events $e$ einer Stadt aktiv sind:

```math
M_d \leftarrow M_d \cdot \prod_e f_{e,g}, \qquad \pi_{eff} = \min\Big(1;\ \pi \cdot \prod_e \text{police}_e\Big)
```

- $f_{e,g}$ = `calendar_events.<key>.demand.<ware>` (Agent 5), fehlend = 1. Wirkt in F-ECO-01/03/06 zusätzlich zu einem
  zufälligen Ereignis (F-ECO-09), das unabhängig weiterläuft; die Faktoren werden multipliziert, die Preisgrenzen
  ($0{,}25$–$4{,}0 \cdot P_{base}$) gelten weiter.
- $\pi_{eff}$ ersetzt $\pi$ in F-CTY-01 (Heat-Zerfall, stückweise je Kalendertag), F-CTY-02 und damit F-TRV-04 (Kontrollen) und F-RE-05
  (Razzien). Für eine Reise zählt der **Abfahrts-Tick** (dort wird der Kontrollplan gewürfelt), für $\bar\pi$ in
  Start- und Zielstadt.
- Die Polizei wirkt vor allem erzählerisch und erhöht das Totalverlust-Risiko; laut Simulation gleicht sie die höhere
  Nachfrage um höchstens ≈ 4 % aus. Den Ausgleich tragen die Nachfrage-Faktoren: Die beste Route in eine Event-Stadt
  bringt während des Events höchstens ≈ 1,5-mal ihren Normalgewinn (Agent 5, `docs/balancing/SIMULATION_RESULTS.md` §9).

| Event | Stadt | Termin | Nachfrage | Polizei |
|---|---|---|---|---:|
| Silvester am Brandenburger Tor | Berlin | 30.12.–01.01. | Kokain 1,4 · Ecstasy 1,5 · Speed 1,3 | 1,4 |
| Karneval der Kulturen | Berlin | Ostern +48 … +50 (Pfingstsamstag–Pfingstmontag) | Cannabis 1,3 · Ecstasy 1,3 | 1,2 |
| Hafengeburtstag | Hamburg | 08.–10.05. | Kokain 1,2 · Cannabis 1,2 | 1,2 |
| Oktoberfest | München | 20.09.–05.10. | Kokain 1,3 · Speed 1,2 · Cannabis 1,2 | 1,3 |
| Straßenkarneval | Köln | Ostern −52 … −47 (Weiberfastnacht–Fastnachtsdienstag) | Kokain 1,3 · Speed 1,3 · Cannabis 1,3 | 1,3 |
| Museumsuferfest | Frankfurt | 22.–24.08. | Cannabis 1,2 | 1,1 |
| Leipziger Stadtfest | Leipzig | 05.–07.06. | Cannabis 1,2 | 1,1 |
| Koningsdag | Amsterdam | 26.–27.04. | Ecstasy 1,5 · Cannabis 1,3 | 1,2 |
| Zomercarnaval | Rotterdam | 24.–26.07. | Cannabis 1,2 · Ecstasy 1,2 | 1,1 |
| Modewoche | Mailand | 23.–29.09. | Kokain 1,4 | 1,2 |
| Fête de la Musique | Paris | 21.06. | Cannabis 1,4 · Ecstasy 1,3 | 1,3 |
| Donauinselfest | Wien | 20.–22.06. | Cannabis 1,3 · Ecstasy 1,3 | 1,2 |
| La Mercè | Barcelona | 20.–24.09. | Ecstasy 1,3 · Cannabis 1,2 | 1,1 |
| Pride | Antwerpen | 06.–10.08. | Ecstasy 1,4 · Kokain 1,2 | 1,1 |
| Silvester | Prag | 30.12.–01.01. | Ecstasy 1,4 · Speed 1,3 | 1,2 |
| Santo António | Lissabon | 12.–13.06. | Cannabis 1,2 | 1,1 |
| Pride | Kopenhagen | 12.–17.08. | Ecstasy 1,4 · Kokain 1,2 | 1,2 |

Termine sind Näherungen des realen Kalenders (öffentliche Feste, keine Marken, ADR-025). Koningsdag hat bewusst
keinen Kokain-Faktor, weil er die ohnehin stärkste Route Rotterdam → Amsterdam weiter heben würde.
**INV-19** prüft: Erdstadt, nur Erdwaren mit Faktor in $[1{,}0; 1{,}6]$, Polizei in $[1{,}0; 1{,}5]$, jedes Event
1–31 Tage pro Jahr aktiv und höchstens ein Event je Stadt und Tag (2027–2060). Beispiel-Schlüssel:
`calendar_events.oktoberfest.police`, `calendar_events.koningsdag.demand.ecstasy`.

**Anzeige für Spieler (T-131/T-132).** Die Wirkung eines Events ist nur qualitativ sichtbar. `GET /calendar-events`
(Format in `docs/api/API-CONTRACT.md`) liefert je Event:

- Name, Stadt und konkreten Zeitraum,
- `demandGoods`: die Waren mit $f_{e,g} > 1$,
- `morePolice`: $\text{police}_e > 1$.

**Nicht** ausgeliefert werden die Faktoren $f_{e,g}$, $\text{police}_e$ und $\pi_{eff}$. Ein Event soll eine
Ankündigung sein („in München wird Kokain gefragt, mehr Polizei“), keine Rechenaufgabe. Die Stärke der Wirkung
spürt der Spieler über die Preise (`/market/quote`) und das Kontrollrisiko (`/travel/quote`). Weil die Events real
und öffentlich bekannt sind, verrät die Ankündigung nichts, was ein Spieler nicht ohnehin wissen könnte.
Die Vorschau reicht standardmäßig 30 Tage, höchstens 366.

## 5. Gleichgewichtspreise (F-ECO-07, in €)

Erzeugt mit `python3 docs/game-design/tools/verify.py --price-table`.

| Ware | Berlin | Hamburg | München | Köln | Frankfurt | Leipzig | Amsterdam | Rotterdam |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Cannabis | 10,00 | 10,56 | 14,86 | 12,60 | 11,29 | 9,35 | 6,25 | 10,00 |
| Haschisch | 12,00 | 12,67 | 16,51 | 12,35 | 13,55 | 11,22 | 7,50 | 12,00 |
| Psilocybin-Pilze | 15,00 | 15,84 | 17,27 | 15,44 | 16,94 | 14,03 | 9,37 | 15,00 |
| Speed | 19,32 | 21,12 | 23,03 | 20,58 | 22,59 | 11,83 | 21,64 | 20,00 |
| Ecstasy | 10,33 | 10,56 | 11,51 | 10,29 | 11,29 | 9,35 | 7,65 | 10,00 |
| LSD | 15,00 | 15,84 | 17,27 | 15,44 | 16,94 | 14,03 | 16,23 | 15,00 |
| Kokain | 80,00 | 59,75 | 154,14 | 82,32 | 110,65 | 74,82 | 86,55 | 50,60 |
| Heroin | 60,00 | 51,74 | 69,09 | 61,74 | 47,91 | 56,11 | 64,91 | 44,72 |
| Crack | 30,00 | 31,69 | 34,54 | 30,87 | 21,43 | 28,06 | 32,46 | 30,00 |

| Ware | Mailand | Paris | Wien | Barcelona | Antwerpen | Prag | Lissabon | Kopenhagen |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Cannabis | 11,29 | 11,51 | 10,82 | 10,29 | 10,29 | 9,69 | 9,69 | 12,37 |
| Haschisch | 14,85 | 15,75 | 12,98 | 7,81 | 12,35 | 11,63 | 9,49 | 10,10 |
| Psilocybin-Pilze | 16,94 | 17,27 | 16,23 | 15,44 | 15,44 | 12,75 | 14,53 | 16,94 |
| Speed | 22,59 | 23,03 | 24,67 | 20,58 | 20,58 | 13,70 | 19,38 | 22,59 |
| Ecstasy | 11,29 | 12,61 | 10,82 | 11,73 | 10,29 | 9,69 | 9,69 | 11,29 |
| LSD | 16,94 | 17,27 | 16,23 | 15,44 | 15,44 | 14,53 | 14,53 | 16,94 |
| Kokain | 106,90 | 108,99 | 98,68 | 67,21 | 58,21 | 77,51 | 57,77 | 103,01 |
| Heroin | 67,76 | 69,09 | 64,91 | 61,74 | 61,74 | 58,13 | 58,13 | 67,76 |
| Crack | 33,88 | 40,87 | 32,46 | 30,87 | 30,87 | 29,07 | 29,07 | 33,88 |

**Lesart:** Die besten Einkaufsorte sind Amsterdam (Cannabis, Haschisch, Psilocybin-Pilze, Ecstasy), Leipzig (Speed) und
Rotterdam/Hamburg (Kokain, Heroin). Die besten Absatzorte sind München und Frankfurt. LSD hat keine
Spezialisierung und dient als „Rauschware“ für Kurzstrecken-Spekulation.
Mit T-127 kommen weitere Einkaufsorte hinzu: Antwerpen und Lissabon für Kokain, Barcelona für Haschisch, Prag für Speed.
Neue Absatzorte sind Paris, Mailand und Kopenhagen (Kokain) sowie Wien (Speed). Die stärkste Route bleibt
Rotterdam → Amsterdam; keine neue Route ist laut Simulation (Agent 5, T-127) profitabler.
Crack (T-135) kauft man in Frankfurt und verkauft es in Paris. Die Route bringt etwa ein Fünftel der
Kokain-Referenzroute (EX-ECO-07).

## 6. Grenzwerte & Edge-Cases

- $W \in [0{,}5; 2{,}0]$, $\pi \in [0; 1]$ (Content-Regel; Weltraumstationen dürfen $\pi$ nahe 0 haben).
- Jede neue Stadt braucht Distanzen zu **allen** anderen Erdstädten in `distances`.
- Heat wird pro Stadt geführt; Reisen nimmt Heat nicht mit. Heat < 0,01 wird auf 0 gesetzt.

## 7. Beispielrechnungen

**EX-CTY-01 – Ecstasy-Markt Berlin**

- $D = 3700 \cdot 0{,}008 \cdot 1{,}0 \cdot 1{,}6 =$ **47,36** Einheiten/Tick
- $S_{ref} = 47{,}36 \cdot 144 =$ **6 819,84**; $S_{target} = 3700 \cdot 0{,}008 \cdot 1{,}5 \cdot 144 =$ **6 393,6**
- $P^{*} = 1000 \cdot 1{,}0^{0{,}3} \cdot (1{,}6/1{,}5)^{0{,}5} =$ **1 032,80 ct**

Berlin ist ein tiefer Markt: 200 Ecstasy bewegen den Preis nur um ≈ 1,6 %.

**EX-CTY-02 – Heat-Zerfall über einen Tag**

Startwert $H = 50$, 144 Ticks:

- München: $50 \cdot (1 - 0{,}01 \cdot 0{,}6)^{144} =$ **21,02**
- Amsterdam: $50 \cdot (1 - 0{,}01 \cdot 0{,}85)^{144} =$ **14,63**

**EX-CTY-03 – Verfügbarkeit nach dem Großeinkauf aus EX-TRD-01**

$v = 736 / 374{,}4 =$ **1,9658** → Anzeige **„gut“** (vorher 2,5 = „reichlich“).

**EX-CTY-04 – Oktoberfest: Polizei gedeckelt**

Am 25.09.2027 ist das Oktoberfest aktiv: $\pi_{eff} = \min(1;\ 0{,}8 \cdot 1{,}3) = \min(1;\ 1{,}04) =$ **1,0**,
Nachfrage Kokain $M_d = $ **1,3**. Am 06.10.2027 ist es vorbei: $\pi_{eff} =$ **0,8**.

**EX-CTY-05 – Silvester über den Jahreswechsel**

`from` = 12-30 > `to` = 01-01: aktiv am 30.12., 31.12. und 01.01. (**ja**), nicht am 29.12. und 02.01. (**nein**).

**EX-CTY-06 – Bewegliche Feste 2027**

Ostersonntag 2027 = **2027-03-28** (2028: **2028-04-16**). Straßenkarneval Köln (−52 … −47): **2027-02-04** bis
**2027-02-09**. Karneval der Kulturen (+48 … +50): **2027-05-15** bis **2027-05-17**.

**EX-CTY-07 – Heat-Zerfall über den Beginn von Silvester (T-133)**

Berlin ($\pi = 0{,}55$), $H = 50$ gilt nach Tick 137, gelesen zu Tick 155; Epoche 2027-12-29 00:00 Europe/Berlin.
Ticks 138–143 liegen am 29.12., Ticks 144–155 am 30.12. (Silvester aktiv, $\pi_{eff} = \min(1;\ 0{,}55 \cdot 1{,}4) = 0{,}77$).

| Segment | $n_s$ | $\pi_{eff}$ | $\delta = 0{,}01\,(1 - 0{,}5\,\pi_{eff})$ |
|---|---:|---:|---:|
| 29.12. | 6 | 0,55 | 0,00725 |
| 30.12. | 12 | 0,77 | 0,00615 |

$H_{155} = 50 \cdot 0{,}99275^{6} \cdot 0{,}99385^{12} =$ **44,4487**. Zum Vergleich: ohne Event (18 Ticks mit 0,55)
**43,8620**; falsch mit dem $\pi_{eff}$ des Lesetages für alle 18 Ticks **44,7451**. Sommerzeit: Bei derselben Epoche
fallen auf den 26.03.2028 **138** und auf den 29.10.2028 **150** Ticks.

## 8. Balancing-Ziele

| Ziel | Umsetzung |
|---|---|
| Jede Stadt hat mindestens eine Einkaufs- **oder** Verkaufsspezialität | Multiplikatoren in 3.1 |
| Profitabelste Absatzmärkte haben die stärkste Polizei | München $\pi = 0{,}8$, Frankfurt 0,7 |
| Risikoarmer Einstieg möglich | Leipzig → Berlin (Speed), Bahn, $\pi \le 0{,}55$ (INV-04) |
| Kein Markt dauerhaft am Preislimit | INV-02 |

## 9. Schnittstellen

| Richtung | System | Größe |
|---|---|---|
| → | [economy.md](economy.md) | pop, $W$, $m_s$, $m_d$ |
| → | [travel.md](travel.md) | Distanzen, Treibstoffpreis, $\pi$ |
| → | [real-estate.md](real-estate.md) | $W$ (Ertrag), $\pi$ (Razzien) |
| → | [clans.md](clans.md) | Viertel, Schutzgeld |
| ← | Handel, Kampf, Geldwäsche | Heat-Zuwachs |

## 10. Offene Fragen

- Dynamische Polizeistärke (steigt, wenn serverweit viel Heat in einer Stadt entsteht)?
- Weitere Städte (Wien, Zürich, Prag) für mehr Routenvielfalt.
