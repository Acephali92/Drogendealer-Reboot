# Systemabhängigkeiten

> Verantwortlich: Agent 3. Zeigt, welche Spielsysteme aufeinander aufbauen und welche externen Zuarbeiten sie blockieren. Task-IDs aus [`TASKS.md`](../../TASKS.md). Stand: 2026-11-19.

## 1. Externe Zuarbeiten

| Von                   | Liefert                                                                                                                                                                                                | Status                                                                                                                                    | Blockiert                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Agent 2 (Game Design) | `docs/game-design/parameters.toml`, Formeln (`F-*`), Golden Vectors (`verify.py`)                                                                                                                      | ✅ in `main`; Laden (T-101), Datenmodell v2 und Formeln (T-103) umgesetzt                                                                 | – (T-104 und T-106 sind freigeschaltet)                        |
| Agent 2               | Regeln für Reisen und Fahrzeuge, Kampf, Clans/Wahl, NPCs, Immobilien, Ereignisse                                                                                                                       | offen                                                                                                                                     | T-201 ff., T-309, T-401, T-501, T-502, T-506                   |
| Agent 5 (Datenbank)   | Review jeder Schemaänderung, Vorschläge in [DATA_MODELS §6](DATA_MODELS.md#6-offene-schema-vorschläge-warten-auf-review-durch-agent-5)                                                                 | angefragt                                                                                                                                 | jede neue Migration, T-306, T-104, Idempotenz, Inventarjournal |
| Agent 5 (Balancing)   | Bestätigung der Domain-Schnittstellen (`marketTick`, `buyCost`, `deriveRng`, …), Umstellung der Simulation auf Importe (ADR-012)                                                                       | angefragt (T-103)                                                                                                                         | Signaturen der Regelfunktionen                                 |
| Agent 5 (Daten)       | `data/real-world/*.json` (Einwohner, Big-Mac-Index) mit Quelle und Lizenz; nur lesend, nur Anzeige (ADR-025)                                                                                           | ✅ in `main`; `GET /cities/:slug/facts` (T-128)                                                                                           | – (Schlüssel der 8 neuen Städte vorläufig bis T-127)           |
| Agent 2 + Agent 5     | Kalender-Events `[calendar_events.*]` (F-CTY-04): Termine, Polizeifaktor (A2), Nachfragefaktoren (A5); Anzeige nur qualitativ (A2)                                                                     | ✅ in `main`; Wirkung in Handel und Kontrollen, Ticker, `GET /calendar-events` (T-131)                                                    | Heat-Zerfall mit π_eff (T-133), Razzien (T-501)                |
| Agent 2 + Agent 5     | Heat-Zerfall stückweise je Kalendertag (F-CTY-01 mit π_eff): Regel und EX-CTY-07 in verify.py (A2, #122); Simulation auf den Domain-Kern `heatDecaySegments` umstellen, balance-check neu rechnen (A5) | ✅ Regel und EX-CTY-07 in `main` (#122); Backend T-133 im PR (TD-032, Golden-Raster); Sim-Umstellung als eigener PR von A5 nach dem Merge | PR T-133                                                       |
| Agent 2 + Agent 4     | Nettovermögen F-GLB-03 mit Kredithai-Restschuld und EX-GLB-03 (A2, #122); Ranglisten-Seite mit `me`, `updatedAt` und negativen Werten (A4, #121/#123)                                                  | Backend T-304 im PR (TD-034); Clan-Rangliste weiter vorläufig (Regel offen bei A2)                                                        | PR T-304                                                       |
| Agent 4               | Vertragsänderung T-804: 429-Format mit `Retry-After`, `updatedAt` = Takt-Beginn, ETag/304, `/players/online` seitenweise (vorab informiert, A1 freigegeben)                                            | im PR T-804 (TD-035)                                                                                                                      | Anzeige bei 429, Abfragetakt (T-807a)                          |
| Agent 4 (Frontend)    | Bestätigung der Vertragsabweichungen                                                                                                                                                                   | offen                                                                                                                                     | T-107                                                          |
| Agent 1               | Integration in `main`, Freigaben                                                                                                                                                                       | laufend                                                                                                                                   | Merge                                                          |

## 2. Interne Abhängigkeiten (Aufbaureihenfolge)

```
                    ┌──────────────────────────────┐
                    │ Parameter laden (T-101) ✅   │◄── parameters.toml (A2)
                    └──────────────┬───────────────┘
                                   ▼
 Domain-Basis ✅ ──► Regelfunktionen (T-103) ✅ ──► Seed-Daten (T-102)
 (rng, money, time)          │                        │
                             ▼                        ▼
            Zeit/Tick-System (T-104) ✅
                    │
       ┌────────────┼────────────────┬─────────────────────┐
       ▼            ▼                ▼                     ▼
  Markt-Tick   Handel (T-106) ◄── Idempotenz + Inventarjournal (A5)
                    │
                    ▼
            Reisen + Status (T-202/203) ◄── Fahrzeugregeln (A2)
                    │
       ┌────────────┼────────────────┐
       ▼            ▼                ▼
   Kampf (T-401)  Clans (T-402/309)  Ranglisten (T-304/508)
       │            │
       └─────┬──────┘
             ▼
   NPCs (T-506), Ereignisse (T-502), Immobilien (T-501), laufende Kosten
```

## 3. Abhängigkeiten je System

| System                       | Braucht                                                                    | Wird gebraucht von                                          |
| ---------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Auth/Konten ✅               | –                                                                          | alles Authentifizierte                                      |
| Domain-Basis ✅              | –                                                                          | alle Regeln, Simulation (A6)                                |
| Parameter                    | A2-Datei, Domain-Basis                                                     | alle Regeln, Seed, Tick                                     |
| Zeit/Tick                    | Parameter (Tick-Länge), `WorldTick`                                        | Markt, Reisen, Status, NPCs, Ereignisse, laufende Kosten    |
| Markt/Preise                 | Parameter, Formeln, Preisjournal ✅                                        | Handel, NPC-Händler, Ranglisten (Vermögen inkl. Waren)      |
| Handel                       | Markt, Inventar, Geldjournal, Idempotenz                                   | Reisen (Kapazität), Kampf (Beute)                           |
| Inventar                     | Waren, Kapazitätsregeln, Inventarjournal                                   | Handel, Reisen, Kampf                                       |
| Reisen/Status                | Tick, Fahrzeuge, Städte                                                    | Kampf (Ort), Ereignisse, Polizeikontrollen                  |
| Kampf                        | Status, Ausrüstung, Geld/Inventar                                          | Ranglisten, Ticker                                          |
| Clans                        | Spieler, Clan-Kasse + Journal, Tick und `lastSeenAt` für Wahlen (T-309) ✅ | Ranglisten, Kampf (Gruppen), Kontolöschung (Wahl des Paten) |
| NPCs                         | Tick, Markt, Kampf, Aktivitätskennzahlen (k)                               | Balancing                                                   |
| Immobilien / laufende Kosten | Geldjournal, Tick                                                          | Geldsenken (T-505)                                          |
| Kontolöschung (ADR-017)      | Restrict auf Journale, Pseudonymisierung                                   | Datenschutz-Release                                         |

## 4. Risiken aus den Abhängigkeiten

1. **Kritischer Pfad jetzt über Agent 5.** Parameter und Formeln liegen vor (T-101 erledigt). Seed-Daten (T-102) und Markt (T-103/T-104) brauchen aber die Schema-Entscheidungen B-9 bis B-15: Schwarz-/Weißgeld, Heat pro Stadt, Volumen statt Gramm, Waren- und Stadtattribute, Bestände als Float, Clan-Ränge.
2. **Schema-Engpass über Agent 5.** Idempotenz, Inventarjournal und Tick-Tabelle sind Voraussetzung für sichere Schreibaktionen. Ohne Review keine Migration.
3. **Signaturen der Domain-Funktionen.** Werden sie geändert, nachdem die Simulation sie importiert, muss Agent 5 nachziehen (ADR-012). Deshalb vorher abstimmen. Für T-103 sind sie angekündigt.
4. **Dauerhafte Welt (ADR-016).** Jede Parameter- oder Schemaänderung trifft eine laufende Welt. Migrationen müssen Daten erhalten; Parameteränderungen brauchen später eine Versionierung.
