# Bildliste – welche Bilder das Spiel braucht

Stand: 2026-12-26. Fehlt ein Bild, zeigt das Spiel automatisch den Platzhalter der Kategorie.

## Anforderungen an jedes Bild

- **Format:** WebP (bevorzugt), PNG oder SVG
- **Größe:** quadratisch, **512 × 512 Pixel**, höchstens **300 KB**, am besten transparenter Hintergrund
- **Stil:** comicartig und satirisch (ADR-013)
- **Nicht erlaubt:** realistische Drogen- oder Konsumdarstellungen, echte Markenlogos (auch nicht auf Autos oder Waffen), reale Personen
- **Rechte:** nur eigene Bilder oder Bilder mit freier Lizenz. Bei fremden Bildern Quelle und Lizenz angeben, sie kommen in [`QUELLEN.md`](QUELLEN.md).
- **Dateiname:** genau wie in den Tabellen unten

So lädst du sie hoch: siehe [`README.md`](README.md), Abschnitt „Bilder hochladen“.

## Waren – liefert der Product Owner (Ordner `goods/`)

| ☐ | Datei | Ware |
|---|-------|------|
| ☐ | `gras.webp` | Cannabis |
| ☐ | `haschisch.webp` | Haschisch |
| ☐ | `pilze.webp` | Psilocybin-Pilze |
| ☐ | `speed.webp` | Speed |
| ☐ | `ecstasy.webp` | Ecstasy |
| ☐ | `lsd.webp` | LSD |
| ☐ | `kokain.webp` | Kokain |
| ☐ | `heroin.webp` | Heroin |
| ☐ | `crack.webp` | Crack |
| ☐ | `sternenstaub.webp` | Sternenstaub (Weltraumware, frei erfunden) |
| ☐ | `mondkristall.webp` | Mondkristall (Weltraumware) |
| ☐ | `marsmoos.webp` | Marsmoos (Weltraumware) |
| ☐ | `nullgrav.webp` | Nullgrav-Kapseln (Weltraumware) |

## Waffen – liefert der Product Owner (Ordner `weapons/`)

| ☐ | Datei | Waffe |
|---|-------|-------|
| ☐ | `messer.webp` | Messer |
| ☐ | `pistole.webp` | Pistole |
| ☐ | `mp.webp` | Maschinenpistole |
| ☐ | `sturmgewehr.webp` | Sturmgewehr |

## Fahrzeuge – sucht Agent 4 (Ordner `vehicles/`), erledigt mit #176 (Fluent Emoji, MIT)

| ☐ | Datei | Fahrzeug |
|---|-------|----------|
| ☑ | `kleinwagen.webp` | Kleinwagen |
| ☑ | `transporter.webp` | Transporter |
| ☑ | `sportwagen.webp` | Sportwagen |
| ☑ | `lkw.webp` | LKW |

## Noch offen, wer sie liefert

| ☐ | Ordner | Datei | Objekt |
|---|--------|-------|--------|
| ☐ | `armor/` | `lederjacke.webp` | Lederjacke |
| ☐ | `armor/` | `weste.webp` | Schutzweste |
| ☐ | `armor/` | `plattenweste.webp` | Plattenweste |
| ☐ | `crew/` | `schlaeger.webp` | Schläger |
| ☐ | `crew/` | `profi.webp` | Profi |
| ☑ | `ships/` | `shuttle.webp` | Shuttle (Raumschiff) |
| ☑ | `ships/` | `frachter.webp` | Frachter (Raumschiff) |
| ☑ | `ships/` | `kreuzer.webp` | Kreuzer (Raumschiff) |

Die Zuordnung Objekt → Datei steht in `docs/game-design/parameters.toml` (Feld `image`). Diese Liste ist nur eine Übersicht; kommt ein neues Objekt dazu, gilt `parameters.toml`.
