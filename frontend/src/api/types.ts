/**
 * UI-Modelle. Die Oberfläche arbeitet ausschließlich mit diesen Typen.
 * `api/adapters.ts` übersetzt die Rohformate des Backend-Vertrags (`api/contract.ts`)
 * hierher – ändert sich der Vertrag, ändert sich nur der Adapter.
 */
import type {
  AccountDto,
  ClanRoleDto,
  ControlOutcomeDto,
  PlayerStatusDto,
  Realm,
  TransactionReasonDto,
  TravelControlDto,
  TravelModeDto,
} from './contract';

/** Geldbetrag in ganzzahligen Cent als String (ADR-019, BigInt-sicher). */
export type Money = string;
export type ISODate = string;
export type { Realm };

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  role: 'PLAYER' | 'ADMIN';
  playerId: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends AuthTokens {
  user: AuthUser;
}

export type PlayerStatus = PlayerStatusDto;
export type ClanRole = ClanRoleDto;

export interface CityRef {
  id: string;
  slug: string;
  name: string;
}

export interface Player {
  id: string;
  name: string;
  /** Bargeld = Schwarzgeld, mitgeführt (ADR-023) */
  cash: Money;
  /** Bankkonto = Weißgeld (ADR-023) */
  bank: Money;
  health: number;
  maxHealth: number;
  level: number;
  experience: number;
  /** null, solange die Levelkurve nicht feststeht */
  experienceForNextLevel: number | null;
  reputation: number;
  /** Fahndungsdruck in der aktuellen Stadt (0–100) */
  heat: number;
  currentCityId: string | null;
  currentCity: CityRef | null;
  status: PlayerStatus;
  statusUntil: ISODate | null;
  clanId: string | null;
  clan: { id: string; name: string; tag: string; role: ClanRole } | null;
  createdAt: ISODate;
  /** Offene Türsteher-Kontrolle (T-806) */
  checkpoint: { id: string; expiresAt: ISODate } | null;
}

export interface City {
  id: string;
  slug: string;
  name: string;
  realm: Realm;
  /** Einwohner (absolut, aus „Tausend“ umgerechnet) */
  population: number;
  wealth: number;
  /** Polizeistärke 0–1 */
  police: number;
  /** Spritpreis in Cent pro Liter */
  fuelPrice: Money;
  spaceport: boolean;
}

export interface CityConnection {
  toCityId: string;
  toCity: CityRef;
  distanceKm: number;
}

export interface CityDetail extends City {
  connections: CityConnection[];
}

export interface Commodity {
  id: string;
  slug: string;
  name: string;
  realm: Realm;
  basePrice: Money;
  /** Volumeneinheiten (VE) je Einheit */
  unitVolume: number;
  /** Bildpfad relativ zu images/ oder null (ADR-020) */
  image: string | null;
}

export type Trend = 'UP' | 'DOWN' | 'FLAT';

export interface MarketEntry {
  commodity: Commodity;
  /** Marktbestand (ganzzahlig gerundet für die Anzeige) */
  stock: number;
  /** Richtpreis (Gleichgewichtspreis) in Cent – echte Kauf-/Verkaufspreise je Menge folgen mit T-103 */
  referencePrice: Money;
  activeEvent: string | null;
  eventTicksLeft: number | null;
  /** Vom Client aus dem letzten bekannten Richtpreis abgeleitet */
  trend: Trend;
  updatedAt: ISODate;
}

export interface PricePoint {
  city: CityRef;
  referencePrice: Money;
}

export interface OverviewRow {
  commodity: Commodity;
  lowestPrice: PricePoint | null;
  highestPrice: PricePoint | null;
}

export interface InventoryItem {
  commodity: Commodity;
  quantity: number;
  avgBuyPrice: Money;
}

export interface Inventory {
  items: InventoryItem[];
  /** Volumeneinheiten: Rucksack + aktives Fahrzeug */
  capacity: number;
  used: number;
}

export type TradeSide = 'BUY' | 'SELL';

export interface TradeResult {
  player: Player;
  inventory: Inventory;
}

export interface VehicleType {
  id: string;
  slug: string;
  name: string;
  price: Money;
  speedKmh: number;
  consumptionPer100Km: number;
  /** Volumeneinheiten */
  capacity: number;
  /** Versteckbonus gegen Kontrollen (0–1) */
  hide: number;
  image: string | null;
}

export interface Vehicle {
  id: string;
  vehicleType: VehicleType;
  condition: number;
  isActive: boolean;
  purchasedAt: ISODate;
}

export interface EquipmentType {
  id: string;
  slug: string;
  slot: 'WEAPON' | 'ARMOR';
  /** Anzeigename; fehlt er in den Parametern, setzt der Adapter einen neutralen Namen je Slot */
  name: string;
  strength: number;
  price: Money;
  image: string | null;
}

export interface PlayerEquipment {
  id: string;
  equipmentType: EquipmentType;
  equipped: boolean;
  acquiredAt: ISODate;
}

export type TravelMode = TravelModeDto;
export type TravelControl = TravelControlDto;
export type ControlOutcome = ControlOutcomeDto;
export type {
  TravelQuoteDto as TravelQuote,
  TravelQuoteOptionDto as TravelQuoteOption,
  ControlResultDto as ControlResult,
} from './contract';

export interface Travel {
  id: string;
  mode: TravelMode;
  distanceKm: number;
  cost: Money;
  fromCityId: string;
  toCityId: string;
  fromCity: CityRef;
  toCity: CityRef;
  vehicleName: string | null;
  departedAt: ISODate;
  arrivesAt: ISODate;
  status: 'IN_PROGRESS' | 'ARRIVED' | 'CANCELLED';
  /** Offene Polizeikontrolle: Ankunft wartet auf die Entscheidung */
  waitingForControl: boolean;
  control: TravelControl | null;
}

export interface ClanSummary {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  memberCount: number;
  createdAt: ISODate;
}

export interface ClanMember {
  playerId: string;
  name: string;
  role: ClanRole;
  level: number;
  reputation: number;
  joinedAt: ISODate;
}

export interface ClanDetail extends ClanSummary {
  /** Clan-Kasse (ADR-018), nur für Mitglieder sichtbar, sonst null */
  treasury: { cash: Money; bank: Money } | null;
  members: ClanMember[];
  /** Laufende Abstimmung (T-309) */
  ballot: { id: string; kind: BallotKind; closesAt: ISODate } | null;
}

export interface ClanInvite {
  id: string;
  clan: { id: string; name: string; tag: string };
  invitedByName: string | null;
  createdAt: ISODate;
}

export type RankingType = 'wealth' | 'reputation' | 'level' | 'clans';

export interface RankingRow {
  rank: number;
  id: string;
  name: string;
  tag: string | null;
  level: number | null;
  /** Bei wealth/clans: Cent, sonst Zahl – immer als String */
  value: string;
  isMe: boolean;
}

export interface Ranking {
  type: RankingType;
  total: number;
  limit: number;
  offset: number;
  rows: RankingRow[];
  /** Eigener Platz, wenn das Backend ihn liefert (T-304) */
  me: { rank: number; value: string } | null;
  updatedAt: string | null;
}

export type NotificationKind =
  | 'TRAVEL_ARRIVED'
  | 'TRADE'
  | 'CLAN_INVITE'
  | 'MESSAGE'
  | 'COMBAT'
  | 'EVENT'
  | 'SYSTEM';

export interface GameNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string | null;
  readAt: ISODate | null;
  createdAt: ISODate;
}

export interface NotificationList {
  items: GameNotification[];
  unreadCount: number;
  total: number;
}

export type TransactionReason = TransactionReasonDto;
export type Account = AccountDto;

export interface MoneyTransaction {
  id: string;
  account: Account;
  amount: Money;
  /** Saldo des jeweiligen Kontos nach der Buchung */
  balanceAfter: Money;
  reason: TransactionReason;
  createdAt: ISODate;
}

export interface TickerEvent {
  id: string;
  text: string;
  createdAt: ISODate;
}

export interface ApiErrorBody {
  /** details: Validierungsliste (400) oder fachliche Zusatzinfos als Objekt (z. B. PRICE_CHANGED) */
  error: {
    code: string;
    message: string;
    details?: { path: string; message: string }[] | Record<string, unknown>;
  };
}

/* Geldwäsche und Kredithai (T-121, ADR-023): UI-Modelle entsprechen dem Vertrag 1:1. */
export type {
  LaunderingTierKey,
  LaunderingTierDto as LaunderingTier,
  LaunderingDto as Laundering,
  LaunderResultDto as LaunderResult,
  LoanDto as Loan,
  LoanSharkDto as LoanShark,
} from './contract';

/* Reale Daten (T-128) */
export interface FactSource {
  attribution: string;
  license: string;
  licenseName: string | null;
  /** Nur gesetzt, wenn es ein https-Link ist */
  licenseUrl: string | null;
  url: string | null;
  retrieved: string;
}
export interface CityFacts {
  population: { value: number; year: number; label: string; source: FactSource } | null;
  bigMac: {
    dollarPrice: number;
    /** Anteil, z. B. -0.23; null, wenn der Wert fehlt oder unlesbar ist */
    eurValuation: number | null;
    /** Wert gilt für den ganzen Euroraum */
    euroArea: boolean;
    indexEntity: string;
    date: string;
    source: FactSource;
  } | null;
}

/* Großevents (T-132) */
export interface CalendarEvent {
  /** key + from: dasselbe Event kann mit großem `days` zweimal vorkommen */
  id: string;
  key: string;
  name: string;
  city: { id: string; slug: string; name: string };
  from: string;
  to: string;
  active: boolean;
  /** Tage bis zum Beginn (0 bei aktiven Events) */
  startsInDays: number;
  /** Tage bis zum letzten Tag (0 = endet heute); nur sinnvoll bei aktiven Events */
  endsInDays: number;
  demandGoods: string[];
  morePolice: boolean;
}
export interface CalendarEvents {
  today: string;
  events: CalendarEvent[];
}

/* Handel (T-106): Vorschau entspricht dem Vertrag 1:1 */
export type { QuoteDto as Quote, TradeLimitDto as TradeLimit } from './contract';

/** Weltuhr (T-807a): wann der nächste Takt beginnt, in Serverzeit. */
export interface WorldClock {
  tick: number | null;
  /** Nächste Taktgrenze (ms seit Epoche, Serverzeit) oder null, wenn unbekannt */
  nextTickAtMs: number | null;
  /** Länge eines Takts in ms */
  tickMs: number;
}

/** Türsteher-Kontrolle (T-806, F-FAIR-07) */
export interface Checkpoint {
  id: string;
  prompt: string;
  cards: { id: string; imageUrl: string }[];
  textOptions: { id: string; label: string }[];
  expiresAt: ISODate;
}
export type CheckpointAnswer = { ok: true } | { ok: false; retryAt: ISODate };

/* Clan-Wahl (T-309) – UI nutzt die Vertragsformen direkt */
export type BallotKind = import('./contract').BallotKindDto;
export type OpenBallot = import('./contract').OpenBallotDto;
export type LastBallot = import('./contract').LastBallotDto;
export interface ClanBallot {
  ballot: OpenBallot | null;
  last: LastBallot | null;
}
