# ROADMAP.md – Meilensteine

> Gepflegt von Agent 1. Revision 3 (2026-12-12): Stand und Umfang nachgezogen (ADR-016 bis ADR-025).
> Revision 2 (2026-11-08) hatte die Roadmap auf Echtzeit-Mehrspieler ausgerichtet (ADR-006).
> Ein Meilenstein ist erreicht, wenn **alle Exit-Kriterien** erfüllt und von Agent 1 abgenommen sind.
> Was jedes System regelt, steht in [`docs/game-design/`](docs/game-design/README.md). Wie weit jede Regel umgesetzt ist, zeigt die Tabelle dort in §11.

| MS | Titel | Status | Tasks |
|----|-------|--------|-------|
| M0 | Integration & Fundament | ✅ erreicht | T-001 – T-009 |
| M1 | Wirtschaftskern (Markt, Handel, Ticks, Geld) | fast fertig | T-101 – T-124 |
| M2 | Reisen, Kontrollen & Spielerfortschritt | in Arbeit | T-201 – T-205 |
| M3 | MVP spielbar (Frontend am echten Backend) | in Arbeit | T-301 – T-309, T-125, T-126 |
| W  | Welt-Ausbau: echte Städte, reale Daten, Großevents (ADR-025) | in Arbeit, parallel | T-127 – T-129 |
| M4 | Kampf, Clans, Soziales | geplant | T-401 – T-404 |
| M5 | Immobilien, NPCs, Ereignisse, Ranglisten, Langzeit-Balancing | geplant | T-501 – T-508 |
| M6 | Betrieb & Release | geplant | T-601 – T-605 |
| M7 | Weltraum (Endgame) | nach Release | T-701 – T-703 |

---

## M0 – Integration & Fundament ✅
- **Ergebnis:** Steuerungsdokumente, Game Design, Backend-Fundament, Datenmodell, Frontend-Gerüst und Balancing-Konzept liegen auf `main`. CI für Backend, Frontend, Simulation und Game Design ist aktiv.

## M1 – Wirtschaftskern
- **Ziel:** Städte, Waren, Marktpreise mit Tick-Aktualisierung, Kaufen/Verkaufen, Geld in Cent, Schwarz- und Weißgeld, und eine nachvollziehbare Ursache für jede Preisänderung.
- **Erreicht:**
  - Preisformeln gegen Golden Vectors aus `verify.py` (T-103)
  - Tick-Job mit Weltuhr (T-104)
  - Preisjournal per DB-Trigger (T-105)
  - Handel mit Preisvorschau (T-106)
  - Bargeld/Bank, Geldwäsche W0/W1/W3/W4, Kredithai, Beschlagnahme (T-120, T-121, T-124)
  - Parameter werden beim Start geladen und validiert (`backend/src/config/parameters.ts`); den Katalog erzeugt `backend/src/modules/catalog/catalog.ts` aus den Parametern. T-101 und T-102 sind abgenommen.
- **Offen:**
  - Schutz vor dem Platzhalter-Secret in Produktion (T-111, Release-Blocker)
  - Umsetzung der Laderaum- und Clan-Rechte-Antworten (T-119)
- **Abgenommen durch Agent 1 (2026-12-12):** T-101, T-102, T-107, T-112, T-122.
- **Exit-Kriterien:**
  - Alle Formeln aus `economy.md`, `trade.md` und `money-laundering.md` (ohne W2) sind implementiert und gegen das Prüfskript getestet.
  - Das Preisänderungsjournal erklärt jeden Preis.
  - Der Tick-Job ist idempotent.

## M2 – Reisen, Kontrollen & Spielerfortschritt
- **Ziel:** Fahrzeuge, Reisen mit Echtzeit-Timer, Laderaum in Volumeneinheiten, Polizeikontrollen mit Bestechen/Kooperieren und Totalbeschlagnahme (ADR-023), Berufs-XP der fünf Betätigungsfelder.
- **Erreicht:**
  - Reiseregeln und Kontrollen, inklusive Schmuggel-XP bei Abfahrt (T-201)
  - Reise-Endpunkte mit lazy Auflösung und Auflösung im Tick (T-202)
- **Offen:**
  - Statusübergänge HOSPITAL/JAIL (T-203)
  - Fahrzeugkauf (T-204)
  - Berufe/XP sichtbar machen (T-205)
- **Exit-Kriterien:**
  - Reise, Kontrolle und Ankunft sind getestet.
  - Die Statusübergänge sind validiert.
  - Fahrzeuge lassen sich kaufen und verkaufen; der Wiederverkauf folgt dem Game Design.
  - Der API-Vertrag ist aktualisiert.

## M3 – MVP spielbar
- **Ziel:** Ein Mensch kann sich registrieren, eine Startstadt wählen, handeln, reisen, Kontrollen erleben, Geld waschen und die Rangliste sehen, alles im Browser gegen das echte Backend.
- **Exit-Kriterien:**
  - Alle MVP-Funktionen aus [PROJECT.md §4](PROJECT.md) sind ohne Mocks bedienbar, nachgewiesen durch einen Ende-zu-Ende-Test.
  - Die Startstadt ist einmal frei unter den Erdstädten wählbar (T-125).
  - Echte Namen sind umgesetzt (T-126, ADR-025).
  - Schwarz- und Weißgeld werden getrennt angezeigt, das Kontrollrisiko ist sichtbar (T-122).
  - Altersbestätigung (T-305), Konto löschen und Datenexport (T-306) sowie Impressum/Datenschutz (T-307) sind vorhanden.
  - Die Rangliste zeigt das Nettovermögen laut `docs/game-design/README.md` §7 (T-304).
  - Fehlermeldungen sind verständlich, und das Spiel ist mobil nutzbar.
- **Abhängigkeiten:** M1, M2.

## W – Welt-Ausbau (ADR-025), parallel ab M3
- **Ziel:** Mehr echte europäische Städte, reale Daten nur als Information, echte Großevents mit Spielwirkung.
- **Umfang:**
  - **T-127:** 8 neue Städte (Mailand, Paris, Wien, Barcelona, Antwerpen, Prag, Lissabon, Kopenhagen), damit 16 Erdstädte und 120 Entfernungspaare. Polizei, Treibstoff und Entfernungen liefert A2, Angebot und Nachfrage A5.
  - **T-128:** Reale Daten (EUDA, Big-Mac-Index) mit Quelle, Abrufdatum und Lizenz. Sie dienen nur als Info und wirken nicht auf die Spielwerte.
  - **T-129:** Kalender echter Großevents. Jedes Event hat eine Stadt, einen Zeitraum, einen Nachfrage-Multiplikator (A5) und einen Polizei-Multiplikator (A2) und wirkt über das Ereignissystem (T-502).
- **Exit-Kriterien:**
  - Neue Parameter kommen samt Schema und Golden Vectors in einem PR (ADR-024).
  - Die Simulation zeigt keine dominante neue Route.
  - Quellen und Lizenzen hat A1 geprüft.
- **Abhängigkeiten:** T-126. Für T-129 braucht es zusätzlich T-502 (Ereignissystem).

## M4 – Kampf, Clans, Soziales
- **Ziel:** Spielerkampf mit Ausrüstung und Crew, Clans mit fünf Rängen, gemeinsamer Kasse, Gebieten und Kriegen, Nachrichten.
- **Exit-Kriterien:**
  - `combat.md` ist umgesetzt und getestet, einschließlich Beute-Tageslimit, Hehlerabschlag und Vermögensband (F-CMB-05/06).
  - `clans.md` ist umgesetzt und getestet: Rechte-Matrix, Clan-Kasse mit Journal, Paten-Wahl und Misstrauensvotum mit Sperren während der Wahl (T-309, ADR-018), Gebiete, Kriege und Abgaben.
  - Missbrauchs- und Neulingsschutz (T-404) ist vorhanden.
- **Abhängigkeiten:** M3.

## M5 – Immobilien, NPCs, Ereignisse, Ranglisten, Langzeit-Balancing
- **Ziel:** Die übrigen Systeme so umsetzen, dass eine dauerhafte Welt ohne Resets mit wenigen Spielern trägt (ADR-016).
- **Umfang:**
  - **T-501:** Immobilien und Betriebe, inklusive Geldwäsche W2 über Betriebe.
  - **T-502:** Spielereignisse; T-129 baut darauf auf.
  - **T-505:** Mit dem Vermögen wachsende Geldsenken und Aufhol-XP.
  - **T-506:** NPC-Händler, -Kuriere und -Banden, gesteuert über die Intensität $k$.
  - **T-507:** Archivierung der Journale.
  - **T-508:** Ranglisten nach Zuwachs (Woche/Monat).
- **Exit-Kriterien:**
  - Die Simulation (A5) zeigt eine stabile Wirtschaft über 365 Simulationstage.
  - Die Übergabe von NPCs an Spieler ist mit dem Szenario S8 nachgewiesen.
  - Laut Balancing-Bericht gibt es keine dominante Strategie.
  - Die Pflicht-Erweiterungen aus `docs/game-design/README.md` §1.1 sind alle umgesetzt.
- **Abhängigkeiten:** M1 (die Simulation kann früher beginnen), M4.

## M6 – Betrieb & Release
- **Ziel:** Öffentlicher Betrieb auf eigenem VPS (ADR-014).
- **Exit-Kriterien:**
  - Die Domain ist festgelegt (Q10).
  - Das Deployment ist automatisiert, Backups und Monitoring laufen.
  - `WORLD_EPOCH` und `GAME_SEED` sind gesetzt (T-602).
  - Die Löschfristen sind umgesetzt (T-605).
  - Impressum und Datenschutz enthalten die echten Angaben.
  - Das Sicherheits-Review ist bestanden.
  - Die Fairness-Schicht gegen Bots und Scraper ist umgesetzt und mit einem Test-Bot abgenommen (ADR-026, T-803 bis T-806, T-808).
- **Abhängigkeiten:** M3 (Soft-Launch möglich), M4, M5.

## M7 – Weltraum (Endgame), nach dem Release
- **Ziel:** Ein fortgeschrittener Spielabschnitt laut [`space.md`](docs/game-design/space.md): Raumhäfen in ausgewählten Städten, Schiffe, Orte im Weltraum und besondere Waren. Er dient zugleich als große Geldsenke (T-505).
- **Exit-Kriterien:**
  - Regeln und Parameter sind überprüft (T-701).
  - Backend (T-702) und Oberfläche (T-703) sind umgesetzt.
  - Die Simulation zeigt, dass der Weltraum bestehende Routen nicht entwertet.
- **Abhängigkeiten:** M5. Orte im Weltraum sind als Startstadt ausgeschlossen (T-125).

---

## Parallelisierung

```
M0 ✅ ─► M1 ─► M2 ─► M3 ─► M4 ─► M5 ─► M6 ─► M7
          │            │          ▲
          │            └─► W (T-127, T-128; T-129 nach T-502)
          ├─► Frontend-Seiten gegen MSW, dann echtes Backend (Agent 4)
          └─► Simulation gegen Parameterdatei (Agent 5) ─► Balancing in M5, Nachweise für W und M7
```
