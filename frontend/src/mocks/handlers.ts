import { delay, http, HttpResponse, type HttpHandler } from 'msw';
import type { RankingTypeDto } from '@/api/contract';
import * as E from './engine';
import { calendarEvents, mockToday } from './calendar';
import { getState, saveState } from './store';
import { imageFallbacks } from 'virtual:game-images';

/** Passt auf relative (/api/v1) und absolute Basis-URLs. */
const P = (path: string) => `*/api/v1${path}`;

type Ctx = {
  s: E.MockState;
  request: Request;
  url: URL;
  params: Record<string, string>;
  token: string | null;
};
type Fn = (ctx: Ctx) => unknown | Promise<unknown>;

let hybridMode = false;

/** Schreibende Spielzüge (T-806); Konto, Abmelden, Export/Löschung und Meldungen sind nie blockiert. */
const SPIELZUG =
  /\/api\/v1\/(trade|travel|laundering|loan-shark|vehicles|equipment|clans|clan-invites)(\/|$)/;

const run =
  (fn: Fn, status = 200) =>
  async ({
    request,
    params,
  }: {
    request: Request;
    params: Record<string, string | readonly string[] | undefined>;
  }) => {
    await delay(80 + Math.random() * 160);
    const s = getState();
    E.advance(s);
    const auth = request.headers.get('authorization');
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    try {
      // T-806: schreibende Spielzüge warten bei offener Türsteher-Kontrolle (428)
      if (request.method !== 'GET' && SPIELZUG.test(new URL(request.url).pathname)) {
        E.checkpointGate(s, E.playerForToken(s, token, hybridMode), imageFallbacks);
      }
      const body = await fn({
        s,
        request,
        url: new URL(request.url),
        params: params as Record<string, string>,
        token,
      });
      saveState();
      if (body === undefined) return new HttpResponse(null, { status: 204 });
      return HttpResponse.json(body as object, { status });
    } catch (e) {
      saveState();
      if (e instanceof E.MockApiError) {
        return HttpResponse.json(
          { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } },
          { status: e.status },
        );
      }
      console.error('[mock]', e);
      return HttpResponse.json(
        { error: { code: 'INTERNAL_ERROR', message: 'Mock-Fehler' } },
        { status: 500 },
      );
    }
  };

const me = (c: Ctx) => E.playerForToken(c.s, c.token, hybridMode);
const json = async <T>(r: Request) => ((await r.json().catch(() => ({}))) ?? {}) as T;
const num = (c: Ctx, k: string, d: number) => Number(c.url.searchParams.get(k) ?? d) || d;

const authHandlers: HttpHandler[] = [
  http.post(
    P('/auth/register'),
    run(async (c) => E.register(c.s, await json(c.request)), 201),
  ),
  http.post(
    P('/auth/login'),
    run(async (c) => E.login(c.s, await json(c.request))),
  ),
  http.post(
    P('/auth/refresh'),
    run(async (c) => E.refresh(c.s, (await json<{ refreshToken?: string }>(c.request)).refreshToken)),
  ),
  http.post(
    P('/auth/logout'),
    run(async (c) => {
      E.logout(c.s, (await json<{ refreshToken?: string }>(c.request)).refreshToken);
    }),
  ),
];

const gameHandlers: HttpHandler[] = [
  /* System (öffentlich) */
  http.get(
    P('/images'),
    run(() => ({ fallback: imageFallbacks, allowedExtensions: ['.webp', '.png', '.svg'] })),
  ),
  /* Spieler & Konto */
  http.get(
    P('/players/me'),
    run((c) => ({ player: E.playerDto(c.s, me(c)) })),
  ),
  http.get(
    P('/players/me/transactions'),
    run((c) => E.transactions(me(c), num(c, 'limit', 20), num(c, 'offset', 0))),
  ),
  http.get(
    P('/players/online'),
    run((c) => E.online(c.s)),
  ),
  /* (geplant) T-806 Türsteher-Kontrolle */
  http.get(
    P('/checkpoint'),
    run((c) => E.checkpointDto(me(c))),
  ),
  http.post(
    P('/checkpoint/:id'),
    run(async (c) => E.answerCheckpoint(me(c), c.params.id!, await json(c.request), imageFallbacks)),
  ),
  /* T-104, genutzt ab T-807a */
  http.get(
    P('/world/clock'),
    run((c) => E.worldClock(c.s)),
  ),
  http.get(P('/players/me/export'), async ({ request }) => {
    const s = getState();
    const auth = request.headers.get('authorization');
    try {
      const data = E.exportData(s, E.playerForToken(s, auth?.slice(7) ?? null, hybridMode));
      return new HttpResponse(JSON.stringify(data, null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="drogendealer-export.json"',
          'Cache-Control': 'no-store',
        },
      });
    } catch (e) {
      const err = e as E.MockApiError;
      return HttpResponse.json(
        { error: { code: err.code, message: err.message } },
        { status: err.status ?? 500 },
      );
    }
  }),
  http.delete(
    P('/players/me'),
    run(async (c) => {
      E.deleteAccount(c.s, me(c), (await json<{ password?: string }>(c.request)).password);
    }),
  ),
  /* (draft) */
  http.post(
    P('/players/me/start-city'),
    run(async (c) => E.setStartCity(c.s, me(c), (await json<{ citySlug?: string }>(c.request)).citySlug)),
  ),

  /* Welt & Markt */
  http.get(
    P('/cities'),
    run(() => ({ cities: E.cities })),
  ),
  http.get(
    P('/cities/:slug/market/quote'),
    run((c) =>
      E.quote(c.s, me(c), c.params.slug!, {
        commodityId: c.url.searchParams.get('commodityId') ?? undefined,
        side: c.url.searchParams.get('side') ?? undefined,
        quantity: Number(c.url.searchParams.get('quantity') ?? 0) || undefined,
      }),
    ),
  ),
  http.get(
    P('/cities/:slug'),
    run((c) => E.cityDetail(c.s, me(c), c.params.slug!)),
  ),
  http.get(
    P('/cities/:slug/market'),
    run((c) => E.market(c.s, c.params.slug!)),
  ),
  /* T-132 */
  http.get(
    P('/calendar-events'),
    run((c) => {
      const days = Math.min(366, Math.max(1, Number(c.url.searchParams.get('days') ?? 30) || 30));
      const city = c.url.searchParams.get('city') ?? undefined;
      if (city) E.findCityPublic(city);
      return calendarEvents(mockToday(), days, city);
    }),
  ),
  /* (draft) T-128 */
  http.get(
    P('/cities/:slug/facts'),
    run((c) => E.cityFacts(c.params.slug!)),
  ),
  http.get(
    P('/market/overview'),
    run((c) => E.overview(c.s)),
  ),

  /* Besitz */
  http.get(
    P('/inventory'),
    run((c) => E.inventoryDto(me(c))),
  ),
  http.get(
    P('/vehicle-types'),
    run(() => ({ vehicleTypes: E.vehicleTypes })),
  ),
  http.get(
    P('/vehicles'),
    run((c) => ({ vehicles: E.vehiclesOf(me(c)) })),
  ),
  http.get(
    P('/equipment-types'),
    run(() => ({ equipmentTypes: E.equipmentTypes })),
  ),
  http.get(
    P('/equipment'),
    run((c) => ({ equipment: E.equipmentOf(me(c)) })),
  ),
  http.get(
    P('/travel/current'),
    run((c) => E.currentTravel(c.s, me(c))),
  ),
  http.get(
    P('/travel/quote'),
    run((c) => E.travelQuote(c.s, me(c), c.url.searchParams.get('to') ?? '')),
  ),
  http.post(
    P('/travel/control'),
    run(async (c) => E.travelControl(c.s, me(c), await json(c.request))),
  ),
  /* (draft) */
  http.post(
    P('/trade'),
    run(async (c) => E.trade(c.s, me(c), await json(c.request))),
  ),
  http.post(
    P('/vehicles'),
    run(
      async (c) => E.buyVehicle(c.s, me(c), (await json<{ vehicleTypeId: string }>(c.request)).vehicleTypeId),
      201,
    ),
  ),
  http.post(
    P('/vehicles/:id/activate'),
    run((c) => E.activateVehicle(c.s, me(c), c.params.id!)),
  ),
  http.post(
    P('/vehicles/:id/sell'),
    run((c) => E.sellVehicle(c.s, me(c), c.params.id!)),
  ),
  http.post(
    P('/equipment'),
    run(
      async (c) =>
        E.buyEquipment(c.s, me(c), (await json<{ equipmentTypeId: string }>(c.request)).equipmentTypeId),
      201,
    ),
  ),
  http.post(
    P('/travel'),
    run(async (c) => E.startTravel(c.s, me(c), await json(c.request)), 201),
  ),

  /* Geldwäsche & Kredithai (T-121) */
  http.get(
    P('/laundering'),
    run((c) => E.launderingDto(me(c), Date.now(), c.s)),
  ),
  http.post(
    P('/laundering'),
    run(async (c) => E.launder(c.s, me(c), await json(c.request))),
  ),
  http.get(
    P('/loan-shark'),
    run((c) => E.loanSharkDto(me(c))),
  ),
  http.post(
    P('/loan-shark'),
    run((c) => E.takeLoan(c.s, me(c)), 201),
  ),

  /* Clans */
  http.get(
    P('/clans'),
    run((c) => E.clanList(c.s)),
  ),
  http.get(
    P('/clans/:id'),
    run((c) => E.clanGet(c.s, me(c), c.params.id!)),
  ),
  /* T-309 Wahl des Paten und Misstrauensvotum */
  http.get(
    P('/clans/:id/ballot'),
    run((c) => E.ballotGet(c.s, me(c), c.params.id!)),
  ),
  http.post(
    P('/clans/:id/ballot/vote'),
    run(async (c) => E.ballotVote(c.s, me(c), c.params.id!, await json(c.request))),
  ),
  http.post(
    P('/clans/:id/no-confidence'),
    run((c) => E.noConfidence(c.s, me(c), c.params.id!)),
  ),
  http.post(
    P('/clans/:id/resign'),
    run((c) => E.resignGodfather(c.s, me(c), c.params.id!)),
  ),
  http.get(
    P('/clan-invites'),
    run((c) => E.myInvites(c.s, me(c))),
  ),
  /* (draft) */
  http.post(
    P('/clans'),
    run(async (c) => E.clanCreate(c.s, me(c), await json(c.request)), 201),
  ),
  http.post(
    P('/clans/:id/invites'),
    run(
      async (c) =>
        E.clanInvite(c.s, me(c), c.params.id!, (await json<{ playerName: string }>(c.request)).playerName),
      201,
    ),
  ),
  http.post(
    P('/clans/:id/leave'),
    run((c) => {
      E.leaveClan(c.s, me(c), c.params.id!);
    }),
  ),
  http.post(
    P('/clan-invites/:id/accept'),
    run((c) => E.answerInvite(c.s, me(c), c.params.id!, true)),
  ),
  http.post(
    P('/clan-invites/:id/decline'),
    run((c) => {
      E.answerInvite(c.s, me(c), c.params.id!, false);
    }),
  ),

  /* Ranglisten, Meldungen, Ticker */
  http.get(
    P('/rankings'),
    run((c) => {
      const viewer = me(c);
      const type = (c.url.searchParams.get('type') ?? 'wealth') as RankingTypeDto;
      return E.rankings(c.s, type, num(c, 'limit', 20), num(c, 'offset', 0), viewer);
    }),
  ),
  http.get(
    P('/notifications'),
    run((c) =>
      E.notifications(
        me(c),
        c.url.searchParams.get('unreadOnly') === 'true',
        num(c, 'limit', 20),
        num(c, 'offset', 0),
      ),
    ),
  ),
  http.post(
    P('/notifications/read-all'),
    run((c) => E.readAll(me(c))),
  ),
  http.post(
    P('/notifications/:id/read'),
    run((c) => E.readNotification(me(c), c.params.id!)),
  ),
  http.get(
    P('/ticker'),
    run((c) => E.ticker(c.s, num(c, 'limit', 50))),
  ),
];

export function getHandlers(mode: 'all' | 'hybrid'): HttpHandler[] {
  hybridMode = mode === 'hybrid';
  return mode === 'all' ? [...authHandlers, ...gameHandlers] : gameHandlers;
}
