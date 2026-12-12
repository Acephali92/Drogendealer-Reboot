# PROJECT.md – Drogendealer-Reboot

> Gepflegt von Agent 1 (Project Director). Stand: 2026-12-12, Revision 3 (Umfang nach ADR-016 bis ADR-025).
> Revision 2 ersetzt das ursprüngliche Single-Player-Platzhalterkonzept: Der Product Owner hat
> gegenüber Agent 2 und Agent 3 ein **Echtzeit-Mehrspieler-Browsergame** festgelegt (siehe ADR-006).

## 1. Vision

Ein **Echtzeit-Mehrspieler-Browsergame mit persistenter Welt in echten europäischen Städten** für Erwachsene (ab 18), mit realen Fakten und Großevents (ADR-025). Spieler handeln mit Waren zwischen
Städten, reisen mit Fahrzeugen, kämpfen gegeneinander, schließen sich zu Clans zusammen und
konkurrieren in Ranglisten. Märkte reagieren serverseitig in festen Zeitschritten (Ticks) auf
Angebot, Nachfrage und Ereignisse. Jede wirtschaftliche Veränderung ist nachvollziehbar.

Das Spiel hat eine **eigenständige Umsetzung**: eigene Texte, Grafiken, Namen und Musik. Es werden
keine geschützten Inhalte (Namen, Texte, Grafiken, Musik) aus bestehenden Spielen übernommen.

## 2. Kern-Loop (Entwurf, maßgeblich sind die Spielregeln von Agent 2)

```
Einloggen ─► Markt in aktueller Stadt prüfen ─► Kaufen / Verkaufen
    ▲                                                │
    │                               Reise starten (dauert echte Zeit, Timer)
    │                                                │
    └── Rangliste / Clan / Kampf ◄── Ankunft, Ereignisse, Markt-Ticks
```

- Zeitmodell: serverseitige **Echtzeit-Ticks** (Tick-Länge laut Parameterdatei von Agent 2; aktueller Entwurf: 10 min).
- Aktionen mit Dauer (Reisen, Krankenhaus, Haft …) speichern Endzeitpunkte und werden lazy aufgelöst.
- **Dauerhafte Welt:** keine Neustarts, keine Saisons mit Reset. Anfangs nur wenige Spieler pro Server (ADR-016).

## 3. Zielplattform & Technik

- Browser (Desktop, Mobile responsiv), Spieloberfläche auf Deutsch, i18n-fähig.
- Server-autoritativ: Spiellogik und Zustand liegen im Backend, der Client zeigt nur an und sendet Aktionen.
- Backend: Node.js + TypeScript, Fastify, Prisma, PostgreSQL. Frontend: React + TypeScript + Vite.
- Details: [ARCHITECTURE.md](ARCHITECTURE.md), Begründungen: [DECISIONS.md](DECISIONS.md).

## 4. Scope

### MVP (Meilenstein M3, siehe [ROADMAP.md](ROADMAP.md))
- Registrierung/Login mit Altersbestätigung, Spielerprofil, Konto löschen und Datenexport (ADR-013, ADR-015, ADR-017)
- Einmalige freie Wahl der Startstadt unter den Erdstädten (T-125)
- Echte europäische Städte, Waren, Marktpreise mit Tick-Aktualisierung und Preis-Historie (ADR-025)
- Kaufen/Verkaufen, Laderaum in Volumeneinheiten (Rucksack + Fahrzeug)
- Reisen mit Fahrzeugen (Echtzeit-Timer), Polizeikontrollen mit Bestechen/Kooperieren und Beschlagnahme der Ware (ADR-023)
- Schwarz- und Weißgeld getrennt, Bankkonto, Geldwäsche ohne Betriebe (W0/W1/W3/W4), Kredithai als Notanker
- Berufs-XP der fünf Betätigungsfelder (keine Klassen)
- Rangliste (Nettovermögen), Impressum/Datenschutz

### Danach
- **M4:** Kampf zwischen Spielern, Ausrüstung und Crew; Clans mit fünf Rängen, gemeinsamer Kasse, Paten-Wahl und Misstrauensvotum, Gebieten und Kriegen; Nachrichten; Neulingsschutz
- **M5:** Immobilien und Betriebe (inkl. Geldwäsche über Betriebe), NPC-Händler/-Kuriere/-Banden mit Rückbau bei wachsender Spielerzahl, Spielereignisse, vermögensabhängige Geldsenken und Aufhol-XP, Ranglisten nach Zuwachs, Archivierung der Journale
- **W (parallel):** weitere echte Städte (T-127: 8 neue, dann 16), reale Daten als Info mit Quellenangabe (T-128), echte Großevents mit Spielwirkung (T-129)
- **M6:** Betrieb auf eigenem VPS, Admin-Werkzeuge
- **M7 (nach Release):** Weltraum als Endgame (Raumhäfen, Schiffe, besondere Waren)

### Nicht-Ziele (vorerst)
- Native Apps, Echtgeld-Monetarisierung, Werbung (nicht kommerzielles Projekt, ADR-015)
- Realistische Darstellung oder Verherrlichung von Drogenkonsum; reale Personen und Marken (ADR-025; echte Städte und Events sind erlaubt)
- Reale Daten als Spielwerte: reale Zahlen erscheinen nur als Information, Spielwerte stehen ausschließlich in `parameters.toml` (ADR-025)
- Welt-Resets und Saisons (ADR-016)
- Übernahme geschützter Inhalte aus bestehenden Spielen

## 5. Rollenmodell (Agenten)

| Agent | Rolle | Eigentum (Ordner/Dokumente) | Session-Titel |
|-------|-------|------------------------------|---------------|
| Agent 1 | Project Director / Technical Lead | Root-Steuerungsdokumente, Root-`README.md`, `.github/` (gemeinsam) | „Agent 1 – Projektdirektor/Technischer Lead“ |
| Agent 2 | Game Designer (Spielregeln & Systemdokumentation) | `docs/game-design/` inkl. `parameters.toml` und Prüfskript `verify.py`; fachlich: Kampf, Clans, Geldwäsche, Immobilien, Weltraum, Reisen/Kontrollen (ADR-022) | „Spielregeln und Systemdokumentation“ |
| Agent 3 | Backend Developer | `backend/` inkl. Datenmodell (`backend/prisma/`), `docker-compose.yml`, `docs/api/`, `docs/database/` (ADR-022) | „Agent 3 – Backend-Entwickler“ |
| Agent 4 | Frontend / UI | `frontend/`, `docs/frontend/` | „Frontend-UI für Spieloberfläche“ |
| Agent 5 | Game Balancing & Simulation | `sim/`, `docs/balancing/`; fachlich: Wirtschaft, Preise, Markt, NPC-Marktverhalten, Progression (ADR-022) | „Game Balancing & Simulation Engineer“ |

Die frühere Rolle „Database Architect“ entfällt (ADR-022). Das Datenmodell verantwortet Agent 3.

### Agent 1 – Project Director / Technical Lead
- Gesamtarchitektur überwachen, Entwicklungsaufgaben definieren und verteilen
- Technische Entscheidungen dokumentieren (DECISIONS.md)
- Arbeitsergebnisse anderer Agenten überprüfen (Code-Reviews), Branches integrieren
- Konflikte zwischen Agenten auflösen, Abhängigkeiten zwischen Modulen koordinieren
- Sicherstellen, dass alle Komponenten zusammenpassen

Agent 1 implementiert **keine größeren Features** selbstständig, ohne die zuständigen Entwickler einzubeziehen.

### Schnittstellen zwischen Rollen (Kurzfassung)
- **Agent 2 → Agent 3/5:** Regeln und Zahlen stehen ausschließlich in Agent 2s Parameterdatei; Backend und Simulation lesen sie, kopieren sie nicht.
- **Datenmodell:** Agent 3 entwirft und setzt es um. Es gibt **ein** Schema (Prisma), keine parallele SQL-Schiene (ADR-010, ADR-022).
- **Agent 3 ↔ Agent 4:** Der API-Vertrag gehört Agent 3; Agent 4 liefert Anforderungen und mockt per MSW, bis Endpunkte existieren (ADR-011).

## 6. Arbeitsregeln für alle Agenten

1. **Arbeit nur über Tasks.** Jede Änderung gehört zu einer Task-ID aus [TASKS.md](TASKS.md). Keine Task → zuerst bei Agent 1 anfragen.
2. **Nur im eigenen Bereich schreiben** (Tabelle oben). Änderungen in fremden Ordnern nur nach Absprache mit dem Eigentümer.
3. **Architektur ist verbindlich.** Abweichungen von [ARCHITECTURE.md](ARCHITECTURE.md) nur über einen ADR in [DECISIONS.md](DECISIONS.md), freigegeben durch Agent 1.
4. **Ein Task, ein Branch, ein PR.** Commit-Messages referenzieren die Task-ID (z. B. `T-104: Marktpreis-Tick`).
5. **Review vor Merge.** Agent 1 prüft gegen Akzeptanzkriterien und Architekturregeln.
6. **Tests sind Pflicht** für Spiellogik, API-Endpunkte und Datenbank-Constraints.
7. **Konflikte** (Zuständigkeit, Schnittstellen, widersprüchliche Änderungen) werden an Agent 1 eskaliert; Entscheidung wird in DECISIONS.md festgehalten.
8. **Status aktuell halten.** Wer einen Task übernimmt, setzt Status und Zuständigkeit in TASKS.md.
9. **Neue Parameter-Schlüssel samt Schema in einem PR (ADR-024).** Wer `parameters.toml` um Schlüssel erweitert, passt im selben PR `backend/src/domain/parameters/schema.ts` an und erzeugt bei Bedarf die Golden Vectors per Skript neu. Merge nur mit grüner Backend-, Sim- und Game-Design-CI.
10. **CI auf Arbeits-Branches nur über PRs.** Für frühes Feedback einen Entwurfs-PR (Draft) öffnen.

## Offene Fragen an den Product Owner

| # | Frage | Auswirkung | Status |
|---|-------|-----------|--------|
| Q1 | Spielkonzept | alles | ✅ geklärt: Echtzeit-Mehrspieler-Browsergame (ADR-006) |
| Q2 | Setting & Tonalität | Content, UI-Stil | ✅ ursprünglich satirisch-fiktiv (ADR-013); seit 2026-12-11 echte Namen, Städte und Events, reale Daten als Info (ADR-025) |
| Q3 | Zeitmodell | Backend, Game Design | ✅ geklärt: Echtzeit-Ticks (Länge per Parameter) |
| Q4 | Umfang Städte/Waren im MVP | Content | ✅ 8 echte Erdstädte im MVP (Agent 2, ADR-025); 8 weitere vom PO bestätigt (T-127) |
| Q5 | Weitere Agenten-Rollen | Task-Zuweisung | ✅ geklärt: Agenten 2–6 |
| Q6 | Zielgruppe / Altersfreigabe, Jugendschutz | Content, Texte, Rechtliches | ✅ ab 18, Altersbestätigung + Alterskennzeichnung (ADR-013) |
| Q7 | Sprache der Oberfläche | UI, i18n | ✅ Deutsch, i18n-vorbereitet |
| Q8 | Hosting/Betrieb (Server, Domain, Datenbank) | Deployment | ✅ eigener VPS in Deutschland, Docker Compose (ADR-014); Domain offen |
| Q9 | Rechtliches: Impressum, Datenschutzerklärung | Release | ✅ Privatperson, nicht kommerziell (ADR-015); Angaben trägt der Product Owner selbst ein |
| Q10 | Domain-Name und Absender-Adresse für E-Mails (Passwort-Reset) | Deployment | offen |
| Q11 | Spielerzahl & Welt-Resets | Balancing, Betrieb | ✅ anfangs wenige Spieler, keine Resets/Saisons (ADR-016) |
| Q13 | Was passiert mit einem Clan, wenn der Pate sein Konto löscht und noch Mitglieder da sind? | Game Design, Backend | ✅ Gemeinsames Clan-Guthaben; neuer Pate wird innerhalb des Clans gewählt (ADR-018). Wahlverfahren im Detail: Agent 2 |
| Q12 | Ab welcher Spielerzahl sollen NPC-Ausgleichsmechaniken zurückgefahren werden? | Game Design, Balancing | ✅ „Erst wenn genug Spieler regelmäßig online sind, um die Spielmechanik zu tragen“ (PO gegenüber Agent 6). Umsetzung über Kennzahlen statt fester Zahl, siehe ADR-016 Nachtrag |
