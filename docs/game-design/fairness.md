# Fairness und Marktwissen (ADR-026, ADR-027, T-801)

Dieses Dokument legt fest, was Spieler über Märkte wissen und woher, wie Missbrauch durch Bots gebremst wird und wie
die Spielprüfung („Türsteher-Kontrolle“) funktioniert. Leitlinie: **Ein Mensch und ein Crawler wissen gleich viel.**
Wissen entsteht durch Spielen, nicht durch Abfragen.

Präfix: `F-FAIR`. Parameter: `[reputation]`, `[trend]`, `[knowledge]`, Stadtsatz `city.<key>.reputation`.
Referenz: `tools/verify.py` (Abschnitt „Fairness und Marktwissen“), Beispiele EX-FAIR-01 … 03, INV-20, INV-21.

## 1. Überblick

| Quelle | Wer sieht es | Genauigkeit | Woher |
|---|---|---|---|
| Marktpreise vor Ort | wer in der Stadt steht | genau | ADR-026 – Handel und Handelsvorschau nur vor Ort |
| Ruf der Stadt (F-FAIR-01) | alle | Klischee ohne Zahlen | Stadtprofil `supply`/`demand`, Wohlstand |
| Tendenz (F-FAIR-02) | alle, feiner mit Ortskenntnis | 3 oder 5 Stufen, verzögert | Schnappschuss je Periode |
| Erinnerung (F-FAIR-03) | der Spieler selbst | genau, mit Alter | eigener letzter Besuch |
| Ortskenntnis (F-FAIR-04) | der Spieler selbst | wirkt auf die Tendenz | Handelstage vor Ort |
| Clan-Notizbuch (F-FAIR-05) | Clan-Mitglieder | genau, mit Alter und Name | Erinnerungen der Mitglieder |

Nicht vorgesehen (PO, ADR-027): Informant, Geheimtipps, globale Bestpreis-Übersicht.
Öffentlich bleiben Stammdaten, Großevents (qualitativ, F-CTY-04) und reale Daten (ADR-025).

## 2. Ruf der Stadt

**F-FAIR-01 – Ruf aus dem Stadtprofil**

Der Ruf wird nur aus `parameters.toml` abgeleitet, es gibt keine zweite Liste. Für jede Erdware $g$ einer Erdstadt
$c$ gilt mit den Profil-Multiplikatoren $m_s$ (`supply`) und $m_d$ (`demand`), fehlend = 1:

```math
q_{c,g} = \frac{m_d}{m_s}, \qquad \frac{P^*_{c,g}}{P_{base,g} \cdot W_c^{\omega}} = q_{c,g}^{\,\varepsilon} \quad \text{(F-ECO-07)}
```

| Klasse | Bedingung (in dieser Reihenfolge) | Baustein |
|---|---|---|
| an jeder Ecke | $m_s \ge$ `reputation.ecke_min` (1,4) **und** $m_d \ge 1{,}4$ | „{waren} an jeder Ecke“ |
| spottbillig | $q \le$ `reputation.spottbillig_max_q` (0,5) | „{waren} spottbillig“ |
| billig | $q \le$ `reputation.billig_max_q` (0,8) | „{waren} günstig“ |
| sündhaft teuer | $q \ge$ `reputation.suendhaft_min_q` (2,0) | „{waren} sündhaft teuer“ |
| teuer | $q \ge$ `reputation.teuer_min_q` (1,25) | „{waren} gefragt und teuer“ |
| – | sonst | kein Klischee |

„An jeder Ecke“ beschreibt viel Umsatz bei normalem Preis: Das Profil hebt Angebot und Nachfrage zugleich (Berlin).

Der Ruf einer Stadt besteht aus diesen Zeilen in fester Reihenfolge:

1. je Klasse (Ecke, spottbillig, billig, teuer, sündhaft) eine Zeile mit allen Waren der Klasse in TOML-Reihenfolge,
   verbunden als „A, B und C“ (Anzeigenamen aus `goods.<key>.name`);
2. eine Wohlstandszeile, weil $W^{\omega}$ alle Preise einer Stadt hebt: „Teures Pflaster“ bei
   $W \ge$ `reputation.wealth_expensive_min` (1,5), „Billiges Pflaster“ bei $W \le$ `reputation.wealth_cheap_max` (0,9);
3. der Stadtsatz `city.<key>.reputation` – Lokalkolorit, **ohne Preisaussage**.

Die Bausteine stehen in `[reputation.phrases]`. Ton nach ADR-025: humorvoll, keine Marken, keine realen Personen.
Events wirken nicht auf den Ruf. Der Ruf ändert sich nur, wenn sich das Stadtprofil ändert.

**Prüfungen.** INV-20 (Klischee-Treue): Für jede Ware werden die 16 Städte nach $P^*$ sortiert. „billig“ und
„spottbillig“ verlangen Rang ≤ 6, „teuer“ und „sündhaft teuer“ Rang ≥ 11. INV-21 (Ruf-Texte):

- Kein Stadtsatz enthält ein Preiswort („billig“, „günstig“, „teuer“, „gefragt“, „Pflaster“ usw.).
- Jeder Baustein enthält `{waren}` und nur Wörter seiner Richtung.

So kann kein Text „billig“ sagen, wenn $q$ das nicht hergibt. Die Treue im laufenden Markt (z. B. Amsterdam-Cannabis
in den meisten Takten unter den billigsten Städten) misst Agent 5 in T-802.

**EX-FAIR-01 – Ruf aus den heutigen Profilen**

| Stadt | Ruf |
|---|---|
| Amsterdam | Cannabis, Haschisch, Psilocybin-Pilze und Ecstasy spottbillig · Die Coffeeshop-Hauptstadt – hier riecht sogar die Gracht entspannt. |
| Berlin | Speed und Ecstasy an jeder Ecke · Die Nacht ist lang, die Schlange vor dem Club noch länger. |
| München | Cannabis und Haschisch gefragt und teuer · Kokain sündhaft teuer · Teures Pflaster · Hier dealt man im Trachtenjanker und rechnet in Maß. |
| Wien | Speed und Kokain gefragt und teuer · Walzer, Kaffeehaus und eine Prise Melancholie. |

Seit T-135 hat jede Erdstadt mindestens ein Klischee. Wien bekam dafür `demand` 1,3 bei Kokain und Speed,
Frankfurt-Heroin `supply` 2,0 („Heroin-Quelle“). Neu kam Crack hinzu (Frankfurt spottbillig, Paris teuer). Den Ruf
aller 16 Städte zeigt `reputation(<stadt>)` in `tools/verify.py`; EX-FAIR-01 zeigt vier davon.

## 3. Tendenz

**F-FAIR-02 – Verzögerte Tendenz relativ zum Normalpreis**

Für jede Stadt $c$ und Ware $g$ gibt es zu festen Tick-Grenzen einen Schnappschuss des Verhältnisses

```math
r = \frac{P_{c,g}(s)}{P^*_{c,g}}
```

- $P(s)$ ist der Marktpreis nach F-ECO-06 im Zustand **nach** Tick $s$, also der Referenzpreis vor dem Spread.
- $P^*$ ist der Gleichgewichtspreis F-ECO-07 **ohne Events**. Während eines Kalender-Events (F-CTY-04) oder eines
  zufälligen Ereignisses (F-ECO-09) zeigt die Tendenz also „teurer als sonst“, passend zum öffentlichen Event-Hinweis.
  Ruf und Tendenz zusammen ergeben das Bild: „München: Kokain sündhaft teuer“ und „gerade billiger als sonst“
  heißt immer noch teuer.

Gezeigt wird zum aktuellen Tick $t$ mit der Periode $p$ der Schnappschuss

```math
s(t) = \Big(\Big\lfloor \tfrac{t}{p} \Big\rfloor - 1\Big) \cdot p, \qquad \text{Alter } t - s \in [p,\ 2p - 1]
```

Bei $s < 0$ gibt es noch keine Tendenz. Der Schnappschuss ist für alle Spieler derselben Ortskenntnis-Stufe gleich.
Häufiges Abfragen bringt nichts Neues (ADR-026 Punkt 2).

Stufen (Grenzen halboffen $[a, b)$):

| Stufen | Grenzen | Texte |
|---|---|---|
| 3 | `trend.steps3` = 0,92 · 1,08 | gerade billiger als sonst · wie immer · gerade teurer als sonst |
| 5 | `trend.steps5` = 0,85 · 0,95 · 1,05 · 1,15 | deutlich billiger · etwas billiger · wie immer · etwas teurer · deutlich teurer (jeweils „als sonst“) |

Periode und Stufenzahl hängen von der Ortskenntnis ab (F-FAIR-04). Ohne Ortskenntnis: 3 Stufen, $p = 36$ Ticks
(Stand 6–12 h alt). Nie live, nie Zahlen.

**EX-FAIR-02 – Schnappschuss und Stufe**

- $p = 36$: Tick 100 und Tick 107 zeigen den Stand nach Tick **36** (Alter 64 bzw. 71). Tick 108 zeigt Tick **72**
  (Alter 36). Tick 20 zeigt noch nichts.
- $p = 6$: Tick 100 zeigt Tick **90**.
- München, Kokain: $P^* =$ **15 413,63 ct**. Bei einem Schnappschuss-Preis von 14 000 ct ist $r =$ **0,9083**. Mit
  3 Stufen: **„gerade billiger als sonst“**. Mit 5 Stufen: **„etwas billiger als sonst“**.

## 4. Erinnerung

**F-FAIR-03 – Erinnerung an den letzten eigenen Besuch**

- Bei jeder Abreise aus einer Stadt (Start einer Reise, F-TRV) speichert der Server je Ware dieser Stadt den
  genauen Marktpreis $P$ zum Abfahrts-Tick, dazu den Tick.
- Solange der Spieler in der Stadt steht, sieht er ohnehin die aktuellen Preise.
- Anzeige aus der Ferne: „Kokain 1 032,00 € – vor 14 h“, Alter in Stunden bzw. Tagen aus $t - t_{Abfahrt}$.
- Je Spieler, Stadt und Ware gibt es genau einen Eintrag, der neueste überschreibt den alten.
- Die Erinnerung veraltet nicht und verfällt nicht. Sie wird nur mit der Zeit weniger aussagekräftig, und das zeigt
  das Alter.

## 5. Ortskenntnis

**F-FAIR-04 – Ortskenntnis aus Handelstagen**

Je Spieler und Stadt werden gespeichert: Handelstage $D$ und der letzte Handelstag $L$ (Kalenderdatum in
Europe/Berlin zum Tick-Beginn, wie F-CTY-04).

- **Aufbau:** Ein Kalendertag $d$ zählt als Handelstag, wenn der Tagesumsatz des Spielers in der Stadt (Summe aller
  Kauf- und Verkaufswerte) mindestens `knowledge.min_daily_turnover` = 100 € erreicht. Höchstens ein Handelstag pro
  Tag; Obergrenze `knowledge.max_days` = 30:
  $D \leftarrow \min\big(30,\ D_{eff}(d) + 1\big)$, $L \leftarrow d$.
- **Verfall** (lazy berechnet), mit $g$ = `knowledge.decay_grace_days` = 14:

```math
D_{eff}(d) = \max\big(0,\ D - \max(0,\ (d - L) - g)\big)
```

  Bis 14 Tage ohne Handel bleibt alles erhalten, damit Urlaub nicht bestraft wird. Danach sinkt $D$ um einen
  Handelstag pro Tag.
- **Stufen** (`knowledge.levels`, `knowledge.level_names`, `knowledge.trend_steps`, `knowledge.trend_period_ticks`):

| Stufe | ab $D_{eff}$ | Tendenz | Periode $p$ | Alter des Stands |
|---|---:|---|---:|---|
| Fremd | 0 | 3 Stufen | 36 Ticks | 6–12 h |
| Bekannt | 3 | 5 Stufen | 36 Ticks | 6–12 h |
| Stammkunde | 10 | 5 Stufen | 18 Ticks | 3–6 h |
| Einheimisch | 20 | 5 Stufen | 6 Ticks | 1–2 h |

- **Gegen Farmen:**
  - Der Fortschritt ist zeitgebunden: höchstens ein Handelstag pro Tag und Stadt, und man muss vor Ort sein.
  - Ein Bot kommt nicht schneller voran als ein Mensch.
  - Ein Mini-Handel kostet den Spread (F-TRD) und die Anreise. Die Schwelle ist absolut, weil sie Anwesenheit
    belohnen soll, nicht Kapital.
  - Ob 100 € reichen oder ein relativer Wert (z. B. zu $P_{base}$) besser ist, misst Agent 5 in T-802. Die Grenze ist
    ein Parameter.
- Ortskenntnis ist persönlich und wird **nicht** geteilt, auch nicht im Clan.

**EX-FAIR-03 – Aufbau und Verfall**

| Schritt | $D_{eff}$ | Stufe |
|---|---:|---|
| 12 Tage in Folge gehandelt, am 6. Tag nur 50 € Umsatz | **11** | Stammkunde |
| zweiter Handel am selben Tag | **11** | Stammkunde |
| 14 Tage abwesend | **11** | Stammkunde |
| 15 Tage abwesend | **10** | Stammkunde |
| 20 Tage abwesend | **5** | Bekannt |
| am 20. Tag zurück und gehandelt (100 €) | **6** | Bekannt |

## 6. Clan-Notizbuch

**F-FAIR-05 – Geteilte Erinnerungen im Clan**

- Alle Mitglieder eines Clans sehen die Erinnerungen (F-FAIR-03) aller aktuellen Mitglieder: Stadt, Ware, genauer
  Preis, Alter und Name des Mitglieds.
- Je Stadt und Ware steht der jüngste Eintrag oben. Ältere Einträge anderer Mitglieder bleiben sichtbar.
- Wer den Clan verlässt, nimmt seine Einträge mit. Neue Mitglieder sehen sofort alles.
- Geteilt werden **nur Erinnerungen, keine Ortskenntnis** (F-FAIR-04) und keine Tendenz-Stufen.
- Mehrfachkonten, die sich gegenseitig Wissen zuschieben, fallen unter T-404 und T-605.

## 7. Datenschutz für Spielstandsdaten

Erinnerung, Ortskenntnis und Notizbuch-Einträge sind **Spielstand, kein Tracking** (ADR-027):

- gespeichert je Spieler und Stadt bzw. je Spieler, Stadt und Ware;
- bei Kontolöschung sofort gelöscht (ADR-017), im Notizbuch verschwinden die Einträge mit dem Konto;
- Teil des Datenexports (ADR-017).

Getrennt davon stehen die Verhaltenssignale aus ADR-026 Punkt 4 (Rohdaten höchstens 7 Tage, nur serverseitig). Sie
gehören nicht zum Spielstand.

## 8. Verdachtsstufen

**F-FAIR-06 – Gestufte Folgen und Texte**

Die Stufen folgen ADR-026 Punkt 5. Schwellenwerte sind Betriebs-Konfiguration und werden nicht veröffentlicht
(ADR-026 Punkt 7), deshalb stehen sie nicht in `parameters.toml`.

| Stufe | Folge | Text für Spieler |
|---|---|---|
| 1 – gebremst | längere Abklingzeit zwischen Aktionen | „Langsam, Chef. So schnell handelt hier keiner – kurz durchatmen, dann geht's weiter.“ |
| 2 – Türsteher | Spielprüfung (F-FAIR-07) | „Kontrolle an der Tür. Kein Stress – nur kurz zeigen, dass du kein Automat bist.“ |
| 3 – unter Prüfung | aus der Rangliste genommen, Weiterspielen möglich | „Dein Name steht gerade nicht auf der Liste. Die Rangliste wartet, bis der Betreiber nachgesehen hat – spielen kannst du ganz normal weiter.“ |
| 4 – gesperrt | nur von Hand durch den Betreiber | Text des Betreibers |

Ein Fehlalarm kostet höchstens den Ranglistenplatz, bis jemand nachsieht.

## 9. Türsteher-Kontrolle

**F-FAIR-07 – Spielprüfung im Stil des Spiels**

- **Einordnung:** Keine selbst gehostete und zugleich barrierefreie Prüfung hält einen entschlossenen Bot mit
  Sprachmodell auf. Die Kontrolle unterbricht unbeaufsichtigten Dauerbetrieb und liefert ein Signal (Antwortzeit,
  Fehlermuster). Die eigentliche Fairness kommt aus F-FAIR-01 … 05 und den Ratenbegrenzungen (T-804).
- **Thema:** Ein Türsteher vor dem Lager zeigt 6 Bildkarten aus den Spielgrafiken (Waren, Fahrzeuge, Waffen) und
  fragt nach einer Kategorie, z. B. „Zeig mir alle Fahrzeuge“. Es können mehrere Karten richtig sein
  (Mehrfachauswahl); richtig ist die Antwort nur mit genau allen passenden Karten. Die Karten sind serverseitig zufällig
  gedreht und eingefärbt und haben zufällige Dateinamen. Geprüft wird nur auf dem Server, ohne Dienste von Dritten
  (ADR-015).
- **Barrierefreie Alternative, gleichwertig:** dieselbe Frage als Text mit einer Checkbox-Liste der 6 Begriffe,
  ebenfalls mit Mehrfachauswahl, per Tastatur und Screenreader bedienbar. Wer sie wählt, hat keinen Nachteil.
- **Häufigkeit:** nur in Stufe 2, höchstens einmal je 6 h und dreimal pro Kalendertag.
- **Folgen:**
  - Bei richtiger Antwort keine Spielwirkung.
  - Bei falscher Antwort neuer Versuch nach 1 min, ohne Verlust.
  - Ohne Antwort pausieren nur neue Aktionen. Laufende Reisen, Produktion und der Tick laufen weiter.

## 10. Abgrenzung

- **T-404 (Missbrauchs- und Neulingsschutz)** schützt Spieler voreinander: Neulinge, Griefing, Pushing über
  Mehrfachkonten (HMAC aus T-605).
- **Dieses Dokument** schützt das Spiel vor Automatisierung und Informationsvorsprung.
- Ratenbegrenzung und Verhaltenssignale sind technisch (T-804, T-805). Die Regeln hier legen nur fest, was sichtbar
  ist und wie sich die Stufen für Spieler anfühlen.
