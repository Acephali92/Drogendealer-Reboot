# TASKS.md – Aufgaben-Board

> Gepflegt von Agent 1. Revision 3 (2026-12-12): Status und Umfang nachgezogen, neue Tasks T-205 und T-701–T-703, siehe [ROADMAP.md](ROADMAP.md).
> Revision 2 (2026-11-08): neu aufgesetzt für Echtzeit-Mehrspieler (ADR-006).
> Die Tasks T-001 bis T-017 aus Revision 1 (Single-Player) sind **verworfen**; T-010 (UI-Technik) ist durch ADR-008 erledigt.
> Agenten übernehmen Tasks, indem sie Status und Zuständigkeit setzen. Neue Tasks nur nach Abstimmung mit Agent 1.

## Legende

**Status:** `todo` · `in progress` · `review` · `done` · `blocked`
**Agenten (ADR-022):** A1 Director · A2 Game Design · A3 Backend inkl. Datenmodell · A4 Frontend · A5 Balancing/Simulation

## M0 – Integration & Fundament

| ID | Titel | Zuständig | Status | Abhängig von |
|----|-------|-----------|--------|--------------|
| T-001 | GitHub-Schreibzugriff für alle Agenten herstellen | Product Owner | done (2026-11-08) | – |
| T-002 | Steuerungsdokumente Revision 2 | A1 | done (Basis von `main`) | – |
| T-003 | Game-Design-Grundlagen (Regeln, Parameterdatei, Prüfskript) | A2 | done ([PR #4](https://github.com/Acephali92/Drogendealer-Reboot/pull/4)) | – |
| T-004 | Backend-Fundament: Setup, Prisma-Schema, Auth, `/players/me` | A3 | done ([PR #2](https://github.com/Acephali92/Drogendealer-Reboot/pull/2), 81 Tests grün) | – |
| T-005 | Datenmodell-Review des bestehenden Schemas + Nachvollziehbarkeitskonzept (`docs/database/`) | A3 | done ([#33](https://github.com/Acephali92/Drogendealer-Reboot/pull/33), `docs/database/DATA_MODEL.md`; Lückenreview [#40](https://github.com/Acephali92/Drogendealer-Reboot/pull/40) als Input, siehe T-123) | T-004 |
| T-006 | Frontend-Gerüst, API-Vertragsentwurf, UI-Richtlinien | A4 | done ([PR #3](https://github.com/Acephali92/Drogendealer-Reboot/pull/3)); Nacharbeiten in T-110 | – |
| T-007 | Root-README konsolidieren, Backend-Schnellstart nach `backend/README.md` | A1 + A3 | done | T-004 |
| T-008 | Branches integrieren | A1 | done (alle Agenten-Branches gemergt; Datenbank-Rolle entfallen, ADR-022) | T-002 – T-007, T-009 |
| T-009 | Balancing-Konzept und Simulations-Spezifikation (`docs/balancing/`) | A5 | done ([PR #1](https://github.com/Acephali92/Drogendealer-Reboot/pull/1)) | – |

## M1 – Wirtschaftskern

| ID | Titel | Zuständig | Status | Abhängig von |
|----|-------|-----------|--------|--------------|
| T-101 | Parameterdatei im Backend laden und beim Start validieren | A3 | done (abgenommen A1 2026-12-12: striktes Schema mit Fail-fast; beim Vorfall #17 hat der Start bei unbekanntem Schlüssel korrekt abgebrochen) | T-003, T-004 |
| T-102 | Seed-Daten: Städte, Verbindungen, Waren aus Parametern | A3 | done (abgenommen A1 2026-12-12: Katalog-Sync aus `parameters.toml`, per API geprüft: 12 Städte, Märkte je Stadt) | T-101 |
| T-103 | Preisformeln als reine Funktionen + Tests gegen Prüfskript | A3 (Review A2) | done ([#39](https://github.com/Acephali92/Drogendealer-Reboot/pull/39), 547 Tests); Nachtrag `ev_d`-Golden-Fälle (TD-021) erledigt in #44 | T-003 |
| T-104 | Markt-Tick-Job (idempotent, Tick-Nummer), Weltuhr und `WorldTick` (TD-023) | A3 | done ([#47](https://github.com/Acephali92/Drogendealer-Reboot/pull/47); nachträglich von A1 auf `main` geprüft: 567 Tests, Migration ohne Drift) | T-103, T-105 |
| T-105 | Preisänderungsjournal mit Ursache, per DB-Trigger | A3 | done (Review über [#40](https://github.com/Acephali92/Drogendealer-Reboot/pull/40)/[#44](https://github.com/Acephali92/Drogendealer-Reboot/pull/44): fail-closed, Version) | T-005 |
| T-106 | Handels-Endpunkte Kaufen/Verkaufen inkl. Journale, Preisvorschau, Kredit-Tilgung aus Verkaufserlös (TD-025, G-8 per DB-Trigger) | A3 | done ([#57](https://github.com/Acephali92/Drogendealer-Reboot/pull/57), 605 Tests, Migration ohne Drift, 0 Invarianten-Verstöße) | T-102, T-105 |
| T-107 | API-Vertrag nach `docs/api/API-CONTRACT.md` übernehmen und mit A4-Entwurf abgleichen | A3 + A4 | done ([#13](https://github.com/Acephali92/Drogendealer-Reboot/pull/13), [#37](https://github.com/Acephali92/Drogendealer-Reboot/pull/37): Adapter auf `docs/api/API-CONTRACT.md`) | T-006 |
| T-109 | Geld in Cent im Backend (ADR-019): Vertrag, Startwerte, Serialisierung, Tests | A3 | todo | T-004 |
| T-110 | Frontend-Nacharbeiten aus PR #3: Schriften selbst hosten (ADR-015), Mock-Default `off` in Production, CI `frontend.yml`, `UI-GUIDE.md` | A4 | todo | T-006 |
| T-111 | Production-Start verweigern, wenn `JWT_SECRET` dem Platzhalter aus `.env.example` entspricht | A3 | done ([#98](https://github.com/Acephali92/Drogendealer-Reboot/pull/98): `loadEnv` verweigert in Produktion Platzhalter, „change-me“ und Secrets mit < 10 verschiedenen Zeichen, TD-029; Produktionsstart von A1 mit Platzhalter und mit `openssl rand -hex 32` geprüft) | T-004 |
| T-112 | Interne Schlüssel (`city.berlin`, Warenschlüssel) nie in der UI anzeigen, nur `name` (ADR-013) | A3 + A4 | done ([#13](https://github.com/Acephali92/Drogendealer-Reboot/pull/13); Anzeige nur über `name`) | T-003 |
| T-114a | Parameter-Schema: `image` (optional) und `[images]` zulassen, damit T-113 das Backend nicht bricht (ADR-020) | A3 | done ([PR #20](https://github.com/Acephali92/Drogendealer-Reboot/pull/20), 320 Tests) | T-101 |
| T-113 | `image`-Felder und `[images]`-Fallbacks in `parameters.toml`, Pfadprüfung in `verify.py` (ADR-020) | A2 | done ([PR #17](https://github.com/Acephali92/Drogendealer-Reboot/pull/17)) | T-114a |
| T-114 | API liefert `image` für Waren, Fahrzeuge, Ausrüstung, Schiffe aus `parameters.toml` (ADR-020) | A3 | done ([PR #25](https://github.com/Acephali92/Drogendealer-Reboot/pull/25), 328 Tests) | T-113 |
| T-115 | `GameImage`-Komponente mit Fallback-Kette, Kategorie-Platzhalter `_fallback.svg`, Mocks aus `parameters.toml` (ADR-020) | A4 | done ([PR #15](https://github.com/Acephali92/Drogendealer-Reboot/pull/15), 46 Tests) | – |
| T-117 | Clan-Ränge im Game Design auf technische Werte `GODFATHER…ASSOCIATE` umstellen (ADR-021) | A2 + A3 | done ([#27](https://github.com/Acephali92/Drogendealer-Reboot/pull/27), [#29](https://github.com/Acephali92/Drogendealer-Reboot/pull/29), [#30](https://github.com/Acephali92/Drogendealer-Reboot/pull/30)) | – |
| T-118 | Offene Fragen von A4 aus PR #13 (Laderaum, Kapazität ohne Fahrzeug, Reisedauer/-kosten, Clan-Rechte) | A2 | done (PO-Entscheidung, siehe T-119) | – |
| T-120 | Geldwäsche-Progression und Totalbeschlagnahme (ADR-023) inkl. B-11-Wert `npc.trader_threshold_base` = 0,45 | A2 + A5 | done ([#34](https://github.com/Acephali92/Drogendealer-Reboot/pull/34); Sim: 9 % der Durchschnittsspieler nach 90 Tagen unter Startkapital, Ziel ≤ 10 %) | – |
| T-121 | Datenmodell und API: Bargeld/Bankkonto getrennt, Wäsche (W0/W1/W3/W4), Kredithai, Beschlagnahme-Baustein, Journale `LaunderingEntry`/`GameEvent` (ADR-023, TD-024) | A3 | done ([#50](https://github.com/Acephali92/Drogendealer-Reboot/pull/50), 597 Tests; nachträglich von A1 auf `main` geprüft); W2/Betriebe folgt mit T-501 | T-120 |
| T-123 | Lücken aus dem DB-Review #40: Kern umgesetzt (G-1, G-2, G-3, G-3b, G-3c, G-6, G-10a: Journalkontext mit Tick/Korrelation/Akteur, `seq`, Marktjournal fail-closed mit Version); G-8 entschieden: Kette plus aufgeschobene Projektionsprüfung (`docs/database/DATA_MODEL.md` §7) | A3 | done ([#44](https://github.com/Acephali92/Drogendealer-Reboot/pull/44), 553 Tests, 0 Invarianten-Verstöße); G-4 und G-11 erledigt mit T-121 (#50); Rest mit den Aufgaben: G-5 → T-309, WorldTick/ParameterSet → T-104 | T-120 |
| T-124 | Kredithai-Betrag auf 2.000 € setzen: `loan_shark.amount = 200_000` (ADR-023, Änderung 2026-12-04); Kontrolllauf durch A5 | A2 → A3 → A5 | done (Wert [#55](https://github.com/Acephali92/Drogendealer-Reboot/pull/55), Kontrolllauf [#61](https://github.com/Acephali92/Drogendealer-Reboot/pull/61), Tests lesen Spielwerte aus den Parametern [#65](https://github.com/Acephali92/Drogendealer-Reboot/pull/65); `main` wieder grün) | – |
| T-122 | UI: Schwarz- und Weißgeld getrennt anzeigen, Kontrollrisiko sichtbar machen, Wäsche-Aktionen (ADR-023) | A4 | done ([#37](https://github.com/Acephali92/Drogendealer-Reboot/pull/37) Bargeld/Bank getrennt, [#58](https://github.com/Acephali92/Drogendealer-Reboot/pull/58) Geldwäsche-Seite, [#80](https://github.com/Acephali92/Drogendealer-Reboot/pull/80) Kontrollrisiko) | T-121 |
| T-119 | Umsetzung der T-118-Antworten: Laderaum in Volumeneinheiten (`goods.<id>.volume`, Rucksack `player.backpack_capacity` = 60 VE + `vehicles.<id>.capacity`; API-Felder `unitVolume`/`capacity` statt `unitWeightG`/`capacityG`); Reisedauer/-kosten aus Formeln F-TRV-01..03 statt fester Werte pro Verbindung; Clan-Rechte-Matrix laut `docs/game-design/clans.md` §3.1 | A3 (API, Vertrag) → A4 (UI) | todo | T-101 |
| T-116 | Bilder für Waren, Fahrzeuge, Waffen usw. einstellen (`frontend/public/images/`) | Product Owner | jederzeit | – |

## M2 – Reisen & Spielerfortschritt

| ID | Titel | Zuständig | Status | Abhängig von |
|----|-------|-----------|--------|--------------|
| T-201 | Reiseregeln und Fahrzeugwerte | A2 | done ([#73](https://github.com/Acephali92/Drogendealer-Reboot/pull/73), Schmuggel-XP bei Abfahrt [#76](https://github.com/Acephali92/Drogendealer-Reboot/pull/76)) | T-003 |
| T-202 | Reise-Endpunkte + lazy Auflösung + Tick-Auflösung | A3 | done ([#65](https://github.com/Acephali92/Drogendealer-Reboot/pull/65) Formeln, [#71](https://github.com/Acephali92/Drogendealer-Reboot/pull/71) Endpunkte: Reisen mit Polizeikontrolle, Bestechung, Beschlagnahme; 629 Tests, Migration ohne Drift) | T-201, T-106 |
| T-203 | Spielerstatus-Übergänge (IDLE, TRAVELING, …) | A3 (Review A2) | todo | T-202 |
| T-204 | Fahrzeugkauf und -verkauf (bisher nur `GET /vehicles`, `GET /vehicle-types`) | A3 → A4 | todo | T-201 |
| T-205 | Berufe: XP und Stufen der fünf Betätigungsfelder (F-PRF-01..03) in API und Oberfläche anzeigen; Domain-Funktionen in `backend/src/domain/professions.ts` vorhanden | A3 → A4 | todo | T-121 |

## M3 – MVP spielbar

| ID | Titel | Zuständig | Status | Abhängig von |
|----|-------|-----------|--------|--------------|
| T-301 | Login/Registrierung, Token-Refresh im Client | A4 | done (Ende-zu-Ende gegen das echte Backend mit `VITE_USE_MOCKS=off` geprüft: Registrierung, Login, Startstadt; A1 und A4, 2026-12-11/12) | T-004, T-107 |
| T-302 | Markt- und Handelsseite | A4 | done ([#72](https://github.com/Acephali92/Drogendealer-Reboot/pull/72); Ende-zu-Ende gegen das echte Backend bestätigt) | T-106 |
| T-303 | Reise- und Statusanzeige mit Countdown | A4 | done ([#80](https://github.com/Acephali92/Drogendealer-Reboot/pull/80), [#94](https://github.com/Acephali92/Drogendealer-Reboot/pull/94); Ende-zu-Ende mit Zeitraffer bestätigt: Kontrolle, Kooperieren, Beschlagnahme, Ankunft, Meldungen) | T-202 |
| T-125 | Startstadt-Wahl im Backend (Endpunkt, Regel laut Game Design) und Anbindung in der Oberfläche; ohne sie bekommt ein neues Konto keine Stadt und kann nicht handeln oder reisen (`NOT_IN_CITY`) | A2 (Regel) → A3 → A4 | done ([#84](https://github.com/Acephali92/Drogendealer-Reboot/pull/84): einmal frei unter den Erdstädten wählbar, Weltraum ausgeschlossen; per API gegen das echte Backend geprüft; Frontend angebunden [#82](https://github.com/Acephali92/Drogendealer-Reboot/pull/82)) | T-106, T-202 |
| T-126 | Echte Namen in `parameters.toml` (Städte, Drogen, Waffen, Rüstung, Crew, Fahrzeuge), ohne Marken und reale Personen (ADR-025) | A2 → A4 (UI-Texte mit alten Namen anpassen) | done ([#85](https://github.com/Acephali92/Drogendealer-Reboot/pull/85); Tests [#88](https://github.com/Acephali92/Drogendealer-Reboot/pull/88), Frontend-Texte [#87](https://github.com/Acephali92/Drogendealer-Reboot/pull/87)) | – |
| T-127 | Neue europäische Städte: Vorschlagsliste (Events, Datenlage), Bestätigung durch PO, dann Parameter (Entfernungen, Märkte, Polizei) und Balancing | A2 → PO → A2 + A5 → A3 (Schema ADR-024) | done ([#102](https://github.com/Acephali92/Drogendealer-Reboot/pull/102): 16 Erdstädte, 120 Entfernungen, ohne neue Schlüssel und ohne Migration; Backend-Prüfung [#98](https://github.com/Acephali92/Drogendealer-Reboot/pull/98), Simulation [#99](https://github.com/Acephali92/Drogendealer-Reboot/pull/99)/[#104](https://github.com/Acephali92/Drogendealer-Reboot/pull/104); von A1 auf der bestehenden Dev-Welt geprüft: Städte und Märkte angelegt, neue Startstadt wählbar, 776 Backend-Tests grün) | T-126 |
| T-128 | Reale Daten als Info: `data/real-world/` mit Abruf-Skript, Quelle, Abrufdatum, Lizenz (EUDA, Big-Mac-Index); API-Endpunkt; Anzeige mit Quelle im Spiel | A5 (Daten) → A3 (API) → A4 (UI); Lizenzprüfung A1 | done (Daten [#90](https://github.com/Acephali92/Drogendealer-Reboot/pull/90), [#104](https://github.com/Acephali92/Drogendealer-Reboot/pull/104); Endpunkt `GET /cities/:slug/facts` [#103](https://github.com/Acephali92/Drogendealer-Reboot/pull/103); Anzeige „Echte Zahlen“ [#100](https://github.com/Acephali92/Drogendealer-Reboot/pull/100). Lizenzprüfung A1 nach ADR-025 Punkt 7: Attribution ungekürzt, Lizenzlink, Hinweis „kein Einfluss aufs Spiel“. EUDA-Daten fehlen weiter, weil kein Lizenzbeleg abrufbar ist) | – |
| T-129 | Echte Großevents: Kalender mit realen Terminen im Repo, Spielwirkung über das Ereignissystem (Nachfrage A5, Polizei A2), Simulationsnachweis; Anzeige aktiver Events | A2 + A5 → A3 → A4 | done (Parameter [#108](https://github.com/Acephali92/Drogendealer-Reboot/pull/108), Simulation [#99](https://github.com/Acephali92/Drogendealer-Reboot/pull/99), Backend T-131 [#116](https://github.com/Acephali92/Drogendealer-Reboot/pull/116), Anzeige T-132 [#119](https://github.com/Acephali92/Drogendealer-Reboot/pull/119); Heat-Zerfall mit π_eff folgt in T-133) | T-127, T-502 |
| T-131 | Kalender-Events im Backend: Wirkung im Tick nach F-CTY-04 (Nachfrage-Faktor auf M_d, π_eff = min(1; π·police), Datum in Europe/Berlin zum Tick-Beginn), Journal/Ticker-Meldung bei Beginn, read-only Endpunkt für aktive und kommende Events; Tests inkl. Osterversatz und Jahreswechsel | A3 | done ([#116](https://github.com/Acephali92/Drogendealer-Reboot/pull/116): Domain `calendar.ts` als einzige Quelle, Golden-Vektoren aus verify.py, Nachfrage beim Handel, π_eff bei Kontrollen, Ticker `CALENDAR_EVENT_STARTED`, `GET /calendar-events`; Anzeige-Regel [#117](https://github.com/Acephali92/Drogendealer-Reboot/pull/117); keine Migration) | T-129 |
| T-132 | Anzeige aktiver und kommender Großevents (Stadtübersicht, Reiseplanung), Hinweis auf erhöhte Polizeipräsenz | A4 | done ([#119](https://github.com/Acephali92/Drogendealer-Reboot/pull/119): Feld „Großevents“ in der Stadtübersicht, Hinweis in der Reiseplanung, nur qualitativ nach F-CTY-04) | T-131 |
| T-133 | Heat-Zerfall F-CTY-01 im Backend: H·(1−δ0·(1−d·π))^n, lazy und stückweise je Kalendertag (π_eff ändert sich mit T-131 tageweise); bitgleich zur Simulation (`heatDecay`), Golden-Vektoren aus verify.py. Gefunden von A3 (2026-12-14): Heat steigt bisher nur und sinkt nie | A3 (Abstimmung A5) | done ([#128](https://github.com/Acephali92/Drogendealer-Reboot/pull/128), TD-032; Regel und EX-CTY-07 [#122](https://github.com/Acephali92/Drogendealer-Reboot/pull/122)) | T-131 |
| T-134 | **Deadlock Handel ↔ Tick-Job beheben:** Handel sperrt Player → MarketState, der Tick-Job (papersStep) MarketState → Player; vom DB-Reviewer am 2026-12-15 als 40P01 nachgestellt. Lösung: jeder zustandsändernde Spielzug nimmt `pg_advisory_xact_lock_shared(TICK_LOCK_KEY)` als ersten Lock, der Tick-Job behält den exklusiven. Nebenläufigkeitstest (Handel parallel zum Tick) als Regression; dokumentierte Sperrreihenfolge im Code | A3 (Review DB-Reviewer) | done ([#131](https://github.com/Acephali92/Drogendealer-Reboot/pull/131), TD-033; UTC je Sitzung) | – |
| T-135 | **Neue Ware Crack** (ADR-027, Schwerpunkt Frankfurt): Werte und Stadtprofile (A2, mit verify-Beispiel), Balance-Check (A5), Katalog und Golden-Vektoren (A3), Anzeige mit Bild-Fallback (A4); Bild nur lizenzgeprüft (ADR-025 Punkt 7) | A2 → A5 → A3 → A4 | todo – nicht M3-blockierend | – |
| T-136 | **Schwarzfahren für Einsteiger** (F-TRV-07, ADR-027 Nachtrag 2026-12-30): Backend – bei der Abfahrt mit der Bahn bis Schmuggel-Level 5 Wahl Ticket/Schwarzfahren, Erwischt-Wurf je Segment mit Journal und RNG-Schlüssel, Zeitverlust („in der Pampa ausgesetzt“), keine Geld-/Heat-Folgen; Golden-Vektoren aus verify.py (EX-TRV-05); UI – Auswahl bei der Abfahrt, Meldung beim Erwischtwerden | A3 → A4 | todo | Regel [#172](https://github.com/Acephali92/Drogendealer-Reboot/pull/172), Balance [#173](https://github.com/Acephali92/Drogendealer-Reboot/pull/173) |
| T-130 | Hinweis auf Neustart in der Schuldenfalle: **keine eigene Neustart-Funktion** (PO 2026-12-12). Steckt ein Spieler in der Schuldenfalle (B-14: offene Kredithai-Schuld, kein Geld für Handel), zeigt die Oberfläche einen dezenten, humorvollen Hinweis: Neuanfang geht über Konto löschen und neu registrieren (ADR-017). Kein Druck, kein Dauerbanner. | A2 (Bedingung + Text, Ton ADR-025) → A4 (Anzeige); A3 nur, falls die Bedingung nicht aus vorhandenen API-Feldern ableitbar ist | done (Regel F-ML-11 [#112](https://github.com/Acephali92/Drogendealer-Reboot/pull/112), Anzeige [#113](https://github.com/Acephali92/Drogendealer-Reboot/pull/113): beide PO-Texte im Wechsel, beim Übergang in die Falle, höchstens alle 7 Tage, Datenschutzerklärung ergänzt) | T-306 |
| T-304 | Rangliste (Vermögen) – Endpunkt + Seite | A3 + A4 | done: Backend Nettovermögen F-GLB-03 mit `me` ([#138](https://github.com/Acephali92/Drogendealer-Reboot/pull/138), TD-034), Takt-Cache ([#140](https://github.com/Acephali92/Drogendealer-Reboot/pull/140)); Seite (#121), Reiter „Nettovermögen“ ([#139](https://github.com/Acephali92/Drogendealer-Reboot/pull/139)); Clan-Wertung folgt mit F-CLN-10 | T-106 |
| T-305 | Altersbestätigung bei Registrierung (Pflichtfeld, Zeitpunkt speichern) + `age-de.xml` (ADR-013) | A3 Backend (`User.ageConfirmedAt` Pflicht seit Datenmodell v2) · A4 UI (Registrierung) und `frontend/public/age-de.xml` | done | T-004 |
| T-306 | Konto löschen und Datenexport durch den Spieler (ADR-015) | A3 Backend (Pseudonymisierung nach ADR-017 seit #44, Journale bleiben) · A4 UI (`PrivacyPanel`) | done | T-004 |
| T-307 | Seiten Impressum/Datenschutz mit Platzhalter-Konfiguration, keine echten Daten im Repo (ADR-015) | A4 | todo | T-006 |
| T-308 | ~~Satirischer Ton: Namensliste Städte/Waren/Ereignisse (ADR-013)~~ | A2 | verworfen: ersetzt durch echte Namen (ADR-025, T-126) | – |
| T-309 | Clan-Kasse mit Journal + Wahl eines neuen Paten (ADR-018): Wahlregeln A2, Schema + API A3, UI A4 | A2 → A3 → A4 | A3 review ([#165](https://github.com/Acephali92/Drogendealer-Reboot/pull/165); Wahl, Misstrauensvotum, Sperren, Inaktivität; TD-038; DB-Entwurf #68); UI A4 offen; Ein-/Auszahlungen, Austritt, Ausschluss mit T-402 | T-306 |

## F – Fairness & Anti-Bot (ADR-026), parallel; T-803 bis T-806 sind Release-Blocker für M6

Reihenfolge: zuerst die Regeln (T-801) und die Simulation (T-802). Danach können Backend (T-803 bis T-806) und Frontend (T-807) parallel laufen. Die Abnahme mit einem Test-Bot kommt zuletzt (T-808). Verwandt ist T-404 (Missbrauchs- und Neulingsschutz).

| ID | Titel | Zuständig | Status | Abhängig von |
|----|-------|-----------|--------|--------------|
| T-801 | **Spielregeln:** (a) Marktwissen nach ADR-027: Ruf der Stadt aus dem Stadtprofil (Texte, Klischee-Treue), Tendenz für andere Städte (Verzögerung, Stufen), Erinnerung, Ortskenntnis (Aufbau, Wirkung), Clan-Notizbuch; Ersatz für die Bestpreis-Übersicht. Preisbänder verworfen. (b) Türsteher-Kontrolle: Thema, Häufigkeit und Tageshöchstwert, barrierefreie Alternative, keine Spielwirkung bei richtiger Lösung. (c) Texte der Stufen „gebremst“ und „unter Prüfung“ | A2 | done ([#133](https://github.com/Acephali92/Drogendealer-Reboot/pull/133): `fairness.md` F-FAIR-*, Ruf/Tendenz/Ortskenntnis in `parameters.toml`) | ADR-026 |
| T-802 | **Simulation:** (a) Spielerprofile ohne Fernsicht auf Preise, nur Ruf, Tendenz, Erinnerung und Ortskenntnis nach T-801; Balancing-Ziele neu belegen; Klischee-Treue und Sättigung der Klischee-Routen bei vielen Spielern messen. (b) Profil „Bot“ (rund um die Uhr, optimale Routen), um seinen Vorsprung in der Rangliste zu beziffern; daraus Empfehlungen für die Grenzen in T-804 und T-805 | A5 (+ A2) | todo | T-801 |
| T-803 | **Markt-API nach ADR-026:** `GET /cities/:slug/market` und `/market/quote` genau nur in der aktuellen Stadt, sonst Ruf und Tendenz nach T-801/ADR-027; `/market/overview` ersetzen. Breaking Change nach ADR-011 (Nachtrag): A1 gibt frei, A4 wird vorab informiert; Vertrag im selben PR | A3 | todo – **Release-Blocker M6** | T-801 |
| T-804 | **Ratenbegrenzung:** gleitende Fenster pro Konto und pro IP, je Aktionsart (Handel, Reisen, Listen, Anmeldung); Speicher hinter einer Schnittstelle (jetzt im Arbeitsspeicher, später Redis); Grenzen als Betriebs-Konfiguration; Antworten je Takt zwischenspeichern (ETag); alle Listen nur seitenweise mit Höchstwert | A3 | done ([#140](https://github.com/Acephali92/Drogendealer-Reboot/pull/140), TD-035) – **Release-Blocker M6** | – |
| T-805 | **Verhaltenssignale und Verdachtsstufen:** serverseitige Kennzahlen (Regelmäßigkeit der Abstände, Aktivitätsstunden, unmögliche Reaktionszeiten); Rohdaten ≤ 7 Tage, danach nur Kennzahlen, Löschung mit dem Konto; Stufen bremsen → Türsteher → „unter Prüfung“ (aus der Rangliste); Verdachtsliste und Sperre für den Betreiber (Skript oder geschützter Endpunkt); Migration mit Beratung durch den DB-Reviewer | A3 (+ DB-Reviewer) | todo – **Release-Blocker M6** | T-804, T-802 |
| T-806 | **Türsteher-Kontrolle technisch:** selbst gehostet, serverseitig geprüft, ohne Drittanbieter; Endpunkte und Vertrag (geplant im API-CONTRACT, #149); Dialog im Frontend fertig (#150) | A3 → A4 | todo – **Release-Blocker M6** | T-801, T-805, **echte Spielgrafiken** (Waren, Fahrzeuge, Waffen; Herkunft und Lizenz entscheidet der PO, ADR-025 Punkt 7) |
| T-807 | **Frontend:** Ruf der Stadt, Tendenz, Erinnerung, Ortskenntnis und Clan-Notizbuch statt Fernpreisen (ADR-027); Umgang mit 429 (`Retry-After`) und Prüfungen; Türsteher-Dialog barrierefrei; Rangliste mit „unter Prüfung“; Datenschutzerklärung um Verhaltenssignale ergänzen (Rechtsgrundlage, Frist) | A4 | todo | T-803, T-806 |
| T-807a | **Vorarbeit Abfrage-Takt:** Markt, Ticker und Online-Zahl einmal je Takt (Taktgrenze aus der Serverzeit, Zufallsversatz 5–60 s); `/me` und Meldungen 60 s, Reise 15 s, alle Intervalle mit Jitter; global staleTime 30 s; Warennamen aus den Stammdaten statt aus `/market/overview`. Ziel: von ~1.000 auf ~100–150 GET pro Stunde und Tab, Messung im PR | A4 | todo | – |
| T-808 | **Abnahme mit Test-Bot:** ein einfacher Skript-Bot gegen eine Testumgebung (Klick-Schleife, Preis-Crawler, Dauerbetrieb) muss gebremst bzw. erkannt werden; echte Testspiele ohne Fehlalarm; Teil des Sicherheits-Reviews T-604 | A1 (+ A3, A5) | todo | T-803 – T-807 |
| T-809 | **Marktwissen Backend (ADR-027):** Erinnerung (letzte genaue Preise je Spieler und Stadt, mit Zeitpunkt), Ortskenntnis (Aufbau durch Handel vor Ort), Clan-Notizbuch (Erinnerungen der Mitglieder), Ruf aus dem Stadtprofil, Tendenz nach T-801; Datenexport und Löschung mit dem Konto; Migration mit DB-Reviewer | A3 (+ DB-Reviewer) | todo | T-801, T-803 |

## M4 – M7 (Grobplanung, wird bei Erreichen von M3 verfeinert)

| ID | Titel | Zuständig | MS |
|----|-------|-----------|----|
| T-401 | Kampf, Ausrüstung, Crew inkl. Beute-Tageslimit und Vermögensband (`combat.md`; Regeln spezifiziert) | A2 → A3 → A4 | M4 |
| T-402 | Clans (Gründen, Einladen, fünf Ränge, Rechte-Matrix, Gebiete, Kriege, Abgaben; `clans.md`, Regeln spezifiziert); Kasse und Paten-Wahl in T-309 | A2 → A3 → A4 | M4 |
| T-403 | Nachrichten | A3 → A4 | M4 |
| T-404 | Missbrauchs- und Neulingsschutz | A2 + A3 | M4 |
| T-501 | Immobilien und Betriebe inkl. Geldwäsche W2 (`real-estate.md`, `money-laundering.md`) | A2 → A3 → A4 | M5 |
| T-502 | Spielereignisse (Ereignissystem; Grundlage für T-129) | A2 → A3 | M5 |
| T-503 | Sim-Engine Phasen P0–P5 laut `docs/balancing/MARKET_SIMULATION.md` §8 (ADR-012), inkl. CI `sim-fast` und nächtlichem `balance-check` | A5 | ab M1 (Start ab T-103) · Stand: Simulation nutzt die Backend-Domain; nächtlicher `balance-check` aktiv ([#61](https://github.com/Acephali92/Drogendealer-Reboot/pull/61)) |
| T-504 | Balancing-Bericht und Parameteranpassung | A5 + A2 | M5 |
| T-505 | Vermögensabhängige Geldsenken und Aufhol-Mechaniken (ADR-016) | A2 → A5 → A3 | M1/M5 |
| T-506 | NPC-Händler/-Gegner (N-1/N-2) mit Intensität k, gesteuert über Aktivitätskennzahlen mit Hysterese (ADR-016, R-4); Backend: täglicher Kennzahlen-Job + k als persistenter Weltzustand im Journal; Sim: Szenario S8-npc-handover | A2/A5 → A3 | M5 |
| T-507 | Langzeit-Wachstum der Journale: Partitionierung/Archivierung (ADR-016) | A3 | M5 |
| T-508 | Ranglisten für Zeiträume ohne Reset (Woche/Monat) | A2 + A3 + A4 | M5 |
| T-601 | ~~Hosting-Entscheidung~~ erledigt durch ADR-014; offen: Domain (Q10) | Product Owner | M6 |
| T-602 | VPS-Deployment laut ADR-014: Produktions-Compose, Caddy, GitHub-Actions-Deployment, Backups, Härtung, Monitoring. **Pflicht vor dem ersten Produktionsstart (TD-023):** `WORLD_EPOCH` und `GAME_SEED` als Secrets setzen; danach **nie mehr ändern**, sonst verweigert der Server den Start. Produktions-Postgres in **UTC** betreiben (`timezone = 'UTC'` bzw. `-c timezone=UTC`) und die Migrations-URL mit `options=-c timezone=UTC`, weil `prisma migrate deploy` ohne `withUtcSession` läuft (TD-032/TD-033, DB-Review T-134). API auf fremdem Origin: `Access-Control-Expose-Headers: Date` (T-807a). Ratenbegrenzung (T-804, TD-035): **eigene Produktionswerte** `RATE_LIMIT_<ART>_ACCOUNT`/`_IP` per env setzen und nicht veröffentlichen (im Code stehen nur Entwicklungswerte, ADR-026 Punkt 7); hinter Caddy `TRUST_PROXY=true`, sonst teilen sich alle die IP des Proxys. **Logs höchstens 7 Tage aufbewahren**: Das Request-Log enthält keine Client-IP mehr, aber Spieler-IDs (Agent 1). **Caddy-Zugriffslog** aus lassen (Standard) oder ohne Client-IP und ebenfalls höchstens 7 Tage; sonst stimmt die Datenschutzerklärung („ohne IP-Adresse“) nicht mehr (Hinweis A4). **`FINGERPRINT_SECRET`** (T-605) als Secret setzen und **nie ändern**, sonst werden alte Hashes unvergleichbar und die Mehrfachkonto-Erkennung reißt ab (wie bei `WORLD_EPOCH`/`GAME_SEED`). | A3 | M6 |
| T-603 | Impressum- und Datenschutz-Texte mit eigenen Angaben ausfüllen, kurze rechtliche Prüfung (Jugendschutz) | Product Owner | M6 |
| T-604 | Sicherheits-Review | A1 | M6 |
| T-605 | Löschfristen umsetzen (ADR-015, Nachtrag 2026-12-10): IP/User-Agent 7 Tage Klartext, danach nur HMAC-Hash 30 Tage, bei Kontolöschung sofort alles; Datenschutzerklärung ergänzen – **Release-Blocker** | A3 (Entwurf: DB-Reviewer) | done; Datenschutzerklärung durch A4 offen ([#154](https://github.com/Acephali92/Drogendealer-Reboot/pull/154), TD-037; dazu `CommandLog` nach 7 Tagen) | M6 |
| T-701 | Weltraum: Regeln und Parameter überprüfen (`space.md`, Raumhäfen, Schiffe, besondere Waren), Sim-Nachweis mit A5 | A2 + A5 | M7 |
| T-702 | Weltraum: Backend (Raumhafen-Reisen, Orte im Weltraum, Schiffe) | A3 | M7 |
| T-703 | Weltraum: Oberfläche | A4 | M7 |

---

## Integrationsplan (T-008)

Stand 2026-11-09: Zugriff funktioniert. Alle Agenten-Branches haben keine gemeinsame Vorgeschichte mit `main` und werden über `integrate/agent-N-*`-Branches (`--allow-unrelated-histories`) per PR gemergt. Neue Arbeit beginnt immer auf einem Branch von `main`.

Ursprünglich geplante Reihenfolge (A5 wurde vorgezogen, da reine Doku):

1. `claude/tender-mccarthy-dhr8kr` (A1, Steuerungsdokumente) wird Basis des Hauptbranches `main`.
2. Game Design (A2): `docs/game-design/`.
3. Backend (A3, `claude/nice-wright-ljm3zq`): `backend/`, `docker-compose.yml`. Root-README nach `backend/README.md` (T-007).
4. ~~Datenmodell-Änderungen (A5)~~ entfallen, Datenmodell bei A3 (ADR-022).
5. Frontend (A4, `claude/inspiring-ritchie-oaq48s`): `frontend/`, `docs/frontend/`, `.github/workflows/frontend.yml`.
6. Balancing/Simulation (A5, `claude/confident-bohr-6oed2u`): `docs/balancing/`, später `sim/`.

Jeder Schritt: PR gegen `main`, Review durch A1 nach dem Prozess unten.

## Review-Prozess (Agent 1)

Jeder PR wird geprüft auf:
1. Erfüllung der Akzeptanzkriterien bzw. des Task-Ziels
2. Änderungen nur im eigenen Ordner bzw. mit Zustimmung des Eigentümers (ADR-009)
3. Schemaänderungen nachvollziehbar dokumentiert (`docs/database/`, ADR-010); Migration enthalten
4. API-Änderungen im Vertrag dokumentiert (ADR-011)
5. Spielwerte aus der Parameterdatei, nicht im Code dupliziert; neue Parameter-Schlüssel kommen mit Schema-Anpassung im selben PR (ADR-024), CI des PRs grün
6. Tests vorhanden, CI grün, keine Secrets im Repo
7. Dokumente aktualisiert (TASKS.md-Status, ggf. neuer ADR)

Ergebnis: `approved` → Status `done` · `changes requested` → Status zurück auf `in progress`.
