/**
 * Mock-Spielserver für Entwicklung und Demo. Antwortet exakt im Format von
 * docs/api/API-CONTRACT.md, Stand „Datenmodell v2“ (Rohformate in api/contract.ts).
 * Noch nicht implementierte, schreibende Endpunkte folgen dem Entwurf in
 * docs/frontend/API-CONTRACT.md.
 *
 * Das ist KEINE Spiellogik-Referenz – die Regeln definiert Agent 2, die verbindliche
 * Umsetzung Agent 3. Geld intern als Zahl in Cent, an der API-Grenze als String.
 * Laderaum in Volumeneinheiten (VE). Bargeld (schwarz) und Bankkonto (weiß) getrennt (ADR-023).
 */
import type * as C from '@/api/contract';
import realWorld from 'virtual:real-world';
import {
  BOT_CLANS,
  BOT_NAMES,
  CITIES,
  CLAN_FOUNDING_COST,
  CLAN_RULES,
  COMMODITIES,
  DISTANCES,
  EQUIPMENT,
  EVENT_DEMO_BOOST,
  EVENTS,
  LAUNDERING_TIERS,
  LOAN_SHARK,
  MOCK_TICK_MS,
  PROFESSIONS,
  SECONDS_PER_TICK,
  START,
  TICKS_PER_DAY,
  TICKS_PER_HOUR,
  TRAIN,
  TRADE,
  TRAVEL,
  CONTROL_DEMO_BOOST,
  CONTROL_DEMO_DECIDE_MS,
  TRAVEL_TIME_SCALE,
  VEHICLE_RESALE_RATE,
  VEHICLES,
} from './data';

export class MockApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const fail = (status: number, code: string, message: string, details?: Record<string, unknown>): never => {
  throw new MockApiError(status, code, message, details);
};

/* ------------------------------------------------------------------ Zustand */

interface MarketRow {
  /** Gleichgewichtspreis in Cent (Zahl) */
  mid: number;
  stock: number;
  event: string | null;
  eventTicks: number;
  updatedAt: number;
}

interface PlayerRow {
  id: string;
  name: string;
  isBot: boolean;
  /** Bargeld (schwarz) */
  cash: number;
  /** Bankkonto (weiß) */
  bank: number;
  health: number;
  maxHealth: number;
  level: number;
  experience: number;
  reputation: number;
  /** Heat je Stadt */
  heat: Record<string, number>;
  currentCityId: string | null;
  status: C.PlayerStatusDto;
  statusUntil: number | null;
  createdAt: number;
  inventory: Record<string, { q: number; avgBuy: number }>;
  vehicles: { id: string; typeId: string; condition: number; isActive: boolean; purchasedAt: number }[];
  equipment: { id: string; typeId: string; equipped: boolean; acquiredAt: number }[];
  travel: {
    id: string;
    from: string;
    to: string;
    vehicleId: string | null;
    mode: C.TravelModeDto;
    distanceKm: number;
    cost: number;
    dep: number;
    arr: number;
    /** geplanter Kontrollzeitpunkt (geheim bis erreicht) */
    controlAt: number | null;
    control: {
      at: number;
      decideUntil: number;
      outcome: C.ControlOutcomeDto | null;
      resolvedAt: number | null;
      cargoBaseValue: number;
      carriedCash: number;
      bribeCost: number;
      bribeChance: number;
      /** für die Ankunfts-Meldung (TD-027) */
      bribePaid?: string | null;
      confiscated?: { cash: string; goods: Record<string, number> } | null;
    } | null;
  } | null;
  notifications: C.NotificationDto[];
  transactions: C.MoneyTransactionDto[];
  /** Finanzen-XP (F-PRF-02) */
  finanzenXp: number;
  /** Tagesverbrauch je Waschstufe im Spieltag `day` */
  laundering: { day: number; used: Record<string, number> };
  loan: { principal: number; repayTotal: number; outstanding: number; openedTick: number } | null;
  botWealth?: number;
  /** Offene Türsteher-Kontrolle (T-806, Mock) */
  checkpoint?: CheckpointRow | null;
}

interface CheckpointRow {
  id: string;
  expiresAt: number;
  /** Frühester nächster Versuch nach falscher Antwort */
  retryAt: number;
  prompt: string;
  cards: { id: string; imageUrl: string }[];
  textOptions: { id: string; label: string }[];
  rightCards: string[];
  rightOptions: string[];
}

interface ClanRow {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  treasury: { cash: number; bank: number };
  createdAt: number;
  members: { playerId: string; role: C.ClanRoleDto; joinedAt: number }[];
  /** Laufende Abstimmung (T-309) */
  ballot?: BallotRow | null;
  lastBallot?: C.LastBallotDto | null;
  /** Beginn des letzten Misstrauensvotums (Sperrfrist) */
  lastMotionAt?: number;
}

interface BallotRow {
  id: string;
  kind: C.BallotKindDto;
  trigger: C.BallotTriggerDto;
  opensAt: number;
  closesAt: number;
  candidates: { playerId: string; rank: C.ClanRoleDto; joinedAt: number }[];
  /** Stimmberechtigte (beim Beginn festgeschrieben) */
  eligible: string[];
  votes: Record<string, { candidateId: string } | { approve: boolean }>;
}

interface InviteRow {
  id: string;
  clanId: string;
  playerId: string;
  invitedById: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
  createdAt: number;
}

interface UserRow {
  id: string;
  email: string;
  username: string;
  password: string;
  playerId: string;
  createdAt: number;
  ageConfirmedAt: number;
}

export interface MockState {
  version: 5;
  /** Start der Demo-Welt (Spieltag 0) */
  startedAt?: number;
  rng: number;
  lastTick: number;
  idSeq: number;
  markets: Record<string, Record<string, MarketRow>>;
  users: UserRow[];
  tokens: Record<string, string>;
  players: Record<string, PlayerRow>;
  clans: ClanRow[];
  invites: InviteRow[];
  ticker: C.TickerEventDto[];
}

/* -------------------------------------------------------------- Stammdaten */

const cityId = (slug: string) => `city_${slug}`;
const comId = (slug: string) => `com_${slug}`;

export const cities: C.CityDto[] = CITIES.map((c) => ({
  id: cityId(c.slug),
  slug: c.slug,
  name: c.name,
  realm: 'earth' as const,
  pop: c.pop,
  wealth: c.wealth,
  police: c.police,
  fuelPrice: String(c.fuelPrice),
  spaceport: c.spaceport,
})).sort((a, b) => a.name.localeCompare(b.name, 'de'));

export const commodities: C.CommodityDto[] = COMMODITIES.map((c) => ({
  id: comId(c.slug),
  slug: c.slug,
  name: c.name,
  realm: 'earth' as const,
  basePrice: String(c.basePrice),
  unitVolume: c.volume,
  image: c.image,
}));

export const vehicleTypes: C.VehicleTypeDto[] = VEHICLES.map((v) => ({
  id: `vt_${v.slug}`,
  slug: v.slug,
  name: v.name,
  price: String(v.price),
  speedKmh: v.speedKmh,
  consumptionPer100Km: v.consumption,
  capacity: v.capacity,
  hide: v.hide,
  image: v.image,
})).sort((a, b) => Number(a.price) - Number(b.price));

export const equipmentTypes: C.EquipmentTypeDto[] = EQUIPMENT.map((e) => ({
  id: `eq_${e.slug}`,
  slug: e.slug,
  slot: e.slot,
  name: e.name,
  strength: e.strength,
  price: String(e.price),
  image: e.image,
}));

const citySeed = new Map(CITIES.map((c) => [cityId(c.slug), c]));
const comSeed = new Map(COMMODITIES.map((c) => [comId(c.slug), c]));
const vehSeed = new Map(VEHICLES.map((v) => [`vt_${v.slug}`, v]));
const eventSeed = new Map(EVENTS.map((e) => [e.key, e]));
const cityRef = (id: string): C.CityRefDto => {
  const c = cities.find((x) => x.id === id)!;
  return { id: c.id, slug: c.slug, name: c.name };
};

export function distanceKm(a: string, b: string): number {
  const sa = citySeed.get(a)?.slug;
  const sb = citySeed.get(b)?.slug;
  if (!sa || !sb || sa === sb) return 0;
  return DISTANCES[[sa, sb].sort().join('-')] ?? 0;
}

/* ---------------------------------------------------------------- Hilfen */

function rand(s: MockState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const pick = <T>(s: MockState, arr: readonly T[]): T => arr[Math.floor(rand(s) * arr.length)] as T;
const nextId = (s: MockState, prefix: string) => `${prefix}_${(++s.idSeq).toString(36)}`;
const iso = (ms: number) => new Date(ms).toISOString();
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Vorläufige Mock-Levelkurve (Backend liefert null, bis Agent 2 sie definiert). */
const xpForNext = (level: number) => 100 * level * level;

/** Gleichgewichtspreis aus Angebots-/Nachfragemultiplikatoren und aktivem Ereignis. */
function targetMid(cId: string, coId: string, event: string | null = null) {
  const city = citySeed.get(cId)!;
  const com = comSeed.get(coId)!;
  const ev = event ? eventSeed.get(event) : undefined;
  const sup = (city.supply[com.slug] ?? 1) * (ev?.supplyMult ?? 1);
  const dem = (city.demand[com.slug] ?? 1) * city.wealth * (ev?.demandMult ?? 1);
  return com.basePrice * Math.pow(dem / sup, 0.5);
}

/* ------------------------------------------------------------ Initialisierung */

export function createState(now: number = Date.now(), seed = 1337): MockState {
  const s: MockState = {
    version: 5,
    startedAt: now,
    rng: seed,
    lastTick: now,
    idSeq: 0,
    markets: {},
    users: [],
    tokens: {},
    players: {},
    clans: [],
    invites: [],
    ticker: [],
  };
  for (const c of cities) {
    s.markets[c.id] = {};
    for (const com of commodities) {
      s.markets[c.id]![com.id] = {
        mid: Math.round(targetMid(c.id, com.id) * (0.9 + rand(s) * 0.2)),
        stock: (2_000 + rand(s) * 18_000) * (citySeed.get(c.id)!.supply[comSeed.get(com.id)!.slug] ?? 1),
        event: null,
        eventTicks: 0,
        updatedAt: now,
      };
    }
  }
  const botIds: string[] = [];
  BOT_NAMES.forEach((name, i) => {
    const id = nextId(s, 'pl');
    botIds.push(id);
    const level = 1 + Math.floor(rand(s) * 25);
    s.players[id] = {
      ...emptyPlayer(id, name, now - (i + 1) * 86_400_000),
      isBot: true,
      level,
      experience: Math.floor(xpForNext(level - 1) + rand(s) * 50),
      reputation: Math.floor(rand(s) * 5000),
      currentCityId: pick(s, cities).id,
      botWealth: Math.round(500_000 + rand(s) * 400_000_000),
    };
  });
  const ranges: [number, number][] = [
    [0, 5],
    [5, 8],
    [8, 10],
  ];
  const ROLES: C.ClanRoleDto[] = ['GODFATHER', 'CONSIGLIERE', 'CAPO', 'SOLDIER', 'ASSOCIATE'];
  BOT_CLANS.forEach((c, i) => {
    const members = botIds.slice(...(ranges[i] ?? [0, 0]));
    s.clans.push({
      id: nextId(s, 'clan'),
      name: c.name,
      tag: c.tag,
      description: c.description,
      treasury: {
        cash: Math.round(1_000_000 + rand(s) * 20_000_000),
        bank: Math.round(2_000_000 + rand(s) * 60_000_000),
      },
      createdAt: now - (30 - i * 7) * 86_400_000,
      members: members.map((pid, j) => ({
        playerId: pid,
        role: ROLES[Math.min(j, ROLES.length - 1)]!,
        joinedAt: now - (20 - j) * 86_400_000,
      })),
    });
  });
  for (let i = 0; i < 6; i++) botTravelTicker(s, now - (6 - i) * 47_000);
  return s;
}

function emptyPlayer(id: string, name: string, now: number): PlayerRow {
  return {
    id,
    name,
    isBot: false,
    cash: 0,
    bank: 0,
    health: START.maxHealth,
    maxHealth: START.maxHealth,
    level: 1,
    experience: 0,
    reputation: 0,
    heat: {},
    currentCityId: null,
    status: 'IDLE',
    statusUntil: null,
    createdAt: now,
    inventory: {},
    vehicles: [],
    equipment: [],
    travel: null,
    notifications: [],
    transactions: [],
    finanzenXp: 0,
    laundering: { day: -1, used: {} },
    loan: null,
  };
}

/* -------------------------------------------------------------- Simulation */

function pushTicker(
  s: MockState,
  type: string,
  message: string,
  at: number,
  data: Record<string, unknown> | null = null,
) {
  s.ticker.unshift({ id: nextId(s, 'tk'), type, message, data, createdAt: iso(at) });
  s.ticker.length = Math.min(s.ticker.length, 50);
}

function botTravelTicker(s: MockState, at: number) {
  const bots = Object.values(s.players).filter((p) => p.isBot);
  if (!bots.length) return;
  const bot = pick(s, bots);
  const city = pick(s, cities);
  bot.currentCityId = city.id;
  pushTicker(s, 'PLAYER_ARRIVED', `${bot.name.toUpperCase()} erreicht die Stadt ${city.name}.`, at);
}

function notify(
  s: MockState,
  p: PlayerRow,
  type: string,
  title: string,
  body: string | null = null,
  data: Record<string, unknown> | null = null,
  at = Date.now(),
  /** feste ID (z. B. travel-control-<travelId>, TD-027); doppelte werden nicht erneut angelegt */
  id?: string,
) {
  if (p.isBot) return;
  if (id && p.notifications.some((n) => n.id === id)) return;
  p.notifications.unshift({
    id: id ?? nextId(s, 'nt'),
    type,
    title,
    body,
    data,
    readAt: null,
    createdAt: iso(at),
  });
  p.notifications.length = Math.min(p.notifications.length, 100);
}

/** Bucht auf Bargeld (CASH) oder Bankkonto (BANK) und schreibt das Kontobuch (ADR-023). */
function book(
  s: MockState,
  p: PlayerRow,
  account: C.AccountDto,
  amount: number,
  reason: C.TransactionReasonDto,
  at = Date.now(),
) {
  if (account === 'CASH') p.cash += amount;
  else p.bank += amount;
  p.transactions.unshift({
    id: nextId(s, 'tx'),
    account,
    amount: String(amount),
    balanceAfter: String(account === 'CASH' ? p.cash : p.bank),
    reason,
    refId: null,
    createdAt: iso(at),
  });
  p.transactions.length = Math.min(p.transactions.length, 200);
}

function gainXp(p: PlayerRow, xp: number, s: MockState) {
  p.experience += xp;
  while (p.experience >= xpForNext(p.level)) {
    p.level += 1;
    notify(s, p, 'LEVEL_UP', `Aufstieg auf Level ${p.level}!`, 'Respekt auf der Straße wächst.', {
      link: '/konto',
    });
  }
}

/** Verarbeitet vergangene Ticks und Reiseankünfte („lazy“, ohne Timer). */
export function advance(s: MockState, now: number = Date.now()) {
  const ticks = Math.min(60, Math.floor((now - s.lastTick) / MOCK_TICK_MS));
  for (let t = 0; t < ticks; t++) {
    const at = s.lastTick + (t + 1) * MOCK_TICK_MS;
    for (const cId of Object.keys(s.markets)) {
      for (const [coId, row] of Object.entries(s.markets[cId]!)) {
        // Ereignisse (Razzia, Lieferung, Stadtfest)
        if (row.event) {
          row.eventTicks -= 1;
          if (row.eventTicks <= 0) {
            row.event = null;
            row.eventTicks = 0;
          }
        } else {
          for (const ev of EVENTS) {
            if (rand(s) < ev.probability * EVENT_DEMO_BOOST) {
              row.event = ev.key;
              row.eventTicks = ev.duration;
              row.stock *= ev.stockShock;
              pushTicker(s, 'MARKET_EVENT', `${cityRef(cId).name}: ${ev.name}!`, at, { event: ev.key });
              break;
            }
          }
        }
        const target = targetMid(cId, coId, row.event);
        const drift = ((target - row.mid) / target) * 0.08;
        const noise = (rand(s) - 0.5) * 0.08;
        row.mid = Math.round(clamp(row.mid * (1 + drift + noise), target * 0.4, target * 2.5));
        row.stock = clamp(row.stock * (0.98 + rand(s) * 0.05), 200, 200_000);
        row.updatedAt = at;
      }
    }
    for (const p of Object.values(s.players)) {
      if (p.isBot) continue;
      for (const k of Object.keys(p.heat)) p.heat[k] = Math.max(0, p.heat[k]! - 0.5);
    }
    if (rand(s) < 0.8) botTravelTicker(s, at);
  }
  if (ticks > 0) s.lastTick += ticks * MOCK_TICK_MS;
  if (now - s.lastTick > MOCK_TICK_MS * 60) s.lastTick = now;

  for (const p of Object.values(s.players)) {
    if (p.travel) progressTravel(s, p, now);
    if (p.travel && p.travel.arr <= now && !(p.travel.control && !p.travel.control.outcome)) {
      const to = cityRef(p.travel.to);
      p.currentCityId = to.id;
      p.status = 'IDLE';
      p.statusUntil = null;
      const c = p.travel.control;
      notify(
        s,
        p,
        'TRAVEL_ARRIVED',
        `Angekommen in ${to.name}`,
        c?.outcome && c.outcome !== 'NOTHING_FOUND' && c.outcome !== 'BRIBED'
          ? 'Ware und Bargeld sind weg. Der Markt wartet trotzdem.'
          : 'Der Markt wartet. Schau dir die Preise an.',
        {
          link: '/reisen',
          travelId: p.travel.id,
          toCitySlug: to.slug,
          arrivedTick: mockTick(p.travel.arr),
          outcome: c?.outcome ?? null,
          bribePaid: c?.bribePaid ?? null,
          confiscated: c?.confiscated ?? null,
        },
        p.travel.arr,
        `travel-arrival-${p.travel.id}`,
      );
      pushTicker(s, 'PLAYER_ARRIVED', `${p.name.toUpperCase()} erreicht die Stadt ${to.name}.`, p.travel.arr);
      p.travel = null;
    }
  }
}

/* ------------------------------------------------------------- DTO-Mapping */

const activeVehicleType = (p: PlayerRow) => {
  const v = p.vehicles.find((x) => x.isActive);
  return v ? vehicleTypes.find((t) => t.id === v.typeId) : undefined;
};

/** Laderaum laut Vertrag: Rucksack + aktives Fahrzeug (VE). */
const capacityOf = (p: PlayerRow) => START.backpackCapacity + (activeVehicleType(p)?.capacity ?? 0);

function usedOf(p: PlayerRow) {
  let v = 0;
  for (const [id, row] of Object.entries(p.inventory)) v += row.q * comSeed.get(id)!.volume;
  return v;
}

const clanOf = (s: MockState, playerId: string) =>
  s.clans.find((c) => c.members.some((m) => m.playerId === playerId));

export function playerDto(s: MockState, p: PlayerRow): C.PlayerDto {
  const clan = clanOf(s, p.id);
  return {
    id: p.id,
    name: p.name,
    cash: String(p.cash),
    bank: String(p.bank),
    health: p.health,
    maxHealth: p.maxHealth,
    level: p.level,
    experience: p.experience,
    experienceForNextLevel: xpForNext(p.level),
    reputation: p.reputation,
    heat: p.currentCityId ? (p.heat[p.currentCityId] ?? 0) : 0,
    status: p.status,
    statusUntil: p.statusUntil ? iso(p.statusUntil) : null,
    createdAt: iso(p.createdAt),
    currentCity: p.currentCityId ? cityRef(p.currentCityId) : null,
    clanId: clan?.id ?? null,
    checkpoint: p.checkpoint ? { id: p.checkpoint.id, expiresAt: iso(p.checkpoint.expiresAt) } : null,
    clan: clan
      ? {
          id: clan.id,
          name: clan.name,
          tag: clan.tag,
          role: clan.members.find((m) => m.playerId === p.id)!.role,
        }
      : null,
  };
}

export const inventoryDto = (p: PlayerRow): C.InventoryDto => ({
  items: Object.entries(p.inventory)
    .filter(([, r]) => r.q > 0)
    .map(([id, r]) => ({
      commodity: commodities.find((c) => c.id === id)!,
      quantity: r.q,
      avgBuyPrice: String(Math.floor(r.avgBuy)),
    })),
  capacity: capacityOf(p),
  used: usedOf(p),
});

function travelDto(p: PlayerRow): C.TravelDto | null {
  const tr = p.travel;
  if (!tr) return null;
  const v = tr.vehicleId ? p.vehicles.find((x) => x.id === tr.vehicleId) : undefined;
  const vt = v ? vehicleTypes.find((t) => t.id === v.typeId) : undefined;
  const c = tr.control;
  return {
    id: tr.id,
    status: 'IN_PROGRESS',
    mode: tr.mode,
    distanceKm: tr.distanceKm,
    cost: String(tr.cost),
    departTick: mockTick(tr.dep),
    arriveTick: mockTick(tr.arr),
    departedAt: iso(tr.dep),
    arrivesAt: iso(tr.arr),
    waitingForControl: !!c && !c.outcome,
    fromCity: cityRef(tr.from),
    toCity: cityRef(tr.to),
    vehicle: v && vt ? { id: v.id, vehicleType: { slug: vt.slug, name: vt.name } } : null,
    control: c
      ? {
          tick: mockTick(c.at),
          decideUntilTick: mockTick(c.decideUntil),
          decideUntil: iso(c.decideUntil),
          outcome: c.outcome,
          cargoBaseValue: String(c.cargoBaseValue),
          carriedCash: String(c.carriedCash),
          bribeCost: String(c.bribeCost),
          bribeChance: Math.round(c.bribeChance * 10_000) / 10_000,
          bribePossible: !c.outcome && p.cash >= c.bribeCost,
        }
      : null,
  };
}

const clanListItem = (c: ClanRow): C.ClanListItemDto => ({
  id: c.id,
  name: c.name,
  tag: c.tag,
  description: c.description,
  createdAt: iso(c.createdAt),
  memberCount: c.members.length,
});

const ROLE_ORDER: Record<C.ClanRoleDto, number> = {
  GODFATHER: 0,
  CONSIGLIERE: 1,
  CAPO: 2,
  SOLDIER: 3,
  ASSOCIATE: 4,
};

function clanDetail(s: MockState, c: ClanRow, viewerId: string | null): C.ClanDetailDto {
  const isMember = c.members.some((m) => m.playerId === viewerId);
  return {
    ...clanListItem(c),
    treasury: isMember ? { cash: String(c.treasury.cash), bank: String(c.treasury.bank) } : null,
    ballot: c.ballot ? { id: c.ballot.id, kind: c.ballot.kind, closesAt: iso(c.ballot.closesAt) } : null,
    members: [...c.members]
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role])
      .map((m) => {
        const p = s.players[m.playerId]!;
        return {
          playerId: p.id,
          name: p.name,
          level: p.level,
          reputation: p.reputation,
          role: m.role,
          joinedAt: iso(m.joinedAt),
        };
      }),
  };
}

/** Nettovermögen, vereinfacht (F-GLB-03 ohne Sachwerte): Bargeld + Bank − Kredithai-Restschuld. Kann negativ sein. */
const wealthOf = (p: PlayerRow) =>
  p.isBot ? (p.botWealth ?? 0) : p.cash + p.bank - (p.loan?.outstanding ?? 0);

/* ------------------------------------------------------------------- Auth */

function issueTokens(s: MockState, userId: string) {
  const accessToken = `mock-access.${userId}.${nextId(s, 'a')}`;
  const refreshToken = `mock-refresh.${userId}.${nextId(s, 'r')}`;
  s.tokens[accessToken] = userId;
  s.tokens[refreshToken] = userId;
  return { accessToken, refreshToken };
}

const authResponse = (s: MockState, u: UserRow): C.AuthResponseDto => ({
  ...issueTokens(s, u.id),
  user: { id: u.id, email: u.email, username: u.username, role: 'PLAYER', playerId: u.playerId },
});

function newPlayer(s: MockState, id: string, name: string, now: number) {
  const p = emptyPlayer(id, name, now);
  s.players[id] = p;
  if (START.cashBlack) book(s, p, 'CASH', START.cashBlack, 'START_CAPITAL', now);
  if (START.cashWhite) book(s, p, 'BANK', START.cashWhite, 'START_CAPITAL', now);
  return p;
}

export function register(
  s: MockState,
  body: { email?: string; username?: string; password?: string; ageConfirmed?: unknown },
  now = Date.now(),
): C.AuthResponseDto {
  const email = (body.email ?? '').trim().toLowerCase();
  const username = (body.username ?? '').trim();
  const password = body.password ?? '';
  if (body.ageConfirmed !== true) fail(400, 'VALIDATION_ERROR', 'Altersbestätigung fehlt.');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'VALIDATION_ERROR', 'Ungültige E-Mail-Adresse.');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) fail(400, 'VALIDATION_ERROR', 'Ungültiger Benutzername.');
  if (password.length < 8) fail(400, 'VALIDATION_ERROR', 'Passwort zu kurz.');
  if (s.users.some((u) => u.email === email)) fail(409, 'EMAIL_TAKEN', 'E-Mail bereits vergeben.');
  if (Object.values(s.players).some((p) => p.name.toLowerCase() === username.toLowerCase()))
    fail(409, 'USERNAME_TAKEN', 'Name bereits vergeben.');
  const pid = nextId(s, 'pl');
  const p = newPlayer(s, pid, username, now);
  const user: UserRow = {
    id: nextId(s, 'usr'),
    email,
    username,
    password,
    playerId: pid,
    createdAt: now,
    ageConfirmedAt: now,
  };
  s.users.push(user);
  notify(
    s,
    p,
    'WELCOME',
    'Willkommen auf der Straße',
    `Du startest mit ${(START.cashBlack / 100).toLocaleString('de-DE')} € Bargeld und einem Rucksack. Wähle eine Stadt und mach was draus.`,
    { link: '/start' },
    now,
  );
  const clan = s.clans[0];
  if (clan) {
    const leader = clan.members.find((m) => m.role === 'GODFATHER')!;
    s.invites.push({
      id: nextId(s, 'inv'),
      clanId: clan.id,
      playerId: pid,
      invitedById: leader.playerId,
      status: 'PENDING',
      createdAt: now,
    });
    notify(
      s,
      p,
      'CLAN_INVITE',
      `Einladung von [${clan.tag}] ${clan.name}`,
      `${s.players[leader.playerId]!.name} will dich in der Familie sehen.`,
      { link: '/clans' },
      now,
    );
  }
  return authResponse(s, user);
}

export function login(s: MockState, body: { login?: string; password?: string }): C.AuthResponseDto {
  const key = (body.login ?? '').trim().toLowerCase();
  const u = s.users.find((x) => x.email === key || x.username.toLowerCase() === key);
  if (!u || u.password !== body.password) fail(401, 'INVALID_CREDENTIALS', 'Login fehlgeschlagen.');
  return authResponse(s, u!);
}

export function refresh(s: MockState, token?: string): C.AuthResponseDto {
  const uid = token && token.startsWith('mock-refresh.') ? s.tokens[token] : undefined;
  const u = s.users.find((x) => x.id === uid);
  if (!u) return fail(401, 'INVALID_REFRESH_TOKEN', 'Sitzung abgelaufen.');
  delete s.tokens[token!];
  return authResponse(s, u);
}

export function logout(s: MockState, token?: string) {
  if (token) delete s.tokens[token];
}

/** Spieler zum Access-Token. Im Hybrid-Modus (echtes Auth-Backend) wird der Spieler bei Bedarf angelegt. */
export function playerForToken(
  s: MockState,
  token: string | null,
  hybrid = false,
  now = Date.now(),
): PlayerRow {
  if (!token) return fail(401, 'INVALID_ACCESS_TOKEN', 'Nicht angemeldet.');
  const uid = s.tokens[token];
  if (uid) {
    const u = s.users.find((x) => x.id === uid);
    if (u && s.players[u.playerId]) return s.players[u.playerId]!;
    if (u) return fail(404, 'PLAYER_NOT_FOUND', 'Spieler nicht gefunden.');
  }
  if (hybrid) {
    try {
      const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as {
        sub: string;
        pid?: string;
      };
      const pid = payload.pid ?? payload.sub;
      return s.players[pid] ?? newPlayer(s, pid, `Spieler_${pid.slice(-4)}`, now);
    } catch {
      /* fällt durch */
    }
  }
  return fail(401, 'INVALID_ACCESS_TOKEN', 'Sitzung abgelaufen.');
}

/* ------------------------------------------------------------------ Konto */

export function exportData(s: MockState, p: PlayerRow) {
  const u = s.users.find((x) => x.playerId === p.id);
  return {
    exportedAt: iso(Date.now()),
    formatVersion: 2,
    account: u
      ? {
          id: u.id,
          email: u.email,
          username: u.username,
          role: 'PLAYER',
          createdAt: iso(u.createdAt),
          updatedAt: iso(u.createdAt),
          lastLoginAt: null,
          ageConfirmedAt: iso(u.ageConfirmedAt),
        }
      : null,
    sessions: [],
    player: {
      ...playerDto(s, p),
      heat: Object.entries(p.heat).map(([city, value]) => ({ city: citySeed.get(city)?.slug, value })),
      inventoryLots: inventoryDto(p).items.map((i) => ({
        commodity: i.commodity.slug,
        quantity: i.quantity,
      })),
      inventoryMovements: [],
      moneyTransactions: p.transactions,
      notifications: p.notifications,
    },
  };
}

export function deleteAccount(s: MockState, p: PlayerRow, password?: string) {
  const u = s.users.find((x) => x.playerId === p.id);
  if (!u || u.password !== password) fail(403, 'INVALID_PASSWORD', 'Passwort falsch.');
  for (const c of s.clans) c.members = c.members.filter((m) => m.playerId !== p.id);
  s.clans = s.clans.filter((c) => c.members.length > 0);
  s.invites = s.invites.filter((i) => i.playerId !== p.id);
  for (const [t, uid] of Object.entries(s.tokens)) if (uid === u!.id) delete s.tokens[t];
  s.users = s.users.filter((x) => x !== u);
  delete s.players[p.id];
}

/* ------------------------------------------------------------- Welt & Markt */

function requireIdleInCity(p: PlayerRow) {
  if (p.status === 'TRAVELING') fail(409, 'PLAYER_BUSY', 'Du bist gerade unterwegs.');
  if (p.status !== 'IDLE') fail(409, 'PLAYER_BUSY', 'Du kannst gerade nicht handeln.');
  if (!p.currentCityId) fail(409, 'NOT_IN_CITY', 'Wähle zuerst eine Startstadt.');
}

const findCity = (slug: string) =>
  cities.find((x) => x.slug === slug) ?? fail(404, 'CITY_NOT_FOUND', 'Stadt nicht gefunden.');

/** Reisedauer nach F-TRV-01 (Ticks · 600 s), für die Demo um TRAVEL_TIME_SCALE beschleunigt. */
const travelSeconds = (d: number, speed: number) =>
  Math.max(15, Math.round((Math.ceil((d / speed) * TICKS_PER_HOUR) * SECONDS_PER_TICK) / TRAVEL_TIME_SCALE));

/** F-TRV-05: Basiswert und Ladungsheat */
function cargoValue(p: PlayerRow) {
  let value = 0;
  let hv = 0;
  for (const [id, r] of Object.entries(p.inventory)) {
    const seed = comSeed.get(id);
    if (!seed || r.q <= 0) continue;
    value += r.q * seed.basePrice;
    hv += (r.q * seed.basePrice * seed.heat) / 100_000;
  }
  return { value, hv };
}

/** F-TRV-04: Kontrollwahrscheinlichkeit je Segment (vereinfacht, Demo-verstärkt). */
function controlChance(p: PlayerRow, from: string, to: string, hide: number) {
  const d = distanceKm(from, to);
  const segments = Math.max(1, Math.ceil(d / TRAVEL.segmentKm));
  const police = (citySeed.get(from)!.police + citySeed.get(to)!.police) / 2;
  const heat = p.heat[from] ?? 0;
  const { hv } = cargoValue(p);
  const g = 1 + hv / (hv + TRAVEL.cargoHeatHalf);
  const perSegment = Math.min(
    TRAVEL.controlSegmentMax,
    TRAVEL.controlBase * CONTROL_DEMO_BOOST * (0.5 + police) * (1 + heat / 100) * g * (1 - hide),
  );
  return { segments, perSegment, trip: 1 - Math.pow(1 - perSegment, segments), police };
}

/** GET /travel/quote?to=<slug> */
export function travelQuote(_s: MockState, p: PlayerRow, toSlug: string): C.TravelQuoteDto {
  if (!p.currentCityId) fail(409, 'NOT_IN_CITY', 'Du bist in keiner Stadt.');
  const to = findCity(toSlug);
  const from = p.currentCityId!;
  const d = distanceKm(from, to.id);
  if (to.id === from || d <= 0) fail(404, 'NO_ROUTE', 'Keine Verbindung.');
  const funds = p.cash + p.bank;
  const used = usedOf(p);
  const round4 = (x: number) => Math.round(x * 10_000) / 10_000;
  const option = (mode: C.TravelModeDto): C.TravelQuoteOptionDto | null => {
    const v = mode === 'VEHICLE' ? p.vehicles.find((x) => x.isActive) : undefined;
    if (mode === 'VEHICLE' && !v) return null;
    const vseed = v ? vehSeed.get(v.typeId)! : null;
    const speed = vseed?.speedKmh ?? TRAIN.speedKmh;
    const ticks = Math.ceil((d / speed) * TICKS_PER_HOUR);
    const cost = vseed
      ? Math.ceil(((d * vseed.consumption) / 100) * citySeed.get(from)!.fuelPrice)
      : Math.ceil(d * TRAIN.centsPerKm);
    const capacity = mode === 'TRAIN' ? START.backpackCapacity : capacityOf(p);
    const cc = controlChance(p, from, to.id, vseed?.hide ?? 0);
    const vt = v ? vehicleTypes.find((t) => t.id === v.typeId)! : null;
    return {
      mode,
      vehicle: v && vt ? { id: v.id, vehicleType: { slug: vt.slug, name: vt.name } } : null,
      ticks,
      durationSeconds: travelSeconds(d, speed),
      cost: String(cost),
      affordable: cost <= funds,
      capacity,
      used,
      fits: used <= capacity,
      control: { segments: cc.segments, perSegment: round4(cc.perSegment), trip: round4(cc.trip) },
    };
  };
  return {
    from: cityRef(from),
    to: cityRef(to.id),
    distanceKm: d,
    nextTickAt: iso((mockTick() + 1) * MOCK_TICK_MS),
    options: [option('TRAIN'), option('VEHICLE')].filter((o): o is C.TravelQuoteOptionDto => o !== null),
  };
}

/** GET /cities/:slug/facts (T-128, Entwurf Agent 3) aus data/real-world/*.json. */
/** 404 CITY_NOT_FOUND für unbekannte Slugs (für Handler außerhalb der Engine). */
export const findCityPublic = (slug: string) => findCity(slug);

export function cityFacts(slug: string): C.CityFactsDto {
  findCity(slug);
  const src = (f: (typeof realWorld)['population'] | (typeof realWorld)['bigMac']): C.FactSourceDto => ({
    attribution: f.attribution,
    license: f.license,
    licenseName: f.license_name ?? null,
    licenseUrl: f.license_url,
    url: f.url,
    retrieved: f.retrieved,
  });
  const pop = realWorld.population.data[slug];
  const mac = pop ? realWorld.bigMac.data[pop.country] : undefined;
  return {
    city: slug,
    notice: 'Reale Daten, kein Einfluss aufs Spiel',
    facts: {
      population: pop
        ? {
            value: pop.population,
            year: pop.year,
            label: pop.eurostat_label,
            source: src(realWorld.population),
          }
        : null,
      bigMac: mac
        ? {
            dollarPrice: mac.dollar_price.toFixed(2),
            eurRawValuation: String(mac.eur_raw_valuation),
            date: mac.date,
            indexEntity: mac.index_entity,
            source: src(realWorld.bigMac),
          }
        : null,
    },
  };
}

export function cityDetail(_s: MockState, _p: PlayerRow | null, slug: string) {
  const c = findCity(slug);
  return {
    city: {
      ...c,
      connections: cities
        .filter((o) => o.id !== c.id && distanceKm(c.id, o.id) > 0)
        .map((o) => ({
          toCityId: o.id,
          toCity: cityRef(o.id),
          distanceKm: distanceKm(c.id, o.id),
        }))
        .sort((a, b) => a.distanceKm - b.distanceKm),
    },
  };
}

export function market(s: MockState, slug: string): C.MarketDto {
  const c = findCity(slug);
  return {
    city: cityRef(c.id),
    markets: commodities.map((com) => {
      const r = s.markets[c.id]![com.id]!;
      return {
        commodity: com,
        stock: Math.round(r.stock * 100) / 100,
        referencePrice: String(r.mid),
        activeEvent: r.event,
        eventTicksLeft: r.event ? r.eventTicks : null,
        updatedAt: iso(r.updatedAt),
      };
    }),
  };
}

export function overview(s: MockState): C.OverviewDto {
  return {
    commodities: commodities.map((com) => {
      let lowest: C.PricePointDto | null = null;
      let highest: C.PricePointDto | null = null;
      for (const c of cities) {
        const mid = s.markets[c.id]![com.id]!.mid;
        if (!lowest || mid < Number(lowest.referencePrice))
          lowest = { city: cityRef(c.id), referencePrice: String(mid) };
        if (!highest || mid > Number(highest.referencePrice))
          highest = { city: cityRef(c.id), referencePrice: String(mid) };
      }
      return { commodity: com, lowestPrice: lowest, highestPrice: highest };
    }),
  };
}

/* ------------------------------------------------- Schreibende Aktionen (draft) */

/** T-125 (TD-027): Body { citySlug }, nur einmal, nur Erdstädte. */
export function setStartCity(s: MockState, p: PlayerRow, slug?: string): { player: C.PlayerDto } {
  if (typeof slug !== 'string' || !slug) fail(400, 'VALIDATION_ERROR', 'citySlug fehlt.');
  if (p.currentCityId || p.status === 'TRAVELING')
    fail(409, 'START_CITY_ALREADY_SET', 'Startstadt bereits gewählt.');
  const c = cities.find((x) => x.slug === slug) ?? fail(404, 'CITY_NOT_FOUND', 'Stadt nicht gefunden.');
  if (c.realm !== 'earth') fail(400, 'INVALID_START_CITY', 'Starten geht nur auf der Erde.');
  p.currentCityId = c.id;
  pushTicker(
    s,
    'PLAYER_STARTED',
    `${p.name.toUpperCase()} steigt in ${c.name} ins Geschäft ein.`,
    Date.now(),
  );
  return { player: playerDto(s, p) };
}

/* ------------------------------------------------------------ Handel (F-TRD) */

/** F-TRD-03: Spread mit Handelsfähigkeit (Mock: Handel-Level 0 → Grundspread). */
const tradeSpread = () => TRADE.spreadBase;

/**
 * ∫ P(σ) dσ von a bis b mit P(σ) = K·σ^(−ε), K so gewählt, dass P(S) = Richtpreis (F-ECO-06/F-TRD-01).
 * Ohne Clamp – genügt für die Demo.
 */
function priceIntegral(mid: number, S: number, a: number, b: number) {
  const e = TRADE.elasticity;
  const K = mid * Math.pow(S, e);
  if (Math.abs(1 - e) < 1e-9) return K * (Math.log(b) - Math.log(a));
  return (K / (1 - e)) * (Math.pow(b, 1 - e) - Math.pow(a, 1 - e));
}

/** F-TRD-01: Kaufkosten C(q) = ⌈(1 + s/2) ∫_{S−q}^{S} P⌉ */
const buyCost = (mid: number, S: number, q: number) =>
  Math.ceil((1 + tradeSpread() / 2) * priceIntegral(mid, S, Math.max(1, S - q), S));
/** F-TRD-02: Verkaufserlös R(q) = ⌊(1 − s/2) ∫_{S}^{S+q} P⌋ */
const sellRevenue = (mid: number, S: number, q: number) =>
  Math.floor((1 - tradeSpread() / 2) * priceIntegral(mid, S, S, S + q));

const loanShare = (p: PlayerRow, revenue: number) =>
  p.loan && p.loan.outstanding > 0
    ? Math.min(p.loan.outstanding, Math.ceil(LOAN_SHARK.repaymentRate * revenue))
    : 0;

/** Größte Kaufmenge und ihre Begrenzung (Bestand 90 %, Laderaum, Bargeld + Bank). */
function buyLimit(p: PlayerRow, row: MarketRow, volume: number): { max: number; by: C.TradeLimitDto } {
  const byStock = Math.floor(row.stock * TRADE.maxTradeShare);
  const byCapacity = Math.floor(Math.max(0, capacityOf(p) - usedOf(p)) / volume);
  const funds = p.cash + p.bank;
  let lo = 0;
  let hi = Math.min(byStock, byCapacity);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (buyCost(row.mid, row.stock, mid) <= funds) lo = mid;
    else hi = mid - 1;
  }
  const byCash = lo < Math.min(byStock, byCapacity) ? lo : Number.POSITIVE_INFINITY;
  const max = Math.min(byStock, byCapacity, byCash);
  const by: C.TradeLimitDto = max === byCash ? 'CASH' : max === byCapacity ? 'CAPACITY' : 'STOCK';
  return { max, by };
}

function tradeContext(
  s: MockState,
  p: PlayerRow,
  cityId: string | undefined,
  commodityId: string | undefined,
) {
  if (p.status === 'TRAVELING') fail(409, 'PLAYER_BUSY', 'Du bist gerade unterwegs.');
  if (p.status !== 'IDLE') fail(409, 'PLAYER_BUSY', 'Du kannst gerade nicht handeln.');
  if (!p.currentCityId || cityId !== p.currentCityId)
    fail(409, 'NOT_IN_CITY', 'Du bist nicht in dieser Stadt.');
  const com =
    commodities.find((c) => c.id === commodityId) ??
    fail(404, 'MARKET_NOT_FOUND', 'Ware hier nicht im Handel.');
  const row = s.markets[p.currentCityId!]![com.id]!;
  return { com, row, seed: comSeed.get(com.id)! };
}

/** GET /cities/:slug/market/quote – rechnet exakt wie die Order. */
export function quote(
  s: MockState,
  p: PlayerRow,
  slug: string,
  q: { commodityId?: string; side?: string; quantity?: number },
): C.QuoteDto {
  const city = findCity(slug);
  const { com, row, seed } = tradeContext(s, p, city.id, q.commodityId);
  const side: 'BUY' | 'SELL' =
    q.side === 'SELL' ? 'SELL' : q.side === 'BUY' ? 'BUY' : fail(400, 'VALIDATION_ERROR', 'side fehlt.');
  const qty = q.quantity && q.quantity > 0 ? Math.floor(q.quantity) : null;
  const base = { side, quantity: qty, spread: tradeSpread(), stock: Math.round(row.stock * 100) / 100 };
  if (side === 'BUY') {
    const { max, by } = buyLimit(p, row, seed.volume);
    const total =
      qty !== null && qty <= Math.floor(row.stock * TRADE.maxTradeShare)
        ? buyCost(row.mid, row.stock, qty)
        : null;
    const affordable = total !== null && total <= p.cash + p.bank;
    return {
      ...base,
      total: total === null ? null : String(total),
      payment: affordable
        ? { cash: String(Math.min(p.cash, total!)), bank: String(Math.max(0, total! - p.cash)) }
        : null,
      loanRepayment: null,
      unitPrice: total !== null && qty ? String(Math.round(total / qty)) : null,
      maxQuantity: max,
      limitedBy: by,
    };
  }
  const owned = p.inventory[com.id]?.q ?? 0;
  const total = qty !== null ? sellRevenue(row.mid, row.stock, qty) : null;
  return {
    ...base,
    total: total === null ? null : String(total),
    payment: null,
    loanRepayment: total === null ? null : String(loanShare(p, total)),
    unitPrice: total !== null && qty ? String(Math.round(total / qty)) : null,
    maxQuantity: owned,
    limitedBy: 'OWNED',
  };
}

export function trade(
  s: MockState,
  p: PlayerRow,
  body: {
    cityId?: string;
    commodityId?: string;
    side?: 'BUY' | 'SELL';
    quantity?: number;
    expectedTotal?: string;
  },
  now = Date.now(),
): C.TradeResultDto {
  const qty = Math.trunc(Number(body.quantity));
  if (!(qty > 0)) fail(400, 'VALIDATION_ERROR', 'Menge muss größer als 0 sein.');
  const { com, row, seed } = tradeContext(s, p, body.cityId, body.commodityId);
  const inv = (p.inventory[com.id] ??= { q: 0, avgBuy: 0 });
  const cityKey = p.currentCityId!;
  const expected = body.expectedTotal !== undefined ? Number(body.expectedTotal) : null;
  let total: number;
  let loanRepayment = 0;
  if (body.side === 'BUY') {
    const maxOrder = Math.floor(row.stock * TRADE.maxTradeShare);
    if (qty > maxOrder) fail(422, 'ORDER_TOO_LARGE', 'Mehr als 90 % des Bestands.', { maxOrder });
    if (usedOf(p) + qty * seed.volume > capacityOf(p))
      fail(422, 'INSUFFICIENT_CAPACITY', 'Nicht genug Laderaum.');
    total = buyCost(row.mid, row.stock, qty);
    if (expected !== null && total > expected * (1 + TRADE.slippageTolerance))
      fail(409, 'PRICE_CHANGED', 'Der Preis hat sich geändert.', { total: String(total) });
    if (total > p.cash + p.bank) fail(422, 'INSUFFICIENT_FUNDS', 'Bargeld plus Bank reichen nicht.');
    const fromCash = Math.min(p.cash, total);
    if (fromCash > 0) book(s, p, 'CASH', -fromCash, 'TRADE_BUY', now);
    if (total > fromCash) book(s, p, 'BANK', -(total - fromCash), 'TRADE_BUY', now);
    inv.avgBuy = (inv.avgBuy * inv.q + total) / (inv.q + qty);
    inv.q += qty;
    row.stock = Math.max(1, row.stock - qty);
    row.mid = Math.round(row.mid * Math.pow((row.stock + qty) / row.stock, TRADE.elasticity));
  } else if (body.side === 'SELL') {
    if (qty > inv.q) fail(422, 'INSUFFICIENT_STOCK', 'So viel hast du nicht dabei.', { owned: inv.q });
    total = sellRevenue(row.mid, row.stock, qty);
    if (expected !== null && total < expected * (1 - TRADE.slippageTolerance))
      fail(409, 'PRICE_CHANGED', 'Der Preis hat sich geändert.', { total: String(total) });
    const profit = total - inv.avgBuy * qty;
    inv.q -= qty;
    if (inv.q === 0) inv.avgBuy = 0;
    row.mid = Math.round(row.mid * Math.pow(row.stock / (row.stock + qty), TRADE.elasticity));
    row.stock += qty;
    book(s, p, 'CASH', total, 'TRADE_SELL', now);
    loanRepayment = loanShare(p, total);
    repayLoan(s, p, total, now);
    if (profit > 0) p.reputation += Math.max(1, Math.round(profit / 10_000));
  } else {
    return fail(400, 'VALIDATION_ERROR', 'Ungültige Handelsseite.');
  }
  // F-TRD-05: Heat pro Stadt
  p.heat[cityKey] = clamp((p.heat[cityKey] ?? 0) + (total / 100_000) * 0.5 * seed.heat, 0, 100);
  gainXp(p, Math.min(250, 1 + Math.floor(total / 20_000)), s);
  return {
    loanRepayment: String(loanRepayment),
    player: playerDto(s, p),
    inventory: inventoryDto(p),
    transaction: {
      id: nextId(s, 'tr'),
      cityId: cityKey,
      commodityId: com.id,
      side: body.side,
      quantity: qty,
      unitPrice: String(Math.round(total / qty)),
      total: String(total),
      createdAt: iso(now),
    },
  };
}

export const vehiclesOf = (p: PlayerRow): C.VehicleDto[] =>
  p.vehicles.map((v) => ({
    id: v.id,
    condition: v.condition,
    isActive: v.isActive,
    purchasedAt: iso(v.purchasedAt),
    vehicleType: vehicleTypes.find((t) => t.id === v.typeId)!,
  }));

export function buyVehicle(s: MockState, p: PlayerRow, typeId?: string, now = Date.now()) {
  requireIdleInCity(p);
  const t =
    vehicleTypes.find((x) => x.id === typeId) ??
    fail(404, 'VEHICLE_TYPE_NOT_FOUND', 'Fahrzeug nicht gefunden.');
  const price = Number(t.price);
  if (price > p.cash) fail(409, 'INSUFFICIENT_FUNDS', 'Nicht genug Bargeld.');
  book(s, p, 'CASH', -price, 'VEHICLE_BUY', now);
  const v = {
    id: nextId(s, 'veh'),
    typeId: t.id,
    condition: 100,
    isActive: !p.vehicles.some((x) => x.isActive),
    purchasedAt: now,
  };
  p.vehicles.push(v);
  return { vehicle: vehiclesOf(p).find((x) => x.id === v.id)!, player: playerDto(s, p) };
}

export function activateVehicle(_s: MockState, p: PlayerRow, id: string) {
  requireIdleInCity(p);
  const target =
    p.vehicles.find((v) => v.id === id) ?? fail(404, 'VEHICLE_NOT_FOUND', 'Fahrzeug nicht gefunden.');
  const prev = p.vehicles.find((v) => v.isActive);
  p.vehicles.forEach((v) => (v.isActive = false));
  target.isActive = true;
  if (usedOf(p) > capacityOf(p)) {
    target.isActive = false;
    if (prev) prev.isActive = true;
    fail(409, 'INSUFFICIENT_CAPACITY', 'Deine Ladung passt nicht in dieses Fahrzeug.');
  }
  return { vehicles: vehiclesOf(p) };
}

export function sellVehicle(s: MockState, p: PlayerRow, id: string, now = Date.now()) {
  requireIdleInCity(p);
  const v = p.vehicles.find((x) => x.id === id) ?? fail(404, 'VEHICLE_NOT_FOUND', 'Fahrzeug nicht gefunden.');
  p.vehicles = p.vehicles.filter((x) => x.id !== id);
  if (v.isActive && usedOf(p) > capacityOf(p)) {
    p.vehicles.push(v);
    fail(409, 'INSUFFICIENT_CAPACITY', 'Lade erst deine Ware aus.');
  }
  const t = vehicleTypes.find((x) => x.id === v.typeId)!;
  book(
    s,
    p,
    'CASH',
    Math.round(Number(t.price) * VEHICLE_RESALE_RATE * (v.condition / 100)),
    'VEHICLE_SALE',
    now,
  );
  return { player: playerDto(s, p) };
}

export const equipmentOf = (p: PlayerRow): C.EquipmentDto[] =>
  p.equipment.map((e) => ({
    id: e.id,
    equipped: e.equipped,
    acquiredAt: iso(e.acquiredAt),
    equipmentType: equipmentTypes.find((t) => t.id === e.typeId)!,
  }));

export function buyEquipment(s: MockState, p: PlayerRow, typeId?: string, now = Date.now()) {
  requireIdleInCity(p);
  const t =
    equipmentTypes.find((x) => x.id === typeId) ??
    fail(404, 'EQUIPMENT_TYPE_NOT_FOUND', 'Ausrüstung nicht gefunden.');
  const price = Number(t.price);
  if (price > p.cash) fail(409, 'INSUFFICIENT_FUNDS', 'Nicht genug Bargeld.');
  book(s, p, 'CASH', -price, 'EQUIPMENT_BUY', now);
  const hasSlot = p.equipment.some(
    (e) => e.equipped && equipmentTypes.find((x) => x.id === e.typeId)?.slot === t.slot,
  );
  const e = { id: nextId(s, 'eqp'), typeId: t.id, equipped: !hasSlot, acquiredAt: now };
  p.equipment.push(e);
  return { equipment: equipmentOf(p).find((x) => x.id === e.id)!, player: playerDto(s, p) };
}

/** POST /travel { toCitySlug, mode } – bezahlt erst Bargeld, dann Bank. */
export function startTravel(
  s: MockState,
  p: PlayerRow,
  body: { toCitySlug?: string; mode?: C.TravelModeDto },
  now = Date.now(),
): { travel: C.TravelDto } {
  if (p.status !== 'IDLE') fail(409, 'PLAYER_BUSY', 'Du bist gerade unterwegs oder beschäftigt.');
  if (!p.currentCityId) fail(409, 'NOT_IN_CITY', 'Du bist in keiner Stadt.');
  const mode =
    body.mode === 'VEHICLE'
      ? 'VEHICLE'
      : body.mode === 'TRAIN'
        ? 'TRAIN'
        : fail(400, 'VALIDATION_ERROR', 'mode fehlt.');
  const q = travelQuote(s, p, body.toCitySlug ?? '');
  const option =
    q.options.find((o) => o.mode === mode) ?? fail(409, 'NO_ACTIVE_VEHICLE', 'Kein aktives Fahrzeug.');
  if (!option.fits)
    fail(422, 'CARGO_TOO_LARGE', 'Ladung passt nicht.', { capacity: option.capacity, used: option.used });
  const cost = Number(option.cost);
  if (cost > p.cash + p.bank) fail(422, 'INSUFFICIENT_FUNDS', 'Bargeld plus Bank reichen nicht.');
  const reason = mode === 'TRAIN' ? 'TRAVEL_TICKET' : 'TRAVEL_FUEL';
  const fromCash = Math.min(p.cash, cost);
  if (fromCash > 0) book(s, p, 'CASH', -fromCash, reason, now);
  if (cost > fromCash) book(s, p, 'BANK', -(cost - fromCash), reason, now);
  const arr = now + option.durationSeconds * 1000;
  // F-TRV-04: höchstens eine Kontrolle, nur mit Ladung
  let controlAt: number | null = null;
  if (cargoValue(p).value > 0) {
    for (let j = 1; j <= option.control.segments; j++) {
      if (rand(s) < option.control.perSegment) {
        controlAt = now + Math.ceil(((arr - now) * j) / option.control.segments) - 1;
        break;
      }
    }
  }
  p.travel = {
    id: nextId(s, 'trv'),
    from: p.currentCityId!,
    to: q.to.id,
    vehicleId: option.vehicle?.id ?? null,
    mode,
    distanceKm: q.distanceKm,
    cost,
    dep: now,
    arr,
    controlAt,
    control: null,
  };
  p.status = 'TRAVELING';
  p.statusUntil = arr;
  p.currentCityId = null;
  return { travel: travelDto(p)! };
}

/** Öffnet eine fällige Kontrolle und löst ein abgelaufenes Entscheidungsfenster als TIMED_OUT auf. */
function progressTravel(s: MockState, p: PlayerRow, now: number) {
  const tr = p.travel!;
  if (tr.controlAt !== null && !tr.control && now >= tr.controlAt) {
    const { value } = cargoValue(p);
    const police = (citySeed.get(tr.from)!.police + citySeed.get(tr.to)!.police) / 2;
    tr.control = {
      at: tr.controlAt,
      decideUntil: tr.controlAt + CONTROL_DEMO_DECIDE_MS,
      outcome: null,
      resolvedAt: null,
      cargoBaseValue: value,
      carriedCash: p.cash,
      bribeCost: Math.ceil(TRAVEL.bribeCostRate * value * (1 + police)),
      bribeChance: clamp(
        TRAVEL.bribeBaseSuccess - TRAVEL.bribePolicePenalty * police,
        TRAVEL.bribeSuccessMin,
        TRAVEL.bribeSuccessMax,
      ),
    };
    if (value <= 0) {
      tr.control.outcome = 'NOTHING_FOUND';
      tr.control.resolvedAt = tr.controlAt;
    } else {
      notify(
        s,
        p,
        'TRAVEL_CONTROL',
        'Polizeikontrolle!',
        'Bestechen oder kooperieren? Entscheide schnell.',
        {
          link: '/reisen',
          travelId: tr.id,
          toCitySlug: cityRef(tr.to).slug,
          controlTick: mockTick(tr.control.at),
          decideUntilTick: mockTick(tr.control.decideUntil),
        },
        tr.controlAt,
        `travel-control-${tr.id}`,
      );
    }
  }
  if (tr.control && !tr.control.outcome && now >= tr.control.decideUntil) {
    resolveControl(s, p, 'COOPERATE', tr.control.decideUntil, true);
  }
}

function confiscate(s: MockState, p: PlayerRow, now: number) {
  const goods: Record<string, number> = {};
  for (const [id, r] of Object.entries(p.inventory)) if (r.q > 0) goods[comSeed.get(id)!.slug] = r.q;
  p.inventory = {};
  const cash = p.cash;
  if (cash > 0) book(s, p, 'CASH', -cash, 'CONFISCATION', now);
  const tr = p.travel!;
  p.heat[tr.to] = clamp((p.heat[tr.to] ?? 0) + TRAVEL.heatOnBust, 0, 100);
  return { cash: String(cash), goods };
}

/** F-TRV-06: Bestechen oder Kooperieren. */
function resolveControl(
  s: MockState,
  p: PlayerRow,
  decision: 'BRIBE' | 'COOPERATE',
  now: number,
  timedOut = false,
) {
  const c = p.travel!.control!;
  let bribePaid: number | null = null;
  let confiscated: ReturnType<typeof confiscate> | null = null;
  if (decision === 'BRIBE') {
    if (p.cash < c.bribeCost) fail(409, 'BRIBE_NOT_POSSIBLE', 'Nicht genug Bargeld für die Bestechung.');
    book(s, p, 'CASH', -c.bribeCost, 'BRIBE', now);
    bribePaid = c.bribeCost;
    if (rand(s) < c.bribeChance) c.outcome = 'BRIBED';
    else {
      c.outcome = 'BRIBE_FAILED';
      confiscated = confiscate(s, p, now);
    }
  } else {
    c.outcome = timedOut ? 'TIMED_OUT' : 'COOPERATED';
    confiscated = confiscate(s, p, now);
  }
  c.resolvedAt = now;
  c.bribePaid = String(bribePaid ?? 0);
  c.confiscated = confiscated;
  return { outcome: c.outcome!, bribePaid: String(bribePaid ?? 0), confiscated };
}

/** POST /travel/control { decision } */
export function travelControl(
  s: MockState,
  p: PlayerRow,
  body: { decision?: string },
  now = Date.now(),
): C.ControlResultDto {
  if (p.travel) progressTravel(s, p, now);
  const c = p.travel?.control;
  if (!c || c.outcome) fail(409, 'NO_OPEN_CONTROL', 'Keine offene Kontrolle.');
  const decision =
    body.decision === 'BRIBE'
      ? 'BRIBE'
      : body.decision === 'COOPERATE'
        ? 'COOPERATE'
        : fail(400, 'VALIDATION_ERROR', 'decision fehlt.');
  const control = resolveControl(s, p, decision, now);
  advance(s, now);
  return { control, travel: travelDto(p) };
}

export const currentTravel = (_s: MockState, p: PlayerRow) => ({ travel: travelDto(p) });

/* ------------------------------------------------------------------ Clans */

export const clanList = (s: MockState) => ({
  clans: s.clans.map(clanListItem),
  total: s.clans.length,
  limit: 100,
  offset: 0,
});

export function clanGet(s: MockState, viewer: PlayerRow, id: string, now = Date.now()) {
  const c = s.clans.find((x) => x.id === id) ?? fail(404, 'CLAN_NOT_FOUND', 'Clan nicht gefunden.');
  settleBallot(s, c, now);
  if (c.members.some((m) => m.playerId === viewer.id)) demoBallot(s, c, viewer, now);
  return { clan: clanDetail(s, c, viewer.id) };
}

/** Gründung kostet clans.founding_cost aus dem Bankkonto (Weißgeld). */
export function clanCreate(
  s: MockState,
  p: PlayerRow,
  body: { name?: string; tag?: string; description?: string },
  now = Date.now(),
) {
  if (clanOf(s, p.id)) fail(409, 'ALREADY_IN_CLAN', 'Du bist bereits in einem Clan.');
  const name = (body.name ?? '').trim();
  const tag = (body.tag ?? '').trim().toUpperCase();
  if (name.length < 3 || name.length > 32) fail(400, 'VALIDATION_ERROR', 'Name: 3–32 Zeichen.');
  if (!/^[A-Z0-9]{2,5}$/.test(tag)) fail(400, 'VALIDATION_ERROR', 'Kürzel: 2–5 Buchstaben/Ziffern.');
  if (s.clans.some((c) => c.name.toLowerCase() === name.toLowerCase() || c.tag === tag))
    fail(409, 'CLAN_NAME_TAKEN', 'Name oder Kürzel vergeben.');
  if (p.bank < CLAN_FOUNDING_COST) fail(409, 'INSUFFICIENT_FUNDS', 'Nicht genug Geld auf dem Bankkonto.');
  book(s, p, 'BANK', -CLAN_FOUNDING_COST, 'CLAN_DEPOSIT', now);
  const c: ClanRow = {
    id: nextId(s, 'clan'),
    name,
    tag,
    description: body.description?.trim() || null,
    treasury: { cash: 0, bank: 0 },
    createdAt: now,
    members: [{ playerId: p.id, role: 'GODFATHER', joinedAt: now }],
  };
  s.clans.push(c);
  pushTicker(s, 'CLAN_FOUNDED', `Neuer Clan gegründet: [${tag}] ${name}.`, now);
  return { clan: clanDetail(s, c, p.id) };
}

export function clanInvite(
  s: MockState,
  p: PlayerRow,
  clanIdArg: string,
  playerName?: string,
  now = Date.now(),
) {
  const c = s.clans.find((x) => x.id === clanIdArg) ?? fail(404, 'CLAN_NOT_FOUND', 'Clan nicht gefunden.');
  const me = c.members.find((m) => m.playerId === p.id);
  if (!me || ROLE_ORDER[me.role] > ROLE_ORDER.CAPO)
    fail(403, 'FORBIDDEN', 'Nur Pate, Consigliere und Capos dürfen einladen.');
  const target =
    Object.values(s.players).find((x) => x.name.toLowerCase() === (playerName ?? '').trim().toLowerCase()) ??
    fail(404, 'PLAYER_NOT_FOUND', 'Spieler nicht gefunden.');
  if (clanOf(s, target.id)) fail(409, 'ALREADY_IN_CLAN', 'Spieler ist bereits in einem Clan.');
  const inv: InviteRow = {
    id: nextId(s, 'inv'),
    clanId: c.id,
    playerId: target.id,
    invitedById: p.id,
    status: 'PENDING',
    createdAt: now,
  };
  s.invites.push(inv);
  notify(
    s,
    target,
    'CLAN_INVITE',
    `Einladung von [${c.tag}] ${c.name}`,
    `${p.name} lädt dich ein.`,
    { link: '/clans' },
    now,
  );
  return { invite: inviteDto(s, inv) };
}

function inviteDto(s: MockState, i: InviteRow): C.ClanInviteDto {
  const c = s.clans.find((x) => x.id === i.clanId)!;
  const by = s.players[i.invitedById];
  return {
    id: i.id,
    createdAt: iso(i.createdAt),
    clan: { id: c.id, name: c.name, tag: c.tag },
    invitedBy: by ? { id: by.id, name: by.name } : null,
  };
}

export const myInvites = (s: MockState, p: PlayerRow) => ({
  invites: s.invites
    .filter((i) => i.playerId === p.id && i.status === 'PENDING' && s.clans.some((c) => c.id === i.clanId))
    .map((i) => inviteDto(s, i)),
});

export function answerInvite(s: MockState, p: PlayerRow, id: string, accept: boolean, now = Date.now()) {
  const i =
    s.invites.find((x) => x.id === id && x.playerId === p.id) ??
    fail(404, 'INVITE_NOT_FOUND', 'Einladung nicht gefunden.');
  if (i.status !== 'PENDING') fail(409, 'INVITE_CLOSED', 'Einladung nicht mehr offen.');
  if (!accept) {
    i.status = 'DECLINED';
    return null;
  }
  if (clanOf(s, p.id)) fail(409, 'ALREADY_IN_CLAN', 'Du bist bereits in einem Clan.');
  const c =
    s.clans.find((x) => x.id === i.clanId) ?? fail(404, 'CLAN_NOT_FOUND', 'Clan existiert nicht mehr.');
  i.status = 'ACCEPTED';
  c.members.push({ playerId: p.id, role: 'ASSOCIATE', joinedAt: now });
  pushTicker(s, 'CLAN_JOINED', `${p.name.toUpperCase()} schließt sich [${c.tag}] an.`, now);
  return { clan: clanDetail(s, c, p.id) };
}

export function leaveClan(s: MockState, p: PlayerRow, id: string) {
  const c = s.clans.find((x) => x.id === id) ?? fail(404, 'CLAN_NOT_FOUND', 'Clan nicht gefunden.');
  const me = c.members.find((m) => m.playerId === p.id) ?? fail(409, 'NOT_IN_CLAN', 'Du bist kein Mitglied.');
  c.members = c.members.filter((m) => m !== me);
  if (c.members.length === 0) s.clans = s.clans.filter((x) => x !== c);
  // Nachfolge des Paten: Wahl (ADR-018, T-309)
  else if (me.role === 'GODFATHER' && !c.ballot) openElection(s, c, 'GODFATHER_LEFT', Date.now());
}

/* --------------------------------------------------------------- Ranglisten */

/** Gleichstand wie im Backend: Name aufsteigend, zuletzt die id (stabil beim Blättern). */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function rankings(
  s: MockState,
  type: C.RankingTypeDto,
  limit = 50,
  offset = 0,
  viewer: PlayerRow | null = null,
): C.RankingDto {
  let entries: C.RankingEntryDto[];
  if (type === 'clans') {
    entries = s.clans
      .map((c) => ({
        c,
        v:
          c.treasury.cash +
          c.treasury.bank +
          c.members.reduce((sum, m) => sum + wealthOf(s.players[m.playerId]!), 0),
      }))
      .sort((a, b) => b.v - a.v || cmp(a.c.name, b.c.name) || cmp(a.c.id, b.c.id))
      .map(({ c, v }, i) => ({
        rank: i + 1,
        clan: { id: c.id, name: c.name, tag: c.tag, memberCount: c.members.length },
        value: String(v),
      }));
  } else {
    const val = (x: PlayerRow) =>
      type === 'wealth' ? wealthOf(x) : type === 'reputation' ? x.reputation : x.level;
    entries = Object.values(s.players)
      .sort(
        (a, b) =>
          val(b) - val(a) ||
          (type === 'level' ? b.experience - a.experience : 0) ||
          cmp(a.name, b.name) ||
          cmp(a.id, b.id),
      )
      .map((x, i) => ({
        rank: i + 1,
        player: { id: x.id, name: x.name, level: x.level, clanTag: clanOf(s, x.id)?.tag ?? null },
        value: String(val(x)),
      }));
  }
  const mineId = viewer ? (type === 'clans' ? (clanOf(s, viewer.id)?.id ?? null) : viewer.id) : null;
  const mine = entries.find((e) => ('player' in e ? e.player.id : e.clan.id) === mineId);
  return {
    type,
    total: entries.length,
    limit,
    offset,
    entries: entries.slice(offset, offset + limit),
    me: mine ? { rank: mine.rank, value: mine.value } : null,
  };
}

/* -------------------------------------------------------- Meldungen & Co. */

export function notifications(p: PlayerRow, unreadOnly = false, limit = 50, offset = 0) {
  const all = unreadOnly ? p.notifications.filter((n) => !n.readAt) : p.notifications;
  return {
    items: all.slice(offset, offset + limit),
    total: all.length,
    unreadCount: p.notifications.filter((n) => !n.readAt).length,
    limit,
    offset,
  };
}

export function readNotification(p: PlayerRow, id: string, now = Date.now()) {
  const n =
    p.notifications.find((x) => x.id === id) ??
    fail(404, 'NOTIFICATION_NOT_FOUND', 'Meldung nicht gefunden.');
  n.readAt ??= iso(now);
  return { notification: n };
}

export function readAll(p: PlayerRow, now = Date.now()) {
  let updated = 0;
  for (const n of p.notifications)
    if (!n.readAt) {
      n.readAt = iso(now);
      updated++;
    }
  return { updated };
}

export const transactions = (p: PlayerRow, limit = 50, offset = 0) => ({
  items: p.transactions.slice(offset, offset + limit),
  total: p.transactions.length,
  limit,
  offset,
});

/** GET /world/clock: Taktgrenzen des Mocks (ab `lastTick` gezählt, wie `advance`). */
export function worldClock(s: MockState, now = Date.now()): C.WorldClockDto {
  const since = Math.max(0, Math.floor((now - s.lastTick) / MOCK_TICK_MS));
  const started = s.lastTick + since * MOCK_TICK_MS;
  return {
    tick: mockTick(started),
    lastProcessedTick: mockTick(s.lastTick),
    tickStartedAt: iso(started),
    nextTickAt: iso(started + MOCK_TICK_MS),
    tickMinutes: MOCK_TICK_MS / 60_000,
  };
}

export const ticker = (s: MockState, limit = 50) => ({ events: s.ticker.slice(0, Math.min(100, limit)) });

export function online(s: MockState): C.OnlineDto {
  const players = Object.values(s.players).slice(0, 20);
  return {
    count: 180 + Math.round((Math.sin(s.lastTick / 3_600_000) + 1) * 60) + players.length,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      level: p.level,
      clanTag: clanOf(s, p.id)?.tag ?? null,
    })),
  };
}

/* ------------------------------------------- Geldwäsche & Kredithai (T-121) */

/** Absoluter Mock-Tick und Spieltag (ticks_per_day aus parameters.toml). */
export const mockTick = (now = Date.now()) => Math.floor(now / MOCK_TICK_MS);
const DAY_MS = TICKS_PER_DAY * MOCK_TICK_MS;
/** Spieltag relativ zum Start der Demo-Welt (auf volle Spieltage gerundet). */
let worldStart = 0;
const syncWorldStart = (s: MockState) => {
  worldStart = Math.floor((s.startedAt ?? s.lastTick) / DAY_MS) * DAY_MS;
};
const mockDay = (now = Date.now()) => Math.floor((now - worldStart) / DAY_MS);

/** F-PRF-01: XP(L) = k · L² */
export const finanzenLevel = (xp: number) =>
  Math.min(PROFESSIONS.levelMax, Math.floor(Math.sqrt(Math.max(0, xp) / PROFESSIONS.xpPerLevelK)));
const xpForLevel = (l: number) => PROFESSIONS.xpPerLevelK * l * l;

function tierCap(t: (typeof LAUNDERING_TIERS)[number], level: number) {
  return t.dailyCap + t.dailyCapPerLevel * level;
}

function usage(p: PlayerRow, now: number) {
  const day = mockDay(now);
  p.laundering ??= { day, used: {} };
  if (p.laundering.day !== day) p.laundering = { day, used: {} };
  return p.laundering.used;
}

export function launderingDto(p: PlayerRow, now = Date.now(), s?: MockState): C.LaunderingDto {
  if (s) syncWorldStart(s);
  p.finanzenXp ??= 0;
  const level = finanzenLevel(p.finanzenXp);
  const used = usage(p, now);
  const day = mockDay(now);
  return {
    day,
    nextDayAt: iso(worldStart + (day + 1) * DAY_MS),
    cash: String(p.cash),
    bank: String(p.bank),
    finanzen: {
      xp: p.finanzenXp,
      level,
      xpForNextLevel: level >= PROFESSIONS.levelMax ? null : xpForLevel(level + 1),
    },
    tiers: LAUNDERING_TIERS.map((t) => {
      const cap = tierCap(t, level);
      const u = used[t.key] ?? 0;
      return {
        key: t.key,
        tier: t.tier,
        name: t.name,
        minLevel: t.minLevel,
        unlocked: level >= t.minLevel,
        rate: t.rate,
        rateMin: t.rateMin,
        rateMax: t.rateMax,
        minAmount: String(t.minAmount),
        dailyCap: String(cap),
        usedToday: String(u),
        remainingToday: String(Math.max(0, cap - u)),
      };
    }),
  };
}

export function launder(
  s: MockState,
  p: PlayerRow,
  body: { tier?: string; amount?: string },
  now = Date.now(),
): C.LaunderResultDto {
  syncWorldStart(s);
  const t =
    LAUNDERING_TIERS.find((x) => x.key === body.tier) ?? fail(400, 'VALIDATION_ERROR', 'Unbekannte Stufe.');
  if (typeof body.amount !== 'string' || !/^[1-9]\d*$/.test(body.amount))
    fail(400, 'VALIDATION_ERROR', 'Betrag muss ein positiver Cent-String sein.');
  if (p.status === 'TRAVELING') fail(409, 'PLAYER_BUSY', 'Unterwegs kannst du nicht waschen.');
  p.finanzenXp ??= 0;
  const level = finanzenLevel(p.finanzenXp);
  if (level < t.minLevel) fail(403, 'TIER_LOCKED', `Erst ab Finanzen-Level ${t.minLevel}.`);
  const requested = Number(body.amount);
  if (requested < t.minAmount) fail(422, 'BELOW_MIN_AMOUNT', 'Betrag unter dem Mindestbetrag.');
  const used = usage(p, now);
  const remaining = Math.max(0, tierCap(t, level) - (used[t.key] ?? 0));
  if (remaining <= 0) fail(422, 'DAILY_CAP_REACHED', 'Tageslimit ausgeschöpft.');
  const accepted = Math.min(requested, remaining);
  if (accepted > p.cash) fail(422, 'INSUFFICIENT_FUNDS', 'Nicht genug Bargeld.');
  const rate = t.rate ?? (t.rateMin ?? 0.7) + rand(s) * ((t.rateMax ?? 1) - (t.rateMin ?? 0.7));
  const credit = Math.floor(accepted * rate);
  book(s, p, 'CASH', -accepted, 'LAUNDERING', now);
  book(s, p, 'BANK', credit, 'LAUNDERING', now);
  used[t.key] = (used[t.key] ?? 0) + accepted;
  // F-PRF-02: Finanzen-XP auf den angenommenen Betrag
  const xpGained = Math.floor((accepted / 100) * PROFESSIONS.finanzenXpPerEur);
  p.finanzenXp += xpGained;
  const newLevel = finanzenLevel(p.finanzenXp);
  if (newLevel > level)
    notify(s, p, 'LEVEL_UP', `Finanzen-Level ${newLevel}!`, 'Neue Waschstufen könnten jetzt offen sein.', {
      link: '/geldwaesche',
    });
  return {
    tier: t.key,
    requested: String(requested),
    accepted: String(accepted),
    rate: Math.round(rate * 1e6) / 1e6,
    credit: String(credit),
    cash: String(p.cash),
    bank: String(p.bank),
    usedToday: String(used[t.key]),
    remainingToday: String(Math.max(0, tierCap(t, newLevel) - used[t.key]!)),
    finanzen: { xp: p.finanzenXp, level: newLevel, xpGained, levelUp: newLevel > level },
  };
}

const loanDto = (l: NonNullable<PlayerRow['loan']>): C.LoanDto => ({
  principal: String(l.principal),
  repayTotal: String(l.repayTotal),
  outstanding: String(l.outstanding),
  openedTick: l.openedTick,
});

export function loanSharkDto(p: PlayerRow): C.LoanSharkDto {
  const vehicles = p.vehicles.length;
  const weapons = p.equipment.filter(
    (e) => equipmentTypes.find((t) => t.id === e.typeId)?.slot === 'WEAPON',
  ).length;
  const assets = p.cash + p.bank;
  const conditions = {
    vehicles: { current: vehicles, max: LOAN_SHARK.maxVehicles, ok: vehicles <= LOAN_SHARK.maxVehicles },
    weapons: { current: weapons, max: LOAN_SHARK.maxWeapons, ok: weapons <= LOAN_SHARK.maxWeapons },
    assets: {
      current: String(assets),
      maxExclusive: String(LOAN_SHARK.maxAssets),
      ok: assets < LOAN_SHARK.maxAssets,
    },
    noOpenLoan: { ok: !p.loan },
    inCity: { ok: !p.travel },
  };
  return {
    name: LOAN_SHARK.name,
    amount: String(LOAN_SHARK.amount),
    repayTotal: String(Math.round(LOAN_SHARK.amount * LOAN_SHARK.repayFactor)),
    repaymentRate: LOAN_SHARK.repaymentRate,
    eligible: Object.values(conditions).every((c) => c.ok),
    conditions,
    openLoan: p.loan ? loanDto(p.loan) : null,
  };
}

export function takeLoan(s: MockState, p: PlayerRow, now = Date.now()) {
  if (p.travel) fail(409, 'PLAYER_BUSY', 'Der Kredithai leiht nur in der Stadt.');
  if (p.loan) fail(409, 'LOAN_ALREADY_OPEN', 'Du hast schon einen offenen Kredit.');
  if (!loanSharkDto(p).eligible) fail(409, 'LOAN_NOT_ELIGIBLE', `${LOAN_SHARK.name} leiht dir nichts.`);
  const repayTotal = Math.round(LOAN_SHARK.amount * LOAN_SHARK.repayFactor);
  p.loan = { principal: LOAN_SHARK.amount, repayTotal, outstanding: repayTotal, openedTick: mockTick(now) };
  book(s, p, 'CASH', LOAN_SHARK.amount, 'EMERGENCY_LOAN', now);
  return { loan: loanDto(p.loan), cash: String(p.cash) };
}

/** F-ML-10: Jeder Verkaufserlös tilgt ⌈repaymentRate · Erlös⌉, bis der Kredit zurückgezahlt ist. */
function repayLoan(s: MockState, p: PlayerRow, revenue: number, now: number) {
  if (!p.loan || p.loan.outstanding <= 0) return;
  const pay = Math.min(p.loan.outstanding, Math.ceil(LOAN_SHARK.repaymentRate * revenue));
  book(s, p, 'CASH', -pay, 'LOAN_REPAYMENT', now);
  p.loan.outstanding -= pay;
  if (p.loan.outstanding <= 0) {
    p.loan = null;
    notify(
      s,
      p,
      'LOAN_REPAID',
      'Kredit abbezahlt',
      `${LOAN_SHARK.name} ist zufrieden. Vorerst.`,
      { link: '/geldwaesche' },
      now,
    );
  }
}

/* ---------------------------------------------- Türsteher-Kontrolle (T-806) */

/** Im Mock per localStorage `dd-mock-checkpoint=1` auslösbar: Der nächste Spielzug verlangt eine Kontrolle. */
const CHECKPOINT_FLAG = 'dd-mock-checkpoint';
const CHECKPOINT_TTL_MS = 10 * 60_000;
const CHECKPOINT_RETRY_MS = 60_000;
const flagSet = () => {
  try {
    return globalThis.localStorage?.getItem(CHECKPOINT_FLAG) === '1';
  } catch {
    return false;
  }
};
const clearFlag = () => {
  try {
    globalThis.localStorage?.removeItem(CHECKPOINT_FLAG);
  } catch {
    /* kein Speicher */
  }
};
const shuffle = <T>(a: T[]) => {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

/**
 * Neue Aufgabe: 6 Karten, 2–3 davon aus der gesuchten Kategorie. Im Repo gibt es noch keine echten Bilder,
 * daher zeigen die Karten den Platzhalter ihrer Kategorie (`fallbacks`); der echte Server liefert gedrehte,
 * eingefärbte Spielgrafiken unter Einmal-Pfaden.
 */
function newCheckpointTask(id: string, fallbacks: Record<string, string | null>, now: number): CheckpointRow {
  const pools = {
    vehicles: { prompt: 'Zeig mir alle Fahrzeuge', items: VEHICLES.map((v) => v.name) },
    goods: { prompt: 'Zeig mir alle Waren', items: COMMODITIES.map((c) => c.name) },
    weapons: {
      prompt: 'Zeig mir alle Waffen',
      items: EQUIPMENT.filter((e) => e.slot === 'WEAPON').map((e) => e.name ?? 'Waffe'),
    },
  } as const;
  const cats = Object.keys(pools) as (keyof typeof pools)[];
  const target = cats[Math.floor(Math.random() * cats.length)]!;
  const hits = 2 + Math.floor(Math.random() * 2);
  const others = cats.filter((c) => c !== target);
  const picks = [
    ...shuffle([...pools[target].items])
      .slice(0, hits)
      .map((name) => ({ cat: target, name })),
    ...shuffle(others.flatMap((c) => pools[c].items.map((name) => ({ cat: c, name })))).slice(0, 6 - hits),
  ];
  const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
  const cards = shuffle(picks).map((x, i) => ({
    id: `${id}-k${i}`,
    cat: x.cat,
    url: `${base}images/${fallbacks[x.cat] ?? ''}`,
  }));
  const opts = shuffle(picks).map((x, i) => ({ id: `${id}-t${i}`, cat: x.cat, label: x.name }));
  return {
    id,
    expiresAt: now + CHECKPOINT_TTL_MS,
    retryAt: 0,
    prompt: pools[target].prompt,
    cards: cards.map((c) => ({ id: c.id, imageUrl: c.url })),
    textOptions: opts.map((o) => ({ id: o.id, label: o.label })),
    rightCards: cards.filter((c) => c.cat === target).map((c) => c.id),
    rightOptions: opts.filter((o) => o.cat === target).map((o) => o.id),
  };
}

/** Vor jedem schreibenden Spielzug: offene (oder per Schalter angeforderte) Kontrolle → 428. */
export function checkpointGate(
  s: MockState,
  p: PlayerRow,
  fallbacks: Record<string, string | null>,
  now = Date.now(),
) {
  if (p.checkpoint && p.checkpoint.expiresAt <= now) p.checkpoint = null;
  if (!p.checkpoint && flagSet()) p.checkpoint = newCheckpointTask(nextId(s, 'cp'), fallbacks, now);
  if (p.checkpoint) {
    fail(428, 'CHECKPOINT_REQUIRED', 'Kontrolle an der Tür.', {
      checkpointId: p.checkpoint.id,
      expiresAt: iso(p.checkpoint.expiresAt),
    });
  }
}

export function checkpointDto(p: PlayerRow, now = Date.now()): C.CheckpointDto {
  const c = p.checkpoint;
  if (!c || c.expiresAt <= now) return fail(404, 'CHECKPOINT_NOT_FOUND', 'Keine offene Kontrolle.');
  return {
    id: c.id,
    prompt: c.prompt,
    cards: c.cards,
    textOptions: c.textOptions,
    expiresAt: iso(c.expiresAt),
  };
}

export function answerCheckpoint(
  p: PlayerRow,
  id: string,
  body: { cardIds?: unknown; optionIds?: unknown },
  fallbacks: Record<string, string | null>,
  now = Date.now(),
): C.CheckpointAnswerDto {
  const c = p.checkpoint;
  if (!c || c.id !== id) return fail(404, 'CHECKPOINT_NOT_FOUND', 'Keine offene Kontrolle.');
  if (c.expiresAt <= now) {
    p.checkpoint = null;
    return fail(410, 'CHECKPOINT_EXPIRED', 'Die Kontrolle ist abgelaufen.');
  }
  if (c.retryAt > now) {
    return fail(409, 'CHECKPOINT_RETRY_LATER', 'Kurz warten.', { retryAt: iso(c.retryAt) });
  }
  const byCards = Array.isArray(body.cardIds);
  const given = (byCards ? body.cardIds : body.optionIds) as unknown;
  if (!Array.isArray(given) || byCards === Array.isArray(body.optionIds)) {
    return fail(400, 'VALIDATION_ERROR', 'Genau eines von cardIds oder optionIds.');
  }
  const right = byCards ? c.rightCards : c.rightOptions;
  const set = new Set(given.map(String));
  if (set.size === right.length && right.every((x) => set.has(x))) {
    p.checkpoint = null;
    clearFlag();
    return { ok: true };
  }
  // Falsch: neue Aufgabe, nächster Versuch nach 1 Minute, ohne Verlust
  const retryAt = now + CHECKPOINT_RETRY_MS;
  p.checkpoint = { ...newCheckpointTask(c.id, fallbacks, now), expiresAt: c.expiresAt, retryAt };
  return { ok: false, retryAt: iso(retryAt) };
}

/* ------------------------------------------- Clan-Wahl (T-309, F-CLN-08/09) */

const memberOf = (s: MockState, p: PlayerRow, id: string) => {
  const c = s.clans.find((x) => x.id === id) ?? fail(404, 'CLAN_NOT_FOUND', 'Clan nicht gefunden.');
  const me = c.members.find((m) => m.playerId === p.id) ?? fail(403, 'NOT_IN_CLAN', 'Du bist kein Mitglied.');
  return { c, me };
};
/** Mock-Ticks; per localStorage `dd-mock-ballot-ms` lässt sich die Dauer einer Abstimmung für Tests kürzen. */
const ballotMs = (ticks: number) => {
  try {
    const o = Number(globalThis.localStorage?.getItem('dd-mock-ballot-ms'));
    if (Number.isInteger(o) && o >= 1_000) return o;
  } catch {
    /* kein Speicher */
  }
  return ticks * MOCK_TICK_MS;
};
const tickOf = (ms: number) => Math.floor(ms / MOCK_TICK_MS);

function notifyClan(
  s: MockState,
  c: ClanRow,
  title: string,
  body: string,
  data: Record<string, unknown>,
  now: number,
) {
  for (const m of c.members) {
    const p = s.players[m.playerId];
    if (p && !p.isBot)
      notify(s, p, 'CLAN_BALLOT', title, body, { link: '/clan', clanId: c.id, ...data }, now);
  }
}

/** Neue Wahl: Kandidaten ab Capo mit Mindestzugehörigkeit, sonst ab Soldat, sonst alle; Stimmrecht ab Soldat. */
function openElection(s: MockState, c: ClanRow, trigger: C.BallotTriggerDto, now: number, exclude?: string) {
  const pool = c.members.filter((m) => m.playerId !== exclude);
  const tenureOk = (m: ClanRow['members'][number]) =>
    tickOf(now - m.joinedAt) >= CLAN_RULES.candidateMinTenureTicks;
  let cands = pool.filter((m) => ROLE_ORDER[m.role] <= ROLE_ORDER.CAPO && tenureOk(m));
  if (!cands.length) cands = pool.filter((m) => ROLE_ORDER[m.role] <= ROLE_ORDER.SOLDIER);
  if (!cands.length) cands = pool;
  c.ballot = {
    id: nextId(s, 'ballot'),
    kind: 'ELECTION',
    trigger,
    opensAt: now,
    closesAt: now + ballotMs(CLAN_RULES.electionTicks),
    candidates: cands.map((m) => ({ playerId: m.playerId, rank: m.role, joinedAt: m.joinedAt })),
    eligible: c.members.filter((m) => ROLE_ORDER[m.role] <= ROLE_ORDER.SOLDIER).map((m) => m.playerId),
    votes: {},
  };
  notifyClan(
    s,
    c,
    'Wahl des Paten läuft',
    'Gib deine Stimme ab.',
    { ballotId: c.ballot.id, kind: 'ELECTION', event: 'started' },
    now,
  );
}

/** Beendet eine abgelaufene Abstimmung; Bots stimmen zufällig, der Mock zählt wie F-CLN-08/09. */
export function settleBallot(s: MockState, c: ClanRow, now = Date.now()) {
  const b = c.ballot;
  if (!b || b.closesAt > now) return;
  for (const id of b.eligible) {
    if (b.votes[id] || !s.players[id]?.isBot) continue;
    b.votes[id] =
      b.kind === 'ELECTION'
        ? { candidateId: b.candidates[Math.floor(Math.random() * b.candidates.length)]!.playerId }
        : { approve: Math.random() < 0.5 };
  }
  c.ballot = null;
  const name = (id: string) => s.players[id]?.name ?? '—';
  if (b.kind === 'NO_CONFIDENCE') {
    const gf = c.members.find((m) => m.role === 'GODFATHER');
    const voters = b.eligible.filter((id) => id !== gf?.playerId && c.members.some((m) => m.playerId === id));
    const yes = voters.filter(
      (id) => (b.votes[id] as { approve?: boolean } | undefined)?.approve === true,
    ).length;
    const needed = Math.ceil((CLAN_RULES.quorumNum / CLAN_RULES.quorumDen) * voters.length);
    const passed = yes >= needed;
    c.lastBallot = {
      id: b.id,
      kind: 'NO_CONFIDENCE',
      closedTick: tickOf(b.closesAt),
      resolution: 'votes',
      eligible: voters.length,
      yes,
      needed,
      passed,
    };
    notifyClan(
      s,
      c,
      passed ? 'Misstrauensvotum angenommen' : 'Misstrauensvotum abgelehnt',
      '',
      { ballotId: b.id, kind: 'NO_CONFIDENCE', event: 'ended', passed },
      b.closesAt,
    );
    if (passed && gf) {
      gf.role = 'CAPO';
      openElection(s, c, 'NO_CONFIDENCE_PASSED', b.closesAt, gf.playerId);
    }
    return;
  }
  const alive = b.candidates.filter((k) => c.members.some((m) => m.playerId === k.playerId));
  const count = (id: string) =>
    Object.values(b.votes).filter((v) => 'candidateId' in v && v.candidateId === id).length;
  const ranked = [...alive].sort(
    (a, z) =>
      count(z.playerId) - count(a.playerId) ||
      ROLE_ORDER[a.rank] - ROLE_ORDER[z.rank] ||
      a.joinedAt - z.joinedAt ||
      (a.playerId < z.playerId ? -1 : 1),
  );
  const top = ranked[0];
  const winnerId =
    top?.playerId ?? [...c.members].sort((a, z) => ROLE_ORDER[a.role] - ROLE_ORDER[z.role])[0]?.playerId;
  if (!winnerId) return;
  const tie = ranked.length > 1 && count(ranked[0]!.playerId) === count(ranked[1]!.playerId);
  for (const m of c.members) if (m.role === 'GODFATHER' && m.playerId !== winnerId) m.role = 'CAPO';
  const w = c.members.find((m) => m.playerId === winnerId);
  if (w) w.role = 'GODFATHER';
  c.lastBallot = {
    id: b.id,
    kind: 'ELECTION',
    closedTick: tickOf(b.closesAt),
    resolution: !top ? 'fallback' : c.members.length === 1 ? 'single_member' : tie ? 'tiebreak' : 'votes',
    winner: { id: winnerId, name: name(winnerId) },
    results: b.candidates.map((k) => ({
      player: { id: k.playerId, name: name(k.playerId) },
      votes: count(k.playerId),
      droppedOut: !alive.includes(k),
    })),
  };
  notifyClan(
    s,
    c,
    `${name(winnerId)} ist neuer Pate`,
    '',
    { ballotId: b.id, kind: 'ELECTION', event: 'ended', winnerId },
    b.closesAt,
  );
}

/**
 * Nur für Tests im Mock: localStorage `dd-mock-ballot` = `election` oder `no-confidence` startet im eigenen Clan
 * eine Abstimmung, bei der man stimmberechtigt ist. Fehlen Mitglieder, treten Bots ohne Clan bei.
 */
function demoBallot(s: MockState, c: ClanRow, p: PlayerRow, now: number) {
  let flag: string | null = null;
  try {
    flag = globalThis.localStorage?.getItem('dd-mock-ballot') ?? null;
    if (flag) globalThis.localStorage?.removeItem('dd-mock-ballot');
  } catch {
    /* kein Speicher */
  }
  if (!flag || c.ballot) return;
  const free = Object.values(s.players).filter((x) => x.isBot && !clanOf(s, x.id));
  const roles: C.ClanRoleDto[] = ['CAPO', 'CAPO', 'SOLDIER'];
  for (const [i, bot] of free.slice(0, Math.max(0, 4 - c.members.length)).entries())
    c.members.push({ playerId: bot.id, role: roles[i] ?? 'SOLDIER', joinedAt: now - (i + 2) * 86_400_000 });
  const me = c.members.find((m) => m.playerId === p.id)!;
  if (ROLE_ORDER[me.role] > ROLE_ORDER.SOLDIER) me.role = 'SOLDIER';
  if (flag === 'no-confidence') {
    if (me.role === 'GODFATHER') {
      me.role = 'CAPO';
      c.members.find((m) => m.playerId !== p.id)!.role = 'GODFATHER';
    }
    startMotion(s, c, now);
  } else {
    const gf = c.members.find((m) => m.role === 'GODFATHER');
    if (gf) gf.role = 'CAPO';
    openElection(s, c, 'GODFATHER_INACTIVE', now);
  }
}

function startMotion(s: MockState, c: ClanRow, now: number) {
  const gf = c.members.find((m) => m.role === 'GODFATHER');
  const eligible = c.members
    .filter((m) => ROLE_ORDER[m.role] <= ROLE_ORDER.SOLDIER && m !== gf)
    .map((m) => m.playerId);
  if (!eligible.length) fail(409, 'NO_ELIGIBLE_VOTERS', 'Niemand darf abstimmen.');
  c.lastMotionAt = now;
  c.ballot = {
    id: nextId(s, 'ballot'),
    kind: 'NO_CONFIDENCE',
    trigger: 'MOTION',
    opensAt: now,
    closesAt: now + ballotMs(CLAN_RULES.noConfidenceTicks),
    candidates: [],
    eligible,
    votes: {},
  };
  notifyClan(
    s,
    c,
    'Misstrauensvotum gegen den Paten',
    'Gib deine Stimme ab.',
    { ballotId: c.ballot.id, kind: 'NO_CONFIDENCE', event: 'started' },
    now,
  );
  return c.ballot;
}

export function ballotGet(s: MockState, p: PlayerRow, id: string, now = Date.now()): C.ClanBallotDto {
  const { c } = memberOf(s, p, id);
  settleBallot(s, c, now);
  const b = c.ballot;
  return {
    ballot: b
      ? {
          id: b.id,
          kind: b.kind,
          trigger: b.trigger,
          opensTick: tickOf(b.opensAt),
          closesTick: tickOf(b.closesAt),
          closesAt: iso(b.closesAt),
          candidates: b.candidates
            .filter((k) => c.members.some((m) => m.playerId === k.playerId))
            .map((k) => ({
              player: { id: k.playerId, name: s.players[k.playerId]?.name ?? '—' },
              rank: k.rank,
              tenureTicks: tickOf(now - k.joinedAt),
            })),
          eligible: b.eligible.includes(p.id),
          myVote: b.votes[p.id] ?? null,
        }
      : null,
    last: c.lastBallot ?? null,
  };
}

export function ballotVote(
  s: MockState,
  p: PlayerRow,
  id: string,
  body: { candidateId?: unknown; approve?: unknown },
  now = Date.now(),
) {
  const { c } = memberOf(s, p, id);
  settleBallot(s, c, now);
  const b = c.ballot;
  const isElection = typeof body.candidateId === 'string';
  if (!b || (b.kind === 'ELECTION') !== isElection)
    return fail(404, 'BALLOT_NOT_FOUND', 'Keine offene Abstimmung dieser Art.');
  if (!b.eligible.includes(p.id)) return fail(403, 'NOT_ELIGIBLE', 'Nicht stimmberechtigt.');
  if (isElection) {
    if (
      !b.candidates.some(
        (k) => k.playerId === body.candidateId && c.members.some((m) => m.playerId === k.playerId),
      )
    )
      return fail(400, 'INVALID_CANDIDATE', 'Kein Kandidat.');
    b.votes[p.id] = { candidateId: body.candidateId as string };
  } else {
    if (typeof body.approve !== 'boolean') return fail(400, 'VALIDATION_ERROR', 'approve fehlt.');
    b.votes[p.id] = { approve: body.approve };
  }
  return { ballotId: b.id, vote: b.votes[p.id] };
}

export function noConfidence(s: MockState, p: PlayerRow, id: string, now = Date.now()) {
  const { c, me } = memberOf(s, p, id);
  settleBallot(s, c, now);
  // Ab Capo, aber nicht der Pate selbst (#169) – er kann zurücktreten
  if (me.role === 'GODFATHER' || ROLE_ORDER[me.role] > ROLE_ORDER.CAPO)
    fail(403, 'FORBIDDEN', 'Erst ab Capo, nicht als Pate.');
  if (c.ballot)
    fail(
      409,
      c.ballot.kind === 'ELECTION' ? 'CLAN_ELECTION_RUNNING' : 'BALLOT_ALREADY_OPEN',
      'Es läuft schon eine Abstimmung.',
    );
  const cooldown = CLAN_RULES.cooldownTicks * MOCK_TICK_MS;
  if (c.lastMotionAt !== undefined && now - c.lastMotionAt < cooldown)
    fail(409, 'NO_CONFIDENCE_COOLDOWN', 'Sperrfrist läuft.', {
      availableAtTick: tickOf(c.lastMotionAt + cooldown),
    });
  const b = startMotion(s, c, now);
  return { ballotId: b.id, closesTick: tickOf(b.closesAt) };
}

export function resignGodfather(s: MockState, p: PlayerRow, id: string, now = Date.now()) {
  const { c, me } = memberOf(s, p, id);
  settleBallot(s, c, now);
  if (me.role !== 'GODFATHER') fail(403, 'FORBIDDEN', 'Nur der Pate kann zurücktreten.');
  if (c.members.length === 1) fail(409, 'LAST_MEMBER', 'Einziges Mitglied.');
  if (c.ballot) fail(409, 'BALLOT_ALREADY_OPEN', 'Es läuft schon eine Abstimmung.');
  me.role = 'CAPO';
  openElection(s, c, 'GODFATHER_RESIGNED', now);
  return { status: 'opened', ballotId: c.ballot!.id };
}
