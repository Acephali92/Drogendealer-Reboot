/**
 * Ein Funktionsaufruf pro Endpunkt aus docs/api/API-CONTRACT.md.
 * Antworten werden über api/adapters.ts in UI-Modelle übersetzt.
 * Mit (draft) markierte Endpunkte sind im Backend noch nicht implementiert und laufen über den Mock.
 */
import { api, ApiError, del, download, get, post } from './client';
import type * as C from './contract';
import * as A from './adapters';
import type { RankingType, TradeSide, TravelMode } from './types';

export const authApi = {
  login: async (login: string, password: string) =>
    A.toAuth(
      await api<C.AuthResponseDto>('POST', '/auth/login', { body: { login, password }, anonymous: true }),
    ),
  register: async (email: string, username: string, password: string, ageConfirmed: boolean) =>
    A.toAuth(
      await api<C.AuthResponseDto>('POST', '/auth/register', {
        body: { email, username, password, ageConfirmed },
        anonymous: true,
      }),
    ),
  logout: (refreshToken: string) =>
    api<void>('POST', '/auth/logout', { body: { refreshToken }, anonymous: true }),
};

export const playerApi = {
  me: async () => A.toPlayer((await get<{ player: C.PlayerDto }>('/players/me')).player),
  /** (draft) */
  /** T-125: einmalig, nur Erdstädte (400 INVALID_START_CITY für Weltraumorte). */
  setStartCity: async (citySlug: string) =>
    A.toPlayer((await post<{ player: C.PlayerDto }>('/players/me/start-city', { citySlug })).player),
  transactions: async () =>
    (await get<{ items: C.MoneyTransactionDto[] } & C.Page>('/players/me/transactions?limit=50')).items.map(
      A.toTransaction,
    ),
  online: () => get<C.OnlineDto>('/players/online'),
  exportData: () => download('/players/me/export'),
  deleteAccount: (password: string) => del<void>('/players/me', { password }),
};

export const worldApi = {
  cities: async () => (await get<{ cities: C.CityDto[] }>('/cities')).cities.map(A.toCity),
  city: async (slug: string) =>
    A.toCityDetail(
      (
        await get<{ city: C.CityDto & { connections: C.ConnectionDto[] } }>(
          `/cities/${encodeURIComponent(slug)}`,
        )
      ).city,
    ),
  market: async (slug: string) =>
    A.toMarket(await get<C.MarketDto>(`/cities/${encodeURIComponent(slug)}/market`)),
  /** Reale Daten (T-128). Unbekannte Stadt oder noch kein Endpunkt → null statt Fehler. */
  facts: async (slug: string) => {
    try {
      return A.toCityFacts(await get<C.CityFactsDto>(`/cities/${encodeURIComponent(slug)}/facts`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  /** Großevents (T-132): aktive und in den nächsten `days` Tagen beginnende */
  calendarEvents: async (days: number) =>
    A.toCalendarEvents(await get<C.CalendarEventsDto>(`/calendar-events?days=${days}`)),
  overview: async () => A.toOverview(await get<C.OverviewDto>('/market/overview')),
  /** Weltuhr: Grundlage für das Nachladen im Takt (T-807a) */
  clock: async () => A.toWorldClock(await get<C.WorldClockDto>('/world/clock')),
  ticker: async () => (await get<{ events: C.TickerEventDto[] }>('/ticker?limit=30')).events.map(A.toTicker),
};

export const tradeApi = {
  /** Exakte Vorschau (gleiche Funktionen wie die Order). Ohne quantity nur das Maximum. */
  quote: (slug: string, commodityId: string, side: TradeSide, quantity?: number) => {
    const q = new URLSearchParams({ commodityId, side });
    if (quantity && quantity > 0) q.set('quantity', String(quantity));
    return get<C.QuoteDto>(`/cities/${encodeURIComponent(slug)}/market/quote?${q.toString()}`);
  },
  /** expectedTotal aus der Vorschau: Weicht der Preis > 2 % ab, kommt 409 PRICE_CHANGED (details.total). */
  trade: async (b: {
    cityId: string;
    commodityId: string;
    side: TradeSide;
    quantity: number;
    expectedTotal?: string;
  }) => {
    const r = await post<C.TradeResultDto>('/trade', b);
    return {
      player: A.toPlayer(r.player),
      inventory: A.toInventory(r.inventory),
      loanRepayment: r.loanRepayment ?? '0',
    };
  },
  inventory: async () => A.toInventory(await get<C.InventoryDto>('/inventory')),
};

export const vehicleApi = {
  types: async () =>
    (await get<{ vehicleTypes: C.VehicleTypeDto[] }>('/vehicle-types')).vehicleTypes.map(A.toVehicleType),
  mine: async () => (await get<{ vehicles: C.VehicleDto[] }>('/vehicles')).vehicles.map(A.toVehicle),
  /** (draft) */
  buy: async (vehicleTypeId: string) =>
    A.toPlayer(
      (await post<{ vehicle: C.VehicleDto; player: C.PlayerDto }>('/vehicles', { vehicleTypeId })).player,
    ),
  /** (draft) */
  activate: async (id: string) =>
    (await post<{ vehicles: C.VehicleDto[] }>(`/vehicles/${id}/activate`)).vehicles.map(A.toVehicle),
  /** (draft) */
  sell: async (id: string) =>
    A.toPlayer((await post<{ player: C.PlayerDto }>(`/vehicles/${id}/sell`)).player),
};

export const equipmentApi = {
  types: async () =>
    (await get<{ equipmentTypes: C.EquipmentTypeDto[] }>('/equipment-types')).equipmentTypes.map(
      A.toEquipmentType,
    ),
  mine: async () => (await get<{ equipment: C.EquipmentDto[] }>('/equipment')).equipment.map(A.toEquipment),
  /** (draft) */
  buy: async (equipmentTypeId: string) =>
    A.toPlayer(
      (await post<{ equipment: C.EquipmentDto; player: C.PlayerDto }>('/equipment', { equipmentTypeId }))
        .player,
    ),
};

export const travelApi = {
  /** Vorschau je Verkehrsmittel zum Ziel (Dauer, Kosten, Laderaum, Kontrollrisiko) */
  quote: (toSlug: string) => get<C.TravelQuoteDto>(`/travel/quote?to=${encodeURIComponent(toSlug)}`),
  start: async (toCitySlug: string, mode: TravelMode) =>
    A.toTravel((await post<{ travel: C.TravelDto }>('/travel', { toCitySlug, mode })).travel)!,
  current: async () => A.toTravel((await get<{ travel: C.TravelDto | null }>('/travel/current')).travel),
  /** Polizeikontrolle: Bestechen oder Kooperieren (F-TRV-06) */
  control: async (decision: 'BRIBE' | 'COOPERATE') => {
    const r = await post<C.ControlResultDto>('/travel/control', { decision });
    return { control: r.control, travel: A.toTravel(r.travel) };
  },
};

export const clanApi = {
  list: async () =>
    (await get<{ clans: C.ClanListItemDto[] } & C.Page>('/clans?limit=100')).clans.map(A.toClanSummary),
  get: async (id: string) => A.toClanDetail((await get<{ clan: C.ClanDetailDto }>(`/clans/${id}`)).clan),
  /** (draft) */
  create: async (b: { name: string; tag: string; description?: string }) =>
    A.toClanDetail((await post<{ clan: C.ClanDetailDto }>('/clans', b)).clan),
  /** (draft) */
  invite: (id: string, playerName: string) => post<unknown>(`/clans/${id}/invites`, { playerName }),
  /** (draft) */
  leave: (id: string) => post<void>(`/clans/${id}/leave`),
  invites: async () => (await get<{ invites: C.ClanInviteDto[] }>('/clan-invites')).invites.map(A.toInvite),
  /** (draft) */
  accept: async (id: string) =>
    A.toClanDetail((await post<{ clan: C.ClanDetailDto }>(`/clan-invites/${id}/accept`)).clan),
  /** (draft) */
  decline: (id: string) => post<void>(`/clan-invites/${id}/decline`),
  /** Wahl des Paten und Misstrauensvotum (T-309) */
  ballot: async (id: string) => {
    try {
      return A.toClanBallot(await get<C.ClanBallotDto>(`/clans/${id}/ballot`));
    } catch (e) {
      // Backend ohne T-309: keine Abstimmung statt Fehlermeldung auf der Clan-Seite
      if (e instanceof ApiError && e.status === 404) return { ballot: null, last: null };
      throw e;
    }
  },
  vote: (id: string, body: { candidateId: string } | { approve: boolean }) =>
    post<{ ballotId: string }>(`/clans/${id}/ballot/vote`, body),
  noConfidence: (id: string) => post<{ ballotId: string }>(`/clans/${id}/no-confidence`),
  resign: (id: string) => post<{ ballotId: string }>(`/clans/${id}/resign`),
};

/** Einträge pro Ranglisten-Seite */
export const RANKING_PAGE = 50;

export const rankingApi = {
  get: async (
    type: RankingType,
    me: { playerId?: string | null; clanId?: string | null },
    offset = 0,
    limit = RANKING_PAGE,
  ) => A.toRanking(await get<C.RankingDto>(`/rankings?type=${type}&limit=${limit}&offset=${offset}`), me),
};

export const notificationApi = {
  list: async () => {
    const r = await get<{ items: C.NotificationDto[]; unreadCount: number } & C.Page>(
      '/notifications?limit=50',
    );
    return { items: r.items.map(A.toNotification), unreadCount: r.unreadCount, total: r.total };
  },
  read: (id: string) => post<unknown>(`/notifications/${id}/read`),
  readAll: () => post<{ updated: number }>('/notifications/read-all'),
};

/* Geldwäsche und Kredithai (T-121, ADR-023) */
export const launderingApi = {
  get: () => get<C.LaunderingDto>('/laundering'),
  /** amount: Cent-String; Glücksspiel-Kurs steht erst in der Antwort */
  launder: (tier: C.LaunderingTierKey, amount: string) =>
    post<C.LaunderResultDto>('/laundering', { tier, amount }),
};

export const loanSharkApi = {
  get: () => get<C.LoanSharkDto>('/loan-shark'),
  take: () => post<{ loan: C.LoanDto; cash: C.Cents }>('/loan-shark'),
};

/** Türsteher-Kontrolle (T-806, F-FAIR-07; geplant). 404 = keine offene Kontrolle → null. */
export const checkpointApi = {
  get: async () => {
    try {
      return A.toCheckpoint(await get<C.CheckpointDto>('/checkpoint'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  answer: (id: string, answer: { cardIds: string[] } | { optionIds: string[] }) =>
    post<C.CheckpointAnswerDto>(`/checkpoint/${encodeURIComponent(id)}`, answer),
};
