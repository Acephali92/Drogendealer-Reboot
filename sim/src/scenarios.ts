/**
 * Szenario-Katalog (MARKET_SIMULATION.md §5). Jede Variante ändert genau EINE Sache gegenüber
 * der Basis, damit Ursache und Wirkung nachvollziehbar bleiben (Arbeitsweise, README.md).
 */
import type { Scenario } from './run.js';

const TRACKED = ['A', 'B', 'C', 'D', 'E'] as const;
const BASE_OPTIONS: Omit<import('./world.js').SimOptions, 'seed' | 'days'> = { economyExt: false, npc: false, npcIntensity: 0, safetyNet: false };

export interface Experiment {
  scenario: Scenario;
  /** Parameter-Overrides auf parameters.toml (nur für Hypothesentests) */
  overrides?: Record<string, number>;
  hypothesis: string;
}

/** Empfohlene ADR-023-Konfiguration (adr023-rec-w0) als Override-Basis für Folgeexperimente. */
const REC_W0: Record<string, number> = {
  'loan_shark.amount': 100_000,
  'loan_shark.max_assets': 20_000,
  'professions.finanzen_xp_per_eur': 0.01,
  'laundering.tiers.gambling.rate_min': 0.7,
};

function sc(id: string, title: string, days: number, seeds: number, background: number, options = BASE_OPTIONS): Scenario {
  return { id, title, days, seeds, background, tracked: [...TRACKED], options, checkpoints: [1, 7, 30, 90, 180, 365].filter((d) => d <= days) };
}

export const EXPERIMENTS: Record<string, Experiment> = {
  base: {
    scenario: sc('base', 'Basis: Regeln von Agent 2 unverändert, 30 Spieler + A–E', 365, 12, 30),
    hypothesis: 'Referenzlauf. Keine Erweiterungen, keine NPCs.',
  },
  'base-short': {
    scenario: sc('base-short', 'Basis über 90 Tage mit mehr Seeds (Streuung)', 90, 24, 30),
    hypothesis: 'Wie base, für robustere Aussagen zu den ersten 90 Tagen.',
  },
  ext: {
    scenario: sc('ext', 'Variante: wirtschaftliche Eigendynamik F-ECO-10…14 an', 90, 12, 30, { ...BASE_OPTIONS, economyExt: true }),
    hypothesis: 'Zyklen, Krisen, Angebotsreaktion und Wochenrhythmus erhöhen die Preisbewegung moderat (P/P* bleibt in 0,85–1,15), ohne Vermögen der Profile stark zu verschieben.',
  },
  npc: {
    scenario: sc('npc', 'Variante: NPC-Händler F-NPC-01 (Agent 2) an, k = 1', 90, 12, 30, { ...BASE_OPTIONS, npc: true, npcIntensity: 1 }),
    hypothesis: 'NPC-Händler halbieren die Spreizung der Top-Route (EX-NPC-01: Preisverhältnis 3,05 → 1,98) und bremsen damit das Wachstum aller Händlerprofile; die Startroute bleibt profitabel (INV-14).',
  },
  'npc-half': {
    scenario: sc('npc-half', 'Variante: NPC-Händler F-NPC-01 an, k = 0,5', 90, 12, 30, { ...BASE_OPTIONS, npc: true, npcIntensity: 0.5 }),
    hypothesis: 'Die Wirkung von k ist monoton: k = 0,5 liegt zwischen Basis und k = 1.',
  },
  'npc-ext': {
    scenario: sc('npc-ext', 'Variante: Kundenbindung/Abwanderung + Polizeidruck (Vorschlag Agent 5), ohne NPC-Händler', 90, 12, 30, { ...BASE_OPTIONS, npcExt: true }),
    hypothesis: 'Kundenbindung bestraft dauerhaftes Leerkaufen (weniger knappe Märkte); Polizeidruck verteilt den Handel auf mehr Städte (geringere Konzentration auf die Top-Märkte).',
  },
  'safety-net': {
    scenario: sc('safety-net', 'Variante: Sicherheitsnetz (Startkredit) an', 90, 12, 30, { ...BASE_OPTIONS, safetyNet: true }),
    hypothesis: 'Der Startkredit verhindert Sackgassen (stuckDays → 0), ohne das Wachstum spürbar zu erhöhen.',
  },
  'pop-10': {
    scenario: sc('pop-10', 'Variante: 10 Hintergrundspieler', 90, 12, 10),
    hypothesis: 'Mit weniger Spielern steigt der Gewinn je Spieler (weniger Konkurrenz um Gewinnpools).',
  },
  'pop-100': {
    scenario: sc('pop-100', 'Variante: 100 Hintergrundspieler', 90, 8, 100),
    hypothesis: 'Mit mehr Spielern sinken Margen; optimierte Spieler verlieren relativ am meisten.',
  },
  'h-elasticity': {
    scenario: sc('h-elasticity', 'Hypothese: economy.elasticity 0,5 → 0,4', 90, 12, 30),
    overrides: { 'economy.elasticity': 0.4 },
    hypothesis: 'Geringere Elastizität verkleinert die Preisspreizung (P* ∝ (m_d/m_s)^ε) und bremst das frühe Wachstum, ohne vorsichtige Spieler (A) weiter zu benachteiligen.',
  },
  'h-confiscation': {
    scenario: sc('h-confiscation', 'Hypothese: Kontrolle beschlagnahmt 50 % statt 100 % der Ladung (Strafe anteilig)', 90, 12, 30, { ...BASE_OPTIONS, confiscationShare: 0.5 }),
    hypothesis: 'Teilbeschlagnahme halbiert den Einzelverlust und senkt die Streuung (P10) der Profile B/C deutlich, ohne das Median-Wachstum zu verdoppeln.',
  },
  's8-handover': {
    scenario: {
      ...sc('s8-handover', 'S8: Zustrom 10 → 150 Spieler, NPC-Händler mit F-NPC-04-Rückbau (k startet bei 1)', 180, 4, 10, { ...BASE_OPTIONS, npc: true, npcIntensity: 1 }),
      growthTo: 150,
      handover: true,
    },
    hypothesis: 'Ab einer bestimmten Zahl regelmäßig aktiver Spieler erfüllen Routen-Konkurrenz, Marktaktivität und Spitzen-Online die Schwellen 14 Tage am Stück; danach sinkt k schrittweise (Prognose für den Betreiber, keine Schwelle).',
  },
  'npc-conf': {
    scenario: sc('npc-conf', 'Variante zu h-confiscation: zusätzlich NPC-Händler F-NPC-01, k = 1', 90, 12, 30, { ...BASE_OPTIONS, npc: true, npcIntensity: 1, confiscationShare: 0.5 }),
    hypothesis: 'Mit Teilbeschlagnahme verlieren NPC-Händler ihren verheerenden Nebeneffekt (mehr Totalverluste durch dünnere Margen); sie bremsen dann nur noch das Wachstum.',
  },
  'h-wealth-sink': {
    scenario: sc('h-wealth-sink', 'Hypothese: Organisationskosten F-PRG-01 (0,5 %/Tag über 500 000 € NW)', 365, 8, 30, { ...BASE_OPTIONS, wealthSink: true }),
    hypothesis: 'Die Organisationskosten lassen frühe Phasen unberührt (< 500 000 €) und flachen das Spätspiel ab: Geldmenge und Vorsprung des reichsten Spielers wachsen langsamer als in base.',
  },
  // ---------------------------------------------------------------- ADR-023 / T-120
  // Werte aus parameters.toml mit [laundering.tiers.*] und [loan_shark] (Agent 2, T-120).
  // Kette: nowash → adr023 (Wäsche) → Kredit-Varianten bzw. Wäsche-Varianten (je eine Änderung ggü. adr023).
  'adr023-nowash': {
    scenario: sc('adr023-nowash', 'ADR-023: Totalbeschlagnahme Ware + Bargeld, ohne Wäsche, ohne Kredithai', 90, 24, 30, { ...BASE_OPTIONS, adr023: true }),
    hypothesis: 'Ohne Wäsche und Kredit führt die Totalbeschlagnahme (inkl. Bargeld) zu mindestens so vielen Sackgassen wie die bisherige Regel (base-short).',
  },
  adr023: {
    scenario: sc('adr023', 'ADR-023 + Waschstufen (Startwerte Agent 2), ohne Kredithai', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true }),
    hypothesis: 'Regelmäßiges Waschen hält nach einer Kontrolle eine Reserve auf dem Konto; Sackgassen sinken.',
  },
  'adr023-loan100k': {
    scenario: sc('adr023-loan100k', 'adr023 + Kredithai 100 000 €, Schwelle 2 000 € (Werte ADR-023-Nachtrag)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    hypothesis: 'Der große Kredit beseitigt Sackgassen, wird aber auch ohne Pleite genommen (Schwelle = Startkapital) und ist eine große Geldquelle.',
  },
  'adr023-loan10k': {
    scenario: sc('adr023-loan10k', 'adr023 + Kredithai 10 000 €, Schwelle 2 000 €', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.amount': 1_000_000 },
    hypothesis: 'Ein mittlerer Kredit reicht für einen Neustart (Kleinwagen 8 000 €).',
  },
  'adr023-loan1k': {
    scenario: sc('adr023-loan1k', 'adr023 + Kredithai 1 000 €, Schwelle 2 000 €', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.amount': 100_000 },
    hypothesis: 'Ein kleiner Kredit reicht für einen Neustart mit der Bahn (Startroute ≈ 780 €, INV-04).',
  },
  'adr023-loan100k-200': {
    scenario: sc('adr023-loan100k-200', 'wie adr023-loan100k, Schwelle 200 € statt 2 000 €', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.max_assets': 20_000 },
    hypothesis: 'Eine niedrigere Schwelle verhindert, dass Einsteiger den Kredit ohne Not nehmen.',
  },
  'adr023-loan100k-bust': {
    scenario: sc('adr023-loan100k-bust', 'wie adr023-loan100k, Kredit nur innerhalb von 7 Tagen nach einer Beschlagnahme [Design]', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, loanAfterConfiscation: true }),
    hypothesis: 'Die Bindung an eine Beschlagnahme macht den Kredit zum echten Notkredit.',
  },
  'adr023-repay12': {
    scenario: sc('adr023-repay12', 'wie adr023-loan100k-bust, repay_factor 1,2', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, loanAfterConfiscation: true }),
    overrides: { 'loan_shark.repay_factor': 1.2 },
    hypothesis: 'Ein Aufschlag von 20 % verlängert die Tilgung, ohne Sackgassen zu erzeugen.',
  },
  'adr023-loanwhite': {
    scenario: sc('adr023-loanwhite', 'wie adr023-loan100k, Kredit wird aufs Bankkonto (Weißgeld) gezahlt [Design]', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, loanToBank: true }),
    hypothesis: 'Als Weißgeld kann der Kredit nicht beschlagnahmt werden; die Schuldenfalle verschwindet.',
  },
  'adr023-loan1k-200': {
    scenario: sc('adr023-loan1k-200', 'wie adr023-loan1k, Schwelle 200 € statt 2 000 €', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.amount': 100_000, 'loan_shark.max_assets': 20_000 },
    hypothesis: 'Mit niedriger Schwelle wird der kleine Kredit nur noch in echter Not genommen, ohne dass Sackgassen zunehmen.',
  },
  // Empfohlene Konfiguration (Agent 5): Kredit 1 000 €, Schwelle 200 €, Finanzen-XP ×10
  'adr023-rec': {
    scenario: sc('adr023-rec', 'Empfehlung: adr023 + Kredit 1 000 € (Schwelle 200 €) + Finanzen-XP ×10', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.amount': 100_000, 'loan_shark.max_assets': 20_000, 'professions.finanzen_xp_per_eur': 0.01 },
    hypothesis: 'Die Kombination hält Durchschnittsspieler (B) bei ≤ 10 % unter Startkapital und macht die Wäsche-Progression (W1) innerhalb weniger Wochen erreichbar.',
  },
  'adr023-rec-w0': {
    scenario: sc('adr023-rec-w0', 'wie adr023-rec, W0-Kurs 0,70–1,00 (Ø 0,85)', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { ...{ 'loan_shark.amount': 100_000, 'loan_shark.max_assets': 20_000, 'professions.finanzen_xp_per_eur': 0.01 }, 'laundering.tiers.gambling.rate_min': 0.7 },
    hypothesis: 'Ein günstigerer Einstiegskurs senkt Verluste vorsichtiger Spieler zusätzlich.',
  },
  'adr023-rec-npc': {
    scenario: sc('adr023-rec-npc', 'wie adr023-rec + NPC-Händler F-NPC-01, k = 1', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { 'loan_shark.amount': 100_000, 'loan_shark.max_assets': 20_000, 'professions.finanzen_xp_per_eur': 0.01 },
    hypothesis: 'Auch mit NPC-Händlern (Startzustand kleiner Server) bleiben Durchschnittsspieler aus Sackgassen heraus.',
  },
  // ---------------------------------------------------------------- B-11: NPC-Händler unter ADR-023
  // Basis adr023-rec-w0 (empfohlene Konfiguration); b11-npc schaltet NPC-Händler (k = 1) zu,
  // die übrigen ändern gegenüber b11-npc genau einen npc.*-Wert.
  'b11-npc': {
    scenario: sc('b11-npc', 'B-11: adr023-rec-w0 + NPC-Händler F-NPC-01, k = 1', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0 },
    hypothesis: 'Befund B-11 reproduzieren: NPC-Händler bei k = 1 treiben vorsichtige Spieler (A) unter das Startkapital.',
  },
  'b11-k05': {
    scenario: sc('b11-k05', 'B-11: wie b11-npc, k_start 1,0 → 0,5', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 0.5 }),
    overrides: { ...REC_W0, 'npc.k_start': 0.5 },
    hypothesis: 'Halbe NPC-Intensität zum Serverstart lässt A und B wieder ≤ 10 % unter Startkapital, dämpft aber die Top-Route weniger.',
  },
  'b11-eta025': {
    scenario: sc('b11-eta025', 'B-11: wie b11-npc, trader_intensity 0,5 → 0,25', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_intensity': 0.25 },
    hypothesis: 'Wirkt wie k = 0,5 (η und k gehen in F-NPC-01 nur als Produkt ein); Kontrolle für die Modellannahme.',
  },
  'b11-theta': {
    scenario: sc('b11-theta', 'B-11: wie b11-npc, trader_threshold_base 0,15 → 0,30', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.3 },
    hypothesis: 'Mit höherer Mindestmarge lassen NPCs die kleinen, risikoarmen Routen (A) unberührt und gleichen nur die großen Spreizungen aus; die Top-Route bleibt gedämpft.',
  },
  'b11-theta-365': {
    scenario: sc('b11-theta-365', 'B-11: wie b11-theta über 365 Tage', 365, 8, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.3 },
    hypothesis: 'Die höhere Mindestmarge hält auch langfristig: A und B bleiben ≤ 10 % unter Startkapital, E wächst nicht schneller als in adr023-rec-365.',
  },
  'b11-theta45': {
    scenario: sc('b11-theta45', 'B-11: wie b11-theta, trader_threshold_base 0,30 → 0,45', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45 },
    hypothesis: 'Eine noch höhere Mindestmarge lässt auch die mittleren Routen von B unberührt; B sinkt auf ≤ 10 %, die Top-Route bleibt deutlich gedämpft.',
  },
  'b11-theta45-365': {
    scenario: sc('b11-theta45-365', 'B-11: wie b11-theta45 über 365 Tage', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45 },
    hypothesis: 'Wie b11-theta45, langfristig.',
  },
  'b11-theta-k05': {
    scenario: sc('b11-theta-k05', 'B-11: wie b11-theta, k_start 1,0 → 0,5', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 0.5 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.3, 'npc.k_start': 0.5 },
    hypothesis: 'θ₀ = 0,30 schützt A; halbe Intensität zusätzlich entlastet B.',
  },
  'b11-theta-k05-365': {
    scenario: sc('b11-theta-k05-365', 'B-11: wie b11-theta-k05 über 365 Tage', 365, 8, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 0.5 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.3, 'npc.k_start': 0.5 },
    hypothesis: 'Wie b11-theta-k05, langfristig.',
  },
  // ---------------------------------------------------------------- T-120 Endstand (Agent 2, PR #34)
  // Ohne Overrides: parameters.toml des T-120-Branches enthält alle übernommenen Werte
  // (P-5…P-12) und zusätzlich laundering.tiers.strawman.rate 0,88 (Entscheidung des Users).
  't120-final': {
    scenario: sc('t120-final', 'T-120-Endstand (PR #34) mit NPC-Händlern k = 1, ohne Overrides', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    hypothesis: 'Strohmann 0,88 statt 0,75 ändert die Sackgassen-Quote nicht nennenswert: A und B bleiben ≤ 10 % (Vergleich b11-theta45).',
  },
  't120-final-365': {
    scenario: sc('t120-final-365', 'wie t120-final über 365 Tage', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    hypothesis: 'Wie t120-final, langfristig (Vergleich b11-theta45-365).',
  },
  't120-final-365-s075': {
    scenario: { ...sc('t120-final-365-s075', 'wie t120-final-365, Strohmann 0,88 → 0,75 (gepaart: gleiche Seeds)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final-365' },
    overrides: { 'laundering.tiers.strawman.rate': 0.75 },
    hypothesis: 'Gepaarter Vergleich zu t120-final-365: Der Strohmann-Kurs 0,88 statt 0,75 verschlechtert B nicht (höherer Kurs = weniger Waschverlust).',
  },
  // ---------------------------------------------------------------- B-13: frühe Totalverluste
  // Diagnose (t120-final-365): Abstürze von B passieren in der ersten Woche durch eine Kontrolle mit der Bahn.
  // Gepaart über seedPrefix (gleiche Seeds), genau eine Änderung.
  'b13-loan2k': {
    scenario: { ...sc('b13-loan2k', 'B-13: wie t120-final, loan_shark.amount 1 000 → 2 000 € (gepaart)', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final' },
    overrides: { 'loan_shark.amount': 200_000 },
    hypothesis: 'Ein Notkredit in Höhe des Startkapitals erlaubt nach einem frühen Totalverlust einen vollen Neustart; der Anteil dauerhaft abgestürzter B sinkt, ohne dass der Kredit ohne Not genommen wird (Schwelle bleibt 200 €).',
  },
  'b13-loan2k-365': {
    scenario: { ...sc('b13-loan2k-365', 'B-13: wie t120-final-365, loan_shark.amount 1 000 → 2 000 € (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final-365' },
    overrides: { 'loan_shark.amount': 200_000 },
    hypothesis: 'Wie b13-loan2k, langfristig.',
  },
  // ---------------------------------------------------------------- T-127: neue Städte (Diagnose Startstadt)
  't127-start8': {
    scenario: { ...sc('t127-start8', 'T-127: wie t120-final, Bots starten nur in den 8 bisherigen Städten (gepaart)', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final', startCities: ['berlin', 'hamburg', 'muenchen', 'koeln', 'frankfurt', 'leipzig', 'amsterdam', 'rotterdam'] },
    hypothesis: 'Mit 16 Städten steigt A unter Startkapital von 6 % auf 10 %, weil Bots auch in abgelegenen oder teuren neuen Städten starten. Starten sie nur in den bisherigen Städten, sinkt A wieder.',
  },
  // ---------------------------------------------------------------- T-129: Kalender-Events (Großevents)
  // Erfordert [calendar_events.*] in den Parametern (Agent 2/5); gepaart mit t120-final-365 (gleiche Seeds).
  't129-cal-365': {
    scenario: { ...sc('t129-cal-365', 'T-129: wie t120-final-365, mit Kalender-Events ab 01.01.2027 (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, calendarStart: '2027-01-01' }), seedPrefix: 't120-final-365' },
    hypothesis: 'Großevents heben Nachfrage und Polizei in der Event-Stadt zeitweise; die Fairness-Ziele (A/B ≤ 10 %, P/P* im Korridor) bleiben erhalten.',
  },
  // ---------------------------------------------------------------- T-802 (a): Marktwissen ohne Fernsicht (ADR-026/027)
  // Basis = t120-final (Stand des balance-checks), gepaart über die Seeds t120-final-1 … n; genau eine Änderung je Szenario.
  't802-full': {
    scenario: { ...sc('t802-full', 'T-802: wie t120-final mit 24 Seeds, Vollwissen (Vergleichsbasis, = balance-check)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final' },
    hypothesis: 'Vergleichsbasis für t802-fair (Bots sehen alle Preise wie vor ADR-026).',
  },
  't802-fair': {
    scenario: { ...sc('t802-fair', 'T-802: wie t802-full, Fernpreise nur aus Ruf, Tendenz und Erinnerung (fairInfo, gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true }), seedPrefix: 't120-final' },
    hypothesis: 'Ohne Fernsicht sinken Marge und Vermögen, vor allem früh; die Fairness-Ziele (A/B ≤ 10 % ohne Schuldenfalle, P/P* im Korridor) bleiben erhalten, weil Ruf und Erinnerung die Grundrouten tragen.',
  },
  't802-fair-365': {
    scenario: { ...sc('t802-fair-365', 'T-802: wie t120-final-365 mit fairInfo (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true }), seedPrefix: 't120-final-365' },
    hypothesis: 'Langfristig holen die Bots über Erinnerung und Ortskenntnis auf; der Abstand zum Vollwissen schrumpft.',
  },
  't802-fair-365-r': {
    scenario: { ...sc('t802-fair-365-r', 'T-802: wie t802-fair-365, mit Bot-Wiederanlauf (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, botRestart: true }), seedPrefix: 't120-final-365' },
    hypothesis: 'Ohne die Leerlauf-Fallen der Bots (Prognosefaktor, Fahrzeug ohne Kapital) schrumpft der Abstand zum Vollwissen über 365 Tage.',
  },
  't802-full-365-r': {
    scenario: { ...sc('t802-full-365-r', 'T-802: wie t120-final-365 (Vollwissen), mit Bot-Wiederanlauf (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, botRestart: true }), seedPrefix: 't120-final-365' },
    hypothesis: 'Vergleichsbasis zu t802-fair-365-r; der Wiederanlauf ändert das Vollwissen kaum.',
  },
  't802-fair-t50': {
    scenario: { ...sc('t802-fair-t50', 'T-802: wie t802-fair, knowledge.min_daily_turnover 100 € → 50 € (gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairMinTurnover: 5_000 }), seedPrefix: 't120-final' },
    hypothesis: 'Die Schwelle trifft normale Handelstage kaum; halbiert ändert sie Ortskenntnis und Vermögen nur wenig.',
  },
  't802-fair-t1000': {
    scenario: { ...sc('t802-fair-t1000', 'T-802: wie t802-fair, knowledge.min_daily_turnover 100 € → 1 000 € (gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairMinTurnover: 100_000 }), seedPrefix: 't120-final' },
    hypothesis: 'Eine hohe Schwelle bremst vor allem Einsteiger (A, D) beim Aufbau von Ortskenntnis.',
  },
  't802-fair-cautious': {
    scenario: { ...sc('t802-fair-cautious', 'T-802 Sensitivität: wie t802-fair, Prognosefaktor startet bei 0,8 statt 1 (Misstrauen gegenüber Gerüchten; gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairForecastStart: 0.8 }), seedPrefix: 't120-final' },
    hypothesis: 'Die frühen Fehlkäufe aus Ruf-Schätzungen (realisiert ≈ 0,66 × erwartet) treiben die A-Abstürze; mit Abschlag sinkt der Anteil deutlich.',
  },
  't802-fair-cliche': {
    scenario: { ...sc('t802-fair-cliche', 'T-802 Sensitivität: wie t802-fair, ohne Erinnerung nur Klischee-Routen (gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairCliche: true }), seedPrefix: 't120-final' },
    hypothesis: 'Wer sich an den Ruf hält (billig → teuer), handelt planbarer; A stürzt seltener ab als bei freier Wahl über grobe Schätzungen.',
  },
  // ---------------------------------------------------------------- T-802 Hebel gegen die A-Abstürze (je eine Änderung gegenüber t802-bots, gepaart; misst zugleich den Bot-Vorsprung)
  't802-lever-a': {
    scenario: { ...sc('t802-lever-a', 'T-802 Hebel (a): wie t802-bots, Startwissen (Bekannt in der Startstadt, Erinnerung an Startstadt + 3 nächste Städte)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnowledge: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Startwissen gibt Einsteigern eine planbare erste Route; die Schuldenfalle von A sinkt deutlich.',
  },
  't802-lever-b': {
    scenario: { ...sc('t802-lever-b', 'T-802 Hebel (b): wie t802-bots, Tendenz ab Tick 0', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairTrendFromZero: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Tendenz ab Tick 0 wirkt nur in den ersten 6–12 h und ändert wenig.',
  },
  't802-lever-ab': {
    scenario: { ...sc('t802-lever-ab', 'T-802 Hebel (a)+(b): wie t802-bots, Startwissen und Tendenz ab Tick 0', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnowledge: true, fairTrendFromZero: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Kombination aus (a) und (b).',
  },
  't802-lever-c': {
    scenario: { ...sc('t802-lever-c', 'T-802 Hebel (c): wie t802-bots, Einsteiger-Hinweis (Ware und Zielstadt der besten Route ab der Startstadt, ohne Zahlen)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairHint: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Ein Routen-Hinweis hilft Einsteigern, die Spanne zu finden.',
  },
  't802-lever-d': {
    scenario: { ...sc('t802-lever-d', 'T-802 Hebel (d): wie t802-bots, Bahnpreis −50 % bis Schmuggel-Level 3', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, trainBeginnerFactor: 0.5 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Wenn das Problem strukturell ist (Spanne gegen Bahnpreis), senkt ein Einsteigertarif die Abstürze stärker als mehr Information.',
  },
  't802-lever-abd': {
    scenario: { ...sc('t802-lever-abd', 'T-802 Hebel (a)+(b)+(d): wie t802-bots, Startwissen, Tendenz ab Tick 0 und Bahn −50 % bis Schmuggel-Level 3', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnowledge: true, fairTrendFromZero: true, trainBeginnerFactor: 0.5 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Information und Einsteigertarif zusammen bringen A unter 10 %.',
  },
  't802-lever-abe1': {
    scenario: { ...sc('t802-lever-abe1', 'T-802 Hebel (a)+(b)+(e1): wie t802-bots, Startwissen, Tendenz ab Tick 0 und city.koeln.demand.gras 1,3 → 1,5', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnowledge: true, fairTrendFromZero: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    overrides: { 'city.koeln.demand.gras': 1.5 },
    hypothesis: 'Information und eine breitere Einsteiger-Spanne (Amsterdam → Köln) bringen A unter 10 %.',
  },
  't135-heat20-365': {
    scenario: { ...sc('t135-heat20-365', 'T-135: wie t120-final-365, goods.crack.heat 2,5 → 2,0 (gepaart)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }), seedPrefix: 't120-final-365' },
    overrides: { 'goods.crack.heat': 2.0 },
    hypothesis: 'Weniger Heat für Crack senkt die frühen Kontroll-Abstürze von C (Schuldenfalle 9,7 % → ≈ 5 %), A und B bleiben unverändert.',
  },


  // PO-Entscheidung 2026-12-26: niemand sieht genaue aktuelle Preise anderer Städte, auch nicht Einsteiger.
  // (a′) = nur „Bekannt“ in der Startstadt, ohne Erinnerung an Nachbarstädte.
  't802-lever-a2': {
    scenario: { ...sc('t802-lever-a2', 'T-802 Hebel (a′): wie t802-bots, nur Ortskenntnis „Bekannt“ in der Startstadt', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnown: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Ortskenntnis in der Startstadt allein (feinere Tendenz) ändert wenig.',
  },
  't802-lever-a2d': {
    scenario: { ...sc('t802-lever-a2d', 'T-802 Hebel (a′)+(d): wie t802-bots, „Bekannt“ in der Startstadt und Bahn −50 % bis Schmuggel-Level 3', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnown: true, trainBeginnerFactor: 0.5 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Wirkt etwa wie (d) allein.',
  },
  't802-lever-o1b': {
    scenario: { ...sc('t802-lever-o1b', 'T-802 O1b: wie t802-bots, (a′) + Bahn kostenlos bis Schmuggel-Level 3', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnown: true, trainBeginnerFactor: 0 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Ohne Bahnkosten trägt auch eine schmale Spanne; A stürzt deutlich seltener ab.',
  },
  't802-lever-o2': {
    scenario: { ...sc('t802-lever-o2', 'T-802 O2: wie t802-bots, (a′) + Bahn −50 % bis Schmuggel-Level 5', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairStartKnown: true, trainBeginnerFactor: 0.5, trainBeginnerLevel: 5 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Ein längerer Einsteigertarif senkt die A-Abstürze stärker als (d) bis Level 3.',
  },
  // T-802, PO 2026-12-30: Schwarzfahren für Einsteiger (F-TRV-07 Entwurf), Population wie t802-bots, mit Bot-Wiederanlauf
  't802-fare-f1': {
    scenario: { ...sc('t802-fare-f1', 'T-802 F-TRV-07 F1: wie t802-bots mit Wiederanlauf, Schwarzfahren bis Schmuggel-Level 5 (q = 0,05, D = 18 Ticks)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, botRestart: true, fareDodgeQ: 0.05, fareDodgeDelay: 18 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Schwarzfahren nimmt Einsteigern die Bahnkosten wie L2; das Risiko (Verspätung) bremst nur wenig.',
  },
  't802-fare-f2': {
    scenario: { ...sc('t802-fare-f2', 'T-802 F-TRV-07 F2: wie t802-bots mit Wiederanlauf, Schwarzfahren bis Schmuggel-Level 5 (q = 0,1, D = 18 Ticks)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, botRestart: true, fareDodgeQ: 0.1, fareDodgeDelay: 18 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Schwarzfahren nimmt Einsteigern die Bahnkosten wie L2; das Risiko (Verspätung) bremst nur wenig.',
  },
  't802-fare-f3': {
    scenario: { ...sc('t802-fare-f3', 'T-802 F-TRV-07 F3: wie t802-bots mit Wiederanlauf, Schwarzfahren bis Schmuggel-Level 5 (q = 0,05, D = 36 Ticks)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, botRestart: true, fareDodgeQ: 0.05, fareDodgeDelay: 36 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Schwarzfahren nimmt Einsteigern die Bahnkosten wie L2; das Risiko (Verspätung) bremst nur wenig.',
  },
  't802-fare-f4': {
    scenario: { ...sc('t802-fare-f4', 'T-802 F-TRV-07 F4: wie t802-bots mit Wiederanlauf, Schwarzfahren bis Schmuggel-Level 5 (q = 0,1, D = 36 Ticks)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, botRestart: true, fareDodgeQ: 0.1, fareDodgeDelay: 36 }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Schwarzfahren nimmt Einsteigern die Bahnkosten wie L2; das Risiko (Verspätung) bremst nur wenig.',
  },
  // ---------------------------------------------------------------- T-802 (b): Bot-Vorsprung und Verhaltenssignale
  't802-bots': {
    scenario: { ...sc('t802-bots', 'T-802 (b): wie t802-fair, zusätzlich beobachtet Bot X (24/7), Bot Y (≈ 18 h), Dauerspieler H und Schichtarbeiter S, alle mit E-Strategie (gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, activityLog: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Die Online-Zeit allein bringt einen großen Ranglisten-Vorsprung; Aktivitätsstunden pro Tag trennen Bots von menschlichen Dauerspielern, ein Bot mit Schlafpause bleibt darunter und behält einen Restvorsprung.',
  },
  't802-bots-full': {
    scenario: { ...sc('t802-bots-full', 'T-802 (b): wie t802-bots, Vollwissen (Vergleich zur Vorab-Schätzung; gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, activityLog: true }), tracked: ['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'H', 'S'], seedPrefix: 't120-final' },
    hypothesis: 'Wie t802-bots ohne ADR-026: Vergleich, ob die Informationsregeln den Bot-Vorsprung verändern.',
  },
  't802-fair-vet': {
    scenario: { ...sc('t802-fair-vet', 'T-802: wie t802-fair, beobachtete Bots A–E starten als Veteranen (Einheimisch überall, Erinnerung an alle Märkte; gepaart)', 90, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1, fairInfo: true, fairVeteranTracked: true }), seedPrefix: 't120-final' },
    hypothesis: 'Erfahrung lohnt sich messbar: Veteranen erreichen bei gleichem Profil ein höheres Vermögen als Neulinge (t802-fair), bleiben aber unter dem Vollwissen (t802-full).',
  },
  // ---------------------------------------------------------------- B-2: Kokain-Dominanz
  // Basis = b11-theta45 (ADR-023-Empfehlung + NPC-Händler k = 1, θ₀ = 0,45); je eine Änderung.
  'b2-coke-cons': {
    scenario: sc('b2-coke-cons', 'B-2: wie b11-theta45, goods.kokain.consumption 0,004 → 0,003', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'goods.kokain.consumption': 0.003 },
    hypothesis: 'Weniger Kokain-Konsum verteilt den Handel auf mehrere Waren. Statisch [gemessen] kaum Wirkung: consumption gilt in allen Städten gleich und kürzt sich im Preisverhältnis heraus.',
  },
  'b2-ams-police': {
    scenario: sc('b2-ams-police', 'B-2: wie b11-theta45, city.amsterdam.police 0,3 → 0,45', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'city.amsterdam.police': 0.45 },
    hypothesis: 'Mehr Polizei in Amsterdam nimmt der Kurzroute Rotterdam → Amsterdam die Dominanz.',
  },
  'b2-rot-supply': {
    scenario: sc('b2-rot-supply', 'B-2: wie b11-theta45, city.rotterdam.supply.kokain 2,5 → 2,0', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'city.rotterdam.supply.kokain': 2.0 },
    hypothesis: 'Ein kleineres Kokain-Angebot im Erzeugerhafen senkt die Marge der Top-Route (statisch 1.470 → 998 €/h), ohne die Sackgassen-Quote von A und B zu erhöhen.',
  },
  'b2-coke-cons2': {
    scenario: sc('b2-coke-cons2', 'B-2: wie b11-theta45, goods.kokain.consumption 0,004 → 0,002', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'goods.kokain.consumption': 0.002 },
    hypothesis: 'b2-coke-cons wirkte über die Markttiefe (kleinere Bestände, mehr Preis-Slippage für große Ladungen): Halbierter Konsum senkt den Kokain-Anteil deutlich unter 50 %.',
  },
  'b2-coke-vol': {
    scenario: sc('b2-coke-vol', 'B-2: wie b11-theta45, goods.kokain.volume 1 → 2', 90, 48, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'goods.kokain.volume': 2 },
    hypothesis: 'Doppeltes Volumen halbiert die Kokain-Menge je Fahrzeugladung; Einsteiger (budgetbegrenzt) trifft das kaum. Der Kokain-Anteil sinkt, ohne A/B zu verschlechtern.',
  },
  'b2-coke-cons-365': {
    scenario: sc('b2-coke-cons-365', 'B-2: wie b2-coke-cons über 365 Tage', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0, 'npc.trader_threshold_base': 0.45, 'goods.kokain.consumption': 0.003 },
    hypothesis: 'Wie b2-coke-cons, langfristig (Vergleich b11-theta45-365).',
  },
  'b11-npc-365': {
    scenario: sc('b11-npc-365', 'B-11: wie b11-npc über 365 Tage (Vergleich zu b11-theta-365)', 365, 8, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true, npc: true, npcIntensity: 1 }),
    overrides: { ...REC_W0 },
    hypothesis: 'Referenz für b11-theta-365: NPC-Händler mit θ₀ = 0,15 über ein Jahr.',
  },
  'adr023-rec-w0-365': {
    scenario: sc('adr023-rec-w0-365', 'wie adr023-rec-w0 über 365 Tage (ohne NPC)', 365, 24, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { ...REC_W0 },
    hypothesis: 'Referenz ohne NPC-Händler für b11-theta-365 (gleiche ADR-023-Konfiguration).',
  },
  'adr023-rec-365': {
    scenario: sc('adr023-rec-365', 'wie adr023-rec über 365 Tage', 365, 8, 30, { ...BASE_OPTIONS, adr023: true, laundering: true, loanShark: true }),
    overrides: { 'loan_shark.amount': 100_000, 'loan_shark.max_assets': 20_000, 'professions.finanzen_xp_per_eur': 0.01 },
    hypothesis: 'Langfristig erreichen aktive Spieler W3 (L10), und die Wäsche-Progression bleibt erlebbar; Papers (W4) bleiben selten.',
  },
  'adr023-w0-085': {
    scenario: sc('adr023-w0-085', 'wie adr023, W0-Kurs 0,70–1,00 (Ø 0,85) statt 0,40–1,00 (Ø 0,70)', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true }),
    overrides: { 'laundering.tiers.gambling.rate_min': 0.7 },
    hypothesis: 'Ein günstigerer Einstiegskurs macht Waschen gegenüber dem Kontrollrisiko (2–6 % je Fahrt) lohnend und senkt Sackgassen.',
  },
  'adr023-w0narrow': {
    scenario: sc('adr023-w0narrow', 'wie adr023, W0-Kurs 0,55–0,85 (gleicher Mittelwert 0,70)', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true }),
    overrides: { 'laundering.tiers.gambling.rate_min': 0.55, 'laundering.tiers.gambling.rate_max': 0.85 },
    hypothesis: 'Die Spanne beeinflusst nur die Streuung, nicht Sackgassen oder Median.',
  },
  'adr023-xp10': {
    scenario: sc('adr023-xp10', 'wie adr023, professions.finanzen_xp_per_eur 0,001 → 0,01', 90, 12, 30, { ...BASE_OPTIONS, adr023: true, laundering: true }),
    overrides: { 'professions.finanzen_xp_per_eur': 0.01 },
    hypothesis: 'Mit 10-facher Finanzen-XP erreichen aktive Spieler W1 (L2) in Wochen statt nie; die Wäsche-Progression wird erlebbar.',
  },
  'h-control': {
    scenario: sc('h-control', 'Hypothese: travel.control_base 0,02 → 0,015', 90, 12, 30),
    overrides: { 'travel.control_base': 0.015 },
    hypothesis: 'Weniger Kontrollen helfen vor allem risikoarmen Spielern (A) und reduzieren Totalverluste (C).',
  },
};
