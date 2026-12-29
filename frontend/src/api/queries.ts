import { useEffect } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { commodityNames } from 'virtual:game-labels';
import { useAuth } from '@/stores/auth';
import { serverNow } from '@/lib/serverTime';
import { jittered, msUntilTickRefresh, tickJitterMs } from '@/lib/tickSync';
import { DEFAULT_TICK_MS } from './adapters';
import {
  checkpointApi,
  clanApi,
  launderingApi,
  loanSharkApi,
  equipmentApi,
  notificationApi,
  playerApi,
  rankingApi,
  tradeApi,
  travelApi,
  vehicleApi,
  worldApi,
} from './endpoints';
import type { LaunderingTierKey, RankingType, TradeSide, TravelMode } from './types';

/** Zentrale Query-Keys – Invalidierungen laufen nur hierüber. */
export const qk = {
  me: ['me'] as const,
  transactions: ['me', 'transactions'] as const,
  online: ['online'] as const,
  cities: ['cities'] as const,
  city: (slug: string) => ['cities', slug] as const,
  facts: (slug: string) => ['facts', slug] as const,
  calendar: (days: number) => ['calendar-events', days] as const,
  market: (slug: string) => ['market', slug] as const,
  overview: ['market', 'overview'] as const,
  ticker: ['ticker'] as const,
  inventory: ['inventory'] as const,
  vehicleTypes: ['vehicle-types'] as const,
  vehicles: ['vehicles'] as const,
  equipmentTypes: ['equipment-types'] as const,
  equipment: ['equipment'] as const,
  travel: ['travel'] as const,
  clans: ['clans'] as const,
  clan: (id: string) => ['clans', id] as const,
  ballot: (id: string) => ['clans', id, 'ballot'] as const,
  invites: ['clan-invites'] as const,
  rankings: (t: RankingType) => ['rankings', t] as const,
  notifications: ['notifications'] as const,
  laundering: ['laundering'] as const,
  loanShark: ['loan-shark'] as const,
  clock: ['world-clock'] as const,
  checkpoint: ['checkpoint'] as const,
};

/**
 * Abfrage-Takt (T-807a, kein WebSocket im Backend, siehe API-CONTRACT.md → Echtzeit):
 * - Spielerdaten, die sich auch zwischen den Takten ändern (Spieler, Meldungen), alle ~60 s mit ±20 %;
 * - während einer Reise ~15 s, damit eine Polizeikontrolle rechtzeitig erscheint;
 * - alles, was sich nur an Taktgrenzen ändert, einmal pro Takt über `useTickSync`.
 * Die Abstände schwanken bewusst, damit ein offener Tab nicht wie ein Bot aussieht (ADR-026).
 */
export const POLL = { player: 60_000, travel: 15_000 };
/** Taktgebundene Daten gelten bis zum nächsten Takt als frisch; `useTickSync` invalidiert sie an der Grenze. */
const TICK_STALE = DEFAULT_TICK_MS;
/** Query-Keys, die `useTickSync` nach jeder Taktgrenze neu lädt (Präfixe). */
export const TICK_KEYS = [qk.clock, ['market'], qk.ticker, qk.online, qk.laundering] as const;

const useAuthed = () => useAuth((s) => !!s.refreshToken);

export function useMe() {
  const enabled = useAuthed();
  return useQuery({
    queryKey: qk.me,
    queryFn: playerApi.me,
    enabled,
    refetchInterval: () => jittered(POLL.player),
  });
}

export const useTransactions = () => useQuery({ queryKey: qk.transactions, queryFn: playerApi.transactions });
export const useOnline = () =>
  useQuery({ queryKey: qk.online, queryFn: playerApi.online, staleTime: TICK_STALE });

/** Weltuhr: nur als Grundlage für `useTickSync`, wird von dort an jeder Taktgrenze neu geladen. */
export const useWorldClock = (enabled = true) =>
  useQuery({
    queryKey: qk.clock,
    queryFn: worldApi.clock,
    enabled,
    staleTime: TICK_STALE,
    // Fällt die Uhr aus, nach einem Takt erneut versuchen (sonst bliebe das Nachladen stehen)
    refetchInterval: (q) => (q.state.status === 'error' ? jittered(DEFAULT_TICK_MS) : false),
  });

/**
 * Lädt taktgebundene Daten einmal pro Takt nach (T-807a): kurz nach der Taktgrenze der Serveruhr,
 * mit Zufallsversatz. In einem versteckten Tab werden sie nur als veraltet markiert und beim
 * Zurückkehren einmal geladen (refetchOnWindowFocus), nicht im Hintergrund.
 */
export function useTickSync() {
  const qc = useQueryClient();
  const enabled = useAuthed();
  const clock = useWorldClock(enabled);
  const { data, dataUpdatedAt } = clock;
  useEffect(() => {
    if (!enabled || !data) return;
    const delay = msUntilTickRefresh(data.nextTickAtMs, serverNow(), data.tickMs, tickJitterMs(data.tickMs));
    const id = window.setTimeout(() => {
      const refetchType = document.visibilityState === 'hidden' ? 'none' : 'active';
      for (const queryKey of TICK_KEYS) void qc.invalidateQueries({ queryKey, refetchType });
    }, delay);
    return () => window.clearTimeout(id);
  }, [qc, enabled, data, dataUpdatedAt]);
}

export const useCities = () =>
  useQuery({ queryKey: qk.cities, queryFn: worldApi.cities, staleTime: 10 * 60_000 });

export function useCity(slug: string | undefined) {
  return useQuery({ queryKey: qk.city(slug ?? ''), queryFn: () => worldApi.city(slug!), enabled: !!slug });
}

/** Reale Daten (T-128): ändern sich selten, Fehler bleiben still (reine Zusatzinfo). */
export function useCityFacts(slug: string | undefined) {
  return useQuery({
    queryKey: qk.facts(slug ?? ''),
    queryFn: () => worldApi.facts(slug!),
    enabled: !!slug,
    staleTime: 60 * 60_000,
  });
}

/** Großevents (T-132). Eine Liste für alle Städte, gefiltert wird im UI. Ändert sich höchstens einmal pro Spieltag. */
export const CALENDAR_DAYS = 30;
export const useCalendarEvents = () =>
  useQuery({
    queryKey: qk.calendar(CALENDAR_DAYS),
    queryFn: () => worldApi.calendarEvents(CALENDAR_DAYS),
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });

/** Anzeigenamen der Waren nach Slug (für `demandGoods`), aus den Stammdaten (`[goods.<slug>] name`). */
export const commodityName = (slug: string) => commodityNames[slug] ?? slug;
export const useCommodityNames = () => commodityName;

export function useMarket(slug: string | undefined) {
  return useQuery({
    queryKey: qk.market(slug ?? ''),
    queryFn: () => worldApi.market(slug!),
    enabled: !!slug,
    staleTime: TICK_STALE,
  });
}

export const useOverview = () =>
  useQuery({ queryKey: qk.overview, queryFn: worldApi.overview, staleTime: TICK_STALE });

export function useTicker() {
  const enabled = useAuthed();
  return useQuery({ queryKey: qk.ticker, queryFn: worldApi.ticker, enabled, staleTime: TICK_STALE });
}

export const useInventory = () => useQuery({ queryKey: qk.inventory, queryFn: tradeApi.inventory });
export const useVehicleTypes = () =>
  useQuery({ queryKey: qk.vehicleTypes, queryFn: vehicleApi.types, staleTime: 10 * 60_000 });
export const useVehicles = () => useQuery({ queryKey: qk.vehicles, queryFn: vehicleApi.mine });
export const useEquipmentTypes = () =>
  useQuery({ queryKey: qk.equipmentTypes, queryFn: equipmentApi.types, staleTime: 10 * 60_000 });
export const useEquipment = () => useQuery({ queryKey: qk.equipment, queryFn: equipmentApi.mine });

export function useTravel(enabled = true) {
  // Während der Reise häufiger, damit eine Polizeikontrolle rechtzeitig erscheint; die Ankunft lädt der Countdown
  return useQuery({
    queryKey: qk.travel,
    queryFn: travelApi.current,
    enabled,
    refetchInterval: () => jittered(POLL.travel),
  });
}

export const useClans = () => useQuery({ queryKey: qk.clans, queryFn: clanApi.list });
export const useClan = (id: string | null | undefined) =>
  useQuery({ queryKey: qk.clan(id ?? ''), queryFn: () => clanApi.get(id!), enabled: !!id });
export const useInvites = () => useQuery({ queryKey: qk.invites, queryFn: clanApi.invites });
export function useRanking(t: RankingType, offset = 0) {
  const me = useMe().data;
  return useQuery({
    queryKey: [...qk.rankings(t), me?.id, me?.clanId, offset],
    queryFn: () => rankingApi.get(t, { playerId: me?.id, clanId: me?.clanId }, offset),
    enabled: !!me,
    placeholderData: keepPreviousData,
  });
}

export function useNotifications() {
  const enabled = useAuthed();
  return useQuery({
    queryKey: qk.notifications,
    queryFn: notificationApi.list,
    enabled,
    refetchInterval: () => jittered(POLL.player),
  });
}

/* ---------------------------------------------------------------- Mutationen */

export function useTrade() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: {
      cityId: string;
      commodityId: string;
      side: TradeSide;
      quantity: number;
      expectedTotal?: string;
    }) => tradeApi.trade(b),
    onSuccess: (r) => {
      qc.setQueryData(qk.me, r.player);
      qc.setQueryData(qk.inventory, r.inventory);
      void qc.invalidateQueries({ queryKey: ['market'] });
      void qc.invalidateQueries({ queryKey: ['rankings'] });
      void qc.invalidateQueries({ queryKey: qk.transactions });
      // F-ML-11: Tilgung und Vermögen ändern die Schuldenfalle-Bedingung
      void qc.invalidateQueries({ queryKey: qk.loanShark });
    },
  });
}

export function useStartTravel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toCitySlug, mode }: { toCitySlug: string; mode: TravelMode }) =>
      travelApi.start(toCitySlug, mode),
    onSuccess: (t) => {
      qc.setQueryData(qk.travel, t);
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}

export function useSetStartCity() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: playerApi.setStartCity, onSuccess: (p) => qc.setQueryData(qk.me, p) });
}

export function useBuyVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: vehicleApi.buy,
    onSuccess: (player) => {
      qc.setQueryData(qk.me, player);
      void qc.invalidateQueries({ queryKey: qk.vehicles });
      void qc.invalidateQueries({ queryKey: qk.inventory });
    },
  });
}

export function useActivateVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: vehicleApi.activate,
    onSuccess: (v) => {
      qc.setQueryData(qk.vehicles, v);
      void qc.invalidateQueries({ queryKey: qk.inventory });
      void qc.invalidateQueries({ queryKey: ['cities'] });
    },
  });
}

export function useSellVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: vehicleApi.sell,
    onSuccess: (player) => {
      qc.setQueryData(qk.me, player);
      void qc.invalidateQueries({ queryKey: qk.vehicles });
      void qc.invalidateQueries({ queryKey: qk.inventory });
    },
  });
}

export function useBuyEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: equipmentApi.buy,
    onSuccess: (player) => {
      qc.setQueryData(qk.me, player);
      void qc.invalidateQueries({ queryKey: qk.equipment });
      void qc.invalidateQueries({ queryKey: qk.inventory });
    },
  });
}

function useClanInvalidation() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: qk.clans });
    void qc.invalidateQueries({ queryKey: qk.invites });
    void qc.invalidateQueries({ queryKey: qk.me });
    void qc.invalidateQueries({ queryKey: ['rankings'] });
  };
}

export function useCreateClan() {
  const inv = useClanInvalidation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: clanApi.create,
    onSuccess: (c) => {
      qc.setQueryData(qk.clan(c.id), c);
      inv();
    },
  });
}

export function useInviteToClan(clanId: string) {
  const inv = useClanInvalidation();
  return useMutation({ mutationFn: (name: string) => clanApi.invite(clanId, name), onSuccess: inv });
}

export function useAnswerInvite() {
  const inv = useClanInvalidation();
  return useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      if (accept) return clanApi.accept(id);
      await clanApi.decline(id);
      return null;
    },
    onSuccess: inv,
  });
}

export function useLeaveClan() {
  const inv = useClanInvalidation();
  return useMutation({ mutationFn: clanApi.leave, onSuccess: inv });
}

export function useReadNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => (id === 'all' ? notificationApi.readAll() : notificationApi.read(id)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.notifications }),
  });
}

/* ------------------------------------------------- Geldwäsche & Kredithai */

export const useLaundering = () =>
  useQuery({ queryKey: qk.laundering, queryFn: launderingApi.get, staleTime: TICK_STALE });

export function useLaunder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tier, amount }: { tier: LaunderingTierKey; amount: string }) =>
      launderingApi.launder(tier, amount),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.laundering });
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: qk.transactions });
      void qc.invalidateQueries({ queryKey: qk.loanShark });
    },
  });
}

export const useLoanShark = () => useQuery({ queryKey: qk.loanShark, queryFn: loanSharkApi.get });

export function useTakeLoan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: loanSharkApi.take,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.loanShark });
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: qk.transactions });
      void qc.invalidateQueries({ queryKey: qk.laundering });
      void qc.invalidateQueries({ queryKey: qk.inventory });
    },
  });
}

/* ------------------------------------------------------------ Handel (T-106) */

/** Exakte Handelsvorschau; quantity 0 → nur Maximum. Bleibt beim Tippen auf dem letzten Ergebnis stehen. */
export function useQuote(p: { slug?: string; commodityId?: string; side: TradeSide; quantity: number }) {
  return useQuery({
    queryKey: ['quote', p.slug, p.commodityId, p.side, p.quantity],
    queryFn: () => tradeApi.quote(p.slug!, p.commodityId!, p.side, p.quantity),
    enabled: !!p.slug && !!p.commodityId,
    placeholderData: keepPreviousData,
    staleTime: 2_000,
    retry: false,
  });
}

/* ------------------------------------------------------------- Reisen (T-202) */

export const useTravelQuote = (toSlug: string | undefined) =>
  useQuery({
    queryKey: ['travel-quote', toSlug],
    queryFn: () => travelApi.quote(toSlug!),
    enabled: !!toSlug,
    staleTime: 5_000,
    retry: false,
  });

export function useTravelControl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: travelApi.control,
    onSuccess: (r) => {
      qc.setQueryData(qk.travel, r.travel);
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: qk.inventory });
      void qc.invalidateQueries({ queryKey: qk.transactions });
      void qc.invalidateQueries({ queryKey: qk.notifications });
      void qc.invalidateQueries({ queryKey: qk.loanShark });
    },
  });
}

/* ------------------------------------------------- Türsteher (T-806, geplant) */

export const useCheckpoint = (enabled: boolean) =>
  useQuery({
    queryKey: qk.checkpoint,
    queryFn: checkpointApi.get,
    enabled,
    staleTime: Infinity,
    retry: false,
  });

export function useAnswerCheckpoint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; answer: { cardIds: string[] } | { optionIds: string[] } }) =>
      checkpointApi.answer(v.id, v.answer),
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.me }),
  });
}

/* --------------------------------------------- Clan-Wahl (T-309, F-CLN-08/09) */

export const useClanBallot = (id: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: qk.ballot(id ?? ''), queryFn: () => clanApi.ballot(id!), enabled: !!id && enabled });

/** Abstimmen, Misstrauensvotum beantragen, zurücktreten: danach Clan, Abstimmung, Meldungen und Spieler neu laden. */
export function useBallotAction<V>(id: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.clan(id) });
      void qc.invalidateQueries({ queryKey: qk.notifications });
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}
