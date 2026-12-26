/**
 * Mock-Spieldaten. Zahlen, Anzeigenamen und Bildpfade kommen beim Build aus
 * docs/game-design/parameters.toml (Agent 2) über das virtuelle Modul `virtual:game-params`
 * (vite/gameParams.ts, ADR-020) – Mock und Backend schöpfen aus derselben Quelle.
 * Schlüssel/Slugs sind technisch und werden nie angezeigt (T-112). Geld in Cent (ADR-019),
 * Laderaum in Volumeneinheiten (T-119).
 *
 * Nur hier gepflegt (nicht Teil der Spezifikation, reine Demo): Bots und Bot-Clans.
 */
import params from 'virtual:game-params';

type Table = Record<string, unknown>;
const table = (key: string): Table => (params[key] ?? {}) as Table;
const entries = (key: string): [string, Table][] => Object.entries(table(key)) as [string, Table][];
const num = (t: Table, k: string, d = 0): number => (typeof t[k] === 'number' ? (t[k] as number) : d);
const str = (t: Table, k: string): string | null => (typeof t[k] === 'string' ? (t[k] as string) : null);
const numMap = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries((v ?? {}) as Table).filter(([, x]) => typeof x === 'number')) as Record<
    string,
    number
  >;

export interface CitySeed {
  slug: string;
  name: string;
  /** Einwohner in Tausend */
  pop: number;
  wealth: number;
  /** 0–1 */
  police: number;
  /** ct pro Liter */
  fuelPrice: number;
  spaceport: boolean;
  supply: Record<string, number>;
  demand: Record<string, number>;
}

/** Nur Erdstädte; Weltraumorte kommen mit dem Weltraum-Feature. */
export const CITIES: CitySeed[] = entries('city').map(([slug, c]) => ({
  slug,
  name: str(c, 'name') ?? '—',
  pop: num(c, 'pop', 100),
  wealth: num(c, 'wealth', 1),
  police: num(c, 'police', 0.5),
  fuelPrice: num(c, 'fuel_price', 185),
  spaceport: c.spaceport === true,
  supply: numMap(c.supply),
  demand: numMap(c.demand),
}));

/** Straßendistanzen in km, Schlüssel alphabetisch „a-b“ ([distances]). */
export const DISTANCES: Record<string, number> = numMap(params.distances);

export interface CommoditySeed {
  slug: string;
  name: string;
  /** Volumeneinheiten je Einheit */
  volume: number;
  /** ct pro Einheit */
  basePrice: number;
  heat: number;
  image: string | null;
}

/** Nur Erdwaren; Weltraumwaren werden erst mit dem Weltraum-Feature gehandelt. */
export const COMMODITIES: CommoditySeed[] = entries('goods')
  .filter(([, g]) => (str(g, 'realm') ?? 'earth') === 'earth')
  .map(([slug, g]) => ({
    slug,
    name: str(g, 'name') ?? '—',
    volume: num(g, 'volume', 1),
    basePrice: num(g, 'base_price', 1000),
    heat: num(g, 'heat', 1),
    image: str(g, 'image'),
  }));

export interface VehicleSeed {
  slug: string;
  name: string;
  price: number;
  speedKmh: number;
  /** Liter pro 100 km */
  consumption: number;
  /** Volumeneinheiten */
  capacity: number;
  hide: number;
  image: string | null;
}

export const VEHICLES: VehicleSeed[] = entries('vehicles').map(([slug, v]) => ({
  slug,
  name: str(v, 'name') ?? '—',
  price: num(v, 'price'),
  speedKmh: num(v, 'speed', 80),
  consumption: num(v, 'consumption', 8),
  capacity: num(v, 'capacity', 100),
  hide: num(v, 'hide', 0),
  image: str(v, 'image'),
}));

export interface EquipmentSeed {
  slug: string;
  /** null, wenn parameters.toml keinen Namen hat (wie im Vertrag) */
  name: string | null;
  slot: 'WEAPON' | 'ARMOR';
  strength: number;
  price: number;
  image: string | null;
}

const equipment = (key: 'weapons' | 'armor', slot: EquipmentSeed['slot']): EquipmentSeed[] =>
  entries(key)
    .map(([slug, e]) => ({
      slug,
      name: str(e, 'name'),
      slot,
      strength: num(e, 'strength'),
      price: num(e, 'price'),
      image: str(e, 'image'),
    }))
    .sort((a, b) => a.price - b.price);

export const EQUIPMENT: EquipmentSeed[] = [...equipment('weapons', 'WEAPON'), ...equipment('armor', 'ARMOR')];

export interface EventSeed {
  key: string;
  name: string;
  /** Wahrscheinlichkeit pro Tick und Markt */
  probability: number;
  /** Dauer in Ticks */
  duration: number;
  stockShock: number;
  supplyMult: number;
  demandMult: number;
}

export const EVENTS: EventSeed[] = entries('events').map(([key, e]) => ({
  key,
  name: str(e, 'name') ?? '—',
  probability: num(e, 'probability'),
  duration: num(e, 'duration', 36),
  stockShock: num(e, 'stock_shock', 1),
  supplyMult: num(e, 'supply_mult', 1),
  demandMult: num(e, 'demand_mult', 1),
}));

const player = table('player');
export const START = {
  cashBlack: num(player, 'start_cash_black', 200_000),
  cashWhite: num(player, 'start_cash_white', 0),
  backpackCapacity: num(player, 'backpack_capacity', 60),
  maxHealth: num(player, 'hp_max', 100),
};

const travel = table('travel');
export const TRAIN = {
  speedKmh: num(travel, 'train_speed', 120),
  centsPerKm: num(travel, 'train_price_per_km', 15),
};
export const VEHICLE_RESALE_RATE = num(travel, 'vehicle_resale_rate', 0.6);
export const CLAN_FOUNDING_COST = num(table('clans'), 'founding_cost', 5_000_000);
/** Clan-Wahl und Misstrauensvotum (T-309, F-CLN-08/09), Werte in Ticks */
const clanT = table('clans');
export const CLAN_RULES = {
  electionTicks: num(clanT, 'election_duration_ticks', 72),
  noConfidenceTicks: num(clanT, 'no_confidence_duration_ticks', 72),
  cooldownTicks: num(clanT, 'no_confidence_cooldown_ticks', 1_008),
  candidateMinTenureTicks: num(clanT, 'election_candidate_min_tenure_ticks', 1_008),
  quorumNum: num(clanT, 'no_confidence_quorum_num', 2),
  quorumDen: num(clanT, 'no_confidence_quorum_den', 3),
};
/** Ticks pro Stunde (F-TRV-01: 6), Sekunden pro Tick (600) */
export const TICKS_PER_HOUR = 6;
export const SECONDS_PER_TICK = 600;

/* -------------------------------------------- Geldwäsche & Kredithai */

export interface LaunderingTierSeed {
  key: 'gambling' | 'strawman' | 'shell' | 'foundation';
  tier: number;
  name: string;
  minLevel: number;
  rate: number | null;
  rateMin: number | null;
  rateMax: number | null;
  minAmount: number;
  dailyCap: number;
  dailyCapPerLevel: number;
}

const tiersTable = (table('laundering').tiers ?? {}) as Record<string, Table>;
const TIER_ORDER = ['gambling', 'strawman', 'shell', 'foundation'] as const;
export const LAUNDERING_TIERS: LaunderingTierSeed[] = TIER_ORDER.filter((k) => tiersTable[k]).map((key) => {
  const t = tiersTable[key]!;
  return {
    key,
    tier: num(t, 'tier'),
    name: str(t, 'name') ?? '—',
    minLevel: num(t, 'min_level'),
    rate: typeof t.rate === 'number' ? t.rate : null,
    rateMin: typeof t.rate_min === 'number' ? t.rate_min : null,
    rateMax: typeof t.rate_max === 'number' ? t.rate_max : null,
    minAmount: num(t, 'min_amount'),
    dailyCap: num(t, 'daily_cap', num(t, 'daily_cap_base')),
    dailyCapPerLevel: num(t, 'daily_cap_per_level'),
  };
});

const shark = table('loan_shark');
export const LOAN_SHARK = {
  name: str(shark, 'name') ?? '—',
  amount: num(shark, 'amount', 100_000),
  maxAssets: num(shark, 'max_assets', 20_000),
  maxVehicles: num(shark, 'max_vehicles', 1),
  maxWeapons: num(shark, 'max_weapons', 0),
  repaymentRate: num(shark, 'repayment_rate', 0.5),
  repayFactor: num(shark, 'repay_factor', 1),
};

const prof = table('professions');
export const PROFESSIONS = {
  xpPerLevelK: num(prof, 'xp_per_level_k', 100),
  levelMax: num(prof, 'level_max', 20),
  finanzenXpPerEur: num(prof, 'finanzen_xp_per_eur', 0.01),
};
export const TICKS_PER_DAY = num(table('meta'), 'ticks_per_day', 144);

const tradeT = table('trade');
const econ = table('economy');
/** Handel (F-TRD-01..03) */
export const TRADE = {
  spreadBase: num(tradeT, 'spread_base', 0.1),
  maxTradeShare: num(tradeT, 'max_trade_share', 0.9),
  slippageTolerance: num(tradeT, 'slippage_tolerance', 0.02),
  elasticity: num(econ, 'elasticity', 0.5),
};

/** Reisen und Kontrollen (F-TRV-01…06) */
export const TRAVEL = {
  segmentKm: num(travel, 'segment_km', 100),
  controlBase: num(travel, 'control_base', 0.02),
  controlSegmentMax: num(travel, 'control_segment_max', 0.5),
  cargoHeatHalf: num(travel, 'cargo_heat_half', 50),
  heatOnBust: num(travel, 'heat_on_bust', 30),
  bribeCostRate: num(travel, 'bribe_cost_rate', 0.5),
  bribeBaseSuccess: num(travel, 'bribe_base_success', 0.6),
  bribePolicePenalty: num(travel, 'bribe_police_penalty', 0.5),
  bribeSuccessMin: num(travel, 'bribe_success_min', 0.05),
  bribeSuccessMax: num(travel, 'bribe_success_max', 0.9),
  decisionTimeoutTicks: num(travel, 'control_decision_timeout_ticks', 3),
};

/* --------------------------------------------------------- Nur Demo */

export const BOT_NAMES = [
  'Torseten',
  'Weedfried',
  'Schattenfuchs',
  'KalteHand',
  'Don_Paolo',
  'NachtSchicht',
  'Ratte_Rudi',
  'LadyKoks',
  'Hafenkind',
  'Moneyboy99',
  'StilleWasser',
  'Bahnhofsboss',
];

export const BOT_CLANS = [
  {
    name: 'Bahnhofsviertel Familie',
    tag: 'BVF',
    description: 'Die alten Hasen der Stadt. Wer mitmacht, ist geschützt.',
  },
  { name: 'Hafenratten', tag: 'HFR', description: 'Fähren, Container, Lagerhallen. Wir bewegen alles.' },
  { name: 'Nordlicht Syndikat', tag: 'NLS', description: 'Leise, effizient, international.' },
];

/**
 * Demo-Beschleunigung: 1 Mock-Tick = 30 s (im Spiel 10 min); Reisezeiten ÷ 240.
 * Per localStorage `dd-mock-tick-ms` überschreibbar (z. B. 600000 für echte 10 min, Messung T-807a).
 */
export const MOCK_TICK_MS = (() => {
  try {
    const o = Number(globalThis.localStorage?.getItem('dd-mock-tick-ms'));
    if (Number.isInteger(o) && o >= 1_000) return o;
  } catch {
    /* kein Speicher */
  }
  return 30_000;
})();
export const TRAVEL_TIME_SCALE = 240;
/** Ereignisse sind im Spiel selten; für die Demo deutlich häufiger. */
export const EVENT_DEMO_BOOST = 20;
/** Kontrollen sind im Spiel selten; für die Demo häufiger. */
export const CONTROL_DEMO_BOOST = 6;
/** Entscheidungsfenster einer Kontrolle in der Demo (im Spiel 3 Ticks = 30 min). */
export const CONTROL_DEMO_DECIDE_MS = 45_000;

/** Kalender-Events (T-129, F-CTY-04): echte Großevents, jährlich wiederkehrend. */
export interface CalendarEventSeed {
  key: string;
  name: string;
  city: string;
  anchor: 'fixed' | 'easter';
  /** fixed: "MM-DD"; easter: Tage Versatz zum Ostersonntag */
  from: string | number;
  to: string | number;
  demand: Record<string, number>;
  police: number;
}

export const CALENDAR_EVENTS: CalendarEventSeed[] = entries('calendar_events').map(([key, e]) => ({
  key,
  name: str(e, 'name') ?? '—',
  city: str(e, 'city') ?? '',
  anchor: e.anchor === 'easter' ? 'easter' : 'fixed',
  from: (e.from as string | number) ?? '01-01',
  to: (e.to as string | number) ?? '01-01',
  demand: numMap(e.demand),
  police: num(e, 'police', 1),
}));
