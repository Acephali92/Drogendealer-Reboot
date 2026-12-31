# Reisen – Fahrzeuge, Treibstoff, Reisekosten, Transportkapazität

## 1. Zweck & Spielgefühl

Reisen verbindet die Märkte. Es kostet **Zeit** (Echtzeit-Ticks), **Geld** (Treibstoff/Ticket) und birgt
**Risiko** (Polizeikontrollen). Fahrzeuge sind die wichtigste frühe Investition: mehr Kapazität, aber auch
mehr Ware, die man verlieren kann.

## 2. Zustandsvariablen

| Symbol | Bedeutung | Typ | Wertebereich |
|---|---|---|---|
| Reise | Start, Ziel, Fahrzeug, Abfahrt-Tick, Ankunft-Tick, Ladung | Datensatz | – |
| Kontrollplan | vorab gewürfelte Segment-Ticks mit Kontrolle | Liste int | – |
| Fahrzeugbesitz | Fahrzeug-ID je Spieler (genau eines aktiv) | enum / null | – |

Während einer Reise kann der Spieler **nicht handeln** und **nicht angegriffen** werden (unterwegs ist er
nur für Polizei bzw. Piraten erreichbar).

## 3. Parameter

### 3.1 Fahrzeuge (`vehicles.<id>.*`)

| Fahrzeug | Preis | km/h | l/100 km | Kapazität | Versteck | Freischaltung |
|---|---:|---:|---:|---:|---:|---|
| Bahn (kein Fahrzeug) | – | 120 | – (15 ct/km) | 0 (nur Rucksack 60) | 0 | – |
| Kleinwagen | 8 000 € | 100 | 6 | 300 | 0,10 | – |
| Transporter | 25 000 € | 85 | 10 | 1 500 | 0,00 | – |
| Sportwagen | 60 000 € | 150 | 12 | 150 | 0,20 | – |
| LKW mit Schmuggelversteck | 90 000 € | 75 | 30 | 6 000 | 0,30 | Schmuggel L5 (`unlocks.lkw.level`) |

Der Rucksack (`player.backpack_capacity`) kommt immer hinzu. Eine eigene Autowerkstatt erhöht das
Versteck um `businesses.autowerkstatt.hide_bonus` = 0,10.

### 3.2 Reise & Kontrolle (`travel.*`)

| Symbol | Schlüssel | Default | Bedeutung |
|---|---|---|---|
| $v_{Bahn}$ | `travel.train_speed` | 120 | km/h |
| $k_{Bahn}$ | `travel.train_price_per_km` | 15 | ct/km |
| $d_{seg}$ | `travel.segment_km` | 100 | Länge eines Kontrollsegments |
| $c_0$ | `travel.control_base` | 0,02 | Grundwahrscheinlichkeit je Segment |
| $p_{seg,max}$ | `travel.control_segment_max` | 0,5 | Obergrenze je Segment |
| $hv_{1/2}$ | `travel.cargo_heat_half` | 50 | Ladungsheat, bei dem $g = 1{,}5$ |
| $\Delta H_{bust}$ | `travel.heat_on_bust` | 30 | Heat in der Zielstadt nach Erwischtwerden |
| $r_{bribe}$ | `travel.bribe_cost_rate` | 0,5 | Bestechungskosten |
| – | `travel.bribe_base_success`, `travel.bribe_police_penalty` | 0,6 / 0,5 | Bestechungschance |

Distanzen: `distances."<a>-<b>"` (alphabetisch sortiert), z. B. Berlin–Hamburg 289 km. Jedes der 120 Paare der
16 Erdstädte ist eingetragen; fehlt eines, startet der Server nicht. **Herkunft:** Die 28 Paare der ersten 8 Städte sind
gerundete Straßenentfernungen. Die 92 Paare mit den Städten aus T-127 sind Luftlinie (Großkreis) × Umwegfaktor 1,241,
dem Median des Verhältnisses Straße/Luftlinie der 28 bestehenden Paare (Spanne 1,13–1,40), auf 5 km gerundet. **INV-18** prüft, dass alle Paare vorhanden sind und kein Umweg über eine dritte Stadt mehr
als 5 % kürzer ist als die direkte Strecke (derzeit höchstens 3,0 %: Berlin → München → Mailand).

## 4. Formeln

**F-TRV-01 – Reisezeit**

```math
T = \Big\lceil \frac{d}{v} \cdot 6 \Big\rceil \text{ Ticks} \quad (6 = \text{Ticks pro Stunde})
```

Für die API gilt: Reisedauer in Sekunden = $T \cdot 600$. Dauer und Kosten sind keine festen Werte je
Verbindung, sondern hängen von Fahrzeug und Startstadt ab (F-TRV-01 bis F-TRV-03).

**F-TRV-02 – Treibstoffkosten (bezahlt bei Abfahrt in der Startstadt)**

```math
C_{fuel} = \Big\lceil d \cdot \frac{\text{Verbrauch}}{100} \cdot \text{Preis}_{Start} \Big\rceil
```

**F-TRV-03 – Bahnticket**

```math
C_{Bahn} = \lceil d \cdot k_{Bahn} \rceil
```

Mit der Bahn steht nur der Rucksack zur Verfügung.

**F-TRV-07 – Schwarzfahren (Einsteiger, PO 2026-12-30)**

Einsteiger dürfen die Bahn **ohne Ticket** nutzen. Das ersetzt einen Einsteiger-Rabatt (ADR-027 Nachtrag,
Balancing T-802).

- Erlaubt nur mit der Bahn und nur bei $L_{Schmuggel} <$ `travel.fare_dodge_max_level` = 5. Danach gilt das volle
  Ticket (F-TRV-03). Der Spieler wählt bei jeder Abfahrt: Ticket kaufen oder schwarzfahren.
- Der Schaffner kontrolliert Tickets, keine Ware. Deshalb wird **immer** gewürfelt, auch ohne Ladung. Bei
  Abfahrt wird für jedes Segment $j = 1 \dots n$ geprüft, ob
  $U(\text{seed}, t_{Abfahrt}, \texttt{fare/<reise>}, j) < q$ mit $q$ = `travel.fare_dodge_catch`. Erwischt wird
  höchstens einmal je Fahrt, im ersten getroffenen Segment, beim Tick $t_S = t_{Abfahrt} + \lceil T \cdot j / n \rceil$:

```math
p_{erwischt} = 1 - (1 - q)^n, \qquad t_{Ankunft} = t_{Abfahrt} + T + \begin{cases} D & \text{erwischt} \\ 0 & \text{sonst} \end{cases}
```

- **Folge:** Mit falschen Personalien gibt es **keine Strafe, kein Heat, keine Beschlagnahme**. Man wird „in der
  Pampa ausgesetzt“, und die Fahrt dauert $D$ = `travel.fare_dodge_delay_ticks` = 36 Ticks (6 h) länger. Alle
  späteren Ereignisse der Fahrt verschieben sich um $D$, auch eine Polizeikontrolle (F-TRV-04) in einem **späteren**
  Segment. Fällt die Polizeikontrolle ins selbe Segment, findet sie zuerst statt und verschiebt sich nicht.
- Die Polizeikontrolle bleibt davon unabhängig, mit eigenem Kontrollplan und eigenen Folgen (F-TRV-06).
- XP für Schmuggel (F-PRF-02) wird wie bei einer normalen Fahrt vergeben.
- Werte nach Simulation (Agent 5, `docs/balancing/SIMULATION_RESULTS.md` §10.12): $q$ = 0,10, $D$ = 36 ist die härteste
  gemessene Variante, die das Ziel erreicht (90 Tage: A 0/0 %, Schuldenfalle B 3 %, C 13 %, gegenüber A 29/41 %,
  B 16 %, C 24 % ohne Hilfe; Bot-Vorsprung unverändert). Auf 400 km wird man in gut einem Drittel der Fahrten erwischt.
  Über 365 Tage gibt es keine Klippe beim Übergang auf Level 5: Schuldenfalle A 47 → 1 %, B 17 → 4 %, C 20 → 13 %;
  A erreicht im Median Level 10.

**F-TRV-05 – Ladungsheat**

```math
hv = \frac{1}{100\,000} \sum_i q_i \cdot P_{base,i} \cdot h_i, \qquad g(hv) = 1 + \frac{hv}{hv + hv_{1/2}} \in [1, 2)
```

$hv$ misst, wie „auffällig“ die Ladung ist (≈ Basiswert in 1 000 € × Heat-Faktor). Ohne illegale Ladung
gibt es keine Konsequenz einer Kontrolle.

**F-TRV-04 – Kontrollwahrscheinlichkeit**

```math
p_{seg} = \min\Big(p_{seg,max},\; c_0 \cdot \Pi(\bar\pi, H_{Start}) \cdot g(hv) \cdot (1 - \text{hide}) \cdot (1 - b_{Schmuggel})\Big)
```

```math
n = \lceil d / d_{seg} \rceil, \qquad p_{Reise} = 1 - (1 - p_{seg})^n
```

- $\bar\pi$ = Mittel der Polizeistärke von Start- und Zielstadt, $\Pi$ nach F-CTY-02 mit dem Heat des Spielers
  in der **Startstadt**. Während eines Kalender-Events gilt in der betroffenen Stadt $\pi_{eff}$ (F-CTY-04), maßgeblich
  ist der Abfahrts-Tick.
- $b_{Schmuggel} = \min(0{,}5;\; 0{,}025 \cdot L_{Schmuggel})$ (F-PRF-03).
- Bei Abfahrt wird für jedes Segment $j = 1 \dots n$ mit $U(\text{seed}, t_{Abfahrt}, \texttt{trip/<id>}, j) < p_{seg}$
  gewürfelt. Es gibt **höchstens eine Kontrolle je Reise**: das erste getroffene Segment $j$, beim Tick
  $t_K = t_{Abfahrt} + \lceil T \cdot j / n \rceil$ (PO-Entscheidung 2026-12-10).
- Ein Kontrollplan wird **nur gewürfelt, wenn der Spieler Ware dabeihat** (alle Waren gelten als illegal). Wer nur
  Bargeld mitführt, wird nicht kontrolliert (User-Entscheidung T-201).

**F-TRV-06 – Folgen einer Kontrolle (ADR-023)**

Eine Kontrolle **beschlagnahmt alles Mitgeführte**: alle Waren im Inventar (Rucksack und Fahrzeug) und das
**gesamte mitgeführte Bargeld** (Schwarzgeld $B$). Es gibt **keine zusätzliche Strafe und keine Schuld**.
Nicht betroffen sind das Bankkonto (Weißgeld), Lagerhaus-Bestände, Betriebe und das Fahrzeug selbst.

Basiswert der Ladung $V = \sum q_i \cdot P_{base,i}$. Der Spieler wählt:

| Option | Kosten | Erfolg | Folge bei Misserfolg |
|---|---|---|---|
| Bestechen (nur wenn $B \ge$ Kosten) | $C_b = \lceil r_{bribe} \cdot V \cdot (1 + \bar\pi) \rceil$ aus dem mitgeführten Bargeld | $p_b = \operatorname{clamp}(0{,}6 - 0{,}5\bar\pi + 0{,}015\,L_{Schmuggel},\; 0{,}05,\; 0{,}9)$ | Beschlagnahme von Ladung und restlichem Bargeld $B - C_b$; $C_b$ ist ohnehin weg |
| Kooperieren | – | – | Beschlagnahme von Ladung und Bargeld $B$ |

- Gelingt die Bestechung, behält der Spieler Ladung und $B - C_b$.
- Bei jeder Beschlagnahme: $H_{Ziel} \mathrel{+}= 30$. Die Reise wird fortgesetzt (mit leerem Laderaum).
- Bestechung ist nur aus **mitgeführtem** Bargeld möglich, nicht vom Bankkonto.
- Bestechungswurf: Erfolg, wenn $U(\text{seed}, t_K, \texttt{bribe/<reise>}, j) < p_b$; $t_K$ = Tick der Kontrolle,
  `<reise>` = Reise-ID, $j$ = Segment der Kontrolle aus dem Kontrollplan (F-TRV-04).
- **Entscheidung und Timeout:** Die Wahl des Spielers wird im Tick ihrer Abgabe aufgelöst. Ohne Entscheidung
  gilt nach `travel.control_decision_timeout_ticks` = 3 Ticks „Kooperieren“ (aufgelöst im Tick $t_K + 3$).
- **Nichts gefunden:** Ist die gesamte Ladung bis $t_K$ verdorben (F-TRD-04), endet die Kontrolle ohne Folgen
  (Ereignis „nichts gefunden“); auch mitgeführtes Bargeld bleibt dann unberührt.
- Beschlagnahmtes Geld und beschlagnahmte Ware verlassen das Spiel (Geldsenke) und werden im Journal festgehalten.
- Ausweg nach einer Beschlagnahme: Das Bankkonto darf für den Wareneinkauf genutzt werden ([trade.md](trade.md)).
  Wer gar nichts mehr hat, kann den Kredithai nutzen (F-ML-10).

## 5. Ablauf

```text
function depart(player, from, to, vehicle):
    require not traveling, Ladung <= Kapazität (F-TRD-06)
    d = distance(from, to)
    mode = TRAIN | VEHICLE                  # frei wählbar (PO 2026-12-10)
    if mode == TRAIN and dodge and fare_dodge_allowed(L_schmuggel):    # F-TRV-07
        delay = D if first segment j with U(seed, t, "fare/<id>", j) < q else 0   # kein Ticket
    else:
        pay fuel_cost or train_cost         # F-TRV-02 / F-TRV-03, erst Bargeld, dann Bank
    T = travel_ticks(d, speed)              # F-TRV-01
    p_seg = control_probability(...)        # F-TRV-04
    if cargo not empty:                     # nur mit Ware, nicht bei reinem Bargeld
        j = first segment in 1..n with U(seed, t, "trip/<id>", j) < p_seg   # höchstens eine Kontrolle
        if j: schedule control at t_K = t + ceil(T * j / n)
    schedule arrival at t + T + delay      # Ereignisse nach t_S verschieben sich um delay
on control tick t_K: present choice; timeout after 3 ticks -> "Kooperieren" (F-TRV-06)
on arrival at max(t + T, tick the control was resolved):
    player.city = to; heat (bei Beschlagnahme) in the destination city
    xp.schmuggel += xp_gain(...)            # F-PRF-02, nur mit Ladung und ohne Beschlagnahme
```

## 6. Grenzwerte & Edge-Cases

- $p_{seg} \le 0{,}5$; kurze Strecken ($d \le 100$ km) haben genau ein Segment.
- Fahrzeugwechsel nur in einer Stadt, nicht während der Reise. Verkauf eines Fahrzeugs: `travel.vehicle_resale_rate` = 60 % des Kaufpreises.
- Reagiert der Spieler nicht innerhalb von `travel.control_decision_timeout_ticks` = 3 Ticks auf eine Kontrolle, gilt „Kooperieren“.
- Abbruch einer Reise ist nicht möglich (verhindert „Kontrolle sehen → abbrechen“).
- **Schwarzfahren** (F-TRV-07): Maßgeblich ist das Schmuggel-Level bei Abfahrt. Wer unterwegs Level 5 erreicht,
  fährt die laufende Fahrt noch ohne Ticket zu Ende.
- Der Kontrollplan wird bei Abfahrt fixiert – nachträgliche Heat-Änderungen wirken nicht.
- Die **Ankunft wartet auf eine offene Kontrolle**: Ankunft bei $\max(t_{Abfahrt} + T,\ \text{Auflösungstick der Kontrolle})$.
- Während einer Reise (auch bei offener Kontrolle) sind weder Direktwäsche (F-ML-07/08) noch Kredithai (F-ML-10)
  möglich; Bestechung geht nur aus dem mitgeführten Bargeld.

## 7. Beispielrechnungen

**EX-TRV-01 – Berlin → Hamburg (289 km)**

| | Kleinwagen | Bahn |
|---|---|---|
| Reisezeit | $\lceil 289/100 \cdot 6 \rceil =$ **18 Ticks** (3 h) | $\lceil 289/120 \cdot 6 \rceil =$ **15 Ticks** (2,5 h) |
| Kosten | $\lceil 289 \cdot 6/100 \cdot 185 \rceil =$ **3 208 ct** | $289 \cdot 15 =$ **4 335 ct** |

Die Bahn ist schneller und für kleine Mengen sinnvoll, der Kleinwagen billiger und transportiert 6× mehr.

**EX-TRV-02 – Kontrollrisiko Rotterdam → München mit 200 Kokain**

Transporter (Versteck 0), Heat in Rotterdam 10, Schmuggel-Level 4, $d = 820$ km.

- $n = \lceil 820/100 \rceil =$ **9** Segmente, $\bar\pi = (0{,}45 + 0{,}8)/2 =$ **0,625**
- $hv = 200 \cdot 8000 \cdot 1{,}5 / 100\,000 =$ **24,0**, $g = 1 + 24/74 =$ **1,324324**
- $p_{seg} = 0{,}02 \cdot 0{,}625 \cdot 1{,}1 \cdot 1{,}324324 \cdot 1 \cdot 0{,}9 =$ **0,016389**
- $p_{Reise} = 1 - (1 - 0{,}016389)^9 =$ **0,138188** (≈ 13,8 %)

**EX-TRV-03 – Folgen einer Kontrolle auf dieser Route**

- Basiswert $V = 200 \cdot 8000 =$ **1 600 000 ct**
- Bestechung: $\lceil 0{,}5 \cdot 1\,600\,000 \cdot 1{,}625 \rceil =$ **1 300 000 ct**,
  Erfolg $0{,}6 - 0{,}3125 + 0{,}06 =$ **0,3475**
- Spieler mit 5 000 € Bargeld: Bestechung **nicht möglich** (False). Er verliert die Ladung und
  **500 000 ct** Bargeld, ohne weitere Strafe.
- Spieler mit 20 000 € Bargeld: Bestechung **möglich** (True). Gelingt sie, bleiben **700 000 ct** Bargeld
  und die Ladung; misslingt sie, ist alles weg.

Bestechung lohnt sich hier kaum – sie wird erst mit höherem Schmuggel-Level und in Städten mit schwacher
Polizei attraktiv. Wer mit viel Bargeld reist, riskiert es komplett; deshalb lohnt das Waschen vor der Fahrt
([money-laundering.md](money-laundering.md)).

**EX-TRV-04 – Wirtschaftlichkeit der Route (mit EX-TRD-01/02)**

| Posten | Wert |
|---|---:|
| Einkauf 200 Kokain Rotterdam | −1 126 303 ct |
| Verkauf 200 Kokain München | +2 742 772 ct |
| Treibstoff $\lceil 820 \cdot 10/100 \cdot 200 \rceil$ | **−16 400 ct** |
| Reisezeit $\lceil 820/85 \cdot 6 \rceil$ | **58 Ticks** (9,7 h) |
| Gewinn ohne Kontrolle | **1 600 069 ct** |
| Erwartungswert $(1-p)R - C - C_{fuel} - p \cdot B$ bei $B$ = 3 000 € mitgeführtem Bargeld | **1 179 594 ct** |

**EX-TRV-05 – Schwarzfahren Leipzig → Berlin**

$d = 190$ km, $n = 2$ Segmente, $T = \lceil 190/120 \cdot 6 \rceil =$ **10 Ticks**. Gespartes Ticket **2 850 ct**.
$p_{erwischt} = 1 - 0{,}9^2 =$ **0,19**. Erlaubt bei Schmuggel-Level 4 (**True**), nicht bei Level 5 (**False**)
und nicht mit dem Fahrzeug (**False**).

Mit Seed „EX“ und Reise `trip1`: Abfahrt in Tick **1**, nicht erwischt, Ankunft Tick **11**. Abfahrt in Tick **0**,
erwischt in Segment **2** (Tick **10**), Ankunft $0 + 10 + 36 =$ Tick **46**.

## 8. Balancing-Ziele & Exploit-Analyse

| Ziel | Prüfung |
|---|---|
| Startroute mit Bahn und Startkapital rentabel | INV-04 (Leipzig → Berlin, Speed) |
| Jede Referenzroute deckt Treibstoff | INV-05 |
| Große Ladungen sind riskanter, aber nicht prohibitiv | $g < 2$ begrenzt den Ladungseffekt |
| Lange Routen = mehr Segmente = mehr Risiko | $n \propto d$ |

**Exploit „Ladung aufteilen auf viele Fahrten“:** $g$ ist konkav, kleine Ladungen haben relativ höheres Risiko
pro Euro; zusätzlich kostet jede Fahrt Zeit und Treibstoff. Aufteilen reduziert den Maximalverlust, nicht den
Erwartungswert – gewollte Risikoabwägung.

## 9. Schnittstellen

| Richtung | System | Größe |
|---|---|---|
| ← | [cities.md](cities.md) | Distanzen, Treibstoffpreise, $\pi$, Heat |
| ← | [professions.md](professions.md) | Schmuggel-Boni; → Schmuggel-XP |
| ← | [real-estate.md](real-estate.md) | Versteckbonus Autowerkstatt |
| → | [space.md](space.md) | Raumhafen Frankfurt als Übergang |

## 10. Offene Fragen

- Zwischenstopps / Routen über mehrere Städte?
- Mietfahrzeuge für Spieler ohne Kapital?
