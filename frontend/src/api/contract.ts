/**
 * Rohformate des Backend-Vertrags `docs/api/API-CONTRACT.md` (ADR-011, Owner: Agent 3),
 * Stand „Datenmodell v2“ (Breaking Changes, ADR-011 Nachtrag, PR #33).
 * Nur `api/adapters.ts` und die Mocks verwenden diese Typen direkt; die Oberfläche
 * arbeitet mit den UI-Modellen aus `api/types.ts`.
 *
 * Abschnitt „Noch nicht implementiert“: Formate stammen aus dem Anforderungsdokument
 * `docs/frontend/API-CONTRACT.md` und sind mit (draft) markiert.
 */

/** Ganzzahlige Cent als String (ADR-019). */
export type Cents = string;
export type ISO = string;

export type ClanRoleDto = 'GODFATHER' | 'CONSIGLIERE' | 'CAPO' | 'SOLDIER' | 'ASSOCIATE';
export type PlayerStatusDto = 'IDLE' | 'TRAVELING' | 'IN_COMBAT' | 'HOSPITAL' | 'JAIL';
export type Realm = 'earth' | 'space';
export type AccountDto = 'CASH' | 'BANK';
export type TransactionReasonDto =
  | 'START_CAPITAL'
  | 'TRADE_BUY'
  | 'TRADE_SELL'
  | 'TRAVEL_FUEL'
  | 'TRAVEL_TICKET'
  | 'BRIBE'
  | 'CONFISCATION'
  | 'VEHICLE_BUY'
  | 'VEHICLE_SALE'
  | 'EQUIPMENT_BUY'
  | 'EQUIPMENT_SALE'
  | 'CREW'
  | 'LOOT_GAINED'
  | 'LOOT_LOST'
  | 'LAUNDERING'
  | 'BUSINESS_INCOME'
  | 'BUSINESS_UPKEEP'
  | 'CLAN_DEPOSIT'
  | 'CLAN_PAYOUT'
  | 'CLAN_TAX'
  | 'EMERGENCY_LOAN'
  | 'LOAN_REPAYMENT'
  | 'ACCOUNT_DELETION'
  | 'ADMIN';

export interface Page {
  total: number;
  limit: number;
  offset: number;
}

/* Auth & System */
export interface UserDto {
  id: string;
  email: string;
  username: string;
  role: 'PLAYER' | 'ADMIN';
  playerId: string;
}
export interface AuthResponseDto {
  accessToken: string;
  refreshToken: string;
  user: UserDto;
}
export interface ImagesDto {
  fallback: Record<'goods' | 'vehicles' | 'weapons' | 'armor' | 'crew' | 'ships', string | null>;
  allowedExtensions: string[];
}

/* Spieler */
export interface CityRefDto {
  id: string;
  slug: string;
  name: string;
}
export interface PlayerDto {
  id: string;
  name: string;
  /** Bargeld (Schwarzgeld, mitgeführt) – ADR-023 */
  cash: Cents;
  /** Bankkonto (gewaschen) – ADR-023 */
  bank: Cents;
  health: number;
  maxHealth: number;
  level: number;
  experience: number;
  experienceForNextLevel: number | null;
  reputation: number;
  /** Fahndungsdruck in der aktuellen Stadt (Float 0–100) */
  heat: number;
  status: PlayerStatusDto;
  statusUntil: ISO | null;
  createdAt: ISO;
  currentCity: CityRefDto | null;
  clanId: string | null;
  clan: { id: string; name: string; tag: string; role: ClanRoleDto } | null;
  /** Offene Türsteher-Kontrolle (T-806, geplant); fehlt bis dahin */
  checkpoint?: { id: string; expiresAt: ISO } | null;
}
export interface MoneyTransactionDto {
  id: string;
  account: AccountDto;
  amount: Cents;
  /** Saldo dieses Kontos nach der Buchung */
  balanceAfter: Cents;
  reason: TransactionReasonDto;
  refId: string | null;
  createdAt: ISO;
}
export interface OnlineDto {
  count: number;
  players: { id: string; name: string; level: number; clanTag: string | null }[];
}

/* Welt & Markt */
export interface CityDto {
  id: string;
  slug: string;
  name: string;
  realm: Realm;
  /** Einwohner in Tausend */
  pop: number;
  wealth: number;
  /** Polizeistärke 0–1 */
  police: number;
  /** ct pro Liter */
  fuelPrice: Cents;
  spaceport: boolean;
}
export interface ConnectionDto {
  toCityId: string;
  toCity: CityRefDto;
  distanceKm: number;
}
export interface CommodityDto {
  id: string;
  slug: string;
  name: string;
  realm: Realm;
  basePrice: Cents;
  /** Volumeneinheiten je Einheit */
  unitVolume: number;
  /** Bildpfad relativ zu images/ (ADR-020) */
  image: string | null;
}
export interface MarketRowDto {
  commodity: CommodityDto;
  /** Marktbestand (Kommazahl) */
  stock: number;
  /** Gleichgewichtspreis P* (F-ECO-07) in Cent – nur Anzeige */
  referencePrice: Cents;
  activeEvent: string | null;
  eventTicksLeft: number | null;
  updatedAt: ISO;
}
export interface MarketDto {
  city: CityRefDto;
  markets: MarketRowDto[];
}
export interface PricePointDto {
  city: CityRefDto;
  referencePrice: Cents;
}
export interface OverviewDto {
  commodities: {
    commodity: CommodityDto;
    lowestPrice: PricePointDto | null;
    highestPrice: PricePointDto | null;
  }[];
}

/* Besitz */
export interface InventoryDto {
  items: { commodity: CommodityDto; quantity: number; avgBuyPrice: Cents }[];
  /** Volumeneinheiten: Rucksack + aktives Fahrzeug (nie null) */
  capacity: number;
  used: number;
}
export interface VehicleTypeDto {
  id: string;
  slug: string;
  name: string;
  price: Cents;
  speedKmh: number;
  consumptionPer100Km: number;
  /** Volumeneinheiten */
  capacity: number;
  /** Versteckbonus gegen Kontrollen (0–1) */
  hide: number;
  image: string | null;
}
export interface VehicleDto {
  id: string;
  condition: number;
  isActive: boolean;
  purchasedAt: ISO;
  vehicleType: VehicleTypeDto;
}
export interface EquipmentTypeDto {
  id: string;
  slug: string;
  slot: 'WEAPON' | 'ARMOR';
  /** null, solange der Eintrag in parameters.toml keinen Namen hat */
  name: string | null;
  strength: number;
  price: Cents;
  image: string | null;
}
export interface EquipmentDto {
  id: string;
  equipped: boolean;
  acquiredAt: ISO;
  equipmentType: EquipmentTypeDto;
}
/* Reisen (T-202, travel.md F-TRV-01…06) */
export type TravelModeDto = 'TRAIN' | 'VEHICLE';
export interface TravelQuoteOptionDto {
  mode: TravelModeDto;
  vehicle: { id: string; vehicleType: { slug: string; name: string } } | null;
  ticks: number;
  durationSeconds: number;
  /** Bahnticket bzw. Treibstoff (Cent) */
  cost: Cents;
  /** Bargeld + Bank reichen */
  affordable: boolean;
  /** Laderaum (VE); mit der Bahn nur der Rucksack */
  capacity: number;
  used: number;
  fits: boolean;
  /** Kontrollwahrscheinlichkeit je Segment und für die ganze Reise (F-TRV-04) */
  control: { segments: number; perSegment: number; trip: number };
}
export interface TravelQuoteDto {
  from: CityRefDto;
  to: CityRefDto;
  distanceKm: number;
  nextTickAt: ISO;
  options: TravelQuoteOptionDto[];
}
export type ControlOutcomeDto = 'BRIBED' | 'BRIBE_FAILED' | 'COOPERATED' | 'TIMED_OUT' | 'NOTHING_FOUND';
export interface TravelControlDto {
  tick: number;
  decideUntilTick: number;
  decideUntil: ISO;
  /** null = offen, Spieler muss entscheiden */
  outcome: ControlOutcomeDto | null;
  cargoBaseValue: Cents;
  carriedCash: Cents;
  bribeCost: Cents;
  bribeChance: number;
  bribePossible: boolean;
}
export interface TravelDto {
  id: string;
  status: 'IN_PROGRESS' | 'ARRIVED' | 'CANCELLED';
  mode: TravelModeDto;
  distanceKm: number;
  cost: Cents;
  departTick: number;
  arriveTick: number;
  departedAt: ISO;
  /** Geplante Ankunft; bei offener Kontrolle wartet die Ankunft auf die Entscheidung */
  arrivesAt: ISO;
  waitingForControl: boolean;
  fromCity: CityRefDto;
  toCity: CityRefDto;
  vehicle: { id: string; vehicleType: { slug: string; name: string } } | null;
  control: TravelControlDto | null;
}
export interface ControlResultDto {
  control: {
    outcome: ControlOutcomeDto;
    /** Cent-String, "0" ohne Bestechung */
    bribePaid: Cents;
    /** goods: Menge je Waren-Slug, z. B. { "lsd": 3 } (wie im Backend) */
    confiscated: { cash: Cents; goods: Record<string, number> } | null;
  };
  travel: TravelDto | null;
}

/* Clans & Soziales */
export interface ClanListItemDto {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  createdAt: ISO;
  memberCount: number;
}
export interface ClanMemberDto {
  playerId: string;
  name: string;
  level: number;
  reputation: number;
  role: ClanRoleDto;
  joinedAt: ISO;
}
export interface ClanDetailDto extends ClanListItemDto {
  /** Clan-Kasse (ADR-018), nur für Mitglieder, sonst null */
  treasury: { cash: Cents; bank: Cents } | null;
  members: ClanMemberDto[];
  /** Laufende Abstimmung (T-309), sonst null; fehlt bei älteren Backends */
  ballot?: { id: string; kind: BallotKindDto; closesAt: ISO } | null;
}
export interface ClanInviteDto {
  id: string;
  createdAt: ISO;
  clan: { id: string; name: string; tag: string };
  invitedBy: { id: string; name: string } | null;
}
export type RankingTypeDto = 'wealth' | 'reputation' | 'level' | 'clans';
export type RankingEntryDto =
  | {
      rank: number;
      player: { id: string; name: string; level: number; clanTag: string | null };
      value: string;
    }
  | { rank: number; clan: { id: string; name: string; tag: string; memberCount: number }; value: string };
export interface RankingDto extends Page {
  type: RankingTypeDto;
  entries: RankingEntryDto[];
  /** Additiv (T-304, Vorschlag): eigener Platz, auch außerhalb der Seite; null ohne Platz (z. B. ohne Clan) */
  me?: { rank: number; value: string } | null;
  /** Additiv (T-304, Vorschlag): Stand der Liste, falls periodisch berechnet */
  updatedAt?: ISO | null;
}
export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown> | null;
  readAt: ISO | null;
  createdAt: ISO;
}
export interface TickerEventDto {
  id: string;
  type: string;
  message: string;
  data: Record<string, unknown> | null;
  createdAt: ISO;
}

/* Handel (T-106) */
export type TradeLimitDto = 'STOCK' | 'CAPACITY' | 'CASH' | 'OWNED';
export interface QuoteDto {
  side: 'BUY' | 'SELL';
  quantity: number | null;
  /** Kosten (Kauf) bzw. Erlös (Verkauf) in Cent; null ohne Menge oder bei zu großer Kaufmenge */
  total: Cents | null;
  /** Kauf: Aufteilung erst Bargeld, Rest Bankkonto; sonst null */
  payment: { cash: Cents; bank: Cents } | null;
  /** Verkauf: Anteil an den Kredithai ("0" ohne Kredit); sonst null */
  loanRepayment: Cents | null;
  unitPrice: Cents | null;
  maxQuantity: number;
  limitedBy: TradeLimitDto;
  spread: number;
  stock: number;
}
export interface TradeResultDto {
  /** Teil des Verkaufserlöses, der an den Kredithai ging */
  loanRepayment: Cents;
  player: PlayerDto;
  inventory: InventoryDto;
  transaction: {
    id: string;
    cityId: string;
    commodityId: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    unitPrice: Cents;
    total: Cents;
    createdAt: ISO;
  };
}

/* Geldwäsche und Kredithai (T-121, ADR-023) */
export type LaunderingTierKey = 'gambling' | 'strawman' | 'shell' | 'foundation';
export interface LaunderingTierDto {
  key: LaunderingTierKey;
  tier: number;
  name: string;
  minLevel: number;
  unlocked: boolean;
  /** Fester Kurs; null bei gambling (Kurs je Vorgang gewürfelt) */
  rate: number | null;
  rateMin: number | null;
  rateMax: number | null;
  minAmount: Cents;
  dailyCap: Cents;
  usedToday: Cents;
  remainingToday: Cents;
}
export interface FinanzenDto {
  xp: number;
  level: number;
  /** null auf dem Höchstlevel */
  xpForNextLevel: number | null;
}
export interface LaunderingDto {
  day: number;
  nextDayAt: ISO;
  cash: Cents;
  bank: Cents;
  finanzen: FinanzenDto;
  tiers: LaunderingTierDto[];
}
export interface LaunderResultDto {
  tier: LaunderingTierKey;
  requested: Cents;
  accepted: Cents;
  rate: number;
  credit: Cents;
  cash: Cents;
  bank: Cents;
  usedToday: Cents;
  remainingToday: Cents;
  finanzen: { xp: number; level: number; xpGained: number; levelUp: boolean };
}
export interface LoanDto {
  principal: Cents;
  repayTotal: Cents;
  outstanding: Cents;
  openedTick: number;
}
export interface LoanSharkDto {
  name: string;
  amount: Cents;
  repayTotal: Cents;
  repaymentRate: number;
  eligible: boolean;
  conditions: {
    vehicles: { current: number; max: number; ok: boolean };
    weapons: { current: number; max: number; ok: boolean };
    assets: { current: Cents; maxExclusive: Cents; ok: boolean };
    noOpenLoan: { ok: boolean };
    /** Additiv (T-201): nur in einer Stadt, nicht auf Reise oder während einer Kontrolle. */
    inCity?: { ok: boolean };
  };
  openLoan: LoanDto | null;
}

/* Reale Daten (ADR-025, T-128): GET /cities/:slug/facts – nur Anzeige, kein Einfluss aufs Spiel. */
export interface FactSourceDto {
  /** Anzeigetext, ungekürzt zu zeigen (data/real-world/README.md) */
  attribution: string;
  /** Ausführlicher Lizenztext */
  license: string;
  /** Kurzname als Linktext, z. B. "CC BY 4.0"; null, solange die Datendatei keinen hat */
  licenseName: string | null;
  licenseUrl: string;
  url: string;
  /** Abrufdatum YYYY-MM-DD */
  retrieved: string;
}
export interface CityFactsDto {
  city: string;
  notice: string;
  facts: {
    population: { value: number; year: number; label: string; source: FactSourceDto } | null;
    bigMac: {
      /** Big-Mac-Preis in US-Dollar als Dezimal-String, z. B. "7.08" */
      dollarPrice: string;
      /** Über-/Unterbewertung gegenüber dem Euro als Anteil, z. B. "-0.2324" = 23 % unterbewertet */
      eurRawValuation: string;
      /** Stand YYYY-MM-DD */
      date: string;
      /** Ländereintrag im Index, Euro-Länder gesammelt als "Euro area" */
      indexEntity: string;
      source: FactSourceDto;
    } | null;
  };
}

/* Großevents (T-131/T-132, F-CTY-04): GET /calendar-events?days&city – Wirkung nur qualitativ, keine Faktoren. */
export interface CalendarEventDto {
  key: string;
  name: string;
  city: { id: string; slug: string; name: string };
  /** YYYY-MM-DD, inklusiv; Osterversatz und Jahreswechsel aufgelöst */
  from: string;
  to: string;
  active: boolean;
  /** Slugs der Waren mit erhöhter Nachfrage */
  demandGoods: string[];
  morePolice: boolean;
}
/** GET /checkpoint (T-806, F-FAIR-07). Karten ohne Alt-Text; `textOptions` ist dieselbe Aufgabe als Liste. */
export interface CheckpointDto {
  id: string;
  prompt: string;
  cards: { id: string; imageUrl: string }[];
  textOptions: { id: string; label: string }[];
  expiresAt: ISO;
}
/** POST /checkpoint/:id */
export type CheckpointAnswerDto = { ok: true } | { ok: false; retryAt: ISO };
/** GET /world/clock (T-104). Vor dem Weltbeginn sind `tick` und `tickStartedAt` null. */
export interface WorldClockDto {
  tick: number | null;
  lastProcessedTick: number | null;
  tickStartedAt: ISO | null;
  nextTickAt: ISO;
  tickMinutes: number;
}
export interface CalendarEventsDto {
  /** Spieltag (Europe/Berlin, auch im Zeitraffer) */
  today: string;
  events: CalendarEventDto[];
}

/* ------------------------------------------------ Clan-Wahl (T-309, F-CLN-08/09) */
export type BallotKindDto = 'ELECTION' | 'NO_CONFIDENCE';
export type BallotTriggerDto =
  | 'GODFATHER_DELETED'
  | 'GODFATHER_RESIGNED'
  | 'GODFATHER_INACTIVE'
  | 'GODFATHER_LEFT'
  | 'NO_CONFIDENCE_PASSED'
  | 'MOTION';
export interface OpenBallotDto {
  id: string;
  kind: BallotKindDto;
  trigger: BallotTriggerDto;
  opensTick: number;
  closesTick: number;
  closesAt: ISO;
  candidates: { player: { id: string; name: string }; rank: ClanRoleDto; tenureTicks: number }[];
  eligible: boolean;
  myVote: { candidateId: string } | { approve: boolean } | null;
}
export type LastBallotDto =
  | {
      id: string;
      kind: 'ELECTION';
      closedTick: number;
      resolution: 'votes' | 'tiebreak' | 'single_member' | 'fallback';
      winner: { id: string; name: string };
      results: { player: { id: string; name: string }; votes: number; droppedOut: boolean }[];
    }
  | {
      id: string;
      kind: 'NO_CONFIDENCE';
      closedTick: number;
      resolution: string;
      eligible: number;
      yes: number;
      needed: number;
      passed: boolean;
    };
export interface ClanBallotDto {
  ballot: OpenBallotDto | null;
  last: LastBallotDto | null;
}
