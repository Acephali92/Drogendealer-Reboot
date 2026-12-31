# SIMULATION_RESULTS – Simulationsergebnisse

> Agent 5 – Game Balancing & Simulation · Läufe vom 2026-11-09
> Werkzeug: [`sim/`](../../sim) ([MARKET_SIMULATION.md](MARKET_SIMULATION.md)). Parameter: `docs/game-design/parameters.toml` auf `main` @ `1c396cd` (SHA-256 `1072bd270762…`). Vorschläge: `sim/proposals.toml`.
> Alle Werte sind **[gemessen]**, solange nicht anders markiert. Jeder Lauf lässt sich mit `npm run sim -- run <id>` reproduzieren (deterministisch, Seeds `<id>-1 … <id>-n`).
> **Profil D ist der absichtlich ineffiziente Bot** (Szenario D aus dem Auftrag: 30 % Fehlentscheidungen bei Route und Kauf, besticht immer, steckt fast alles Geld in Ware und Fahrzeuge, wählt die Waschstufe zufällig; [MARKET_SIMULATION §4](MARKET_SIMULATION.md#4-spielerprofile-bots)). Hohe Werte für D („unter Startkapital“, Sackgassen-Tage) sind gewollt: Schlechte Entscheidungen sollen Folgen haben. Sie sind **kein Befund** und keine Zielgröße; die Ziele (≤ 10 % unter Startkapital) gelten für A, B, C und E.

## Zusammenfassung

| # | Erkenntnis | Läufe | Folge |
|---|---|---|---|
| 1 | **Totalbeschlagnahme erzeugt Sackgassen.** Nach 90 Tagen liegen 50 % (B), 67 % (C) und 29 % (E) der Läufe unter dem Startkapital. Mit 50 % Beschlagnahme sind es 0 % bei A, B, C und E, Gini 0,74 → 0,56. | `base-short`, `h-confiscation`, `safety-net` | Empfehlung B-1 |
| 2 | **NPC-Händler (F-NPC-01, k = 1) allein verschärfen das Problem.** Dünnere Margen machen jede Kontrolle relativ teurer (Verlustquote C 83 %, E 50 %). **Zusammen mit 50 % Beschlagnahme** bremsen sie nur noch das Wachstum (E Tag 90: 335.000 € statt 624.000 €), alle Läufe von A, B, C und E bleiben im Plus, und der reichste Spieler hat nur noch das 3,9-Fache des Medians. | `npc`, `npc-half`, `npc-conf` | Empfehlung B-1 vor Einführung von F-NPC-01 |
| 3 | **Die Geldmenge wächst ungebremst.** Nach 365 Tagen liegen ≈ 18,7 Mio. € bei 35 Spielern im Spiel, in den letzten 30 Tagen kamen noch +10 % dazu. E besitzt ≈ 2,5 Mio. €. | `base` | Empfehlung B-3 (F-PRG-01) |
| 4 | **Eine Ware und eine Kurzroute dominieren.** 5 der 8 umsatzstärksten Märkte handeln Kokain. Statisch: Route-Dominanz-Index 27,6, nur 13 % der Routen sind mit Startkapital profitabel. | `base`, statische Analyse | Befund B-2 (nächstes Experiment) |
| 5 | **Die Marktstabilität ist gut.** P/P* liegt im Tagesmittel bei 0,98–1,05 (Regel) bzw. 0,91–1,08 (mit Eigendynamik), knappe Markt-Ticks bei 6–8 %. | alle | – |
| 6 | **NPC-Rückbau (R-4):** Die Kennzahlen sind bei ≈ 120–130 Spielern erfüllt, k sinkt erstmals bei 117–134 Spielern (3 von 4 Läufen). Engpass ist die Marktaktivität. | `s8-handover` | Prognose für den Betreiber |
| 8 | **ADR-023 (Totalbeschlagnahme):** Ohne Wäsche liegen 74 % der Durchschnittsspieler unter dem Startkapital. Mit Wäsche, Kredithai 1.000 € (ab < 200 € Restvermögen), Finanzen-XP ×10 und W0 Ø 0,85 sind es **6 %**. Der Kredithai mit 100.000 € ist eine Schuldenfalle (52 %). | §4 | B-8…B-10 |
| 9 | **NPC-Händler unter ADR-023 (B-11):** Bei k = 1 liegen 38 % (A) und 20 % (B) unter dem Startkapital. Mit `npc.trader_threshold_base` 0,15 → 0,45 sind es 4 %/7 % nach 90 und 4 %/8 % nach 365 Tagen, die Top-Route bleibt gedämpft (2,26 statt 3,05). | §5 | B-11 |
| 10 | **Kokain-Dominanz (B-2):** 65 % des Handelsumsatzes, entsteht im Fernhandel mit Fahrzeugen. Nur der Kokain-Konsum wirkt (0,003: 56 %), kostet aber Handelsvolumen. Empfehlung: vorerst keine Änderung, Umsatzanteil je Ware als neue Kennzahl. Strohmann 0,88 (User) ist für Sackgassen neutral. | §5.5, §6 | B-2, B-13 |
| 11 | **Frühe Totalverluste (B-13):** Durchschnittsspieler stürzen in der ersten Woche durch eine Kontrolle auf einer Bahnfahrt ab. Notkredit 2.000 € statt 1.000 € (gepaart): B 12 → 7 % nach 365 Tagen; vom PO übernommen. Wer danach erneut alles verliert, bleibt im Minus (B-14, nur dokumentiert). | §7 | B-13, B-14 |
| 12 | **Neue Städte und Großevents (T-127/T-129, ADR-025):** 16 Städte ohne neue Dominanz-Route; B, C, E und Preisniveau im Ziel. A liegt durch die Schuldenfalle B-14 knapp über 10 %, die der PO als selbst verschuldet einordnet (Neustart möglich). 17 Events mit Nachfrage-Faktoren 1,2–1,5, statischer Exploit-Faktor ≤ 1,5, Polizei gleicht kaum aus. | §8, §9 | T-127, T-129 |
| 7 | **0 Invariantenverletzungen** in allen Läufen: Geldbilanz je Tick exakt, keine negativen Bestände, deterministisch. | alle | – |

## 0. Änderungen am Modell

| Datum | Änderung | Grund |
|---|---|---|
| 2026-11-09 | Bots lernen einen Prognosefaktor für den Verkaufserlös (`forecastBias`) | In der ersten Version überschätzten alle Bots den Erlös am Ziel um 10–30 %, weil sie den Preis zum Abfahrtszeitpunkt ansetzten. Profil A verlor dadurch in ≈ 90 % der Läufe sein Kapital. Das war ein **Modellfehler, kein Spielbefund**. |
| 2026-11-09 | Profil A darf in bessere Startstädte umziehen (Leerfahrt) | A blieb sonst in Städten ohne profitable Route mit wenig Heat hängen. |
| 2026-11-09 | NPC-Händler nach F-NPC-01 (Agent 2) statt des eigenen Vorschlags | F-NPC-01 ist beschlossen (`npc.md`). |
| 2026-11-09 | Fahrzeugverkauf nach Totalverlust (Neustart) | rationale Reaktion, vorher blieben Bots mit Fahrzeug, aber ohne Geld stehen |

Ergebnisse von vor diesen Änderungen sind **nicht** in diesem Dokument enthalten.

## 1. Statische Routenanalyse (Startkapital 2.000 €, Bahn, Gleichgewichtspreise)

Bewertet sind alle 448 (Ware, Start, Ziel)-Kombinationen auf der Erde mit voller Rucksackladung, höchstens 2.000 €. Der Erwartungswert berücksichtigt Kontrollwahrscheinlichkeit und Strafe (F-TRV-04/06).

| Kennzahl | Wert |
|---|---|
| profitable Routen (EV > 0) | 58 von 448 (13 %), davon Kokain 21, Haschisch 9, Speed 7, Pilze 6, Gras 6, Heroin 5, Ecstasy 4 |
| beste Route | `rotterdam → amsterdam / kokain`: 37 Einheiten, Gewinn 1.004 €, 4 Ticks, Kontrolle 0,8 %, **≈ 1.460 €/h** |
| zweitbeste | `rotterdam → amsterdam / heroin`: ≈ 650 €/h |
| beste Route mit Heat ≤ 1 | `amsterdam → rotterdam / haschisch`: ≈ 270 €/h |
| Median der profitablen Routen | ≈ 53 €/h |
| Route-Dominanz-Index (beste ÷ Median) | **27,6** (Ziel ≤ 2) |

## 2. Läufe

### 2.1 `base` – Basis: Regeln von Agent 2 unverändert, 30 Spieler + A–E

- **Hypothese:** Referenzlauf. Keine Erweiterungen, keine NPCs.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 365 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 | Tag 180 | Tag 365 |
|---|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 2.088 (2.012–2.274) | 3.310 (2.609–3.626) | 5.331 (4.180–7.060) | 13.620 (10.881–16.669) | 25.262 (20.303–47.553) | 95.169 (84.505–122.927) |
| B Durchschnitt | 2.714 (2.355–3.855) | 15.828 (5.718–27.768) | 102.003 (9.211–165.433) | 243.393 (15.110–485.745) | 511.932 (139.107–781.011) | 1.104.477 (726.963–1.428.440) |
| C Aggressiv | 3.258 (-295–4.701) | 7.229 (-299–30.280) | 1.137 (-699–220.367) | 24.748 (-699–517.724) | 219.392 (-699–1.084.139) | 718.793 (-699–2.312.590) |
| D Ineffizient | 1.825 (1.634–2.909) | 3.798 (169–7.585) | 3.398 (-359–11.556) | 3.346 (-359–8.010) | 3.346 (-359–7.858) | 3.346 (-359–7.858) |
| E Optimiert | 5.227 (-59–7.698) | 33.563 (-602–68.190) | 151.420 (-602–237.710) | 514.214 (-602–847.808) | 968.653 (-602–1.630.361) | 2.453.093 (-602–3.142.745) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | 100 % · Tag 188.7 | 92 % · Tag 292.5 | – | 100 % · Tag 233.5 | – | – |
| B | 92 % · Tag 7.2 | 92 % · Tag 18.1 | 92 % · Tag 43.5 | 92 % · Tag 19 | 92 % · Tag 172 | – |
| C | 67 % · Tag 3.2 | 67 % · Tag 9.8 | 50 % · Tag 32.1 | 50 % · Tag 14.5 | 50 % · Tag 107.5 | – |
| D | 50 % · Tag 10 | 17 % · Tag 51.3 | – | – | – | – |
| E | 83 % · Tag 2.1 | 67 % · Tag 5.2 | 67 % · Tag 21.7 | 67 % · Tag 7.5 | 67 % · Tag 82.5 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.84 | 1.5 % | 35 % | 775.056 | 634.049 | 35.111 | 5.815 | 0 | 0 | 0 % |
| B | 2.04 | 3.1 % | 31 % | 9.475.314 | 8.037.584 | 192.848 | 194.678 | 27.4 | 1.42 | 8 % |
| C | 1.34 | 2.8 % | 41 % | 7.120.318 | 5.723.500 | 131.393 | 305.073 | 152.1 | 1.42 | 50 % |
| D | 0.11 | 7.4 % | 21 % | 118.659 | 107.645 | 2.647 | 3.065 | 333.3 | 0 | 50 % |
| E | 1.98 | 2.5 % | 51 % | 10.166.619 | 7.951.273 | 198.547 | 172.696 | 89.3 | 0.75 | 33 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.983–1.046. Anteil knapper Markt-Ticks: 7.1 %. Marktereignisse je Lauf: 4406.
- Handelsvolumen: 775.478 € pro Tag. Geldmenge am Ende (Median): 18.722.306 €, Wachstum in den letzten 30 Tagen: 10.2 %. Senken/Quellen (SFR): 0.881.
- Ungleichheit am Ende (alle Spieler): Gini 0.68, reichster Spieler ÷ Median 26.7.
- Umsatzstärkste Märkte: `muenchen/kokain` 172.780 €/Tag (P/P* 0.791, knapp 34 %); `hamburg/kokain` 64.934 €/Tag (P/P* 1.088, knapp 0 %); `frankfurt/kokain` 64.202 €/Tag (P/P* 0.951, knapp 4 %); `amsterdam/gras` 59.812 €/Tag (P/P* 1.186, knapp 0 %); `rotterdam/kokain` 53.920 €/Tag (P/P* 1.224, knapp 0 %).

**Auswertung:** Die drei Wachstumsphasen sind gut erkennbar. Die Märkte bleiben stabil (P/P* 0,98–1,05). Zwei Probleme fallen auf: Die Geldmenge wächst auch nach einem Jahr noch (+10 %/30 Tage), und C/E enden in 50 %/33 % der Läufe unter dem Startkapital, weil Kontrollen Totalverluste erzeugen. → Befunde B-1, B-3.

### 2.2 `base-short` – Basis über 90 Tage mit mehr Seeds (Streuung)

- **Hypothese:** Wie base, für robustere Aussagen zu den ersten 90 Tagen.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 24 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.284 (1.939–2.400) | 2.971 (2.144–3.541) | 5.403 (3.849–7.101) | 12.985 (10.072–17.283) |
| B Durchschnitt | 3.570 (1.835–4.219) | 10.758 (-350–26.620) | 17.033 (-390–151.853) | 47.362 (-390–435.635) |
| C Aggressiv | 2.291 (-656–4.665) | -348 (-682–39.977) | -465 (-1.818–148.811) | -465 (-1.818–485.679) |
| D Ineffizient | 1.984 (1.603–2.950) | 3.169 (-172–7.715) | 4.504 (-273–9.227) | 6.355 (-273–8.008) |
| E Optimiert | 5.041 (2.800–9.415) | 18.039 (-778–65.778) | 64.830 (-2.215–271.611) | 473.247 (-2.215–754.696) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 58 % · Tag 4.9 | 54 % · Tag 14.1 | 42 % · Tag 37.2 | 54 % · Tag 15 | 8 % · Tag 74.5 | – |
| C | 46 % · Tag 2.6 | 46 % · Tag 6.1 | 33 % · Tag 25.4 | 38 % · Tag 11 | 13 % · Tag 80 | – |
| D | 58 % · Tag 11.6 | – | – | – | – | – |
| E | 88 % · Tag 1.8 | 75 % · Tag 4.7 | 71 % · Tag 22.6 | 75 % · Tag 11 | 46 % · Tag 69 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.07 | 1.7 % | 42 % | 78.010 | 57.681 | 8.762 | 508 | 0 | 0 | 0 % |
| B | 1.33 | 3.7 % | 53 % | 1.133.696 | 936.596 | 19.696 | 18.119 | 36.1 | 0.58 | 50 % |
| C | 1.03 | 4.5 % | 72 % | 1.074.570 | 851.455 | 17.121 | 55.421 | 48.8 | 1 | 67 % |
| D | 0.38 | 5.3 % | 22 % | 64.227 | 58.454 | 2.295 | 795 | 68.2 | 0 | 42 % |
| E | 2.44 | 3.5 % | 48 % | 2.530.604 | 2.013.050 | 41.386 | 39.980 | 17.9 | 2.17 | 29 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.981–1.046. Anteil knapper Markt-Ticks: 7.2 %. Marktereignisse je Lauf: 1080.
- Handelsvolumen: 613.494 € pro Tag. Geldmenge am Ende (Median): 3.073.345 €, Wachstum in den letzten 30 Tagen: 91.7 %. Senken/Quellen (SFR): 0.903.
- Ungleichheit am Ende (alle Spieler): Gini 0.741, reichster Spieler ÷ Median 54.
- Umsatzstärkste Märkte: `muenchen/kokain` 151.699 €/Tag (P/P* 0.806, knapp 38 %); `hamburg/kokain` 81.794 €/Tag (P/P* 1.103, knapp 0 %); `frankfurt/kokain` 53.957 €/Tag (P/P* 0.944, knapp 3 %); `rotterdam/kokain` 46.512 €/Tag (P/P* 1.19, knapp 0 %); `amsterdam/gras` 36.888 €/Tag (P/P* 1.115, knapp 0 %).

**Auswertung:** Die Streuung der Händlerprofile ist extrem: P10 liegt bei B, C und E beim Totalverlust, der Median von E bei ≈ 470.000 €. Erfolg hängt stärker vom Zufall (Kontrolle ja/nein) ab als von Entscheidungen. → B-1.

### 2.3 `h-confiscation` – Hypothese: Kontrolle beschlagnahmt 50 % statt 100 % der Ladung (Strafe anteilig)

- **Hypothese:** Teilbeschlagnahme halbiert den Einzelverlust und senkt die Streuung (P10) der Profile B/C deutlich, ohne das Median-Wachstum zu verdoppeln.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 50 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.285 (2.155–2.388) | 2.956 (2.452–3.761) | 6.649 (5.444–7.942) | 13.434 (12.406–17.640) |
| B Durchschnitt | 2.774 (1.527–4.363) | 12.347 (8.864–16.227) | 69.763 (41.190–116.735) | 224.418 (184.353–279.051) |
| C Aggressiv | 3.235 (1.628–7.214) | 16.191 (8.788–25.620) | 100.040 (41.998–135.653) | 290.579 (205.047–410.750) |
| D Ineffizient | 1.845 (992–2.379) | 3.755 (1.380–8.190) | 2.944 (34–14.231) | 4.028 (15–13.893) |
| E Optimiert | 4.219 (3.458–8.672) | 42.942 (34.301–62.081) | 177.447 (153.283–253.013) | 623.587 (452.551–727.461) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 100 % · Tag 8.2 | 100 % · Tag 20.8 | 83 % · Tag 63.2 | 100 % · Tag 21 | – | – |
| C | 100 % · Tag 3.9 | 100 % · Tag 10.9 | 100 % · Tag 33.9 | 100 % · Tag 19.5 | – | – |
| D | 50 % · Tag 12.5 | 33 % · Tag 58.1 | – | – | – | – |
| E | 100 % · Tag 1.6 | 100 % · Tag 5.5 | 100 % · Tag 21.8 | 100 % · Tag 8 | 75 % · Tag 68 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.99 | 1.5 % | 40 % | 77.129 | 56.495 | 8.396 | 232 | 0 | 0 | 0 % |
| B | 2.46 | 4.1 % | 28 % | 1.699.602 | 1.428.300 | 28.330 | 15.982 | 0 | 0 | 0 % |
| C | 2.78 | 4.4 % | 28 % | 2.806.837 | 2.327.344 | 51.110 | 131.554 | 0 | 0 | 0 % |
| D | 0.95 | 6.6 % | 18 % | 241.441 | 219.037 | 5.335 | 5.280 | 39.6 | 0 | 50 % |
| E | 3.13 | 2.6 % | 34 % | 3.166.555 | 2.479.349 | 63.357 | 17.141 | 0 | 0 | 0 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.01, Spanne 0.976–1.043. Anteil knapper Markt-Ticks: 6.9 %. Marktereignisse je Lauf: 1075.
- Handelsvolumen: 887.241 € pro Tag. Geldmenge am Ende (Median): 4.331.023 €, Wachstum in den letzten 30 Tagen: 57 %. Senken/Quellen (SFR): 0.905.
- Ungleichheit am Ende (alle Spieler): Gini 0.563, reichster Spieler ÷ Median 4.
- Umsatzstärkste Märkte: `muenchen/kokain` 203.372 €/Tag (P/P* 0.76, knapp 24 %); `hamburg/kokain` 107.072 €/Tag (P/P* 1.134, knapp 0 %); `frankfurt/kokain` 81.746 €/Tag (P/P* 0.918, knapp 3 %); `rotterdam/kokain` 54.313 €/Tag (P/P* 1.223, knapp 0 %); `amsterdam/gras` 53.319 €/Tag (P/P* 1.163, knapp 0 %).

**Auswertung: Hypothese bestätigt.** Keine Sackgassen mehr für A, B, C und E (0 % unter Startkapital, 0 Sackgassen-Tage). P10 von E steigt von −2.215 € auf 452.551 €, der Gini sinkt von 0,74 auf 0,56. Das Median-Wachstum von B steigt deutlich (47.000 → 224.000 €), das von E nur moderat (473.000 → 624.000 €). Nur D bleibt in 50 % der Läufe unter dem Startkapital, durch eigene Fehler. → Empfehlung `travel.confiscation_share` = 0,5.

### 2.4 `safety-net` – Variante: Sicherheitsnetz (Startkredit) an

- **Hypothese:** Der Startkredit verhindert Sackgassen (stuckDays → 0), ohne das Wachstum spürbar zu erhöhen.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz an, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.233 (1.927–2.445) | 3.334 (2.935–3.774) | 5.677 (4.890–7.951) | 11.912 (8.693–14.941) |
| B Durchschnitt | 2.953 (-177–3.426) | 9.311 (-202–22.829) | 11.928 (-69–132.603) | 115.078 (30.211–305.167) |
| C Aggressiv | 3.537 (-484–5.398) | 20.288 (291–30.409) | 19.172 (540–137.260) | 203.304 (568–347.173) |
| D Ineffizient | 1.882 (-107–2.663) | 3.295 (-468–5.254) | -164 (-1.248–7.789) | -1.401 (-2.994–7.511) |
| E Optimiert | 5.534 (31–8.199) | 27.092 (703–56.659) | 117.159 (7.243–201.205) | 421.123 (202.590–690.522) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 100 % · Tag 8.9 | 83 % · Tag 27.9 | 33 % · Tag 43.4 | 83 % · Tag 28 | – | – |
| C | 100 % · Tag 2.6 | 100 % · Tag 8.4 | 75 % · Tag 48.2 | 100 % · Tag 13 | – | – |
| D | 33 % · Tag 17.7 | – | – | – | – | – |
| E | 100 % · Tag 1.9 | 100 % · Tag 7 | 100 % · Tag 26.4 | 100 % · Tag 13 | 42 % · Tag 79 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.02 | 1.6 % | 39 % | 74.105 | 55.757 | 8.640 | 452 | 0 | 0 | 0 % |
| B | 2.46 | 3.5 % | 34 % | 1.176.331 | 985.481 | 22.387 | 23.866 | 10.8 | 1 | 8 % |
| C | 3.11 | 3.3 % | 35 % | 1.934.968 | 1.594.360 | 33.291 | 72.769 | 5.2 | 3.75 | 17 % |
| D | 1.05 | 5.6 % | 16 % | 57.424 | 51.786 | 5.357 | 10.944 | 40.2 | 0 | 67 % |
| E | 3.3 | 2.7 % | 37 % | 2.839.632 | 2.299.504 | 53.983 | 43.290 | 1.9 | 2.08 | 0 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.983–1.042. Anteil knapper Markt-Ticks: 7.0 %. Marktereignisse je Lauf: 1088.
- Handelsvolumen: 742.693 € pro Tag. Geldmenge am Ende (Median): 3.054.291 €, Wachstum in den letzten 30 Tagen: 64.7 %. Senken/Quellen (SFR): 0.921.
- Ungleichheit am Ende (alle Spieler): Gini 0.661, reichster Spieler ÷ Median 42.2.
- Umsatzstärkste Märkte: `muenchen/kokain` 171.284 €/Tag (P/P* 0.782, knapp 30 %); `hamburg/kokain` 97.236 €/Tag (P/P* 1.124, knapp 0 %); `frankfurt/kokain` 66.085 €/Tag (P/P* 0.926, knapp 3 %); `rotterdam/kokain` 53.048 €/Tag (P/P* 1.217, knapp 0 %); `amsterdam/gras` 43.764 €/Tag (P/P* 1.136, knapp 0 %).

**Auswertung: Teilweise bestätigt.** Der Startkredit senkt die Sackgassen deutlich (B 8 %, C 17 %, E 0 %), beseitigt sie aber nicht und schafft eine zusätzliche Geldquelle. Er ist schwächer als die Teilbeschlagnahme.

### 2.5 `npc` – Variante: NPC-Händler F-NPC-01 (Agent 2) an, k = 1

- **Hypothese:** NPC-Händler halbieren die Spreizung der Top-Route (EX-NPC-01: Preisverhältnis 3,05 → 1,98) und bremsen damit das Wachstum aller Händlerprofile; die Startroute bleibt profitabel (INV-14).
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 1), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.054 (1.864–2.296) | 2.650 (1.382–3.072) | 3.178 (1.461–4.161) | 5.462 (3.086–8.742) |
| B Durchschnitt | 2.723 (1.777–3.913) | 8.486 (-126–15.048) | 40.688 (-126–61.088) | 63.011 (-169–222.428) |
| C Aggressiv | 2.587 (-260–3.798) | -380 (-735–15.363) | -526 (-823–57.619) | -634 (-934–28.992) |
| D Ineffizient | 2.047 (1.806–2.588) | 3.015 (1.126–4.769) | -52 (-373–9.007) | -52 (-373–7.910) |
| E Optimiert | 3.245 (-394–5.015) | 12.116 (-476–33.870) | 6.239 (-621–116.237) | 29.458 (-621–439.871) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 67 % · Tag 12 | 67 % · Tag 28.1 | 17 % · Tag 55.1 | 67 % · Tag 27.5 | – | – |
| C | 42 % · Tag 3.6 | 25 % · Tag 12.8 | 17 % · Tag 48.6 | 17 % · Tag 20.5 | – | – |
| D | 33 % · Tag 17.8 | – | – | – | – | – |
| E | 67 % · Tag 2.8 | 58 % · Tag 7.3 | 50 % · Tag 28 | 50 % · Tag 13 | 8 % · Tag 76 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.02 | 1.6 % | 26 % | 62.958 | 51.556 | 7.832 | 368 | 0 | 0 | 8 % |
| B | 1.75 | 3.7 % | 35 % | 958.210 | 828.369 | 14.744 | 16.466 | 27.5 | 0.92 | 42 % |
| C | 0.81 | 4.7 % | 39 % | 450.290 | 406.204 | 5.815 | 17.937 | 57.7 | 1.25 | 83 % |
| D | 0.37 | 6.8 % | 16 % | 49.697 | 45.879 | 2.343 | 807 | 69.1 | 0 | 67 % |
| E | 1.87 | 4.0 % | 42 % | 1.328.280 | 1.124.412 | 25.183 | 21.288 | 32 | 1.67 | 50 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.008, Spanne 0.973–1.039. Anteil knapper Markt-Ticks: 6.1 %. Marktereignisse je Lauf: 1077.
- Handelsvolumen: 407.002 € pro Tag. Geldmenge am Ende (Median): 1.290.476 €, Wachstum in den letzten 30 Tagen: 63.7 %. Senken/Quellen (SFR): 0.941.
- Ungleichheit am Ende (alle Spieler): Gini 0.79, reichster Spieler ÷ Median 75.7.
- Umsatzstärkste Märkte: `muenchen/kokain` 87.926 €/Tag (P/P* 0.742, knapp 3 %); `hamburg/kokain` 59.740 €/Tag (P/P* 1.133, knapp 0 %); `frankfurt/kokain` 33.280 €/Tag (P/P* 0.895, knapp 1 %); `rotterdam/kokain` 26.185 €/Tag (P/P* 1.252, knapp 0 %); `amsterdam/gras` 24.173 €/Tag (P/P* 1.173, knapp 0 %).

**Auswertung: Hypothese teilweise widerlegt.** F-NPC-01 bremst das Wachstum stark (E Tag 90: 29.000 € statt 473.000 €, Handelsvolumen −34 %). Dünnere Margen machen jede Kontrolle relativ teurer, deshalb **steigen** die Totalverluste (C 83 %, E 50 %). Die Startroute bleibt profitabel (A wächst, aber langsamer). Da ein kleiner Server mit k = 1 startet, wäre das die Einstiegserfahrung aller Spieler. → F-NPC-01 erst zusammen mit B-1 einführen (siehe `npc-conf`).

### 2.6 `npc-half` – Variante: NPC-Händler F-NPC-01 an, k = 0,5

- **Hypothese:** Die Wirkung von k ist monoton: k = 0,5 liegt zwischen Basis und k = 1.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 0.5), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.170 (1.937–2.265) | 2.550 (1.243–3.357) | 4.221 (715–6.105) | 8.080 (5.574–14.992) |
| B Durchschnitt | 2.729 (2.261–5.727) | 9.378 (-241–17.002) | 55.905 (-334–138.716) | 77.472 (-334–282.241) |
| C Aggressiv | 2.779 (1.904–3.452) | 5.606 (-335–15.140) | 13.857 (-357–87.431) | 7.504 (-2.130–288.410) |
| D Ineffizient | 2.035 (1.551–2.347) | 2.280 (-275–4.350) | -154 (-614–7.920) | -154 (-614–7.920) |
| E Optimiert | 4.070 (-506–5.952) | 22.522 (-506–43.954) | 58.670 (-537–122.050) | 320.097 (-537–524.474) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 67 % · Tag 9.5 | 58 % · Tag 15.4 | 25 % · Tag 64.5 | 58 % · Tag 15 | – | – |
| C | 75 % · Tag 3.8 | 67 % · Tag 15 | 58 % · Tag 43.8 | 67 % · Tag 29.5 | – | – |
| D | 33 % · Tag 18.5 | 8 % · Tag 79.3 | – | – | – | – |
| E | 75 % · Tag 2.2 | 75 % · Tag 6.7 | 67 % · Tag 30 | 67 % · Tag 11 | 17 % · Tag 76.5 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.05 | 1.2 % | 33 % | 68.464 | 53.070 | 7.673 | 405 | 5.4 | 0 | 8 % |
| B | 1.52 | 3.9 % | 37 % | 1.038.164 | 895.940 | 14.603 | 22.000 | 31.6 | 0.58 | 42 % |
| C | 1.9 | 4.1 % | 37 % | 1.383.470 | 1.175.344 | 23.884 | 62.864 | 28.8 | 3.08 | 50 % |
| D | 0.4 | 6.9 % | 19 % | 73.677 | 68.179 | 2.541 | 1.188 | 67.7 | 0 | 67 % |
| E | 2.42 | 3.1 % | 39 % | 2.061.514 | 1.677.930 | 36.996 | 29.740 | 20.4 | 2.17 | 33 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.009, Spanne 0.983–1.04. Anteil knapper Markt-Ticks: 6.2 %. Marktereignisse je Lauf: 1103.
- Handelsvolumen: 504.856 € pro Tag. Geldmenge am Ende (Median): 2.028.553 €, Wachstum in den letzten 30 Tagen: 50.9 %. Senken/Quellen (SFR): 0.925.
- Ungleichheit am Ende (alle Spieler): Gini 0.774, reichster Spieler ÷ Median 73.8.
- Umsatzstärkste Märkte: `muenchen/kokain` 114.997 €/Tag (P/P* 0.761, knapp 6 %); `hamburg/kokain` 71.159 €/Tag (P/P* 1.126, knapp 0 %); `frankfurt/kokain` 41.041 €/Tag (P/P* 0.911, knapp 2 %); `rotterdam/kokain` 33.715 €/Tag (P/P* 1.228, knapp 0 %); `amsterdam/gras` 32.285 €/Tag (P/P* 1.155, knapp 0 %).

**Auswertung:** Die Wirkung ist monoton in k. E am Tag 90: 473.000 € (k = 0) → 320.000 € (k = 0,5) → 29.000 € (k = 1).

### 2.7 `npc-conf` – Variante zu h-confiscation: zusätzlich NPC-Händler F-NPC-01, k = 1

- **Hypothese:** Mit Teilbeschlagnahme verlieren NPC-Händler ihren verheerenden Nebeneffekt (mehr Totalverluste durch dünnere Margen); sie bremsen dann nur noch das Wachstum.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 1), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 50 % der Ladung, Organisationskosten F-PRG-01 aus.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.121 (1.920–2.208) | 2.499 (1.953–2.971) | 4.286 (2.585–5.529) | 6.030 (4.994–9.564) |
| B Durchschnitt | 2.987 (2.096–4.174) | 10.781 (4.989–12.400) | 52.186 (32.504–73.781) | 147.767 (113.909–183.394) |
| C Aggressiv | 2.475 (2.247–4.643) | 13.851 (7.786–18.804) | 44.456 (31.169–104.742) | 230.928 (151.876–299.788) |
| D Ineffizient | 2.040 (1.671–2.675) | 2.746 (785–4.957) | 2.383 (9–9.292) | 4.025 (9–8.026) |
| E Optimiert | 4.035 (2.470–7.947) | 22.993 (13.254–29.261) | 109.093 (87.941–163.351) | 335.409 (306.915–405.702) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 100 % · Tag 11 | 100 % · Tag 29.5 | 17 % · Tag 78.5 | 100 % · Tag 29 | – | – |
| C | 100 % · Tag 4.5 | 100 % · Tag 11.9 | 100 % · Tag 49.6 | 100 % · Tag 25.5 | – | – |
| D | 50 % · Tag 21.6 | – | – | – | – | – |
| E | 100 % · Tag 2.6 | 100 % · Tag 8.5 | 100 % · Tag 27.6 | 100 % · Tag 14 | – | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.96 | 1.6 % | 25 % | 65.926 | 53.668 | 7.637 | 200 | 0 | 0 | 0 % |
| B | 2.54 | 3.4 % | 23 % | 1.268.596 | 1.091.504 | 20.079 | 9.404 | 0 | 0 | 0 % |
| C | 2.8 | 3.5 % | 22 % | 2.129.286 | 1.803.074 | 44.575 | 44.936 | 0 | 0.08 | 0 % |
| D | 0.87 | 4.9 % | 11 % | 102.573 | 94.056 | 4.980 | 1.476 | 44 | 0 | 50 % |
| E | 3.12 | 3.0 % | 27 % | 2.364.479 | 1.939.773 | 57.583 | 12.172 | 0 | 0 | 0 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.007, Spanne 0.979–1.037. Anteil knapper Markt-Ticks: 6.1 %. Marktereignisse je Lauf: 1072.
- Handelsvolumen: 685.418 € pro Tag. Geldmenge am Ende (Median): 2.423.958 €, Wachstum in den letzten 30 Tagen: 76.3 %. Senken/Quellen (SFR): 0.93.
- Ungleichheit am Ende (alle Spieler): Gini 0.57, reichster Spieler ÷ Median 3.9.
- Umsatzstärkste Märkte: `muenchen/kokain` 147.008 €/Tag (P/P* 0.716, knapp 3 %); `hamburg/kokain` 95.053 €/Tag (P/P* 1.153, knapp 0 %); `frankfurt/kokain` 55.914 €/Tag (P/P* 0.882, knapp 1 %); `amsterdam/gras` 42.739 €/Tag (P/P* 1.207, knapp 0 %); `rotterdam/kokain` 35.686 €/Tag (P/P* 1.265, knapp 0 %).

**Auswertung: Hypothese bestätigt.** Zusammen mit Teilbeschlagnahme bremsen die NPC-Händler nur noch: E am Tag 90 335.000 € statt 624.000 € (`h-confiscation`). Für A, B, C und E gibt es 0 % Verluste unter Startkapital und 0 Sackgassen-Tage. Gini 0,57, reichster Spieler ÷ Median 3,9. Kleinwagen bei B an Tag 11, bei E an Tag 2,6, also im Ziel. **Empfohlene Startkonfiguration** für einen kleinen Server.

### 2.8 `npc-ext` – Variante: Kundenbindung/Abwanderung + Polizeidruck (Vorschlag Agent 5), ohne NPC-Händler

- **Hypothese:** Kundenbindung bestraft dauerhaftes Leerkaufen (weniger knappe Märkte); Polizeidruck verteilt den Handel auf mehr Städte (geringere Konzentration auf die Top-Märkte).
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck an, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.248 (1.953–2.357) | 2.858 (1.534–3.418) | 5.419 (304–7.156) | 11.780 (1.067–18.551) |
| B Durchschnitt | 3.199 (-191–4.454) | 1.989 (-347–23.752) | 21.940 (-347–146.863) | 77.204 (-347–303.669) |
| C Aggressiv | 3.559 (1.636–5.928) | 20.059 (3.260–35.268) | 19.769 (-213–118.682) | 278.103 (-610–409.868) |
| D Ineffizient | 1.900 (1.350–2.611) | 5.808 (1.480–8.389) | 8.000 (7.695–14.565) | 7.790 (4.718–8.001) |
| E Optimiert | 3.823 (59–5.910) | 29.083 (509–53.067) | 150.826 (230–258.361) | 594.352 (1.529–901.496) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 50 % · Tag 5.3 | 50 % · Tag 20.5 | 42 % · Tag 51.3 | 50 % · Tag 19.5 | – | – |
| C | 92 % · Tag 2.4 | 83 % · Tag 7.5 | 75 % · Tag 38.3 | 83 % · Tag 18 | 8 % · Tag 82 | – |
| D | 92 % · Tag 13.1 | 17 % · Tag 47.7 | – | – | – | – |
| E | 92 % · Tag 1.9 | 83 % · Tag 6.1 | 83 % · Tag 24.1 | 83 % · Tag 11.5 | 58 % · Tag 53 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.84 | 2.2 % | 41 % | 69.036 | 51.491 | 7.651 | 630 | 11.5 | 0 | 17 % |
| B | 1.29 | 3.5 % | 60 % | 1.066.736 | 892.308 | 17.511 | 14.185 | 39.7 | 0.5 | 50 % |
| C | 2.35 | 3.9 % | 35 % | 2.177.600 | 1.783.186 | 35.463 | 90.277 | 15.4 | 3 | 25 % |
| D | 0.59 | 5.2 % | 21 % | 147.305 | 133.667 | 3.374 | 1.628 | 56.6 | 0 | 8 % |
| E | 2.82 | 3.0 % | 45 % | 3.066.651 | 2.431.117 | 49.682 | 36.527 | 11.1 | 1.33 | 17 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.037, Spanne 0.997–1.07. Anteil knapper Markt-Ticks: 7.8 %. Marktereignisse je Lauf: 1075.
- Handelsvolumen: 608.278 € pro Tag. Geldmenge am Ende (Median): 2.886.307 €, Wachstum in den letzten 30 Tagen: 64.2 %. Senken/Quellen (SFR): 0.909.
- Ungleichheit am Ende (alle Spieler): Gini 0.748, reichster Spieler ÷ Median 55.
- Umsatzstärkste Märkte: `muenchen/kokain` 125.969 €/Tag (P/P* 0.8, knapp 36 %); `hamburg/kokain` 74.843 €/Tag (P/P* 1.137, knapp 0 %); `frankfurt/kokain` 54.779 €/Tag (P/P* 0.951, knapp 4 %); `rotterdam/kokain` 46.085 €/Tag (P/P* 1.228, knapp 0 %); `amsterdam/gras` 39.993 €/Tag (P/P* 1.165, knapp 0 %).

**Auswertung: Hypothese nicht bestätigt.** Kundenbindung und Polizeidruck erhöhen das Preisniveau leicht (P/P* 1,04) und die Knappheit minimal (7,8 % statt 7,2 %). Einen messbaren Verteilungseffekt gibt es nicht. Die Unterschiede in den Profilen liegen im Rauschen der 12 Läufe. **Nicht zur Übernahme empfohlen**, bis eine stärkere Parametrierung getestet ist.

### 2.9 `ext` – Variante: wirtschaftliche Eigendynamik F-ECO-10…14 an

- **Hypothese:** Zyklen, Krisen, Angebotsreaktion und Wochenrhythmus erhöhen die Preisbewegung moderat (P/P* bleibt in 0,85–1,15), ohne Vermögen der Profile stark zu verschieben.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft an, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.270 (1.956–2.451) | 3.391 (2.574–3.971) | 6.592 (5.130–8.407) | 20.258 (17.017–21.973) |
| B Durchschnitt | 3.346 (897–5.384) | 13.013 (-196–25.968) | 60.365 (-333–139.397) | 376.877 (-333–478.903) |
| C Aggressiv | 4.125 (-34–5.633) | 12.303 (-595–46.217) | 54.007 (-595–206.356) | 38.849 (-1.880–770.538) |
| D Ineffizient | 1.852 (1.417–2.752) | 2.170 (-570–7.463) | -57 (-570–7.998) | -57 (-570–7.841) |
| E Optimiert | 4.841 (74–7.861) | 24.912 (-585–53.387) | 169.382 (-585–346.589) | 868.857 (-585–1.159.618) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 75 % · Tag 5.7 | 67 % · Tag 21 | 67 % · Tag 43.1 | 67 % · Tag 20.5 | – | – |
| C | 83 % · Tag 2.2 | 75 % · Tag 8.3 | 75 % · Tag 28.9 | 75 % · Tag 17 | 33 % · Tag 68.5 | – |
| D | 42 % · Tag 11.9 | 8 % · Tag 24.5 | – | – | – | – |
| E | 75 % · Tag 1.8 | 75 % · Tag 6.4 | 75 % · Tag 21.5 | 75 % · Tag 12 | 75 % · Tag 57 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.03 | 1.8 % | 53 % | 85.425 | 58.841 | 8.730 | 635 | 0 | 0 | 0 % |
| B | 1.68 | 4.6 % | 53 % | 1.625.635 | 1.300.214 | 24.371 | 36.275 | 25.6 | 1.08 | 33 % |
| C | 2.18 | 3.7 % | 50 % | 2.525.630 | 1.998.240 | 32.104 | 128.914 | 20.5 | 3.67 | 42 % |
| D | 0.29 | 7.7 % | 19 % | 71.480 | 62.108 | 1.804 | 1.833 | 72.4 | 0 | 58 % |
| E | 2.51 | 3.5 % | 56 % | 3.435.641 | 2.601.192 | 47.920 | 49.415 | 16.6 | 1 | 25 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.003, Spanne 0.907–1.076. Anteil knapper Markt-Ticks: 7.4 %. Marktereignisse je Lauf: 1081.
- Handelsvolumen: 811.463 € pro Tag. Geldmenge am Ende (Median): 5.963.705 €, Wachstum in den letzten 30 Tagen: 97.2 %. Senken/Quellen (SFR): 0.863.
- Ungleichheit am Ende (alle Spieler): Gini 0.74, reichster Spieler ÷ Median 54.8.
- Umsatzstärkste Märkte: `muenchen/kokain` 205.096 €/Tag (P/P* 0.828, knapp 45 %); `hamburg/kokain` 98.503 €/Tag (P/P* 1.034, knapp 0 %); `frankfurt/kokain` 85.519 €/Tag (P/P* 0.967, knapp 4 %); `rotterdam/kokain` 81.002 €/Tag (P/P* 1.11, knapp 0 %); `amsterdam/gras` 48.870 €/Tag (P/P* 1.053, knapp 0 %).

**Auswertung: Hypothese bestätigt.** Die Eigendynamik macht die Märkte lebendiger (P/P*-Spanne 0,91–1,08 statt 0,98–1,05), bleibt aber im Korridor 0,85–1,15. Profil A profitiert (20.000 € statt 13.000 €). Ungleichheit und Sackgassen ändern sich kaum. → zur Übernahme empfohlen, sobald B-1 umgesetzt ist (Werte in `sim/proposals.toml`).

### 2.10 `h-elasticity` – Hypothese: economy.elasticity 0,5 → 0,4

- **Hypothese:** Geringere Elastizität verkleinert die Preisspreizung (P* ∝ (m_d/m_s)^ε) und bremst das frühe Wachstum, ohne vorsichtige Spieler (A) weiter zu benachteiligen.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Geänderter Parameter:** `economy.elasticity` = 0.4
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.055 (1.889–2.262) | 2.508 (1.388–3.213) | 4.599 (2.672–5.749) | 9.871 (6.452–11.512) |
| B Durchschnitt | 2.757 (2.269–3.797) | 10.216 (-269–17.052) | 28.955 (-1.852–118.903) | 114.737 (-1.852–312.002) |
| C Aggressiv | 3.167 (2.137–4.210) | 5.663 (-740–23.523) | 15.431 (-959–114.456) | -686 (-1.754–420.511) |
| D Ineffizient | 1.778 (-287–2.902) | 3.206 (-287–6.228) | 7.234 (-287–8.758) | 6.931 (-313–8.006) |
| E Optimiert | 5.940 (3.474–8.246) | 17.410 (6.272–45.083) | 74.706 (21.585–160.818) | 366.325 (139.629–568.058) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 75 % · Tag 7.2 | 58 % · Tag 16 | 50 % · Tag 64.7 | 58 % · Tag 17 | – | – |
| C | 67 % · Tag 2.7 | 58 % · Tag 12.7 | 50 % · Tag 30 | 50 % · Tag 17.5 | 8 % · Tag 89 | – |
| D | 58 % · Tag 8.7 | 8 % · Tag 69.7 | – | – | – | – |
| E | 92 % · Tag 1.7 | 92 % · Tag 8.3 | 92 % · Tag 32.8 | 92 % · Tag 14 | 25 % · Tag 80 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.87 | 1.5 % | 30 % | 65.976 | 51.125 | 7.851 | 370 | 3.7 | 0 | 8 % |
| B | 1.56 | 3.0 % | 45 % | 1.137.803 | 967.302 | 18.898 | 16.799 | 30.5 | 0.67 | 42 % |
| C | 1.62 | 3.7 % | 42 % | 1.333.451 | 1.130.549 | 19.227 | 56.017 | 36.5 | 2.67 | 58 % |
| D | 0.44 | 4.0 % | 30 % | 69.380 | 62.251 | 2.533 | 826 | 63.8 | 0 | 42 % |
| E | 3.1 | 3.6 % | 36 % | 3.075.767 | 2.559.179 | 50.032 | 53.490 | 5.5 | 3.17 | 8 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.01, Spanne 0.984–1.038. Anteil knapper Markt-Ticks: 7.3 %. Marktereignisse je Lauf: 1088.
- Handelsvolumen: 557.532 € pro Tag. Geldmenge am Ende (Median): 2.152.085 €, Wachstum in den letzten 30 Tagen: 75.4 %. Senken/Quellen (SFR): 0.924.
- Ungleichheit am Ende (alle Spieler): Gini 0.779, reichster Spieler ÷ Median 69.5.
- Umsatzstärkste Märkte: `muenchen/kokain` 129.652 €/Tag (P/P* 0.854, knapp 44 %); `hamburg/kokain` 70.667 €/Tag (P/P* 1.071, knapp 0 %); `rotterdam/kokain` 48.278 €/Tag (P/P* 1.148, knapp 0 %); `frankfurt/kokain` 48.150 €/Tag (P/P* 0.955, knapp 4 %); `amsterdam/gras` 33.286 €/Tag (P/P* 1.079, knapp 0 %).

**Auswertung:** Bei geringerer Elastizität sinken Spreizung und Wachstum (E 366.000 € statt 473.000 €), der Anteil der E-Totalverluste sinkt auf 8 %. Die Wirkung ist aber kleiner und weniger gezielt als bei B-1. Nicht empfohlen.

### 2.11 `h-control` – Hypothese: travel.control_base 0,02 → 0,015

- **Hypothese:** Weniger Kontrollen helfen vor allem risikoarmen Spielern (A) und reduzieren Totalverluste (C).
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Geänderter Parameter:** `travel.control_base` = 0.015
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.268 (1.926–2.476) | 3.126 (1.862–3.787) | 6.960 (3.667–8.766) | 14.332 (11.117–17.432) |
| B Durchschnitt | 3.230 (1.676–4.322) | 16.275 (299–22.990) | 97.647 (-300–157.472) | 211.258 (-300–338.693) |
| C Aggressiv | 4.252 (3.198–8.161) | 32.333 (5.575–41.623) | 60.853 (19.049–120.656) | 331.568 (45.243–486.644) |
| D Ineffizient | 1.940 (1.306–2.272) | 2.872 (70–7.818) | 7.622 (-353–15.716) | 7.375 (-353–17.850) |
| E Optimiert | 5.468 (173–8.938) | 39.122 (130–86.243) | 173.476 (4.608–256.405) | 621.949 (41.960–787.235) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 83 % · Tag 5.8 | 75 % · Tag 13.8 | 67 % · Tag 42.8 | 75 % · Tag 14 | 8 % · Tag 81 | – |
| C | 92 % · Tag 2.2 | 92 % · Tag 7.9 | 92 % · Tag 37.1 | 92 % · Tag 12 | 8 % · Tag 69 | – |
| D | 67 % · Tag 10.6 | 25 % · Tag 40.9 | – | – | – | – |
| E | 83 % · Tag 1.8 | 83 % · Tag 4.8 | 83 % · Tag 21.2 | 83 % · Tag 7 | 75 % · Tag 64 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.96 | 1.1 % | 42 % | 79.052 | 57.697 | 9.251 | 355 | 0 | 0 | 0 % |
| B | 1.8 | 2.8 % | 49 % | 1.577.518 | 1.325.309 | 25.207 | 25.543 | 19.2 | 0.42 | 25 % |
| C | 2.62 | 2.5 % | 32 % | 2.667.459 | 2.202.210 | 42.434 | 81.746 | 6.2 | 2.58 | 8 % |
| D | 0.63 | 4.1 % | 30 % | 183.849 | 165.569 | 3.536 | 2.786 | 55.7 | 0 | 33 % |
| E | 2.56 | 2.0 % | 43 % | 2.953.108 | 2.314.595 | 53.589 | 29.185 | 11.3 | 0.75 | 17 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.978–1.051. Anteil knapper Markt-Ticks: 7.0 %. Marktereignisse je Lauf: 1080.
- Handelsvolumen: 764.301 € pro Tag. Geldmenge am Ende (Median): 3.676.004 €, Wachstum in den letzten 30 Tagen: 60.8 %. Senken/Quellen (SFR): 0.906.
- Ungleichheit am Ende (alle Spieler): Gini 0.687, reichster Spieler ÷ Median 45.9.
- Umsatzstärkste Märkte: `muenchen/kokain` 181.454 €/Tag (P/P* 0.775, knapp 28 %); `hamburg/kokain` 99.879 €/Tag (P/P* 1.125, knapp 0 %); `frankfurt/kokain` 70.982 €/Tag (P/P* 0.928, knapp 3 %); `rotterdam/kokain` 52.716 €/Tag (P/P* 1.216, knapp 0 %); `amsterdam/gras` 44.563 €/Tag (P/P* 1.137, knapp 0 %).

**Auswertung:** Weniger Kontrollen senken die Totalverluste (B 25 %, C 8 %, E 17 %) und erhöhen das Wachstum. Das Problem bleibt bestehen, weil die Folge einer Kontrolle weiter total ist. B-1 ist wirksamer.

### 2.12 `h-wealth-sink` – Hypothese: Organisationskosten F-PRG-01 (0,5 %/Tag über 500 000 € NW)

- **Hypothese:** Die Organisationskosten lassen frühe Phasen unberührt (< 500 000 €) und flachen das Spätspiel ab: Geldmenge und Vorsprung des reichsten Spielers wachsen langsamer als in base.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 365 Tage, 8 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung, Organisationskosten F-PRG-01 an.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 | Tag 180 | Tag 365 |
|---|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 2.230 (2.170–2.562) | 2.808 (1.020–3.850) | 5.012 (3.777–7.402) | 13.074 (10.785–16.451) | 39.175 (22.502–47.057) | 121.173 (89.597–172.019) |
| B Durchschnitt | 3.901 (-113–5.817) | 7.898 (-195–24.745) | 60.459 (-195–159.615) | 266.331 (-195–431.292) | 592.857 (-195–783.284) | 965.053 (-195–1.124.408) |
| C Aggressiv | 3.862 (1.309–4.701) | 11.811 (-497–41.676) | -303 (-497–22.067) | -324 (-562–182.531) | -324 (-562–635.477) | -324 (-562–1.186.260) |
| D Ineffizient | 2.354 (1.174–3.170) | 5.089 (494–9.781) | 3.947 (-294–18.037) | 3.427 (-294–7.917) | 3.427 (-294–7.917) | 3.427 (-294–7.917) |
| E Optimiert | 6.099 (4.680–9.011) | 27.429 (-1.730–71.094) | 70.742 (-1.730–236.535) | 523.096 (-1.730–734.298) | 1.116.672 (-1.730–1.422.936) | 1.587.614 (-1.730–1.731.747) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | 100 % · Tag 164.5 | 100 % · Tag 265.5 | – | 100 % · Tag 203 | – | – |
| B | 63 % · Tag 4.3 | 63 % · Tag 11.9 | 63 % · Tag 41.4 | 63 % · Tag 12 | 63 % · Tag 121 | – |
| C | 50 % · Tag 2.2 | 38 % · Tag 6.2 | 25 % · Tag 39.4 | 38 % · Tag 17 | 25 % · Tag 125.5 | – |
| D | 50 % · Tag 7 | 25 % · Tag 29.1 | – | – | – | – |
| E | 88 % · Tag 2.1 | 75 % · Tag 5.5 | 63 % · Tag 21.9 | 75 % · Tag 7.5 | 63 % · Tag 70 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.84 | 1.5 % | 36 % | 886.324 | 718.161 | 35.864 | 5.691 | 0 | 0 | 0 % |
| B | 1.37 | 3.3 % | 46 % | 6.872.431 | 5.668.820 | 140.972 | 409.028 | 123.5 | 0.38 | 38 % |
| C | 0.75 | 3.6 % | 44 % | 3.964.057 | 3.198.803 | 66.961 | 364.783 | 224.5 | 2 | 75 % |
| D | 0.09 | 6.4 % | 25 % | 117.644 | 104.750 | 2.275 | 2.017 | 337.5 | 0 | 50 % |
| E | 1.86 | 2.5 % | 39 % | 9.617.904 | 7.456.515 | 185.505 | 911.767 | 99.5 | 1.5 | 38 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.976–1.053. Anteil knapper Markt-Ticks: 7.1 %. Marktereignisse je Lauf: 4377.
- Handelsvolumen: 731.572 € pro Tag. Geldmenge am Ende (Median): 13.030.191 €, Wachstum in den letzten 30 Tagen: 4.5 %. Senken/Quellen (SFR): 0.912.
- Ungleichheit am Ende (alle Spieler): Gini 0.675, reichster Spieler ÷ Median 17.4.
- Umsatzstärkste Märkte: `muenchen/kokain` 165.301 €/Tag (P/P* 0.799, knapp 36 %); `hamburg/kokain` 59.481 €/Tag (P/P* 1.083, knapp 0 %); `frankfurt/kokain` 58.358 €/Tag (P/P* 0.955, knapp 4 %); `amsterdam/gras` 57.456 €/Tag (P/P* 1.179, knapp 0 %); `rotterdam/kokain` 52.267 €/Tag (P/P* 1.217, knapp 0 %).

**Auswertung: Hypothese bestätigt.** Die Organisationskosten (0,5 %/Tag über 500.000 €) lassen A unberührt. Nach einem Jahr ist die Geldmenge um 30 % kleiner (13,0 statt 18,7 Mio. €), ihr Wachstum in den letzten 30 Tagen halbiert (4,5 % statt 10,2 %). Der reichste Spieler hat nur noch das 17,4-Fache des Medians statt das 26,7-Fache. E endet bei 1,6 statt 2,5 Mio. €. → Empfehlung B-3. (Die Sackgassen sind hier weiter vorhanden, weil die Beschlagnahme bei 100 % blieb.)

### 2.13 `pop-10` – Variante: 10 Hintergrundspieler

- **Hypothese:** Mit weniger Spielern steigt der Gewinn je Spieler (weniger Konkurrenz um Gewinnpools).
- **Setup:** 10 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.079 (1.859–2.314) | 3.216 (2.151–4.240) | 6.807 (5.387–8.047) | 18.171 (15.768–19.935) |
| B Durchschnitt | 4.346 (2.357–5.758) | 12.193 (2.224–41.465) | 95.392 (19.958–140.808) | 444.744 (414–605.800) |
| C Aggressiv | 4.304 (3.596–5.904) | 26.797 (7.525–42.092) | 62.563 (-4.721–375.332) | 580.485 (-4.721–807.890) |
| D Ineffizient | 2.120 (1.522–2.940) | 5.137 (-141–8.726) | 7.792 (-142–20.504) | 7.143 (-142–7.952) |
| E Optimiert | 6.149 (3.507–9.676) | 75.127 (508–120.745) | 280.790 (54.082–441.048) | 897.519 (435.542–1.219.085) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 92 % · Tag 4.3 | 92 % · Tag 16.5 | 75 % · Tag 39.8 | 92 % · Tag 17 | 42 % · Tag 77 | – |
| C | 92 % · Tag 2.3 | 83 % · Tag 5.7 | 75 % · Tag 23.4 | 83 % · Tag 10.5 | 50 % · Tag 60.5 | – |
| D | 67 % · Tag 8.5 | 25 % · Tag 22.5 | – | – | – | – |
| E | 92 % · Tag 1.3 | 92 % · Tag 3.7 | 92 % · Tag 20 | 92 % · Tag 5 | 83 % · Tag 43.5 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 2.07 | 1.5 % | 49 % | 81.612 | 56.762 | 8.684 | 528 | 0 | 0 | 0 % |
| B | 2.12 | 3.8 % | 52 % | 2.165.675 | 1.705.901 | 32.384 | 41.486 | 10.5 | 1.5 | 17 % |
| C | 2.34 | 3.4 % | 43 % | 2.884.033 | 2.225.329 | 37.737 | 126.199 | 16.7 | 3.42 | 25 % |
| D | 0.34 | 6.2 % | 20 % | 111.934 | 89.844 | 2.096 | 2.356 | 70.2 | 0 | 33 % |
| E | 2.93 | 3.7 % | 49 % | 4.056.586 | 3.093.199 | 59.327 | 73.500 | 5.4 | 0.92 | 8 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.012, Spanne 0.983–1.045. Anteil knapper Markt-Ticks: 7.4 %. Marktereignisse je Lauf: 1088.
- Handelsvolumen: 438.827 € pro Tag. Geldmenge am Ende (Median): 3.016.035 €, Wachstum in den letzten 30 Tagen: 71.4 %. Senken/Quellen (SFR): 0.861.
- Ungleichheit am Ende (alle Spieler): Gini 0.653, reichster Spieler ÷ Median 45.8.
- Umsatzstärkste Märkte: `muenchen/kokain` 121.516 €/Tag (P/P* 0.849, knapp 53 %); `hamburg/kokain` 51.441 €/Tag (P/P* 1.074, knapp 0 %); `rotterdam/kokain` 38.784 €/Tag (P/P* 1.16, knapp 0 %); `frankfurt/kokain` 35.335 €/Tag (P/P* 0.966, knapp 4 %); `amsterdam/gras` 27.832 €/Tag (P/P* 1.088, knapp 0 %).

**Auswertung:** Mit 10 Mitspielern verdienen die Händler deutlich mehr (E Tag 90: 898.000 €, B: 445.000 €), weil sich kaum jemand eine Route teilt (R-1). Das bestätigt den Bedarf an NPC-Händlern auf kleinen Servern.

### 2.14 `pop-100` – Variante: 100 Hintergrundspieler

- **Hypothese:** Mit mehr Spielern sinken Margen; optimierte Spieler verlieren relativ am meisten.
- **Setup:** 100 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 8 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.098 (1.934–2.299) | 2.716 (2.378–3.400) | 3.787 (3.187–5.183) | 6.920 (3.694–9.867) |
| B Durchschnitt | 2.283 (1.218–3.089) | 6.786 (-27–10.785) | 24.324 (-27–61.061) | 86.580 (-27–133.366) |
| C Aggressiv | 3.185 (-494–4.886) | 11.818 (-707–17.793) | 8.633 (-707–37.965) | 19.164 (-707–131.143) |
| D Ineffizient | 1.914 (1.385–2.998) | 2.647 (180–6.444) | 3.548 (-281–8.223) | 7.266 (-281–8.006) |
| E Optimiert | 4.646 (1.910–5.594) | 19.087 (-1.457–35.053) | -408 (-1.485–105.600) | -408 (-1.485–273.955) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 63 % · Tag 12.4 | 63 % · Tag 27.5 | – | 63 % · Tag 28 | – | – |
| C | 63 % · Tag 3.8 | 63 % · Tag 12.5 | 25 % · Tag 57.5 | 50 % · Tag 21 | – | – |
| D | 63 % · Tag 20.3 | – | – | – | – | – |
| E | 88 % · Tag 2.3 | 38 % · Tag 8.5 | 38 % · Tag 36.1 | 38 % · Tag 11 | – | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.87 | 1.3 % | 29 % | 62.838 | 50.166 | 8.022 | 287 | 0 | 0 | 0 % |
| B | 1.79 | 3.8 % | 34 % | 683.917 | 587.585 | 12.460 | 10.337 | 29.2 | 1 | 38 % |
| C | 1.71 | 3.5 % | 43 % | 893.608 | 758.588 | 14.674 | 31.060 | 36 | 2.88 | 50 % |
| D | 0.48 | 5.8 % | 16 % | 66.589 | 59.811 | 2.955 | 815 | 64 | 0 | 38 % |
| E | 1.51 | 3.9 % | 43 % | 854.554 | 711.052 | 22.600 | 13.307 | 35.6 | 1 | 63 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.976–1.044. Anteil knapper Markt-Ticks: 6.8 %. Marktereignisse je Lauf: 1059.
- Handelsvolumen: 949.024 € pro Tag. Geldmenge am Ende (Median): 2.932.342 €, Wachstum in den letzten 30 Tagen: 54.7 %. Senken/Quellen (SFR): 0.946.
- Ungleichheit am Ende (alle Spieler): Gini 0.803, reichster Spieler ÷ Median 73.
- Umsatzstärkste Märkte: `muenchen/kokain` 200.461 €/Tag (P/P* 0.746, knapp 16 %); `hamburg/kokain` 121.619 €/Tag (P/P* 1.156, knapp 0 %); `frankfurt/kokain` 85.635 €/Tag (P/P* 0.902, knapp 2 %); `rotterdam/kokain` 65.295 €/Tag (P/P* 1.267, knapp 0 %); `amsterdam/gras` 51.775 €/Tag (P/P* 1.16, knapp 0 %).

**Auswertung:** Mit 100 Mitspielern werden die Margen dünn, Totalverluste nehmen zu (E 62 %, B 38 %). Größere Server verschärfen B-1.

### 2.15 `s8-handover` – S8: Zustrom 10 → 150 Spieler, NPC-Händler mit F-NPC-04-Rückbau (k startet bei 1)

- **Hypothese:** Ab einer bestimmten Zahl regelmäßig aktiver Spieler erfüllen Routen-Konkurrenz, Marktaktivität und Spitzen-Online die Schwellen 14 Tage am Stück; danach sinkt k schrittweise (Prognose für den Betreiber, keine Schwelle).
- **Setup:** 10 Hintergrundspieler + je 1 beobachteter Bot A–E, 180 Tage, 4 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 1), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung.
- **Parameter:** `docs/game-design/parameters.toml (main 1c396cd)` (SHA-256 `1072bd270762…`), Vorschläge `sim/proposals.toml` (`a631ba892620…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 | Tag 180 |
|---|---:|---:|---:|---:|---:|
| A Vorsichtig | 1.951 (1.936–2.080) | 3.119 (2.315–3.231) | 2.243 (1.802–4.280) | 3.610 (2.879–5.675) | 3.171 (582–4.625) |
| B Durchschnitt | 2.054 (1.802–3.479) | 8.283 (1.793–12.548) | -166 (-304–12.809) | -166 (-304–61.377) | -166 (-304–98.487) |
| C Aggressiv | 3.244 (3.062–5.539) | 4.121 (-459–12.279) | 24.214 (369–49.177) | -101 (-707–69.992) | -101 (-707–12.496) |
| D Ineffizient | 2.002 (1.701–3.160) | 1.833 (734–4.624) | 11 (-254–5.604) | 11 (-254–5.604) | 11 (-254–5.604) |
| E Optimiert | 5.459 (4.350–6.567) | 8.032 (1.876–25.775) | 80.737 (22.099–108.586) | 29.039 (-1.396–156.026) | 86.410 (-1.396–307.394) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € |
|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – |
| B | 50 % · Tag 10.1 | 25 % · Tag 47.7 | – | 25 % · Tag 48 | – | – |
| C | 100 % · Tag 3.1 | 50 % · Tag 27.5 | 50 % · Tag 47.8 | 50 % · Tag 30.5 | – | – |
| D | 25 % · Tag 16.6 | – | – | – | – | – |
| E | 75 % · Tag 2.1 | 75 % · Tag 13.7 | 75 % · Tag 35.8 | 75 % · Tag 16 | – | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen+Bestechung € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.71 | 2.0 % | 17 % | 102.420 | 88.429 | 12.787 | 738 | 9.3 | 0 | 50 % |
| B | 0.71 | 3.3 % | 23 % | 557.254 | 504.567 | 11.364 | 7.673 | 116.1 | 0.5 | 75 % |
| C | 1.4 | 3.7 % | 29 % | 1.143.668 | 1.028.772 | 30.081 | 43.949 | 86.9 | 3.75 | 75 % |
| D | 0.14 | 6.7 % | 9 % | 25.753 | 23.360 | 1.842 | 546 | 161.9 | 0 | 75 % |
| E | 1.82 | 3.3 % | 30 % | 2.145.351 | 1.867.570 | 55.601 | 28.440 | 52 | 2.75 | 50 % |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.01, Spanne 0.978–1.048. Anteil knapper Markt-Ticks: 6.1 %. Marktereignisse je Lauf: 2171.
- Handelsvolumen: 978.614 € pro Tag. Geldmenge am Ende (Median): 3.158.840 €, Wachstum in den letzten 30 Tagen: 28.2 %. Senken/Quellen (SFR): 0.971.
- Ungleichheit am Ende (alle Spieler): Gini 0.765, reichster Spieler ÷ Median 4323.2.

**Rückbau der NPC-Händler F-NPC-04 [gemessen]** (Median je 30-Tage-Abschnitt; Ziel-Verfügbarkeit PvP nicht simuliert → als erfüllt angenommen)

| bis Tag | Spieler | Routen-Konkurrenz | Marktaktivität | Spitzen-Online | Anteil erfüllter Tage | k |
|---:|---:|---:|---:|---:|---:|---:|
| 30 | 27 | 0.7 | 0.43 | 13 | 0 % | 1 |
| 60 | 50.5 | 1 | 0.51 | 27 | 8 % | 1 |
| 90 | 73.5 | 1 | 0.57 | 40 | 33 % | 1 |
| 120 | 97 | 1 | 0.6 | 52.5 | 58 % | 1 |
| 150 | 120.5 | 1 | 0.65 | 65 | 85 % | 1 |
| 180 | 143.5 | 1 | 0.66 | 78 | 87 % | 0.9 |

Erster Rückgang von k je Seed: kein Rückgang; Tag 145 bei 128 Spielern; Tag 131 bei 117 Spielern; Tag 153 bei 134 Spielern. k am Ende: 1, 0.6, 0.9, 0.8.

- Umsatzstärkste Märkte: `muenchen/kokain` 172.550 €/Tag (P/P* 0.709, knapp 3 %); `hamburg/kokain` 118.653 €/Tag (P/P* 1.177, knapp 0 %); `frankfurt/kokain` 84.659 €/Tag (P/P* 0.872, knapp 1 %); `amsterdam/gras` 62.478 €/Tag (P/P* 1.249, knapp 0 %); `rotterdam/kokain` 58.245 €/Tag (P/P* 1.326, knapp 0 %).

**Auswertung:** Prognose für den Betreiber: Routen-Konkurrenz und Spitzen-Online sind früh erfüllt (≈ 30–50 Spieler). Die **Marktaktivität** (≥ 60 % der Märkte täglich gehandelt) wird erst bei ≈ 100–120 Spielern erreicht. k sinkt erstmals bei 117–134 Spielern (3 von 4 Läufen), im vierten Lauf nicht innerhalb von 180 Tagen. [Annahme] Die Ziel-Verfügbarkeit (PvP) ist als erfüllt angenommen. Echte Spieler ballen sich abends, also ist das ein grober Richtwert, keine Schwelle. Die Profilwerte dieses Laufs sind wegen des Zustroms und k = 1 bei 100 % Beschlagnahme nicht mit den anderen vergleichbar.

## 3. Nächste Experimente

| Hypothese | Änderung (genau eine) | Basis |
|---|---|---|
| Ein Kokain-Engpass verteilt den Handel auf mehrere Waren (B-2) | `goods.kokain.consumption` 0,004 → 0,003 | ✅ erledigt, §6 (Anteil 65 % → 56 %) |
| Die Kurzroute Rotterdam → Amsterdam verliert ihre Dominanz | `city.amsterdam.police` 0,3 → 0,45 | ✅ erledigt, §6 (keine Wirkung) |
| Kombination B-1 + B-3 + Eigendynamik bleibt im Korridor | `wealthSink` an | `npc-conf` + `ext` |
| Späte Einsteiger (S6) holen im Einkommen pro Stunde auf | Zustrom an Tag 30/180/365 | empfohlene Konfiguration |

## 4. ADR-023: Totalbeschlagnahme, Waschstufen, Kredithai (T-120)

> Läufe vom 2026-11-17. Parameter: `parameters.toml` aus Agent 2s T-120-Branch (`claude/friendly-albattani-acgx44-t120`, Commit `72102ab`): Schlüssel `[laundering.tiers.*]`, `[loan_shark]`, kein `travel.fine_rate`. Regeln: F-TRV-06 neu, F-ML-07…10. Nicht simuliert: W2 (Betriebe), Waffen (gelten als verkauft).
> **Leitkennzahl:** Anteil der Spieler je Profil, deren Nettovermögen nach 90 Tagen unter dem Startkapital (2.000 €) liegt, gemessen über **alle** Spieler des Profils (beobachtete und Hintergrund-Bots, n = 36–312). Ziel laut ADR-023: Durchschnittsspieler B ≤ 10 %.

### 4.1 Übersicht [gemessen]

| Szenario | Änderung (je eine ggü. Vorgänger) | A | **B** | C | D | E | B mit Kredit | Geldmenge Tag 90 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `base-short` | alte Regel (nur Ware weg, keine Strafe – T-120-Parameter) | 1 % | **15 %** | 29 % | 50 % | 11 % | 0 % | 3.57 Mio. € |
| `adr023-nowash` | ADR-023, ohne Wäsche, ohne Kredit | 86 % | **74 %** | 56 % | 54 % | 40 % | 0 % | 1.38 Mio. € |
| `adr023` | + Waschstufen (Startwerte Agent 2) | 8 % | **21 %** | 34 % | 75 % | 18 % | 0 % | 1.29 Mio. € |
| `adr023-loan100k` | + Kredit 100.000 €, Schwelle 2.000 € (ADR-Wert) | 46 % | **52 %** | 76 % | 100 % | 65 % | 91 % | 1.59 Mio. € |
| `adr023-loanwhite` | wie loan100k, Auszahlung aufs Konto [Design] | 8 % | **37 %** | 72 % | 100 % | 39 % | 93 % | 1.47 Mio. € |
| `adr023-loan10k` | adr023 + Kredit 10.000 € | 42 % | **26 %** | 15 % | 73 % | 14 % | 94 % | 1.37 Mio. € |
| `adr023-loan1k` | adr023 + Kredit 1.000 € | 32 % | **18 %** | 15 % | 81 % | 6 % | 95 % | 1.17 Mio. € |
| `adr023-loan1k-200` | wie loan1k, Schwelle 200 € | 15 % | **8 %** | 15 % | 90 % | 6 % | 45 % | 1.27 Mio. € |
| `adr023-xp10` | adr023 + Finanzen-XP ×10 | 14 % | **22 %** | 33 % | 77 % | 31 % | 0 % | 1.66 Mio. € |
| `adr023-w0-085` | adr023 + W0-Kurs Ø 0,85 | 1 % | **18 %** | 32 % | 56 % | 28 % | 0 % | 1.59 Mio. € |
| `adr023-w0narrow` | adr023 + W0-Spanne 0,55–0,85 | 8 % | **25 %** | 40 % | 81 % | 22 % | 0 % | 1.35 Mio. € |
| `adr023-rec` | **Empfehlung:** loan1k-200 + XP ×10 | 16 % | **9 %** | 10 % | 75 % | 4 % | 40 % | 1.63 Mio. € |
| `adr023-rec-w0` | **Empfehlung + W0 Ø 0,85** | 2 % | **6 %** | 7 % | 65 % | 8 % | 32 % | 1.95 Mio. € |
| `adr023-rec-npc` | Empfehlung + NPC-Händler k = 1 (12 Seeds, ohne W0; Nachfolger in §5) | 80 % | **20 %** | 31 % | 100 % | 6 % | 61 % | 0.71 Mio. € |
| `adr023-rec-365` | Empfehlung, 365 Tage (Stand Tag 365) | 9 % | **10 %** | 12 % | 75 % | 4 % | 49 % | 7.17 Mio. € |

### 4.2 Auswertung

1. **Ohne Wäsche ist ADR-023 nicht spielbar.** 74 % der Durchschnittsspieler enden unter dem Startkapital, mit der alten Regel waren es 15 %. Grund: Eine Kontrolle nimmt jetzt auch das ganze Bargeld.
2. **Die Wäsche ist der Ausweg.** Allein mit den Startwerten von Agent 2 sinkt der Anteil auf 21 %. Das reicht noch nicht für das Ziel ≤ 10 %.
3. **Der Kredithai mit 100.000 € ist eine Schuldenfalle.**
   - 91 % der Durchschnittsspieler nehmen ihn, weil die Schwelle von 2.000 € dem Startkapital entspricht.
   - Er wird als Schwarzgeld ausgezahlt und bei der nächsten Kontrolle mit beschlagnahmt. Die Schuld bleibt.
   - 52 % (B), 76 % (C) und 100 % (D) enden unter dem Startkapital, oft mit negativem Nettovermögen.
   - Auszahlung aufs Konto mildert das (B 37 %), beseitigt es aber nicht. Höhere Rückzahlung (`repay_factor` 1,2) oder „nur nach Beschlagnahme“ verschlechtern es ebenfalls (Lauf vom 2026-11-15).
4. **Ein kleiner Kredit mit niedriger Schwelle ist der beste Notanker.** 1.000 € ab einem Restvermögen unter 200 € ergibt B 8 %. Nur Spieler in echter Not nehmen ihn (A 9 %, B 45 %).
5. **Finanzen-XP ×10 ändert die Sackgassen nicht, macht die Progression aber erst erlebbar.** Mit dem heutigen Wert (1 XP je 1.000 € gewaschen) erreicht in 90 Tagen **niemand** W1. Mit ×10 erreichen es Durchschnittsspieler an Tag ≈ 30.
6. **Die W0-Spanne wirkt nur auf die Streuung.** Ein höherer Mittelwert (Ø 0,85) hilft vorsichtigen Spielern (A 8 % → 0 %).
7. **Empfohlene Konfiguration** (`adr023-rec-w0`): **B 6 %, A 2 %, C 7 %, E 8 %**. Das Ziel ist erreicht.
8. **Mit NPC-Händlern (k = 1) reicht das nicht.** A liegt bei 80 % und B bei 20 %. Die dünneren Margen und die Totalbeschlagnahme zusammen treffen vor allem vorsichtige Spieler. → B-11, gelöst in §5 mit `npc.trader_threshold_base` = 0,45.
9. **Langzeit (365 Tage):**
   - Durchschnittsspieler erreichen W1 an Tag ≈ 31, W3 an Tag ≈ 186 und W4 an Tag ≈ 310. Optimierte Spieler erreichen W4 an Tag ≈ 217.
   - Die „Papers“ treffen nie: Der Mindestbetrag von 1 Mio. € je W4-Vorgang wird praktisch nicht erreicht, weil die Spieler über die günstigere W3 waschen.
   - Die Waschgebühren sind die größte Geldsenke (11,6 Mio. € in 365 Tagen).

### 4.3 Details der empfohlenen Konfiguration

#### `adr023-rec-w0` – wie adr023-rec, W0-Kurs 0,70–1,00 (Ø 0,85)

- **Hypothese:** Ein günstigerer Einstiegskurs senkt Verluste vorsichtiger Spieler zusätzlich.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 12 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung, Organisationskosten F-PRG-01 aus, **ADR-023** (Totalbeschlagnahme Ware + Bargeld): Wäsche an, Kredithai an.
- **Geänderter Parameter:** `loan_shark.amount` = 100000, `loan_shark.max_assets` = 20000, `professions.finanzen_xp_per_eur` = 0.01, `laundering.tiers.gambling.rate_min` = 0.7
- **Parameter:** `parameters.toml aus T-120 (Agent 2, 72102ab)` (SHA-256 `4592e8a30313…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.029 (1.844–2.120) | 2.587 (1.812–2.990) | 4.289 (2.482–5.999) | 10.251 (7.177–12.446) |
| B Durchschnitt | 3.411 (1.525–4.906) | 10.351 (1.526–23.459) | 73.943 (19.659–100.702) | 121.889 (46.507–221.200) |
| C Aggressiv | 3.724 (3.034–6.050) | 9.895 (1.598–29.632) | 41.179 (27.070–235.706) | 194.634 (27.796–354.669) |
| D Ineffizient | 1.782 (1.624–3.285) | 1.206 (-23–4.645) | -119 (-735–7.918) | -119 (-735–7.918) |
| E Optimiert | 5.879 (2.527–8.459) | 29.174 (14.939–68.712) | 131.080 (38.681–236.867) | 378.148 (90.248–498.666) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € | Finanzen L2 (W1) | Finanzen L10 (W3) | Finanzen L15 (W4) |
|---|---|---|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – | – | – | – |
| B | 100 % · Tag 8.3 | 100 % · Tag 20.3 | 33 % · Tag 65.5 | 100 % · Tag 20 | – | – | 100 % · Tag 29.9 | – | – |
| C | 100 % · Tag 2.7 | 100 % · Tag 13.9 | 100 % · Tag 36 | 100 % · Tag 21 | – | – | 100 % · Tag 54.9 | – | – |
| D | 25 % · Tag 15.2 | – | – | – | – | – | – | – | – |
| E | 100 % · Tag 1.6 | 100 % · Tag 5.6 | 100 % · Tag 23.2 | 100 % · Tag 10.5 | 17 % · Tag 81.5 | – | 92 % · Tag 23.5 | – | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation, Beschlagnahme, Wäsche € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.99 | 1.5 % | 42 % | 78.833 | 57.953 | 8.920 | 4.062 | 0 | 0 | 0 % |
| B | 2.58 | 3.3 % | 35 % | 1.706.189 | 1.448.440 | 22.939 | 114.783 | 0 | 0 | 0 % |
| C | 3.08 | 3.4 % | 35 % | 2.377.957 | 2.004.648 | 38.448 | 112.175 | 0 | 1.25 | 0 % |
| D | 0.37 | 6.3 % | 16 % | 30.703 | 27.192 | 2.149 | 2.685 | 69.4 | 0 | 75 % |
| E | 3.03 | 3.2 % | 39 % | 2.907.316 | 2.345.631 | 50.937 | 170.578 | 0 | 0 | 0 % |

**Wäsche, Beschlagnahme, Kredithai [gemessen]** (Mittel je beobachtetem Bot; Weißgeld-Anteil = Median Konto ÷ Bruttovermögen am Ende)

| Profil | gewaschen € | Waschgebühren € | beschlagnahmtes Bargeld € | beschlagnahmte Ware (P_base) € | Kredite | Anteil mit Kredit | offene Kreditschuld Ende € | Weißgeld-Anteil | Finanzen-Level (Median) | Papers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 26.651 | 4.062 | 0 | 2.266 | 0 | 0 % | 0 | 93 % | 1 | 0 |
| B | 417.556 | 81.599 | 22.420 | 154.907 | 0.67 | 25 % | 0 | 37 % | 6 | 0 |
| C | 256.683 | 48.175 | 39.432 | 205.543 | 4.17 | 83 % | 0 | 26 % | 4.5 | 0 |
| D | 5.093 | 735 | 585 | 1.988 | 1.33 | 100 % | 270 | 44 % | 0 | 0 |
| E | 625.441 | 122.359 | 33.373 | 218.005 | 1 | 67 % | 0 | 71 % | 7.5 | 0 |

**Alle Spieler je Profil [gemessen]** (beobachtete + Hintergrund-Bots, Stand letzter Tag; Leitkennzahl für den Sackgassen-Nachweis)

| Profil | n | unter Startkapital | Ø Sackgassen-Tage | mit Beschlagnahme | mit Kredit | Ø Kredite | NW Median € |
|---|---:|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 156 | **2 %** | 0.6 | 94 % | 1 % | 0.02 | 9.464 |
| B Durchschnitt | 108 | **6 %** | 4.1 | 100 % | 32 % | 0.49 | 110.915 |
| C Aggressiv | 72 | **7 %** | 4.8 | 100 % | 90 % | 4 | 168.482 |
| D Ineffizient | 48 | **65 %** | 64.6 | 94 % | 100 % | 1.31 | -84 |
| E Optimiert | 36 | **8 %** | 5.4 | 100 % | 67 % | 1.06 | 348.684 |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.011, Spanne 0.985–1.04. Anteil knapper Markt-Ticks: 7.0 %. Marktereignisse je Lauf: 1099.
- Handelsvolumen: 733.359 € pro Tag. Geldmenge am Ende (Median): 1.952.528 €, Wachstum in den letzten 30 Tagen: 49.1 %. Senken/Quellen (SFR): 0.95.
- Ungleichheit am Ende (alle Spieler): Gini 0.663, reichster Spieler ÷ Median 36.3.
- Umsatzstärkste Märkte: `muenchen/kokain` 175.441 €/Tag (P/P* 0.779, knapp 30 %); `hamburg/kokain` 105.359 €/Tag (P/P* 1.134, knapp 0 %); `frankfurt/kokain` 65.521 €/Tag (P/P* 0.928, knapp 3 %); `rotterdam/kokain` 53.141 €/Tag (P/P* 1.218, knapp 0 %); `amsterdam/gras` 41.068 €/Tag (P/P* 1.13, knapp 0 %).

#### `adr023-rec-365` – wie adr023-rec über 365 Tage

- **Hypothese:** Langfristig erreichen aktive Spieler W3 (L10), und die Wäsche-Progression bleibt erlebbar; Papers (W4) bleiben selten.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 365 Tage, 8 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 aus, Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung, Organisationskosten F-PRG-01 aus, **ADR-023** (Totalbeschlagnahme Ware + Bargeld): Wäsche an, Kredithai an.
- **Geänderter Parameter:** `loan_shark.amount` = 100000, `loan_shark.max_assets` = 20000, `professions.finanzen_xp_per_eur` = 0.01
- **Parameter:** `parameters.toml aus T-120 (Agent 2, 72102ab)` (SHA-256 `4592e8a30313…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 | Tag 180 | Tag 365 |
|---|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 1.830 (1.446–1.977) | 1.960 (1.720–2.765) | 3.042 (1.651–3.664) | 5.531 (1.822–7.885) | 10.536 (7.144–14.218) | 24.389 (17.675–40.536) |
| B Durchschnitt | 3.275 (1.492–6.634) | 14.384 (211–28.732) | 35.352 (7.680–139.336) | 102.521 (28.837–235.004) | 173.132 (18.040–360.851) | 363.725 (89.221–617.859) |
| C Aggressiv | 5.058 (2.825–7.143) | 20.117 (7.150–32.266) | 42.152 (25.874–78.818) | 176.831 (29.905–266.738) | 230.870 (88.386–432.518) | 571.720 (427.604–921.988) |
| D Ineffizient | 1.777 (1.340–2.358) | 2.677 (-239–3.984) | 1.532 (-250–7.965) | 3.912 (-289–8.044) | 3.912 (-289–7.929) | 3.912 (-289–7.929) |
| E Optimiert | 6.728 (4.065–7.398) | 25.574 (15.927–29.911) | 93.158 (70.058–194.432) | 365.367 (235.992–423.090) | 641.997 (402.652–730.139) | 1.120.641 (984.699–1.216.797) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € | Finanzen L2 (W1) | Finanzen L10 (W3) | Finanzen L15 (W4) |
|---|---|---|---|---|---|---|---|---|---|
| A | 25 % · Tag 331.3 | – | – | – | – | – | 100 % · Tag 164.2 | – | – |
| B | 88 % · Tag 6.7 | 88 % · Tag 11.6 | 75 % · Tag 117.5 | 88 % · Tag 11 | 38 % · Tag 293 | – | 88 % · Tag 30.7 | 88 % · Tag 185.7 | 75 % · Tag 310.2 |
| C | 100 % · Tag 2 | 100 % · Tag 10 | 100 % · Tag 53.9 | 100 % · Tag 16 | 88 % · Tag 282 | – | 100 % · Tag 47 | 100 % · Tag 211.9 | 38 % · Tag 356.7 |
| D | 50 % · Tag 20.1 | – | – | – | – | – | – | – | – |
| E | 100 % · Tag 1.9 | 100 % · Tag 7.5 | 100 % · Tag 28.1 | 100 % · Tag 11 | 100 % · Tag 122.5 | – | 100 % · Tag 24 | 100 % · Tag 106.5 | 88 % · Tag 217.1 |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation, Beschlagnahme, Wäsche € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.97 | 1.7 % | 41 % | 336.690 | 246.927 | 37.239 | 29.727 | 0 | 0 | 0 % |
| B | 2.05 | 2.8 % | 31 % | 8.119.729 | 6.858.038 | 151.705 | 739.506 | 40.9 | 0.13 | 13 % |
| C | 2.77 | 3.1 % | 27 % | 12.196.985 | 10.412.444 | 227.415 | 829.178 | 0 | 3.38 | 0 % |
| D | 0.15 | 3.9 % | 19 % | 71.525 | 61.559 | 3.528 | 6.048 | 325.8 | 0 | 50 % |
| E | 2.77 | 2.4 % | 33 % | 12.856.072 | 10.293.607 | 273.674 | 1.182.187 | 0 | 0.13 | 0 % |

**Wäsche, Beschlagnahme, Kredithai [gemessen]** (Mittel je beobachtetem Bot; Weißgeld-Anteil = Median Konto ÷ Bruttovermögen am Ende)

| Profil | gewaschen € | Waschgebühren € | beschlagnahmtes Bargeld € | beschlagnahmte Ware (P_base) € | Kredite | Anteil mit Kredit | offene Kreditschuld Ende € | Weißgeld-Anteil | Finanzen-Level (Median) | Papers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 110.886 | 29.602 | 0 | 9.681 | 0.13 | 13 % | 0 | 95 % | 3 | 0 |
| B | 2.304.584 | 615.637 | 85.035 | 503.115 | 0.88 | 63 % | 37 | 72 % | 16 | 0 |
| C | 2.054.992 | 531.979 | 192.369 | 762.845 | 7.75 | 100 % | 0 | 79 % | 14 | 0 |
| D | 12.662 | 3.748 | 654 | 1.611 | 1.63 | 100 % | 179 | 25 % | 0.5 | 0 |
| E | 3.808.986 | 1.045.992 | 96.750 | 581.206 | 1.38 | 88 % | 0 | 90 % | 19.5 | 0 |

**Alle Spieler je Profil [gemessen]** (beobachtete + Hintergrund-Bots, Stand letzter Tag; Leitkennzahl für den Sackgassen-Nachweis)

| Profil | n | unter Startkapital | Ø Sackgassen-Tage | mit Beschlagnahme | mit Kredit | Ø Kredite | NW Median € |
|---|---:|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 104 | **9 %** | 26.8 | 100 % | 12 % | 0.13 | 21.764 |
| B Durchschnitt | 72 | **10 %** | 30.7 | 100 % | 49 % | 1.01 | 283.783 |
| C Aggressiv | 48 | **13 %** | 38.2 | 100 % | 96 % | 5.48 | 567.349 |
| D Ineffizient | 32 | **75 %** | 328.4 | 100 % | 100 % | 1.5 | -248 |
| E Optimiert | 24 | **4 %** | 11.2 | 100 % | 88 % | 1.88 | 1.066.267 |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.012, Spanne 0.975–1.051. Anteil knapper Markt-Ticks: 7.0 %. Marktereignisse je Lauf: 4422.
- Handelsvolumen: 885.511 € pro Tag. Geldmenge am Ende (Median): 7.173.537 €, Wachstum in den letzten 30 Tagen: 11.2 %. Senken/Quellen (SFR): 0.959.
- Ungleichheit am Ende (alle Spieler): Gini 0.661, reichster Spieler ÷ Median 33.7.
- Umsatzstärkste Märkte: `muenchen/kokain` 200.830 €/Tag (P/P* 0.762, knapp 26 %); `hamburg/kokain` 101.630 €/Tag (P/P* 1.132, knapp 0 %); `frankfurt/kokain` 82.714 €/Tag (P/P* 0.93, knapp 4 %); `amsterdam/gras` 60.130 €/Tag (P/P* 1.187, knapp 0 %); `rotterdam/kokain` 56.525 €/Tag (P/P* 1.232, knapp 0 %).

## 5. B-11: NPC-Händler unter ADR-023

> Läufe vom 2026-11-19. Gleiche Parameter wie §4 (T-120, `72102ab`) plus empfohlene ADR-023-Konfiguration (`adr023-rec-w0`: Kredit 1.000 €/200 €, Finanzen-XP ×10, W0 Ø 0,85). Leitkennzahl wie §4: Anteil **aller** Spieler eines Profils unter dem Startkapital. Ziel: **A und B ≤ 10 %**, und die NPC-Händler dämpfen die Top-Route weiterhin deutlich (Preisverhältnis Kokain München ÷ Rotterdam im NPC-Gleichgewicht, ohne NPC 3,05).

### 5.1 Statische Analyse: NPC-Gleichgewicht je Variante [gemessen]

`npx tsx src/b11-static.ts` (F-NPC-01 + F-ECO-04 über 3.000 Ticks, je Ware nur Städte mit Markt). Routenmargen nach Spread, für Waren mit Heat ≤ 1 (das Sortiment von Profil A).

| Variante | Top-Route P_Mü/P_Rot | Routen mit Marge ≥ 20 % | ≥ 40 % | beste Marge | Ø Top-5-Marge |
|---|---:|---:|---:|---:|---:|
| ohne NPC (k = 0) | 3,05 | 12,2 % | 7,7 % | 115 % | 87 % |
| k = 1, θ₀ = 0,15 (heute) | 1,98 | 11,0 % | 2,7 % | 74 % | 57 % |
| k = 0,5 | 2,25 | 11,3 % | 4,2 % | 87 % | 66 % |
| η = 0,25 | 2,25 | 11,3 % | 4,2 % | 87 % | 66 % |
| θ₀ = 0,30 | 2,14 | 11,0 % | 5,1 % | 83 % | 66 % |
| **θ₀ = 0,45** | **2,26** | 11,0 % | **6,8 %** | 91 % | 74 % |
| θ₀ = 0,30, k = 0,5 | 2,38 | 11,3 % | 6,0 % | 93 % | 72 % |

**Ursache [gemessen]:** Mit θ₀ = 0,15 gleichen die NPC-Händler gerade die mittleren Margen (40–80 %) aus, von denen vorsichtige und durchschnittliche Spieler leben. Routen mit ≥ 40 % Marge fallen von 7,7 % auf 2,7 %. Die mittlere Marge je Handel sinkt bei A von 42 % auf 24 %, bei B von 35 % auf 26 % (`adr023-rec-w0` vs. `b11-npc`). Zusammen mit der Totalbeschlagnahme (ADR-023) reicht der Gewinn dann nicht mehr, um Waschgebühren und Reisekosten zu tragen. k und η gehen in F-NPC-01 nur als Produkt ein, deshalb sind ihre Gleichgewichte identisch.

### 5.2 Übersicht [gemessen]

Je eine Änderung gegenüber der Zeile, auf die „wie …“ verweist. n = Spieler je Profil (A/B).

| Szenario | Änderung | Tage × Seeds | n (A/B) | A | **B** | C | D | E | Geldmenge Ende |
|---|---|---|---|---:|---:|---:|---:|---:|---:|
| `adr023-rec-w0` | Empfehlung ADR-023, **ohne NPC** | 90 × 12 | 156/108 | 2 % | **6 %** | 7 % | 65 % | 8 % | 1,95 Mio. € |
| `b11-npc` | + NPC-Händler k = 1 (θ₀ = 0,15) | 90 × 24 | 312/216 | 38 % | **20 %** | 24 % | 90 % | 4 % | 0,87 Mio. € |
| `b11-k05` | wie b11-npc, k = 0,5 | 90 × 48 | 624/432 | 17 % | **12 %** | 18 % | 81 % | 5 % | 1,20 Mio. € |
| `b11-eta025` | wie b11-npc, η 0,5 → 0,25 | 90 × 24 | 312/216 | 21 % | **12 %** | 19 % | 87 % | 1 % | 1,33 Mio. € |
| `b11-theta` | wie b11-npc, θ₀ 0,15 → 0,30 | 90 × 48 | 624/432 | 8 % | **11 %** | 15 % | 83 % | 4 % | 1,28 Mio. € |
| **`b11-theta45`** | **wie b11-theta, θ₀ 0,30 → 0,45** | 90 × 48 | 624/432 | **4 %** | **7 %** | 12 % | 79 % | 1 % | 1,51 Mio. € |
| `b11-theta-k05` | wie b11-theta, k = 0,5 | 90 × 48 | 624/432 | 6 % | **7 %** | 10 % | 82 % | 1 % | 1,56 Mio. € |
| `adr023-rec-w0-365` | Empfehlung ADR-023, ohne NPC, 365 Tage | 365 × 24 | 312/216 | 1 % | **3 %** | 6 % | 67 % | 1 % | 9,74 Mio. € |
| `b11-npc-365` | wie b11-npc, 365 Tage | 365 × 8 | 104/72 | 34 % | **14 %** | 40 % | 94 % | 4 % | 4,28 Mio. € |
| `b11-theta-365` | wie b11-theta, 365 Tage | 365 × 8 | 104/72 | 7 % | **19 %** | 25 % | 78 % | 0 % | 6,82 Mio. € |
| **`b11-theta45-365`** | **wie b11-theta45, 365 Tage** | 365 × 24 | 312/216 | **4 %** | **8 %** | 12 % | 81 % | 8 % | 7,95 Mio. € |
| `b11-theta-k05-365` | wie b11-theta-k05, 365 Tage | 365 × 8 | 104/72 | 7 % | **8 %** | 13 % | 78 % | 0 % | 7,59 Mio. € |

Invariantenverletzungen in allen Läufen: **0**.

### 5.3 Auswertung

1. **Der Befund ist kleiner als zuerst gemeldet, aber echt.** Mit der vollständigen Empfehlung (inkl. W0 Ø 0,85) und 24 Seeds liegen mit NPC-Händlern 38 % der vorsichtigen und 20 % der Durchschnittsspieler unter dem Startkapital (ohne NPC 2 % bzw. 6 %). Die früheren 80 % (A) aus `adr023-rec-npc` stammten aus 12 Seeds ohne W0-Änderung.
2. **Streuung zwischen Seeds [gemessen]:** `b11-k05` und `b11-eta025` sind im Modell gleich (5.1), laufen aber auf anderen Seeds. Sie unterscheiden sich bei A um 4 Prozentpunkte (17 % / 21 %), bei B gar nicht. Läufe mit 8 Seeds über 365 Tage (n(B) = 72) schwanken stärker: `b11-theta45-365` ergab mit 8 Seeds B 13 %, mit 24 Seeds 8 %. Für Empfehlungen zählen deshalb nur die Läufe mit 24–48 Seeds.
3. **Weniger NPC-Intensität (k oder η halbieren) hilft A nur halb** (38 % → 17–21 %). Bei fast gleicher Dämpfung der Top-Route (2,25 gegenüber 2,26) wirkt θ₀ = 0,45 deutlich stärker (A 4 %).
4. **Eine höhere Mindestmarge θ₀ wirkt gezielt.** Die NPC-Händler gleichen weiter die großen Spreizungen aus und lassen die mittleren Margen den Spielern. θ₀ = 0,30 schützt A (8 %), reicht für B aber nicht (11 % nach 90 Tagen). **θ₀ = 0,45 erreicht das Ziel nach 90 und nach 365 Tagen** (A 4 %/4 %, B 7 %/8 %) und hält die Top-Route bei 2,26 (ohne NPC 3,05).
5. **θ₀ = 0,30 + k = 0,5 wirkt gleich gut**, ändert aber zwei Werte und widerspricht R-4: Die NPC-Präsenz soll erst zurückgehen, wenn genug Spieler regelmäßig online sind. Ein halbes k zum Serverstart nimmt das vorweg.
6. **Wachstum:** Mit θ₀ = 0,45 erreichen Durchschnittsspieler 50.000 € Nettovermögen an Tag ≈ 38 (ohne NPC Tag ≈ 20), W1 an Tag ≈ 37 (ohne NPC ≈ 30). Die NPCs bremsen das Wachstum also weiterhin spürbar, wie in H-NPC-1 vorgesehen. Die Geldmenge nach 365 Tagen liegt 18 % unter dem Lauf ohne NPC.
7. **Profil D** bleibt bei 79–83 % (gewollt, schlechte Entscheidungen haben Folgen).

**Empfehlung (B-11):** `npc.trader_threshold_base` 0,15 → **0,45**. Eine Wertänderung an einem bestehenden Schlüssel, kein Schema-Update (ADR-024). Der Golden Vector EX-NPC-01 (θ, Gleichgewichtspreise) muss in `verify.py` neu erzeugt werden.

### 5.4 Details der Empfehlung

#### b11-theta45 – B-11: wie b11-theta, trader_threshold_base 0,30 → 0,45

- **Hypothese:** Eine noch höhere Mindestmarge lässt auch die mittleren Routen von B unberührt; B sinkt auf ≤ 10 %, die Top-Route bleibt deutlich gedämpft.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 90 Tage, 48 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 1), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung, Organisationskosten F-PRG-01 aus, **ADR-023** (Totalbeschlagnahme Ware + Bargeld): Wäsche an, Kredithai an.
- **Geänderter Parameter:** `loan_shark.amount` = 100000, `loan_shark.max_assets` = 20000, `professions.finanzen_xp_per_eur` = 0.01, `laundering.tiers.gambling.rate_min` = 0.7, `npc.trader_threshold_base` = 0.45
- **Parameter:** `parameters.toml aus T-120 (Agent 2, 72102ab)` (SHA-256 `4592e8a30313…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 |
|---|---:|---:|---:|---:|
| A Vorsichtig | 2.004 (1.551–2.187) | 2.413 (1.411–3.049) | 3.683 (1.257–5.563) | 7.087 (4.201–10.925) |
| B Durchschnitt | 2.741 (1.767–3.543) | 9.995 (996–16.111) | 29.733 (10.197–80.495) | 104.195 (29.261–183.010) |
| C Aggressiv | 3.530 (472–5.718) | 11.504 (-68–26.925) | 31.237 (-68–140.431) | 86.732 (-68–317.767) |
| D Ineffizient | 1.964 (1.423–2.652) | 1.262 (-184–5.339) | -68 (-464–8.071) | -138 (-464–7.866) |
| E Optimiert | 3.482 (168–5.217) | 18.008 (7.982–43.551) | 90.538 (32.273–180.176) | 309.776 (90.297–472.615) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € | Finanzen L2 (W1) | Finanzen L10 (W3) | Finanzen L15 (W4) |
|---|---|---|---|---|---|---|---|---|---|
| A | – | – | – | – | – | – | – | – | – |
| B | 94 % · Tag 10.9 | 94 % · Tag 30.3 | 13 % · Tag 77 | 94 % · Tag 31 | – | – | 94 % · Tag 35.5 | – | – |
| C | 88 % · Tag 3.7 | 85 % · Tag 15.2 | 71 % · Tag 47.8 | 85 % · Tag 27 | – | – | 81 % · Tag 57.3 | – | – |
| D | 27 % · Tag 10.5 | 2 % · Tag 36.8 | – | – | – | – | 4 % · Tag 54.7 | – | – |
| E | 98 % · Tag 3.3 | 98 % · Tag 9.4 | 96 % · Tag 31.1 | 98 % · Tag 15 | 10 % · Tag 78 | – | 96 % · Tag 24.5 | 2 % · Tag 86.7 | – |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation, Beschlagnahme, Wäsche € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.98 | 1.6 % | 35 % | 72.582 | 55.724 | 8.609 | 3.421 | 0 | 0 | 4 % |
| B | 2.55 | 3.3 % | 31 % | 1.356.126 | 1.154.268 | 18.854 | 86.905 | 4.5 | 0.02 | 6 % |
| C | 2.77 | 3.0 % | 31 % | 1.789.512 | 1.529.532 | 31.098 | 75.953 | 10.6 | 1.52 | 15 % |
| D | 0.47 | 4.6 % | 15 % | 58.324 | 52.876 | 2.765 | 3.491 | 64.4 | 0 | 73 % |
| E | 3.31 | 3.1 % | 34 % | 2.894.563 | 2.369.875 | 49.631 | 178.317 | 1.3 | 0.06 | 2 % |

**Wäsche, Beschlagnahme, Kredithai [gemessen]** (Mittel je beobachtetem Bot; Weißgeld-Anteil = Median Konto ÷ Bruttovermögen am Ende)

| Profil | gewaschen € | Waschgebühren € | beschlagnahmtes Bargeld € | beschlagnahmte Ware (P_base) € | Kredite | Anteil mit Kredit | offene Kreditschuld Ende € | Weißgeld-Anteil | Finanzen-Level (Median) | Papers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 22.950 | 3.379 | 0 | 2.392 | 0.04 | 4 % | 0 | 86 % | 1 | 0 |
| B | 317.071 | 61.693 | 16.295 | 116.879 | 0.54 | 35 % | 11 | 42 % | 5 | 0 |
| C | 184.891 | 34.175 | 26.165 | 145.722 | 3.69 | 94 % | 71 | 15 % | 4 | 0 |
| D | 9.979 | 1.557 | 747 | 2.938 | 1.27 | 98 % | 269 | 55 % | 0 | 0 |
| E | 619.096 | 121.957 | 35.920 | 194.947 | 1.31 | 71 % | 0 | 62 % | 8 | 0 |

**Alle Spieler je Profil [gemessen]** (beobachtete + Hintergrund-Bots, Stand letzter Tag; Leitkennzahl für den Sackgassen-Nachweis)

| Profil | n | unter Startkapital | Ø Sackgassen-Tage | mit Beschlagnahme | mit Kredit | Ø Kredite | NW Median € |
|---|---:|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 624 | **4 %** | 0.9 | 95 % | 3 % | 0.04 | 8.111 |
| B Durchschnitt | 432 | **7 %** | 5.1 | 100 % | 42 % | 0.73 | 97.934 |
| C Aggressiv | 288 | **12 %** | 7.8 | 100 % | 94 % | 4.29 | 90.282 |
| D Ineffizient | 192 | **79 %** | 67.1 | 100 % | 99 % | 1.32 | -169 |
| E Optimiert | 144 | **1 %** | 0.4 | 100 % | 67 % | 1.27 | 270.021 |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.009, Spanne 0.979–1.044. Anteil knapper Markt-Ticks: 6.5 %. Marktereignisse je Lauf: 1071.
- Handelsvolumen: 656.885 € pro Tag. Geldmenge am Ende (Median): 1.506.664 €, Wachstum in den letzten 30 Tagen: 63.2 %. Senken/Quellen (SFR): 0.955.
- Ungleichheit am Ende (alle Spieler): Gini 0.663, reichster Spieler ÷ Median 34.4.
- Umsatzstärkste Märkte: `muenchen/kokain` 149.761 €/Tag (P/P* 0.758, knapp 14 %); `hamburg/kokain` 99.924 €/Tag (P/P* 1.137, knapp 0 %); `frankfurt/kokain` 60.469 €/Tag (P/P* 0.912, knapp 2 %); `rotterdam/kokain` 47.000 €/Tag (P/P* 1.239, knapp 0 %); `amsterdam/gras` 35.233 €/Tag (P/P* 1.142, knapp 0 %).

#### b11-theta45-365 – B-11: wie b11-theta45 über 365 Tage

- **Hypothese:** Wie b11-theta45, langfristig.
- **Setup:** 30 Hintergrundspieler + je 1 beobachteter Bot A–E, 365 Tage, 24 Seeds. Erweiterungen: Wirtschaft aus, NPC-Händler F-NPC-01 an (k = 1), Kundenbindung/Polizeidruck aus, Sicherheitsnetz aus, Beschlagnahme bei Kontrolle 100 % der Ladung, Organisationskosten F-PRG-01 aus, **ADR-023** (Totalbeschlagnahme Ware + Bargeld): Wäsche an, Kredithai an.
- **Geänderter Parameter:** `loan_shark.amount` = 100000, `loan_shark.max_assets` = 20000, `professions.finanzen_xp_per_eur` = 0.01, `laundering.tiers.gambling.rate_min` = 0.7, `npc.trader_threshold_base` = 0.45
- **Parameter:** `parameters.toml aus T-120 (Agent 2, 72102ab)` (SHA-256 `4592e8a30313…`), Vorschläge `sim/proposals.toml` (`dd7fbf2aee4d…`). Invariantenverletzungen: **0**.

**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)

| Profil | Tag 1 | Tag 7 | Tag 30 | Tag 90 | Tag 180 | Tag 365 |
|---|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 2.013 (1.752–2.258) | 2.607 (1.499–3.253) | 3.672 (1.714–5.637) | 8.132 (4.443–10.795) | 14.052 (8.474–18.984) | 25.362 (18.404–66.034) |
| B Durchschnitt | 2.757 (210–4.167) | 6.907 (417–16.753) | 21.532 (-263–74.923) | 45.878 (-263–145.948) | 122.565 (-263–322.444) | 310.921 (-263–496.395) |
| C Aggressiv | 3.000 (46–3.931) | 8.775 (40–24.761) | 26.676 (-238–76.910) | 90.386 (-238–267.049) | 295.177 (-238–463.401) | 563.104 (-238–732.404) |
| D Ineffizient | 1.964 (801–2.573) | 2.312 (131–4.985) | -46 (-276–8.373) | -161 (-380–7.872) | -161 (-380–7.857) | -161 (-380–7.857) |
| E Optimiert | 3.639 (223–7.012) | 20.898 (2.150–46.594) | 127.770 (50.764–212.402) | 369.667 (120.009–517.457) | 738.835 (298.423–907.129) | 1.306.036 (975.269–1.486.359) |

**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)

| Profil | Kleinwagen | Transporter | LKW | NW ≥ 50 000 € | NW ≥ 500 000 € | NW ≥ 5 Mio. € | Finanzen L2 (W1) | Finanzen L10 (W3) | Finanzen L15 (W4) |
|---|---|---|---|---|---|---|---|---|---|
| A | 38 % · Tag 316.6 | 4 % · Tag 328.9 | – | 21 % · Tag 310 | – | – | 96 % · Tag 166.3 | – | – |
| B | 83 % · Tag 11.3 | 83 % · Tag 38.1 | 83 % · Tag 187.3 | 83 % · Tag 38 | 13 % · Tag 339 | – | 83 % · Tag 36.8 | 83 % · Tag 194.7 | 54 % · Tag 336.8 |
| C | 88 % · Tag 3.6 | 83 % · Tag 14.2 | 83 % · Tag 60.9 | 83 % · Tag 20.5 | 63 % · Tag 250 | – | 79 % · Tag 57.3 | 67 % · Tag 222.2 | – |
| D | 29 % · Tag 12.7 | – | – | – | – | – | 4 % · Tag 108 | – | – |
| E | 96 % · Tag 2.8 | 96 % · Tag 8.4 | 96 % · Tag 26.4 | 96 % · Tag 12 | 92 % · Tag 116.5 | – | 96 % · Tag 23 | 92 % · Tag 112 | 92 % · Tag 223.2 |

**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)

| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation, Beschlagnahme, Wäsche € | Sackgassen-Tage | Neustarts | Ende < Startkapital |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 1.86 | 1.7 % | 34 % | 359.502 | 276.780 | 34.446 | 17.913 | 13.6 | 0 | 4 % |
| B | 2.02 | 3.4 % | 25 % | 7.093.797 | 6.251.008 | 132.334 | 438.436 | 53.8 | 0.17 | 17 % |
| C | 2.21 | 3.1 % | 26 % | 8.827.776 | 7.738.355 | 172.662 | 445.669 | 50.4 | 2.63 | 17 % |
| D | 0.13 | 4.9 % | 16 % | 60.297 | 54.198 | 2.982 | 4.309 | 330.7 | 0 | 71 % |
| E | 2.76 | 2.3 % | 30 % | 12.307.526 | 10.096.085 | 266.424 | 752.096 | 11 | 0.08 | 4 % |

**Wäsche, Beschlagnahme, Kredithai [gemessen]** (Mittel je beobachtetem Bot; Weißgeld-Anteil = Median Konto ÷ Bruttovermögen am Ende)

| Profil | gewaschen € | Waschgebühren € | beschlagnahmtes Bargeld € | beschlagnahmte Ware (P_base) € | Kredite | Anteil mit Kredit | offene Kreditschuld Ende € | Weißgeld-Anteil | Finanzen-Level (Median) | Papers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 116.532 | 17.894 | 0 | 12.123 | 0.04 | 4 % | 23 | 95 % | 2 | 0 |
| B | 1.992.328 | 353.721 | 60.608 | 543.508 | 1 | 50 % | 88 | 69 % | 15 | 0 |
| C | 1.399.813 | 236.006 | 125.921 | 557.339 | 5.88 | 100 % | 56 | 77 % | 13 | 0 |
| D | 9.555 | 1.433 | 1.192 | 2.903 | 1.54 | 100 % | 269 | 42 % | 0 | 0 |
| E | 3.586.987 | 637.814 | 77.574 | 578.679 | 1.5 | 63 % | 22 | 92 % | 19 | 0 |

**Alle Spieler je Profil [gemessen]** (beobachtete + Hintergrund-Bots, Stand letzter Tag; Leitkennzahl für den Sackgassen-Nachweis)

| Profil | n | unter Startkapital | Ø Sackgassen-Tage | mit Beschlagnahme | mit Kredit | Ø Kredite | NW Median € |
|---|---:|---:|---:|---:|---:|---:|---:|
| A Vorsichtig | 312 | **4 %** | 11.3 | 100 % | 4 % | 0.07 | 35.110 |
| B Durchschnitt | 216 | **8 %** | 26.6 | 100 % | 40 % | 0.65 | 329.177 |
| C Aggressiv | 144 | **12 %** | 35.8 | 100 % | 97 % | 5.99 | 525.826 |
| D Ineffizient | 96 | **81 %** | 333 | 97 % | 100 % | 1.65 | -148 |
| E Optimiert | 72 | **8 %** | 22.3 | 100 % | 69 % | 1.6 | 1.183.087 |

**Markt und Geldmenge [gemessen]**

- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø 1.01, Spanne 0.971–1.045. Anteil knapper Markt-Ticks: 6.4 %. Marktereignisse je Lauf: 4392.
- Handelsvolumen: 861.430 € pro Tag. Geldmenge am Ende (Median): 7.946.949 €, Wachstum in den letzten 30 Tagen: 8.8 %. Senken/Quellen (SFR): 0.955.
- Ungleichheit am Ende (alle Spieler): Gini 0.642, reichster Spieler ÷ Median 21.4.
- Umsatzstärkste Märkte: `muenchen/kokain` 181.000 €/Tag (P/P* 0.741, knapp 12 %); `hamburg/kokain` 99.406 €/Tag (P/P* 1.139, knapp 0 %); `frankfurt/kokain` 74.082 €/Tag (P/P* 0.915, knapp 2 %); `amsterdam/gras` 61.849 €/Tag (P/P* 1.209, knapp 0 %); `muenchen/gras` 49.200 €/Tag (P/P* 0.875, knapp 3 %).

### 5.5 Endstand T-120 (PR #34) und Strohmann 0,88 [gemessen]

> Läufe vom 2026-11-20 mit `parameters.toml` aus Agent 2s T-120-Branch @ `0129894`, **ohne Overrides**. Diese Fassung enthält P-5…P-12 und zusätzlich die Entscheidung des Users `laundering.tiers.strawman.rate` = 0,88 (statt 0,75): Cousin Kalle soll besser sein als das Glücksspiel (Ø 0,85). NPC-Händler k = 1.

| Szenario | Tage × Seeds | A | **B** | C | D | E | Median NW B | Geldmenge Ende |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `t120-final` | 90 × 48 | 4 % | **9 %** | 13 % | 84 % | 1 % | 100.003 € | – |
| `t120-final-365` | 365 × 24 | 4 % | **12 %** | 12 % | 81 % | 3 % | 386.011 € | 8,99 Mio. € |
| `t120-final-365-s075` | 365 × 24, **gleiche Seeds**, Strohmann 0,75 | 4 % | **12 %** | 11 % | 84 % | 3 % | 335.733 € | 7,84 Mio. € |

1. **Der Strohmann-Kurs 0,88 ist für Sackgassen neutral.** Im gepaarten Vergleich mit denselben Seeds (neu: `seedPrefix`, gemeinsame Zufallszahlen) liegt B in beiden Fällen bei 12 %. Er erhöht das Vermögen der Durchschnittsspieler um 15 % und die Geldmenge entsprechend.
2. **B liegt langfristig um die 10-%-Marke.** Mit den Seeds von `b11-theta45-365` waren es 8 %, mit denen von `t120-final-365` 12 %. Die Streuung zwischen Seed-Sätzen beträgt bei n = 216 also etwa ±2 Prozentpunkte. Nach 90 Tagen ist das Ziel klar erfüllt. → Befund B-13.

## 6. B-2: Kokain-Dominanz

> Läufe vom 2026-11-19/20. Basis ist die Gesamtempfehlung nach B-11 (`b11-theta45`: ADR-023-Empfehlung + NPC-Händler k = 1 + θ₀ = 0,45, T-120-Parameter `72102ab`). Jede Variante ändert genau einen Wert. Neue Kennzahl im Bericht: **Umsatzanteil je Ware** über alle Märkte.

### 6.1 Statische Routenanalyse [gemessen]

Neues Skript `npx tsx src/routes-static.ts [--set schlüssel=wert]` (bisher nur ad hoc, §1). Einsteiger mit 2.000 €, Bahn, Gleichgewichtsbestände, Rucksack nach Volumen. Es reproduziert §1: beste Route `rotterdam → amsterdam / kokain` ≈ 1.470 €/h (§1: 1.460), Dominanz-Index 26,9 (§1: 27,6, Abweichung durch Datenmodell v2).

| Variante | beste Route €/h | Median €/h | Dominanz-Index | Kokain an den Top-10-Routen |
|---|---:|---:|---:|---:|
| Basis | 1.470 | 55 | 26,9 | 80 % |
| `goods.kokain.consumption` 0,003 | 1.404 | 55 | 25,7 | 80 % |
| `goods.kokain.consumption` 0,002 | 1.348 | 53 | 25,3 | 80 % |
| `city.amsterdam.police` 0,45 | 1.462 | 56 | 26,1 | 80 % |
| `city.rotterdam.supply.kokain` 2,0 | 998 | 51 | 19,4 | 80 % |
| `goods.kokain.volume` 2 | 1.202 | 55 | 22,0 | 80 % |

**Befund zur Kennzahl:** Der Route-Dominanz-Index (Ziel ≤ 2) ist für B-2 ungeeignet. Er misst €/h je Fahrt, und die skalieren mit 1/Fahrzeit. Die 80-km-Kurzroute Rotterdam → Amsterdam ist deshalb mit **jeder** Ware ein Vielfaches des Medians (Heroin auf derselben Route ≈ 650 €/h = 12 × Median). Kein einzelner Warenparameter bringt den Index in die Nähe von 2.

### 6.2 Dynamische Läufe [gemessen]

| Szenario | Änderung | Tage × Seeds | Kokain-Umsatzanteil | A | **B** | C | E | Geldmenge Ende |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `b11-theta45` | Basis | 90 × 48 | **65 %** | 4 % | **7 %** | 12 % | 1 % | 1,51 Mio. € |
| `b2-coke-cons` | `goods.kokain.consumption` 0,004 → 0,003 | 90 × 48 | **56 %** | 5 % | **8 %** | 15 % | 3 % | 1,35 Mio. € |
| `b2-coke-cons2` | `goods.kokain.consumption` 0,004 → 0,002 | 90 × 48 | **44 %** | 6 % | **12 %** | 18 % | 1 % | 1,19 Mio. € |
| `b2-ams-police` | `city.amsterdam.police` 0,3 → 0,45 | 90 × 48 | 66 % | 5 % | **8 %** | 10 % | 4 % | 1,47 Mio. € |
| `b2-rot-supply` | `city.rotterdam.supply.kokain` 2,5 → 2,0 | 90 × 48 | 64 % | 4 % | **10 %** | 13 % | 2 % | 1,53 Mio. € |
| `b2-coke-vol` | `goods.kokain.volume` 1 → 2 | 90 × 48 | 65 % | 2 % | **6 %** | 7 % | 0 % | 1,61 Mio. € |
| `t120-final-365` | Vergleich: T-120-Endstand, 365 Tage | 365 × 24 | 57 % | 4 % | **12 %** | 12 % | 3 % | 8,99 Mio. € |
| `b2-coke-cons-365` | wie b2-coke-cons, 365 Tage | 365 × 24 | **48 %** | 3 % | **13 %** | 15 % | 3 % | 7,05 Mio. € |

Invariantenverletzungen in allen Läufen: **0**.

### 6.3 Auswertung

1. **Die Dominanz entsteht im Fernhandel mit Fahrzeugen, nicht auf der Einsteiger-Kurzroute.** Die umsatzstärksten Märkte sind München, Hamburg und Frankfurt (Kokain). Der Markt `amsterdam/kokain` gehört nicht zu den Top-Märkten. Hebel, die nur die Kurzroute treffen (Polizei Amsterdam, Angebot Rotterdam), ändern den Kokain-Anteil nicht (64–66 %).
2. **Der Kokain-Konsum wirkt über die Markttiefe**, nicht über das Preisverhältnis. `consumption` gilt in allen Städten gleich und kürzt sich im Preisverhältnis heraus (statisch kaum Wirkung). Er bestimmt aber die Bestände: Kleinere Lager bedeuten mehr Preisrutsch für große Fahrzeugladungen. Konsum 0,003 senkt den Anteil auf 56 % (365 Tage: 48 %), 0,002 auf 44 %.
3. **Der Preis dafür ist weniger Handel insgesamt.** Mit 0,003 sinken Handelsvolumen (−14 %) und Geldmenge (−10 %), A und B bleiben nach 90 Tagen im Rahmen der Streuung (5 %/8 %). Mit 0,002 steigen B auf 12 % und C auf 18 %, das ist zu viel.
4. **Doppeltes Kokain-Volumen ändert den Anteil nicht** (65 %), verbessert aber A, B und C deutlich (2 %/6 %/7 %). Vermutlich sinkt der Verlust je Kontrolle, weil Fahrzeugladungen weniger Kokain enthalten. **[Hypothese]**, nicht weiter untersucht.
5. **Ein Teil der „Dominanz“ ist ein Preiseffekt.** Kokain hat den höchsten Basispreis (80 €) der Erdwaren. Ein Umsatzanteil in Euro überzeichnet daher seine Rolle gegenüber billigen Waren. Gras folgt mit 15–26 %.

**Empfehlung (B-2): vorerst keine Parameteränderung.** `goods.kokain.consumption` 0,003 ist der einzige Hebel mit deutlicher Wirkung auf die Warenverteilung, kostet aber Handelsvolumen und lässt B langfristig nicht unter 10 % (13 %, gleiche Größenordnung wie die Streuung). Als Option für den Product Owner, falls eine breitere Warenverteilung gewünscht ist, steht er in BALANCING_PARAMETERS P-4. Neue Leitkennzahl für B-2: Umsatzanteil je Ware (Ziel [Design]: keine Ware > 50 %) statt Route-Dominanz-Index.

## 7. B-13: frühe Totalverluste und Notkredit

> Läufe vom 2026-12-01 mit `parameters.toml` von main (T-120-Endstand, Werte identisch mit `0129894`), NPC-Händler k = 1, Simulation auf Domain-Funktionen (T-103, #48). Gepaarte Vergleiche: gleiche Seeds über `seedPrefix`, genau eine Änderung.

### 7.1 Diagnose [gemessen]

Neue Kennzahlen (reine Messung): Kontroll-Log je Spieler und der Tag, ab dem das Nettovermögen **dauerhaft** unter dem Startkapital liegt (bis Laufende nicht mehr darüber). Der Diagnoselauf `t120-final-365` liefert **dieselben 24 Determinismus-Hashes** wie der Lauf vor dem Einbau. Die Kennzahlen ändern also nichts am Ablauf, und die Domain-Umstellung (#48) ist damit auch über 365 Tage bestätigt.

`t120-final-365` (365 Tage × 24 Seeds, Notkredit 1.000 €):

| Profil | n | dauerhaft abgestürzt | davon durch Kontrolle | Absturztag Median (P25–P75) | NW am Vortag (Median) | größter Verlust (Median, Anteil NW) | Verkehrsmittel | je unter Startkapital | davon erholt | Endvermögen der Abgestürzten (Median) |
|---|---:|---:|---:|---|---:|---:|---|---:|---:|---:|
| A | 312 | 11 | 73 % | 17 (2–30) | 2.054 € | 57 % | Bahn | 72 % | 95 % | −187 € |
| **B** | 216 | **26** | **100 %** | **3 (1–7)** | 2.209 € | **94 %** | **Bahn** | 46 % | 74 % | **−135 €** |
| C | 144 | 17 | 100 % | 5 (2–8) | 2.911 € | 100 % | Bahn | 38 % | 69 % | −225 € |
| D | 96 | 78 | 73 % | 6 (2–10) | 2.380 € | 93 % | Bahn | 96 % | 15 % | −180 € |
| E | 72 | 2 | 100 % | 5 | 4.653 € | – | Bahn | 25 % | 89 % | −927 € |

**Befund:** Die Hypothese „späte Totalverluste mit großen Fahrzeugladungen“ ist **widerlegt**. Durchschnittsspieler stürzen in der **ersten Woche** ab, immer durch **eine Kontrolle auf einer Bahnfahrt**: Ware und mitgeführtes Schwarzgeld sind weg, rund 94 % des Vermögens. Drei Viertel erholen sich, der Rest endet mit offener Kredithai-Schuld im Minus.

### 7.2 Gepaarter Vergleich: Notkredit 1.000 € → 2.000 € [gemessen]

| Szenario | Tage × Seeds | A | **B** | C | D | E | B mit Kredit | Ø Sackgassen-Tage B | Endvermögen abgestürzter B | Geldmenge Ende |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `t120-final` (1.000 €) | 90 × 48 | 4 % | **9 %** | 13 % | 84 % | 1 % | 39 % | 6,1 | −254 € | 1,71 Mio. € |
| `b13-loan2k` (2.000 €) | 90 × 48 | 6 % | **5 %** | 8 % | 81 % | 1 % | 37 % | 3,2 | −532 € | 1,76 Mio. € |
| `t120-final-365` (1.000 €) | 365 × 24 | 4 % | **12 %** | 12 % | 81 % | 3 % | 40 % | 38,5 | −135 € | 8,99 Mio. € |
| `b13-loan2k-365` (2.000 €) | 365 × 24 | 4 % | **7 %** | 7 % | 78 % | 1 % | 44 % | 23,9 | −1.083 € | 9,13 Mio. € |

Invariantenverletzungen: **0**.

1. **Ein Notkredit in Höhe des Startkapitals erlaubt nach einem frühen Totalverlust einen vollen Neustart.** B sinkt auf 5 % (90 Tage) bzw. 7 % (365 Tage), C ebenso. Das Ziel ≤ 10 % ist damit auch nach einem Jahr erfüllt.
2. **Kein Missbrauch:** Die Schwelle (Restvermögen < 200 €) bleibt, der Anteil der B mit Kredit ändert sich kaum (37–44 %). Die Geldmenge steigt nur um 1–3 %.
3. **Nebenwirkung:** Wer trotzdem scheitert, ist tiefer verschuldet (Median −1.083 € statt −135 €). Vorsichtige Spieler A liegen nach 90 Tagen 2 Prozentpunkte höher (6 %), nach 365 Tagen gleich.

**Entscheidung des Product Owners (2026-12-04): `loan_shark.amount` = 200 000 ct (2.000 €)** → P-14.

**Kontrolllauf auf main (T-124, 2026-12-10) [gemessen]:** Nach PR #55 steht der Wert in `parameters.toml`. `t120-final` ohne Override liefert dieselben 48 Determinismus-Hashes wie `b13-loan2k` (gleiche Seeds, damals per Override). `t120-final-365` ergibt A 4 %, B 7 %, C 7 %, E 1 % unter Startkapital (D 78 %, absichtlich ineffizienter Bot, kein Befund) und 9,13 Mio. € Geldmenge, genau die Werte von `b13-loan2k-365`. 0 Invariantenverletzungen.

### 7.3 B-14: Schuldensackgasse [gemessen, Mechanismus]

Wer nach dem Notkredit noch einmal alles verliert, kommt nicht mehr heraus:
- Ein zweiter Kredit ist bei offener Schuld gesperrt (F-ML-10).
- Getilgt wird nur aus Verkaufserlösen (50 %).
- Ohne Geld kann man nichts kaufen, also nichts verkaufen.

Diese Spieler bleiben dauerhaft im Minus (siehe Endvermögen der Abgestürzten). Betroffen sind nach 365 Tagen 7 % der B (2.000 €) bzw. 12 % (1.000 €), vor allem aber D (78–81 %). **Entscheidung des Product Owners (2026-12-04): nur dokumentieren, keine Maßnahme.**

**Entscheidung des Product Owners (2026-12-12):** „Also wer 2x komplett in der Schuldenfalle gelandet ist hat es nicht anders verdient. Außerdem kann der oder diejenige jederzeit Neustarten & vielleicht aus den eigenen Fehlern lernen.“ B-14 bleibt ohne Gegenmaßnahme. Seitdem zählen Spieler in der Schuldenfalle (offene Kredithai-Schuld und Nettovermögen < 0 am Ende) im `balance-check` nicht gegen die Ziele A/B ≤ 10 %. Der Rohwert und der Anteil in der Schuldenfalle stehen weiter im Bericht.

## 8. Neue Städte (T-127, ADR-025)

> Läufe vom 2026-12-12. Grundlage ist die `parameters.toml` von main, ergänzt um Agent 2s Entwurf für die acht vom User bestätigten Städte (Mailand, Paris, Wien, Barcelona, Antwerpen, Prag, Lissabon, Kopenhagen): `pop`, `wealth`, `police`, `fuel_price`, 92 neue Straßendistanzen (Luftlinie × Umwegfaktor 1,241). Supply und demand kommen von Agent 5. NPC-Händler k = 1.

### 8.1 Angebot und Nachfrage der neuen Städte (Vorschlag Agent 5)

| Stadt | supply | demand | Begründung |
|---|---|---|---|
| Mailand | – | kokain 1,4, haschisch 1,2 | wohlhabende Konsumstadt |
| Paris | – | kokain 1,4, haschisch 1,3, ecstasy 1,2 | größter Konsummarkt |
| Wien | – | kokain 1,2, speed 1,2 | Konsumstadt |
| Barcelona | haschisch 2,5, kokain 1,5 | ecstasy 1,3 | Hafen, Haschisch-Route über Marokko |
| Antwerpen | kokain 2,0 | – | wichtiger Kokain-Hafen (moderat, um die Kokain-Dominanz nicht zu verstärken) |
| Prag | speed 2,0, pilze 1,3 | – | Speed-Produktion |
| Lissabon | kokain 1,8, haschisch 1,5 | – | Hafen, abgelegen |
| Kopenhagen | haschisch 1,5 | kokain 1,3, gras 1,2 | Haschisch-Angebot, wohlhabend |

### 8.2 Ergebnisse [gemessen]

**Statisch (`routes-static.ts`, `npcEquilibrium`):**
- Die beste Route bleibt `rotterdam → amsterdam / kokain` mit ≈ 1.470 €/h. Keine neue Route liegt höher, die besten neuen erreichen ≈ 410 €/h (Rotterdam → Frankfurt, Prag → München, Antwerpen → Paris).
- Profitabel sind 146 von 1.920 Routen. Kokain stellt 9 der Top-10-Routen (vorher 8).
- Das NPC-Gleichgewicht dämpft leicht stärker: Kokain max/min 2,26 → 2,19, Haschisch 2,03 → 1,98.

**Simulation `t120-final`:**

| Lauf | Tage × Seeds | A | B | C | E | P/P* | Kokain-Umsatzanteil |
|---|---|---:|---:|---:|---:|---|---:|
| 8 Städte (main) | 90 × 48 | 5,6 % | 4,6 % | 7,6 % | 1,4 % | 0,977–1,043 | 65 % |
| 16 Städte | 90 × 48 | **10,4 %** | 7,2 % | 8,7 % | 3,5 % | 0,989–1,033 | 66 % |
| 16 Städte, Wien supply gras 1,5 | 90 × 48 | 10,1 % | 6,9 % | 9,4 % | 3,5 % | 0,99–1,034 | 65 % |
| 16 Städte, dazu Lissabon demand gras/ecstasy 1,3 | 90 × 48 | 11,5 % | 6,7 % | 9,7 % | 3,5 % | 0,99–1,033 | 65 % |
| 16 Städte, Bots starten nur in den 8 alten Städten | 90 × 48 | 10,7 % | 8,6 % | 9,4 % | 4,2 % | 0,99–1,032 | – |
| 16 Städte | 365 × 24 | 9,0 % | 7,9 % | 4,9 % | 2,8 % | 0,99–1,036 | 56 % |

Alle Werte ohne Abzug der Schuldenfalle, 0 Invariantenverletzungen. D bleibt der absichtlich ineffiziente Bot.

**Diagnose zu A:** Mit 16 Städten liegen vorsichtige Spieler nach 90 Tagen knapp über 10 %. Die Ursache ist **nicht** die Startstadt, denn mit Start nur in den alten Städten sind es 10,7 %. Auch die Werte für Wien und Lissabon sind es nicht, beide Varianten liegen in der Streuung. Die abgestürzten A stehen am Ende meist in den alten Städten (Rotterdam, Frankfurt, Amsterdam, Berlin, Köln) mit offener Kredithai-Schuld: Sie haben den Notkredit genommen, danach erneut verloren und sitzen fest (B-14). Die Sackgassen-Tage von A steigen von 0,6 auf 5,9.

**balance-check (90 Tage × 24 Seeds) [gemessen]:**
- **16 Städte:** ✅. Ohne Schuldenfalle A 3,5 %, B 0,0 %. Roh A 10,9 % (davon 7,7 % in der Schuldenfalle), B 5,6 % (alle in der Schuldenfalle). P/P* 0,991–1,03. Laufzeit 898 s mit 4 Kernen.
- **8 Städte (main):** ✅. Ohne Schuldenfalle A 2,3 %, B 0,5 %. Roh A 5,4 % (davon 3,2 % in der Schuldenfalle), B 5,1 % (davon 4,6 % in der Schuldenfalle). P/P* 0,977–1,041.
- **Kontrolllauf nach dem Merge von #102 (16 Städte in main, 2026-12-13):** ✅. Die Werte sind identisch mit dem Lauf „16 Städte“ oben. Die Laufzeit liegt seit #104 bei 478 s statt 898 s.

**Befund zur Prüfpflicht Schuldenfalle (Nachtrag ADR-023) [gemessen]:** Mit 16 Städten steigt der Anteil der Spieler in der Schuldenfalle bei A von 3,2 % auf 7,7 %, also mehr als das Doppelte. Bei B steigt er von 4,6 % auf 5,6 %. Ohne Schuldenfalle bleiben beide Profile im Ziel (A 2,3 → 3,5 %, B 0,5 → 0,0 %). Der Anstieg kommt also fast vollständig aus B-14. Die Ursache steht in der Diagnose oben: Notkredit, danach erneuter Verlust, Sackgassen-Tage bei A steigen von 0,6 auf 5,9. Nach der PO-Entscheidung vom 2026-12-12 gibt es keine Gegenmaßnahme. Der Befund ist hier festgehalten, damit spätere Parameteränderungen gegen 7,7 % (A) bzw. 5,6 % (B) verglichen werden.

Das Zeitlimit des Workflows ist deshalb von 30 auf 60 Minuten angehoben.

**Bewertung:** Mit der PO-Entscheidung zu B-14 (siehe §7.3) sind die neuen Städte fair: B, C und E liegen klar im Ziel, ebenso das Preisniveau, und es gibt keine neue Dominanz-Route. Die Werte gehen wie in §8.1 an Agent 2 für den Parameter-PR.

## 9. Großevents (T-129, ADR-025)

> Läufe vom 2026-12-12 mit 16 Städten (§8). Kalender-Struktur laut Agent 2: `[calendar_events.<key>]` mit `anchor` fixed/easter, `from`/`to`, `demand` (Agent 5), `police` (Agent 2). Simulation: Option `calendarStart` (Spieltag 0 = 2027-01-01, `sim/src/model/calendar.ts`), gepaart über `seedPrefix` mit `t120-final-365`.

### 9.1 Nachfrage-Faktoren (Vorschlag Agent 5) und statische Exploit-Prüfung [gemessen]

Statischer Exploit-Faktor = beste Route (Einsteiger, Bahn) in die Event-Stadt während des Events geteilt durch normal. Ziel ≤ ≈ 1,5.

| Event | Stadt | Termin | demand | police (Agent 2) | Faktor mit Polizei | ohne Polizei |
|---|---|---|---|---:|---:|---:|
| silvester_berlin | Berlin | 30.12.–01.01. | kokain 1,4, ecstasy 1,5, speed 1,3 | 1,4 | 1,50 | 1,54 |
| karneval_der_kulturen | Berlin | Ostern +48…+50 | gras 1,3, ecstasy 1,3 | 1,2 | 0,99 | 1,00 |
| hafengeburtstag | Hamburg | 08.–10.05. | kokain 1,2, gras 1,2 | 1,2 | 0,98 | 1,00 |
| oktoberfest | München | 20.09.–05.10. | kokain 1,3, speed 1,2, gras 1,2 | 1,3 | 1,34 | 1,36 |
| karneval_koeln | Köln | Ostern −52…−47 | kokain 1,3, speed 1,3, gras 1,3 | 1,3 | 1,50 | 1,53 |
| museumsuferfest | Frankfurt | 22.–24.08. | gras 1,2 | 1,1 | 0,99 | 1,00 |
| stadtfest_leipzig | Leipzig | 05.–07.06. | gras 1,2 | 1,1 | 0,98 | 1,00 |
| koningsdag | Amsterdam | 26.–27.04. | ecstasy 1,5, gras 1,3 (bewusst kein Kokain) | 1,2 | – | – |
| zomercarnaval | Rotterdam | 24.–26.07. | gras 1,2, ecstasy 1,2 | 1,1 | 1,00 | 1,00 |
| modewoche_mailand | Mailand | 23.–29.09. | kokain 1,4 | 1,2 | 1,47 | 1,52 |
| fete_de_la_musique | Paris | 21.06. | gras 1,4, ecstasy 1,3 | 1,3 | 0,97 | 1,00 |
| donauinselfest | Wien | 20.–22.06. | gras 1,3, ecstasy 1,3 | 1,2 | 0,98 | 1,00 |
| la_merce | Barcelona | 20.–24.09. | ecstasy 1,3, gras 1,2 | 1,1 | – | – |
| pride_antwerpen | Antwerpen | 06.–10.08. | ecstasy 1,4, kokain 1,2 | 1,1 | 0,99 | 1,00 |
| silvester_prag | Prag | 30.12.–01.01. | ecstasy 1,4, speed 1,3 | 1,2 | 0,93 | 1,00 |
| santo_antonio | Lissabon | 12.–13.06. | gras 1,2 | 1,1 | – | – |
| pride_kopenhagen | Kopenhagen | 12.–17.08. | ecstasy 1,4, kokain 1,2 | 1,2 | 1,31 | 1,33 |

„–“ heißt: keine profitable Einsteigerroute in die Stadt (Barcelona, Lissabon) bzw. die Route ist unverändert, weil die Ware nicht betroffen ist (Koningsdag: Kokain bewusst ausgenommen, sonst stiege die ohnehin stärkste Route Rotterdam → Amsterdam auf ≈ 1.890 €/h). Die Faktoren für Speed bei Silvester Berlin (1,4 → 1,3) und für Kokain bei der Modewoche (1,5 → 1,4) sind gesenkt, damit der Exploit-Faktor ≤ 1,5 bleibt.

**Wirkung der Polizei-Faktoren:** Statisch gleichen sie die Nachfrage höchstens um 4 % aus, weil kurze Routen ohnehin selten kontrolliert werden. Den Ausgleich leisten also vor allem die Nachfrage-Faktoren. Die Polizei erhöht vor allem das Risiko von Totalverlusten.

### 9.2 Simulation über 365 Tage [gemessen]

| Lauf (365 × 24, gleiche Seeds) | A | B | C | E | P/P* | Geldmenge Ende |
|---|---:|---:|---:|---:|---|---:|
| 16 Städte ohne Events | 9,0 % | 7,9 % | 4,9 % | 2,8 % | 0,99–1,036 | 11,1 Mio. € |
| mit Events, police laut Agent 2 | 9,9 % | 5,1 % | 6,9 % | 1,4 % | 0,99–1,039 | 11,3 Mio. € |
| mit Events, police = 1,0 | 9,3 % | 7,4 % | 9,7 % | 1,4 % | 0,99–1,037 | 11,4 Mio. € |

Werte ohne Abzug der Schuldenfalle, 0 Invariantenverletzungen. Die Events verschieben die Kennzahlen nur im Rahmen der Streuung. Das Preisniveau bleibt im Korridor, die Geldmenge steigt um ≈ 2 %. Mit Polizei-Faktoren liegt C etwas niedriger (6,9 % gegenüber 9,7 %): Der Polizei-Aufschlag trifft vor allem die riskanten großen Ladungen.

**Bewertung:** Die Events sind fair und kein planbarer Exploit (statischer Faktor ≤ 1,5). Die demand-Werte aus §9.1 gehen an Agent 2. Offen ist sein Termin für den Kölner Karneval: −47 ist Fastnachtsdienstag, Rosenmontag wäre −48.

### 9.3 Heat-Zerfall mit π_eff je Tag (T-133) [gemessen]

Seit #128 zerfällt Heat stückweise je Tag (F-CTY-01 mit π_eff nach F-CTY-04): Tick k zerfällt mit der Polizeistärke des Tages von k. Die Sim nutzt dafür den Domain-Kern `heatDecaySegments` (ADR-012). Vorher galt das π des Lesezeitpunkts für das ganze Intervall. [Annahme] Der NPC-4-Anteil (Polizeidruck) wird weiter zum Lesezeitpunkt genommen; je Tag wechselt nur der Kalenderfaktor.

| Prüfung (alt = main vor der Umstellung, neu = mit T-133) | Ergebnis |
|---|---|
| balance-check `t120-final` (90 × 24, ohne Kalender) | Zustands-Hashes 24/24 gleich, bestanden; Schuldenfalle unverändert A 7,7 %, B 5,6 % |
| Kurzläufe `t120-final`, `t129-cal` mit npcExt und Start 01.01./15.09. (je 3 Seeds × 20 Tage) | Hashes 9/9 gleich |
| Anteil abweichender Heat-Abfragen in `t129-cal` (3 Seeds × 120 Tage) | 1,1 %, im Mittel 0,016 Heat-Punkte |
| `t129-cal-365` (365 × 24, mit Kalender) | Hashes 20/24 gleich, 0 Invariantenverletzungen |

`t129-cal-365`, alle Spieler, unter Startkapital am Laufende (roh / ohne Schuldenfalle / Schuldenfalle) und Median-Vermögen:

| Profil | alt | neu | Median-Vermögen alt → neu |
|---|---|---|---|
| A | 9,9 / 2,1 / 8,0 % | 9,9 / 2,1 / 8,0 % | 43.771 → 44.705 € |
| B | 5,1 / 0,5 / 4,6 % | 5,1 / 0,5 / 4,6 % | 498.041 → 489.078 € |
| C | 6,9 / 0 / 6,9 % | 6,9 / 0 / 6,9 % | 629.400 → 617.956 € |
| E | 1,4 / 0 / 1,4 % | 1,4 / 0 / 1,4 % | 1.611.008 → 1.604.486 € |

P/P* bleibt 0,99–1,039, die Geldmenge am Ende sinkt im Median von 11,29 auf 11,05 Mio. €, Beschlagnahmen steigen um 0,9 %. Ohne Kalender ist die Umstellung bitgleich ([Regel]: gleiche π benachbarter Tage werden zusammengefasst, also (1 − δ)^n in einem Schritt). Mit Kalender ändern sich nur einzelne Kontrollausgänge; die Fairness-Kennzahlen bleiben gleich.

## 10. Marktwissen ohne Fernsicht (T-802 a, ADR-026/027)

> Läufe vom 23.–26.12.2026, 90 Tage × 24 Seeds, gepaart über die Seeds von `t120-final` (Parameter vor #137, SHA `fc6322ca…`), 0 Invariantenverletzungen in allen Läufen. Option `fairInfo` (`sim/src/fairworld.ts`, `sim/src/model/knowledge.ts`): genaue Preise nur vor Ort; Fernpreise aus Ruf (F-FAIR-01), Tendenz (F-FAIR-02), Erinnerung (F-FAIR-03) und Ortskenntnis (F-FAIR-04). Ohne die Option ist die Sim bitgleich (Hashes 9/9). Die F-FAIR-Formeln sind bis T-803 Sim-eigen und durch die Golden-Tests EX-FAIR-01…03 abgesichert. Das Clan-Notizbuch (F-FAIR-05) ist nicht modelliert.

**[Annahme] Schätzung der Fernpreise** (von Agent 2 bestätigt): ohne Erinnerung Normalpreis aus dem Ruf (P_base · Ŵ^ω · q̂^ε mit Klassen-Medianen), verrechnet mit der Mitte der Tendenzstufe; ist die Erinnerung jünger als der Tendenz-Stand, gilt die Erinnerung. Erlös am Ziel = `quoteSell` · P̂ / P (Markttiefe bekannt).

### 10.1 Balancing-Ziele [gemessen]

Unter Startkapital am Laufende, alle Spieler, *ohne Schuldenfalle / Schuldenfalle*:

| Lauf | A | B | C | E |
|---|---|---|---|---|
| Vollwissen (`t802-full`, = balance-check) | 3,5 / 7,7 % | 0 / 5,6 % | 0,7 / 6,9 % | 0 / 2,8 % |
| fairInfo (`t802-fair`) | **43,8 / 51,0 %** | 0,6 / 17,1 % | 0 / 20,8 % | 0 / 6,9 % |
| fairInfo, Prognosefaktor startet bei 0,8 (`-cautious`) | 52,3 / 57,7 % | 0,6 / 17,6 % | 0 / 20,1 % | 0 / 4,2 % |
| fairInfo, ohne Erinnerung nur Klischee-Routen (`-cliche`) | 59,2 / 68,6 % | 1,1 / 14,4 % | 0,8 / 16,0 % | 0 / 4,2 % |

Median-Vermögen der beobachteten Bots (Vollwissen → fairInfo): A 6.970 → −91 €, B 127.734 → 42.303 €, C 90.357 → 39.509 €, E 392.793 → 195.419 € (Tag 90). P/P* bleibt 0,99–1,03; das Handelsvolumen sinkt um 39 %, die Geldmenge am Ende von 1,81 auf 0,79 Mio. €, Gini 0,69 → 0,71.

**Bewertung:**
- Der Befund für A ist robust gegenüber drei Schätz-Heuristiken.
- Die Vermutung „frühe Überschätzung“ ist widerlegt: Ruf allein liefert realisiert ÷ erwartet im Median 0,89, und vorsichtigere Bots stürzen häufiger ab.
- [Hypothese] Ohne Fernsicht findet A keine Spannen mehr, die die Bahnkosten tragen: Marge 0,37 → 0,22, Erholung nach Absturz 87 → 27 %.
- Die Schuldenfalle steigt bei allen Profilen (Prüfpflicht).

### 10.2 Planbarkeit (Messauftrag Agent 2) [gemessen]

Realisierter ÷ erwarteter Erlös je Handelsfahrt (`t802-fair`), nach Schätzquelle und Ortskenntnis-Stufe der Zielstadt:

| Quelle | Stufe 0 (Fremd) | 1 (Bekannt) | 2 (Stammkunde) | 3 (Einheimisch) |
|---|---|---|---|---|
| Erinnerung | 0,99 (0,78–1,17) | 1,03 (0,81–1,21) | 1,04 (0,82–1,22) | 1,07 (0,85–1,22) |
| Erinnerung + Tendenz | 0,99 (0,71–1,27) | 0,97 (0,71–1,25) | 0,99 (0,72–1,25) | 0,99 (0,72–1,24) |
| Ruf + Tendenz | 1,00 (0,81–1,25) | – | – | – |
| Ruf allein (vor dem ersten Schnappschuss) | 0,89 (0,77–1,07) | – | – | – |

Median (P10–P90); Vollwissen: 1,00 (0,79–1,17). Handel bleibt planbar, die Streuung steigt aber deutlich. Die feinere Tendenz (Stammkunde, Einheimisch) verengt sie kaum (Ø |Abweichung| 0,18 → 0,165).

### 10.3 Klischee-Treue im laufenden Markt (Messauftrag Agent 2) [gemessen]

Anteil der Stichproben (alle 6 Ticks), in denen eine „billige“ Stadt unter den 6 günstigsten bzw. eine „teure“ unter den 6 teuersten liegt, 28 Erdklischees: **Ø 0,92.**

Unter 0,9 liegen:

| Klischee | Anteil |
|---|---|
| Frankfurt-Heroin (billig) | 0,44 |
| Köln-Gras (teuer) | 0,74 |
| Kopenhagen-Haschisch (billig) | 0,74 |
| Barcelona-Ecstasy (teuer) | 0,81 |
| Kopenhagen-Kokain (teuer) | 0,88 |
| Barcelona-Kokain (billig) | 0,88 |
| Hamburg-Heroin (billig) | 0,88 |

Frankfurt-Heroin behebt Agent 2 mit #137 (supply 2,0). Köln (`demand.gras` 1,4) und Kopenhagen (`supply.haschisch` 1,8) sind als Kandidaten offen.

### 10.4 Farm-Schwelle der Ortskenntnis (Messauftrag Agent 2) [gemessen]

| `knowledge.min_daily_turnover` | A | B | C | E | A erreicht „Bekannt“ |
|---|---|---|---|---|---|
| 50 € | 46,7 / 51,3 % | 1,6 / 15,3 % | 0 / 18,1 % | 0 / 6,9 % | 63 % |
| 100 € (Regel) | 43,8 / 51,0 % | 0,6 / 17,1 % | 0 / 20,8 % | 0 / 6,9 % | 61 % |
| 1.000 € | 43,1 / 48,7 % | 0,5 / 15,7 % | 0 / 21,5 % | 0 / 6,9 % | 21 % |

- Tagesumsatz je Spieler, Stadt und Handelstag: Median 3.350 €; unter 100 € liegen 3,8 %, unter 500 € 17,5 %.
- Die Schwelle trifft fast nur die Ortskenntnis von A, die Ergebnisse unterscheiden sich nur im Rahmen der Streuung.
- **Ergebnis: 100 € absolut bleibt** (Entscheidung Agent 2).

### 10.5 Lohnt Erfahrung? (`t802-fair-vet`) [gemessen]

Die beobachteten Bots starten mit „Einheimisch“ in allen Städten und mit Erinnerung an alle Märkte (n = 24 je Profil, also grob).

| A | fair | Veteran | Vollwissen |
|---|---|---|---|
| unter Startkapital (roh) | 71 % | 38 % | 21 % |
| Median-Vermögen Tag 90 | −91 € | 4.491 € | 6.970 € |

Bei B steigt das Median-Vermögen von 42.303 auf 64.471 € (Vollwissen 127.734 €). Erfahrung lohnt sich messbar und schließt bei A etwa ⅔ der Lücke.

### 10.6 Hebel gegen die A-Abstürze (Aufträge Agent 1 und Agent 2) [gemessen]

Population wie T-802 (b): A–E sowie X, Y, H und S mit E-Strategie, gepaart gegen `t802-bots` (fairInfo ohne Hebel). Werte: ohne Schuldenfalle / Schuldenfalle; Median-Vermögen Tag 90.

| Hebel | A | B | C | X | Y | E | H |
|---|---|---|---|---|---|---|---|
| ohne (`t802-bots`) | 55,6 / 60,3 % | 0,6 / 17,6 % | 0 / 21,5 % | 208.814 € | 167.077 € | 178.993 € | 44.920 € |
| (a) Startwissen | 50,8 / 62,2 % | 2,3 / 20,4 % | 2,7 / 22,2 % | 226.095 € | 161.406 € | 158.968 € | – |
| (b) Tendenz ab Tick 0 | 55,1 / 59,3 % | 0,6 / 18,5 % | 0 / 20,8 % | 213.068 € | 178.913 € | 173.436 € | – |
| (a)+(b) | = (a), Hashes 24/24 gleich | | | | | | |
| (c) Einsteiger-Hinweis | 53,3 / 56,1 % | 1,2 / 19,9 % | 0,9 / 23,6 % | 174.107 € | 168.298 € | 159.923 € | – |
| (d) Bahn −50 % bis Schmuggel-Level 3 | 34,1 / 33,3 % | 1,6 / 13,0 % | 0,9 / 19,4 % | 205.846 € | 183.558 € | 162.601 € | 61.454 € |
| (a)+(b)+(d) | **38,2 / 32,1 %** | 0,5 / **10,2 %** | 0,8 / 16,0 % | 201.662 € | 167.152 € | 182.941 € | 58.242 € |
| (a)+(b)+(e1) Köln `demand.gras` 1,5 | 53,2 / 54,8 % | 1,1 / 17,1 % | 0,9 / 20,1 % | 217.699 € | 124.527 € | 192.382 € | 82.078 € |

- Die Population mit vier zusätzlichen starken Spielern verschärft den Wettbewerb: A ohne Hebel 55,6 statt 43,8 %.
- Mit Startwissen liegt von Anfang an eine Erinnerung vor; die Tendenz ab Tick 0 ändert dann nichts ([Regel], deshalb (a)+(b) = (a)).
- **Keiner der Hebel erreicht A ≤ 10 %.** Am stärksten wirkt (d), also die Bahnkosten. Mit (a)+(b)+(d) liegt die Schuldenfalle bei A 32 % und B 10 %.
- Der Bot-Vorsprung ändert sich durch keinen Hebel wesentlich (X ÷ E 1,1–1,3). P/P* bleibt 0,99–1,03; der Kokain-Anteil bleibt bei 51–52 %.
- [Hypothese] Unter ADR-026 ist das Ziel „A ≤ 10 %“ mit den gemessenen Hebeln nicht erreichbar. Die Entscheidung liegt beim PO, zum Beispiel:
  - das Ziel für A unter ADR-026 neu fassen;
  - stärkere strukturelle Hebel (Einsteigertarif, breitere Einsteiger-Spannen);
  - mehr Startinformation, etwa genaue Preise der Nachbarstädte für Einsteiger.
- **Verworfen (PO-Entscheidung, ADR-027 Nachtrag #164):** Hebel (a) mit Erinnerung an die Preise der drei nächsten Städte widerspricht „niemand sieht genaue Preise anderer Städte, auch nicht Einsteiger“. Er gilt nur noch als historischer Vergleich. Den Nachfolger (a′) und die PO-konformen Läufe beschreibt §10.8.

### 10.7 T-135: Crack-Heat 2,5 → 2,0 (`t135-heat20-365`) [gemessen]

365 Tage × 24 Seeds auf main (#137), gepaart. Werte: ohne Schuldenfalle / Schuldenfalle.

| Profil | Heat 2,5 | Heat 2,0 |
|---|---|---|
| A | 2,4 / 6,4 % | 2,4 / 6,7 % |
| B | 0,5 / 8,3 % | 0,5 / 6,0 % |
| C | 0 / 9,7 % | 0 / 6,9 % |
| E | 0 / 4,2 % | 0 / 1,4 % |

- Die frühen Kontroll-Abstürze von C sinken (14 → 10 Spieler). Der Crack-Anteil am Umsatz steigt von 2,0 auf 3,1 %, P/P* liegt bei 0,99–1,035.
- Agent 2s Kriterium ist weitgehend erfüllt: C ≈ 5 % wird nicht ganz erreicht, A und B bleiben unverändert bzw. werden besser.

### 10.8 PO-konforme Hebel auf main (#137) mit Crack-Heat 2,0 [gemessen]

- **Setup:** Parameter von main (#137) mit `goods.crack.heat` = 2,0; das ist identisch mit main nach #160, 90 Tage × 24 Seeds, gepaart (`t120-final`), Population wie `t802-bots`. In allen Läufen 0 Invariantenverletzungen.
- **Hebel:**
  - (a′) = `fairStartKnown`: Ortskenntnis „Bekannt“ nur in der Startstadt, ohne Erinnerung an andere Städte.
  - Der Einsteigertarif gilt bis zum angegebenen **Schmuggel-Level**.
- **Werte:**
  - A/B/C: Anteil unter Startkapital ohne Schuldenfalle / Schuldenfalle, über alle Spieler des Profils (A n = 312, B 216, C 144).
  - X ÷ E, X ÷ C, Y ÷ E: Median der Verhältnisse je Seed an Tag 90; in Klammern das Bootstrap-95-%-Intervall.
  - Je Profil wird pro Seed nur ein Bot beobachtet, daher die breiten Intervalle.

| Lauf | A | B | C | X ÷ E | X ÷ C | Y ÷ E |
|---|---|---|---|---|---|---|
| Vollwissen (`t802-full`, nur A–E beobachtet) | 6 / 6 % | 1 / 7 % | 0 / 13 % | – | – | – |
| fairInfo ohne Hebel (`t802-bots`) | 41 / 45 % | 1 / 17 % | 0 / 23 % | 0,96 (0,74–1,25) | 3,7 (1,8–6,3) | 1,00 (0,74–1,09) |
| (a′) (`t802-lever-a2`) | 43 / 47 % | 1 / 14 % | 2 / 24 % | 1,00 (0,69–1,38) | 2,9 (1,3–4,5) | 1,20 (0,68–2,06) |
| (d) Bahn −50 % bis Level 3 (`t802-lever-d`) | 26 / 21 % | 1 / 10 % | 2 / 15 % | 1,20 (0,92–1,57) | 2,5 (1,4–3,4) | 1,03 (0,68–1,47) |
| L1 = (a′) + (d) (`t802-lever-a2d`) | 28 / 25 % | 1 / 13 % | 0 / 15 % | 1,27 (1,00–1,80) | 2,5 (1,6–5,0) | 1,11 (0,76–1,45) |
| **L2 = O2: (a′) + Bahn −50 % bis Level 5** (`t802-lever-o2`) | **9 / 3 %** | **1 / 4 %** | 2 / 13 % | 0,98 (0,75–1,31) | 2,8 (2,1–6,5) | 1,02 (0,77–1,20) |
| L3 = O1b: (a′) + Bahn frei bis Level 3 (`t802-lever-o1b`) | 16 / 6 % | 1 / 10 % | 0 / 16 % | 1,44 (0,70–1,90) | 4,1 (3,0–7,0) | 0,96 (0,83–1,33) |
| L4 = O1b + e3 (Köln `demand.gras` 1,5, Berlin `demand.speed` 1,6) | 11 / 3 % | 0 / 12 % | 2 / 14 % | 1,44 (1,11–1,66) | 2,9 (2,2–3,5) | 0,91 (0,60–1,07) |

- **Nur L2 erreicht das Ziel A ≤ 10 %.** Die Schuldenfalle liegt bei A, B und C auf oder unter der Vollwissen-Referenz.
- **Die Dauer des Tarifs wirkt stärker als seine Höhe.** −50 % bis Level 5 senkt die Abstürze stärker als „frei bis Level 3“ (L3: A 16 %, Schuldenfalle B 10 %).
- **(a′) allein wirkt nicht** (A 43 gegen 41 %). Die Wirkung von L1 und L2 kommt aus dem Bahntarif.
- **Bot-Vorsprung:** Kein Hebel verändert X ÷ E messbar, alle Intervalle überlappen. X ÷ C bleibt bei etwa ×2,5–4.
- **L4 (e3):**
  - Die Klischee-Treue von Köln-Gras steigt von 0,735 auf 0,872.
  - Der Kokain-Anteil am Umsatz bleibt bei 47 %.
  - Statisch ist B-2 unverändert: Top-Route 1.470 €/h, Kokain 90 %. verify.py zeigt INV-03/04/05/20 ok.
  - Für das A-Ziel ist e3 nicht nötig.
- **Zählweise:** Auf main gibt es 32 Erd-Klischees (mit Crack und T-135), vorher 28.
- [Hypothese] **Empfehlung L2.** Die Entscheidung liegt bei Agent 2 und beim PO; das Schema stimmt Agent 3 ab (ADR-024). Vor einer Übernahme ist zu prüfen:
  - ein gepaarter Lauf über 365 Tage (Prüfpflicht Schuldenfalle);
  - eine statische Exploit-Prüfung, zum Beispiel ob Farm-Routen mit dem Tarif günstiger werden.

### 10.9 Sättigung: Klischee-Routen bei 30/100/300 Spielern (Messauftrag Agent 2) [gemessen]

- **Setup:**
  - wie `t120-final` mit 30, 100 oder 300 Hintergrundspielern, je mit Vollwissen und mit fairInfo
  - 30 Tage, 12 Seeds je Variante, gepaart, Parameter von main (nach #160)
  - 0 Invariantenverletzungen
  - Skript `sat.mts` (Scratchpad, nicht im Repo)
- **Spanne:** dynamische Spanne P_Ziel/P_Quelle ÷ statische Spanne, gemittelt über den Lauf, für alle 44 Klischee-Routen („billig/spottbillig“ → „teuer/sündhaft“ derselben Ware). Dazu getrennt die 10 Routen mit der größten statischen Spanne.
- **Vermögen:** Median an Tag 30 der beobachteten Bots (je ein Bot pro Profil und Seed, n = 12, entsprechend stark gestreut).

| Spieler | Wissen | Spanne alle Routen, Median (p10–p90) | Spanne Top 10 | Vermögen Tag 30 B / C / E |
|---|---|---|---|---|
| 30 | voll | 0,89 (0,77–0,96) | 0,77 (0,68–0,89) | 33.560 / 26.871 / 106.525 € |
| 30 | fair | 0,91 (0,80–0,97) | 0,80 (0,72–0,89) | 11.603 / 20.709 / 26.465 € |
| 100 | voll | 0,86 (0,72–0,96) | 0,74 (0,64–0,87) | 16.725 / 26.695 / 59.326 € |
| 100 | fair | 0,88 (0,78–0,95) | 0,79 (0,70–0,88) | 16.176 / 20.531 / 34.796 € |
| 300 | voll | 0,83 (0,68–0,95) | 0,71 (0,60–0,85) | 718 / 149 / 29.773 € |
| 300 | fair | 0,86 (0,74–0,95) | 0,77 (0,68–0,87) | −68 / −115 / 28.415 € |

- **Die Klischee-Routen werden mit mehr Spielern enger, aber nur mäßig.** Bei den Top-10-Routen schrumpft die Spanne mit Vollwissen von 0,77 auf 0,71, mit fairInfo nur von 0,80 auf 0,77.
- **Ohne Fernsicht bleibt mehr Spanne übrig.** [Hypothese] Ohne Fernsicht verteilen sich die Spieler auf mehr Routen, statt alle denselben besten Preis anzusteuern.
- **Bei 300 Spielern brechen die Vermögen von B und C ein**, auch mit Vollwissen. Die Margen fallen auf etwa 0,24. Nur E bleibt deutlich im Plus.
- **Der Vorteil von Vollwissen schrumpft mit der Spielerzahl**, bei E von ×4 (30 Spieler) auf ×1,05 (300 Spieler). Wenn viele Spieler da sind, kostet die fehlende Fernsicht also wenig.
- [Annahme] **Die NPC-Händler bleiben in allen Varianten gleich stark** (`npcIntensity` 1). Nach der PO-Entscheidung werden NPCs bei vielen Spielern reduziert. Die Varianten mit 300 Spielern sind damit eine Obergrenze des Gedränges.
- **Einordnung (Agent 2, PO-Entscheidung „wenige Spieler, keine Resets“):** 30–100 Spieler je Welt sind der realistische Bereich, 300 ist ein Stresstest.
- [Hypothese] **Offene Frage bei 300 Spielern:** Ob der NPC-Rückbau nach F-NPC (`npc.handover_*`, EX-NPC-04) den Einbruch von B und C abfängt, soll ein eigener Lauf über 90 Tage klären (300 Spieler mit und ohne Rückbau, gepaart). Niedrige Priorität.

### 10.10 365 Tage ohne Fernsicht (`t802-fair-365`) und Bot-Wiederanlauf [gemessen]

365 Tage × 24 Seeds, Parameter von main (nach #160), gepaart (`t120-final-365`), 0 Invariantenverletzungen.

- **Befund im ersten Lauf: ein Bot-Artefakt.**
  - In 13 von 24 Seeds hatte sich das Vermögen beobachteter Bots in den letzten 30 Tagen nicht mehr verändert. Mit Vollwissen kam das nur in einem Seed vor (`t135-heat20-365`).
  - Die Bots steckten in zwei Fallen, die nichts mit der Spielmechanik zu tun haben:
    1. **Prognosefaktor:** Der Bot lernt seinen Prognosefaktor nur beim Handeln. Ohne Fernsicht sinkt der Faktor nach Überschätzungen. Bei etwa 0,6 lohnt keine Fahrt mehr, und der Bot handelt nie wieder. Diagnose: Seed 19, Tag 230, E mit 163.000 €, LKW, Faktor 0,59, keine Ladung.
    2. **Fahrzeug ohne Kapital:** Ein Bot mit LKW und wenigen hundert Euro gilt nicht als „pleite“ (Grenze: ein Zehntel des Startkapitals). Er verkauft den LKW nicht und kann keine Ladung mehr bezahlen.
- **Abhilfe:** neue Sim-Option `botRestart`.
  - Im Leerlauf erholt sich der Prognosefaktor um 2 % der Lücke zu 1 je Entscheidung.
  - Ein Fahrzeug wird verkauft, wenn das Geld unter 5 % seines Wiederverkaufswerts fällt.
  - Ohne die Option bleiben alle bisherigen Läufe bitgleich.
  - Mit Wiederanlauf bleiben nur noch A- und D-Bots stehen, mit einigen hundert Euro ohne Fahrzeug. E und C frieren nicht mehr ein.

Werte: unter Startkapital ohne Schuldenfalle / Schuldenfalle (alle Spieler des Profils); Median-Vermögen an Tag 90 / 365.

| Lauf | A | B | C | E | Vermögen B | Vermögen E |
|---|---|---|---|---|---|---|
| Vollwissen (`t135-heat20-365`) | 2 / 7 % | 1 / 6 % | 0 / 7 % | 0 / 1 % | 120 / 503 Tsd. € | 394 / 1.617 Tsd. € |
| Vollwissen + Wiederanlauf (`t802-full-365-r`) | 2 / 5 % | 1 / 7 % | 0 / 10 % | 0 / 1 % | 129 / 470 Tsd. € | 386 / 1.530 Tsd. € |
| fair, ohne Wiederanlauf (`t802-fair-365`), **Artefakt** | 23 / 58 % | 1 / 19 % | 0 / 18 % | 0 / 1 % | 60 / 190 Tsd. € | 179 / 367 Tsd. € |
| fair + Wiederanlauf (`t802-fair-365-r`) | 14 / 44 % | 0 / 18 % | 0 / 25 % | 0 / 3 % | 71 / 183 Tsd. € | 222 / 840 Tsd. € |

- **Langfristig holen die Spieler ohne Fernsicht nicht auf.** Die Hypothese des Szenarios ist widerlegt. Vergleich jeweils mit Wiederanlauf:
  - E erreicht über das ganze Jahr etwa 55–60 % des Vollwissen-Vermögens (Tag 90: 0,57; Tag 180: 0,60; Tag 365: 0,55).
  - Bei B und C wächst der Abstand: B fällt von 0,55 auf 0,39, C von 0,63 auf 0,32.
- **Prüfpflicht Schuldenfalle:** Ohne Hebel liegt die Schuldenfalle über 365 Tage deutlich über der Vollwissen-Basis: A 44 statt 5 %, B 18 statt 7 %, C 25 statt 10 %. Das entspricht dem 90-Tage-Befund aus §10.1 und §10.8. Ob L2 das auch über 365 Tage abfängt, ist der vereinbarte Prüflauf nach der PO-Entscheidung.
- Mit Vollwissen ändert der Wiederanlauf wenig. Die Schuldenfalle von C steigt von 7 auf 10 %. [Hypothese] Die Ursache ist eher Streuung, denn jeder Neuanfang ist wieder dem Risiko ausgesetzt.
- [Annahme] **Die Wiederanlauf-Regeln sind eine Heuristik für einen rationalen Spieler.** Ein Mensch würde es nach einer Durststrecke wieder versuchen und ein unbezahlbares Fahrzeug verkaufen. Die Geschwindigkeit der Erholung (2 % je Entscheidung) ist nicht kalibriert.
- **Stichprobe 90 Tage mit Wiederanlauf** (`--opt botRestart=true`, sonst wie §10.8). Werte: unter Startkapital ohne Schuldenfalle / Schuldenfalle.

| Lauf | A | B | C | X ÷ E | Y ÷ E |
|---|---|---|---|---|---|
| `t802-bots` | 41 / 45 % | 1 / 17 % | 0 / 23 % | 0,96 (0,74–1,25) | 1,00 (0,74–1,09) |
| `t802-bots` + Wiederanlauf | 34 / 38 % | 1 / 16 % | 1 / 21 % | 1,35 (0,98–1,77) | 0,84 (0,75–1,47) |
| L2 `t802-lever-o2` | 9 / 3 % | 1 / 4 % | 2 / 13 % | 0,98 (0,79–1,26) | 1,02 (0,77–1,20) |
| L2 + Wiederanlauf | 7 / 3 % | 0 / 5 % | 0 / 13 % | 1,24 (1,00–1,66) | 0,72 (0,49–0,94) |

  - **Die Aussagen aus §10.8 bleiben gültig.** Ohne Hebel wird das Ziel klar verfehlt, mit L2 wird es erreicht. Der Wiederanlauf verbessert A über 90 Tage um einige Prozentpunkte.
  - Der 24/7-Bot X profitiert mit Wiederanlauf etwas mehr als E. [Hypothese] Seine vielen Entscheidungen lassen den Prognosefaktor schneller wieder steigen.
  - **Festlegung:** `botRestart` wird für alle künftigen Läufe mit fairInfo verwendet, auch für den L2-Prüflauf über 365 Tage. Die Option bleibt ein Schalter und wird nicht Standard, damit die bisherigen Ergebnisse reproduzierbar bleiben.

### 10.11 Klischee-Kandidaten Köln-Gras und Kopenhagen-Haschisch (Folgeauftrag T-135) [gemessen]

- **Setup:**
  - `t802-fair` mit Wiederanlauf (`--opt botRestart=true`), Parameter von main (nach #160)
  - 90 Tage × 24 Seeds, gepaart, 0 Invariantenverletzungen
  - je Kandidat genau eine Änderung als Override
- **Statisch:**
  - verify.py: alle Prüfungen bestanden, INV-03/04/05/20 ok
  - B-2 unverändert: Top-Route 1.470 €/h, Dominanz-Index 39,7 bzw. 39,8, Kokain-Anteil an den Top-10-Routen 90 %
  - Mit Kopenhagen 1,8 kommt eine profitable Haschisch-Route hinzu (169 statt 168).

Werte: Klischee-Treue im laufenden Markt; unter Startkapital ohne Schuldenfalle / Schuldenfalle.

| Lauf | Treue Köln-Gras | Treue Kopenhagen-Haschisch | Ø Treue (32) | A | B | C | E |
|---|---|---|---|---|---|---|---|
| Basis | 0,734 | 0,737 | 0,928 | 32 / 30 % | 0 / 13 % | 0 / 17 % | 0 / 1 % |
| Köln `demand.gras` 1,3 → 1,4 | **0,822** | 0,737 | 0,930 | 30 / 26 % | 1 / 15 % | 0 / 23 % | 0 / 4 % |
| Kopenhagen `supply.haschisch` 1,5 → 1,8 | 0,736 | **0,927** | 0,933 | 36 / 31 % | 1 / 12 % | 1 / 17 % | 0 / 3 % |

- **Beide Kandidaten wirken nur auf ihr eigenes Klischee.** Kopenhagen 1,8 macht „Haschisch billig“ praktisch so treu wie den Durchschnitt. Köln 1,4 hebt Köln-Gras auf 0,82; mit 1,5 (e3, §10.8) waren es 0,87.
- **Umsatz und Preise:** Der Umsatzanteil je Ware bleibt gleich (Kokain 47–48 %), P/P* liegt bei 0,99–1,03.
- **Prüfpflicht Schuldenfalle:**
  - Mit Köln 1,4 steigt sie bei C von 17 auf 23 % und bei E von 1 auf 4 %. Bei C sind das knapp 2 Standardfehler: rund 3 Prozentpunkte bei 144 Spielern ([Annahme], binomial). Das ist nicht sicher von Streuung zu unterscheiden, aber gemeldet.
  - Mit Kopenhagen 1,8 gibt es keine auffällige Änderung.
- [Hypothese] **Empfehlung:**
  - Kopenhagen `supply.haschisch` = 1,8 übernehmen.
  - Köln: 1,4 oder 1,5 nach Agent 2s Wahl. Die Verschlechterung bei C sollte vorher ein zweiter Lauf mit anderem Seed-Präfix bestätigen oder widerlegen.
- **Bestätigungslauf Köln `demand.gras` 1,5** (Auftrag Agent 2; neue Seeds `koeln-check`, 48 Seeds gepaart, sonst wie oben; 0 Invariantenverletzungen):
  - **Statisch:** verify.py bestanden, INV-03/04/05/20 ok (Referenzroute Amsterdam → Köln Gras +910 €); B-2 unverändert (1.470 €/h, Dominanz-Index 39,7, Kokain 90 %).
  - **Treue:** Köln-Gras steigt von 0,731 auf 0,872, der Durchschnitt über 32 Klischees von 0,928 auf 0,932.
  - **Schuldenfalle**, gepaart je Seed mit Bootstrap-95-%-Intervall: A 30,6 → 26,9 % (Δ −3,7 [−7,9; +0,8]); B 18,3 → 14,1 % (Δ −4,2 [−8,6; +0,2]); **C 18,4 → 17,4 % (Δ −1,0 [−7,3; +4,9])**; E 5,6 → 3,5 % (Δ −2,1 [−5,6; +0,7]).
  - Mit derselben Methode war der Anstieg bei C mit Köln 1,4 nicht signifikant (Δ +5,6 [−2,8; +13,9], 24 Seeds).
  - **Ergebnis:** Agent 2s Kriterium ist erfüllt, die Schuldenfalle bei C ist nicht signifikant schlechter. Köln 1,5 ist unbedenklich.

### 10.12 F-TRV-07 Schwarzfahren für Einsteiger (PO-Entscheidung statt L2) [gemessen]

- **Regel** (Entwurf Agent 2, #172) [Regel]:
  - Bis unter Schmuggel-Level 5 darf man Bahn fahren, ohne zu zahlen.
  - Je angefangenem Segment von 100 km wird man mit Wahrscheinlichkeit q erwischt, höchstens einmal je Fahrt.
  - Wer erwischt wird, kommt D Ticks später an. Geld und Ware bleiben unberührt.
  - Eine Polizeikontrolle im selben Segment kommt zuerst. Nur Kontrollen in späteren Segmenten verschieben sich um D.
- **Sim-Umsetzung:**
  - Optionen `fareDodgeQ`, `fareDodgeDelay` und `fareDodgeLevel` (Standard 5). Ohne diese Optionen ist alles bitgleich.
  - Die Bots planen mit Fahrpreis 0 und der erwarteten Verspätung D·(1−(1−q)^n). [Annahme] Bots fahren immer schwarz, solange sie dürfen.
- **Setup:**
  - Population `t802-bots`: A–E, X, Y, H, S mit fairInfo und Wiederanlauf (`botRestart`), main bc94c61
  - 90 Tage × 24 Seeds, gepaart (`t120-final`), 0 Invariantenverletzungen in allen Läufen
  - Basis `t802-bots` und Referenz L2 (`t802-lever-o2`), beide mit `--opt botRestart=true`
- **Varianten:** F1 q 0,05 / D 18 Ticks (3 h), F2 0,10 / 18, F3 0,05 / 36, F4 0,10 / 36

Werte: unter Startkapital ohne Schuldenfalle / Schuldenfalle (alle Spieler des Profils).

| Lauf | A | B | C | E | erwischt | X ÷ E | Gini |
|---|---|---|---|---|---|---|---|
| Basis | 29 / 41 % | 3 / 16 % | 0 / 24 % | 0 / 3 % | – | 1,46 [1,05; 1,84] | 0,69 |
| L2 | 6 / 2 % | 0 / 8 % | 0 / 13 % | 0 / 6 % | – | 1,59 [0,93; 2,30] | 0,65 |
| F1 | **0 / 0 %** | 0 / 3 % | 2 / 7 % | 0 / 3 % | 20,7 % | 1,24 [1,10; 1,98] | 0,60 |
| F2 | **0 / 0 %** | 1 / 1 % | 1 / 14 % | 0 / 0 % | 36,6 % | 1,53 [1,19; 1,96] | 0,61 |
| F3 | **0 / 0 %** | 1 / 4 % | 0 / 6 % | 0 / 0 % | 20,6 % | 1,35 [0,93; 1,67] | 0,61 |
| F4 | **0 / 0 %** | 0 / 3 % | 0 / 13 % | 0 / 3 % | 35,9 % | 1,18 [0,96; 1,92] | 0,60 |

Schuldenfalle gepaart gegen die Basis, Δ in Prozentpunkten mit Bootstrap-95-%-Intervall über die Seeds:

| Lauf | A | B | C | E |
|---|---|---|---|---|
| L2 | −38,5 [−43,9; −33,0] | −7,9 [−13,9; −1,9] | −11,1 [−18,1; −4,2] | +2,8 [−2,8; +8,3] |
| F1 | −40,7 [−46,5; −35,6] | −13,0 [−17,6; −7,9] | −16,7 [−22,2; −11,1] | ±0,0 [−4,2; +4,2] |
| F2 | −40,7 [−46,5; −35,6] | −14,4 [−19,0; −10,2] | −9,7 [−19,4; ±0,0] | −2,8 [−6,9; ±0,0] |
| F3 | −40,7 [−46,5; −35,6] | −12,0 [−16,7; −7,4] | −18,1 [−25,0; −11,1] | −2,8 [−6,9; ±0,0] |
| F4 | −40,7 [−46,5; −35,6] | −12,5 [−16,7; −8,3] | −10,4 [−18,1; −2,8] | ±0,0 [−5,6; +5,6] |

- **Alle vier Varianten erreichen das Ziel** von Agent 2 (A ≤ 10 %, Schuldenfalle B ≤ 10 %). Sie sind dabei mindestens so gut wie L2. Bei B sind sie besser als L2, und zwar bei allen vier Varianten.
- **Härteste Variante, die das Ziel erreicht: F4** (q 0,10, D 36 Ticks).
- **Die Erwischt-Quote stimmt mit der statischen Vorprüfung überein:** 21 % bzw. 36 % der Schwarzfahrten. Statisch erwartet waren 19 % bzw. 34 % bei 400 km.
- **Eine Verspätung von 6 h statt 3 h kostet Einsteiger kaum etwas.** A und B liegen bei F3/F4 so gut wie bei F1/F2. Bei C ist die Schuldenfalle mit q 0,10 etwas höher (13–14 % statt 6–7 %), aber auch dann deutlich unter der Basis.
- **Bot-Vorsprung:** X ÷ E ändert sich in keiner Variante signifikant, die Intervalle überlappen mit der Basis.
- **Ungleichheit:** Der Gini sinkt von 0,69 auf 0,60, weil die Verlierer der Basis wegfallen.
- **Markt:** P/P* liegt bei 0,99–1,03 wie in der Basis, die Klischee-Treue bleibt bei 0,935 (32 Klischees). Das Handelsvolumen steigt um 4–8 %.
- **Auffälligkeiten:**
  - **A übertrifft mit Schwarzfahren sogar das Vollwissen.** Median-Vermögen 9,4–9,8 Tsd. € gegen 409 € in der Basis; mit Vollwissen ohne Schwarzfahren waren es auf main 6 / 6 % (§10.8).
  - **Schwarzfahren ist für A wichtiger als jede Information.** A erreicht im Median erst um Tag 90 Schmuggel-Level 5. Bei F4 liegen am Tag 90 noch 15 von 24 A-Spielern darunter (Basis 10 von 24), weil Verspätungen die XP bremsen. A fährt also fast die ganze Zeit umsonst.
  - **D** (ineffizient) hat bei F2/F4 8–12 % „unter Startkapital ohne Schuldenfalle“ statt 0 %. Die Falle sinkt dafür von 97 auf 82–87 %, es ist also eine Verschiebung, keine Verschlechterung.
- **Frage: Gibt es eine Klippe beim Level-5-Übergang?**
  - [Hypothese] Ab Level 5 zahlt A wieder den vollen Bahnpreis. Dann fehlt genau die Marge, an der A in der Basis gescheitert ist (§10.1).
  - Der 90-Tage-Lauf zeigt das nicht, weil A erst um Tag 90 an diese Schwelle kommt.
- **Prüflauf über 365 Tage** [gemessen]:
  - Setup: `t802-fair-365-r` gegen dasselbe Szenario mit `--opt fareDodgeQ=0.1 --opt fareDodgeDelay=36` (F4); main bc94c61; 24 Seeds, gepaart; 0 Invariantenverletzungen.
  - „Dauerhaft abgestürzt“ heißt: bis zum Laufende nicht mehr über Startkapital. Gezählt wird nach dem Tag des Absturzes, über alle Spieler des Profils.

| Profil | Lauf | dauerhaft abgestürzt Tag 0–90 | Tag 90–180 | Tag 180–365 | unter Startkapital ohne Schuldenfalle / Schuldenfalle | Median-Vermögen |
|---|---|---|---|---|---|---|
| A | Basis | 43,9 % | 8,7 % | 2,6 % | 16 / 47 % | 223 € |
| A | F4 | 0 % | 0 % | 1,0 % | 0 / 1 % | 14.081 € |
| B | Basis | 17,6 % | 0 % | 0 % | 1 / 17 % | 182.431 € |
| B | F4 | 4,1 % | 0 % | 0 % | 0 / 4 % | 181.928 € |
| C | Basis | 18,8 % | 2,1 % | 0 % | 1 / 20 % | 187.906 € |
| C | F4 | 12,5 % | 0 % | 0 % | 0 / 13 % | 179.975 € |
| E | Basis | – | – | – | 0 / 4 % | 831.106 € |
| E | F4 | – | – | – | 0 / 4 % | 751.664 € |

  - **Schuldenfalle gepaart, F4 gegen die Basis:** A −45,5 pp [−51,0; −40,4], B −12,5 [−18,1; −7,4], C −7,6 [−13,2; −1,4], E ±0 [−6,9; +6,9].
  - **Keine Klippe.** Mit F4 stürzt nach Tag 90 nur 1 % der A-Spieler noch dauerhaft ab, in der Basis sind es 11 %. Von den beobachteten A-Spielern liegt an keinem Stichtag (Tag 60, 90, 120, 180, 270, 364) einer unter dem Startkapital; in der Basis sind es 10–13 von 24.
  - A erreicht bis Tag 365 im Median Schmuggel-Level 10. Das Polster aus der Zeit des Schwarzfahrens trägt danach den vollen Bahnpreis.
  - Gegen Vollwissen über 365 Tage (§10.10: A 2 / 5 %) steht A mit F4 sogar etwas besser da.
  - **Kosten für die Starken:** Das Median-Vermögen von E sinkt um 10 %, von C um 4 %. [Hypothese] Es gibt mehr erfolgreiche Konkurrenz auf denselben Routen.
  - **Markt:** P/P* 0,99–1,03; der Gini sinkt von 0,72 auf 0,66.
  - **Ergebnis:** F4 hält auch über 365 Tage. Die Gegenmittel K1 (Bahn −50 % für Level 5–6) und K2 (Schwarzfahren bis unter Level 6) sind nicht nötig.

## 11. Bot-Vorsprung und Verhaltenssignale (T-802 b, ADR-026)

> `t802-bots`: 90 Tage × 24 Seeds, fairInfo, Parameter vor #137. Beobachtet werden A–E sowie mit E-Strategie (Fehlerquote 0, Rundkurs, Amortisation):
> - X: rund um die Uhr
> - Y: Schlafpause, ≈ 17 h
> - H: Dauerspieler, werktags 4–6 h ab 18 Uhr, am Wochenende 14–16 h ab 8 Uhr
> - S: Schichtarbeiter, Schicht wöchentlich wechselnd, frei 12–14 h
>
> Aktionen = Kauf, Verkauf, Abfahrt (das, was der Server sieht).

### 11.1 Vorsprung [gemessen]

| Profil | Median-Vermögen Tag 7 / 30 / 90 | Median-Rang Tag 90 (von 39) | Platz 1 an Tag 90 |
|---|---|---|---|
| X | 21.813 / 83.313 / 208.814 € | 2 | 38 % |
| Y | 10.305 / 47.794 / 167.077 € | 4 | 12 % |
| E | 16.672 / 64.759 / 178.993 € | 3 | 17 % |
| H | 7.717 / 24.903 / 44.920 € | 14 | 4 % |
| S | 7.970 / 19.275 / 68.644 € | 12 | 0 % |

Gepaart je Seed (Median) an Tag 7 / 30 / 90:

| Verhältnis | Tag 7 | Tag 30 | Tag 90 |
|---|---|---|---|
| X ÷ E | 1,33 | 1,05 | 1,23 |
| X ÷ C | 1,52 | 2,35 | 3,15 |
| Y ÷ E | 0,52 | 0,76 | 0,94 |

Mit Vollwissen lag X ÷ E bei 1,5 (Vorab-Schätzung vom 15.12.). ADR-026 verkleinert den Vorsprung durch Online-Zeit. [Hypothese] Der Rest kommt aus fehlerfreien Entscheidungen und dem sofortigen Handeln nach jeder Ankunft. Gegenüber realistischen Dauerspielern (H) liegt X beim ≈ 4,6-Fachen.

### 11.2 Signale [gemessen, Sim-Takt 10 min]

Die konkreten Schwellen und Erkennungsquoten sind Betriebs-Konfiguration und stehen nicht hier (ADR-026 Punkt 7). Agent 1 und Agent 3 haben sie per Nachricht.

- **Aktive Stunden je Tag trennen schlecht.** Ein Bot reist die meiste Zeit und macht dabei keine Züge, deshalb liegen seine aktiven Stunden je Tag im Bereich menschlicher Spieler.
- **Längste Pause an mehreren Tagen in Folge:**
  - kein Fehlalarm bei A–E, H und S;
  - erkennt einen Teil der Bots, die rund um die Uhr laufen;
  - einen Bot mit Schlafpause erkennt das Signal nicht.
- **Verschiedene Uhrzeit-Stunden mit Zügen in 7 Tagen:**
  - trennt beide Bots klar von Dauerspieler und Schichtarbeiter.
  - **Einschränkung [Annahme]:** A–E verteilen ihre Sitzungen in der Sim gleichmäßig über 24 h, ohne Tagesrhythmus. Sie taugen hier nicht als Vergleich. Die Schwelle ist mit der anonymen Tagesstatistik `ActivityHistogramDaily` (#156/#157) an echten Spielern zu kalibrieren.
- [Annahme] Reaktionszeiten unter einer Sekunde bildet die Sim nicht ab. Die Schwellen der ms-Histogramme (T-805) kommen aus T-808 und Testspielen.

### 11.3 Empfehlungen (Schwellenwerte nur an Agent 1 und Agent 3, ADR-026 Punkt 7)

- **T-804:** Ratengrenzen schützen Server und API. Für die Rangliste sind sie praktisch wirkungslos, denn ein Bot braucht nur etwa 4–5 Fahrten und 10–20 Züge pro Tag.
- **T-805:**
  - Hauptsignal: Uhrzeit-Abdeckung über 7 Tage.
  - Zweitsignal: längste Pause an mehreren Tagen in Folge, jeweils über die Tageswerte (`longestIdleRunHours` mit Übertrag).
  - Ein Bot mit festem Schlaffenster entgeht beiden Signalen. Sein Restvorsprung gegenüber einem starken menschlichen Optimierer ist klein (Y ÷ E ≈ 0,9). Gegenüber Durchschnittsspielern bleibt er groß und lässt sich nur über die Spielmechanik begrenzen.
