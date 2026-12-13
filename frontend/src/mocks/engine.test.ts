import * as E from './engine';
import { CITIES, COMMODITIES } from './data';

const NOW = Date.parse('2026-11-08T12:00:00Z');

function setup() {
  const s = E.createState(NOW, 42);
  const auth = E.register(
    s,
    { email: 'a@b.de', username: 'Tester', password: 'geheim123', ageConfirmed: true },
    NOW,
  );
  const p = E.playerForToken(s, auth.accessToken);
  return { s, p, auth };
}

const city = (slug: string) => E.cities.find((c) => c.slug === slug)!;
const com = (slug: string) => E.commodities.find((c) => c.slug === slug)!;

describe('Mock-Engine (Vertragsformat)', () => {
  it('verlangt die Altersbestätigung (ADR-013)', () => {
    const s = E.createState(NOW, 1);
    expect(() => E.register(s, { email: 'x@y.de', username: 'Jung', password: 'geheim123' })).toThrow(
      /Alters/,
    );
    expect(() =>
      E.register(s, { email: 'x@y.de', username: 'Jung', password: 'geheim123', ageConfirmed: 'yes' }),
    ).toThrow(E.MockApiError);
  });

  it('registriert mit Startgeld in Cent, Spieler-ID und Clan-Einladung', () => {
    const { s, p, auth } = setup();
    expect(auth.user.playerId).toBe(p.id);
    expect(E.playerDto(s, p).cash).toBe('200000');
    expect(E.myInvites(s, p).invites).toHaveLength(1);
    expect(() =>
      E.register(s, { email: 'a@b.de', username: 'Other', password: 'geheim123', ageConfirmed: true }),
    ).toThrow(E.MockApiError);
  });

  it('rotiert Refresh-Tokens und liefert dabei den Nutzer', () => {
    const { s, auth } = setup();
    const next = E.refresh(s, auth.refreshToken);
    expect(next.refreshToken).not.toBe(auth.refreshToken);
    expect(next.user.username).toBe('Tester');
    expect(() => E.refresh(s, auth.refreshToken)).toThrow(/abgelaufen/);
  });

  it('nimmt die Anzeigenamen aus parameters.toml und nutzt echte Distanzen', () => {
    expect(city('berlin').name).toBe(CITIES.find((c) => c.slug === 'berlin')!.name);
    expect(com('kokain').name).toBe(COMMODITIES.find((c) => c.slug === 'kokain')!.name);
    expect(E.distanceKm(city('berlin').id, city('hamburg').id)).toBe(289);
  });

  it('kauft und verkauft mit Geld-, Lager- und Laderaumprüfung', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    const gras = com('gras');
    const r = E.trade(
      s,
      p,
      { cityId: city('berlin').id, commodityId: gras.id, side: 'BUY', quantity: 10 },
      NOW,
    );
    expect(r.inventory.items[0]!.quantity).toBe(10);
    expect(r.inventory.capacity).toBe(60); // kein Fahrzeug → nur Rucksack (VE)
    expect(r.inventory.used).toBe(20); // 10 × Volumen 2
    expect(r.player.heat).toBeGreaterThan(0); // Heat in der aktuellen Stadt
    expect(BigInt(r.player.cash)).toBe(200_000n - BigInt(r.transaction.total));
    expect(() =>
      E.trade(s, p, { cityId: city('berlin').id, commodityId: gras.id, side: 'SELL', quantity: 11 }),
    ).toThrow(/nicht dabei/);
    // Rucksack: 60 Volumeneinheiten, Grünzeug hat Volumen 2 → max. 30
    expect(() =>
      E.trade(s, p, { cityId: city('berlin').id, commodityId: gras.id, side: 'BUY', quantity: 25 }),
    ).toThrow(/Laderaum/);
  });

  it('reist mit Vorschau, Countdown und kommt an (F-TRV-01..03)', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    const q = E.travelQuote(s, p, 'leipzig');
    expect(q.options.map((o) => o.mode)).toEqual(['TRAIN']); // ohne Fahrzeug nur Bahn
    expect(q.options[0]!.cost).toBe(String(Math.ceil(q.distanceKm * 15))); // F-TRV-03
    expect(q.options[0]).toMatchObject({ capacity: 60, used: 0, fits: true, affordable: true });
    expect(() => E.travelQuote(s, p, 'berlin')).toThrow(/Verbindung/); // dieselbe Stadt
    const { travel } = E.startTravel(s, p, { toCitySlug: 'leipzig', mode: 'TRAIN' }, NOW);
    expect(travel).toMatchObject({ mode: 'TRAIN', waitingForControl: false, control: null });
    expect(travel.toCity.name).toBe(CITIES.find((c) => c.slug === 'leipzig')!.name);
    expect(p.status).toBe('TRAVELING');
    expect(() => E.startTravel(s, p, { toCitySlug: 'berlin', mode: 'TRAIN' }, NOW)).toThrow(/unterwegs/);
    E.advance(s, Date.parse(travel.arrivesAt) + 1);
    expect(p.status).toBe('IDLE');
    expect(E.playerDto(s, p).currentCity?.slug).toBe('leipzig');
    expect(p.notifications[0]!.type).toBe('TRAVEL_ARRIVED');
    expect(p.transactions[0]!.reason).toBe('TRAVEL_TICKET');
  });

  it('verlangt für die Fahrzeugoption ein aktives Fahrzeug und Platz im Rucksack', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    expect(() => E.startTravel(s, p, { toCitySlug: 'leipzig', mode: 'VEHICLE' }, NOW)).toThrow(/Fahrzeug/);
  });

  it('Polizeikontrolle: Ankunft wartet, Bestechen oder Beschlagnahme (F-TRV-04..06)', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    E.trade(
      s,
      p,
      { cityId: city('berlin').id, commodityId: com('kokain').id, side: 'BUY', quantity: 10 },
      NOW,
    );
    p.cash = 5_000_000; // genug für die Bestechung
    const { travel } = E.startTravel(s, p, { toCitySlug: 'hamburg', mode: 'TRAIN' }, NOW);
    // Kontrolle erzwingen: mitten in der Reise
    const tr = (
      s.players[p.id] as unknown as { travel: { controlAt: number | null; dep: number; arr: number } }
    ).travel;
    tr.controlAt = tr.dep + Math.floor((tr.arr - tr.dep) / 2);
    expect(() => E.travelControl(s, p, { decision: 'COOPERATE' }, NOW)).toThrow(/Keine offene Kontrolle/);
    E.advance(s, tr.controlAt + 1);
    const open = E.currentTravel(s, p).travel!;
    expect(open.waitingForControl).toBe(true);
    expect(open.control).toMatchObject({ outcome: null, bribePossible: true });
    expect(Number(open.control!.cargoBaseValue)).toBe(10 * 8000);
    expect(p.notifications[0]).toMatchObject({
      id: `travel-control-${travel.id}`,
      type: 'TRAVEL_CONTROL',
      data: { link: '/reisen', travelId: travel.id, toCitySlug: 'hamburg' },
    });
    // Ankunft wartet auf die Entscheidung
    E.advance(s, Date.parse(travel.arrivesAt) + 1_000);
    expect(p.status).toBe('TRAVELING');
    const r = E.travelControl(s, p, { decision: 'COOPERATE' }, Date.parse(travel.arrivesAt) + 2_000);
    expect(r.control.outcome).toBe('COOPERATED');
    expect(r.control.confiscated?.cash).toBe(open.control!.carriedCash);
    expect(p.cash).toBe(0);
    expect(Object.values(p.inventory).every((x) => x.q === 0)).toBe(true);
    expect(r.travel).toBeNull(); // Ankunft war fällig → angekommen
    expect(E.playerDto(s, p).currentCity?.slug).toBe('hamburg');
    expect(p.heat[city('hamburg').id]).toBeGreaterThanOrEqual(30);
    // TD-027: Ergebnis kommt mit der Ankunfts-Meldung, genau eine je Reise
    expect(p.notifications.filter((n) => n.id === `travel-arrival-${travel.id}`)).toHaveLength(1);
    expect(p.notifications[0]).toMatchObject({
      type: 'TRAVEL_ARRIVED',
      data: {
        link: '/reisen',
        outcome: 'COOPERATED',
        bribePaid: '0',
        confiscated: { cash: r.control.confiscated!.cash },
      },
    });
  });

  it('Startstadt: einmalig per citySlug, nur Erdstädte (T-125)', () => {
    const { s, p } = setup();
    expect(() => E.setStartCity(s, p, undefined)).toThrow(/citySlug/);
    expect(() => E.setStartCity(s, p, 'atlantis')).toThrow(/nicht gefunden/);
    expect(E.setStartCity(s, p, 'hamburg').player.currentCity?.slug).toBe('hamburg');
    expect(() => E.setStartCity(s, p, 'berlin')).toThrow(/bereits/);
  });

  it('Kontrolle ohne Entscheidung endet als TIMED_OUT', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    E.trade(s, p, { cityId: city('berlin').id, commodityId: com('gras').id, side: 'BUY', quantity: 5 }, NOW);
    E.startTravel(s, p, { toCitySlug: 'hamburg', mode: 'TRAIN' }, NOW);
    const tr = (s.players[p.id] as unknown as { travel: { controlAt: number | null; dep: number } }).travel;
    tr.controlAt = tr.dep + 1_000;
    E.advance(s, tr.controlAt + 1);
    expect(p.cash).toBeGreaterThan(0);
    E.advance(s, tr.controlAt + 10 * 60_000);
    expect(p.notifications.find((n) => n.type === 'TRAVEL_ARRIVED')?.data).toMatchObject({
      outcome: 'TIMED_OUT',
    });
    expect(p.cash).toBe(0);
  });

  it('bucht Bargeld und Bankkonto getrennt (ADR-023)', () => {
    const { s, p } = setup();
    expect(p.transactions[0]).toMatchObject({ account: 'CASH', reason: 'START_CAPITAL', amount: '200000' });
    E.setStartCity(s, p, 'berlin');
    E.trade(s, p, { cityId: city('berlin').id, commodityId: com('gras').id, side: 'BUY', quantity: 1 }, NOW);
    expect(p.transactions[0]).toMatchObject({ account: 'CASH', reason: 'TRADE_BUY' });
    // Clan-Gründung kostet Weißgeld (Bankkonto), Bargeld reicht nicht
    p.cash = 99_000_000;
    expect(() => E.clanCreate(s, p, { name: 'Nur Bargeld', tag: 'NBG' })).toThrow(/Bankkonto/);
  });

  it('liefert Märkte mit Richtpreis, Bestand und Ereignissen', () => {
    const { s } = setup();
    const m = E.market(s, 'berlin');
    expect(m.markets[0]).toMatchObject({ activeEvent: null, eventTicksLeft: null });
    expect(m.markets[0]!.referencePrice).toMatch(/^\d+$/);
    E.advance(s, NOW + 60 * 30_000);
    const events = Object.values(s.markets)
      .flatMap((c) => Object.values(c))
      .filter((r) => r.event);
    expect(events.length).toBeGreaterThan(0);
  });

  it('gründet Clans mit Pate und liefert Ranglisten im Vertragsformat', () => {
    const { s, p } = setup();
    p.bank = 10_000_000;
    const { clan } = E.clanCreate(s, p, { name: 'Testfamilie', tag: 'TST' }, NOW);
    expect(clan.members[0]!.role).toBe('GODFATHER');
    expect(clan.treasury).toEqual({ cash: '0', bank: '0' });
    expect(E.clanGet(s, s.players[Object.keys(s.players)[0]!]!, clan.id).clan.treasury).toBeNull();
    const r = E.rankings(s, 'wealth', 5);
    expect(r.entries).toHaveLength(5);
    expect(r.total).toBeGreaterThan(5);
    expect('player' in r.entries[0]! && r.entries[0].rank).toBe(1);
  });

  it('exportiert und löscht das Konto (ADR-015)', () => {
    const { s, p, auth } = setup();
    expect(E.exportData(s, p).account?.email).toBe('a@b.de');
    expect(E.exportData(s, p).formatVersion).toBe(2);
    expect(() => E.deleteAccount(s, p, 'falsch')).toThrow(/Passwort/);
    E.deleteAccount(s, p, 'geheim123');
    expect(s.players[p.id]).toBeUndefined();
    expect(() => E.playerForToken(s, auth.accessToken)).toThrow(E.MockApiError);
  });

  it('wäscht Bargeld zu Bankgeld mit Tageslimit, Stufen-Sperre und Finanzen-XP (F-ML-07/08)', () => {
    const { s, p } = setup();
    p.cash = 1_000_000;
    const info = E.launderingDto(p, NOW, s);
    expect(info.day).toBeLessThan(2); // Spieltag zählt ab Start der Demo-Welt
    expect(info.tiers.map((t) => t.key)).toEqual(['gambling', 'strawman', 'shell', 'foundation']);
    const gamble = info.tiers[0]!;
    expect(gamble).toMatchObject({ unlocked: true, rate: null });
    expect(info.tiers[1]!.unlocked).toBe(false);
    expect(() => E.launder(s, p, { tier: 'strawman', amount: '1000' }, NOW)).toThrow(/Level/);
    const cap = Number(gamble.dailyCap);
    const r = E.launder(s, p, { tier: 'gambling', amount: String(cap + 50_000) }, NOW);
    expect(r.accepted).toBe(String(cap)); // auf das Tageslimit gekürzt
    expect(Number(r.credit)).toBe(Math.floor(cap * r.rate));
    expect(r.rate).toBeGreaterThanOrEqual(gamble.rateMin!);
    expect(r.rate).toBeLessThanOrEqual(gamble.rateMax!);
    expect(
      p.transactions
        .slice(0, 2)
        .map((t) => t.account)
        .sort(),
    ).toEqual(['BANK', 'CASH']);
    expect(() => E.launder(s, p, { tier: 'gambling', amount: '100' }, NOW)).toThrow(/Tageslimit/);
    // neuer Spieltag → Limit frei
    const next = Date.parse(E.launderingDto(p, NOW, s).nextDayAt) + 1;
    expect(E.launderingDto(p, next, s).tiers[0]!.usedToday).toBe('0');
    expect(() => E.launder(s, p, { tier: 'gambling', amount: '-5' }, NOW)).toThrow(E.MockApiError);
  });

  it('vergibt den Notkredit nur gestrandeten Spielern und tilgt aus Verkaufserlösen (F-ML-10)', () => {
    const { s, p } = setup();
    expect(E.loanSharkDto(p).eligible).toBe(false); // 2.000 € Startkapital > Grenze
    p.cash = 0;
    const offer = E.loanSharkDto(p);
    expect(offer.eligible).toBe(true);
    const { loan } = E.takeLoan(s, p, NOW);
    expect(p.cash).toBe(Number(offer.amount));
    expect(p.transactions[0]!.reason).toBe('EMERGENCY_LOAN');
    expect(() => E.takeLoan(s, p, NOW)).toThrow(/offenen Kredit/);
    E.setStartCity(s, p, 'berlin');
    const gras = com('gras');
    E.trade(s, p, { cityId: city('berlin').id, commodityId: gras.id, side: 'BUY', quantity: 10 }, NOW);
    E.trade(s, p, { cityId: city('berlin').id, commodityId: gras.id, side: 'SELL', quantity: 10 }, NOW);
    expect(p.transactions[0]!.reason).toBe('LOAN_REPAYMENT');
    expect(Number(E.loanSharkDto(p).openLoan!.outstanding)).toBeLessThan(Number(loan.outstanding));
  });

  it('Vorschau = Order: Kosten, Aufteilung Bargeld/Bank, Grenzen und Preisabweichung (F-TRD-01..03)', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    const k = com('kokain');
    const max = E.quote(s, p, 'berlin', { commodityId: k.id, side: 'BUY' });
    expect(max.total).toBeNull();
    expect(['CASH', 'CAPACITY', 'STOCK']).toContain(max.limitedBy);
    expect(max.spread).toBeCloseTo(0.1);
    // Bargeld knapp, Rest vom Bankkonto
    p.cash = 1_000;
    p.bank = 10_000_000;
    const q = E.quote(s, p, 'berlin', { commodityId: k.id, side: 'BUY', quantity: 5 });
    expect(q.payment).toEqual({ cash: '1000', bank: String(Number(q.total) - 1000) });
    const r = E.trade(
      s,
      p,
      { cityId: city('berlin').id, commodityId: k.id, side: 'BUY', quantity: 5, expectedTotal: q.total! },
      NOW,
    );
    expect(r.transaction.total).toBe(q.total);
    expect(p.cash).toBe(0);
    expect(
      p.transactions
        .slice(0, 2)
        .map((t) => t.account)
        .sort(),
    ).toEqual(['BANK', 'CASH']);
    // Preis ist durch den Kauf gestiegen → alte Vorschau ist zu billig
    let err: E.MockApiError | undefined;
    try {
      E.trade(
        s,
        p,
        {
          cityId: city('berlin').id,
          commodityId: k.id,
          side: 'BUY',
          quantity: 5,
          expectedTotal: String(Math.floor(Number(q.total) * 0.9)),
        },
        NOW,
      );
    } catch (e) {
      err = e as E.MockApiError;
    }
    expect(err?.code).toBe('PRICE_CHANGED');
    expect(Number(err?.details?.total)).toBeGreaterThan(0);
    // 90 %-Grenze
    try {
      E.trade(s, p, { cityId: city('berlin').id, commodityId: k.id, side: 'BUY', quantity: 10_000_000 }, NOW);
    } catch (e) {
      err = e as E.MockApiError;
    }
    expect(err?.code).toBe('ORDER_TOO_LARGE');
    expect(err?.details?.maxOrder).toBeGreaterThan(0);
  });

  it('zeigt die Kredithai-Tilgung schon in der Verkaufsvorschau (F-ML-10)', () => {
    const { s, p } = setup();
    E.setStartCity(s, p, 'berlin');
    const gras = com('gras');
    E.trade(s, p, { cityId: city('berlin').id, commodityId: gras.id, side: 'BUY', quantity: 20 }, NOW);
    p.cash = 0;
    p.bank = 0;
    E.takeLoan(s, p, NOW);
    const q = E.quote(s, p, 'berlin', { commodityId: gras.id, side: 'SELL', quantity: 20 });
    expect(q.limitedBy).toBe('OWNED');
    expect(q.maxQuantity).toBe(20);
    expect(Number(q.loanRepayment)).toBe(Math.ceil(Number(q.total) * 0.5));
    const r = E.trade(
      s,
      p,
      {
        cityId: city('berlin').id,
        commodityId: gras.id,
        side: 'SELL',
        quantity: 20,
        expectedTotal: q.total!,
      },
      NOW,
    );
    expect(r.loanRepayment).toBe(q.loanRepayment);
  });
});

describe('Mock-Engine: reale Daten (T-128)', () => {
  it('liefert Fakten im Vertragsformat aus data/real-world', () => {
    const r = E.cityFacts('berlin');
    expect(r.city).toBe('berlin');
    expect(r.facts.population).toMatchObject({ year: expect.any(Number), label: 'Berlin' });
    expect(r.facts.population!.value).toBeGreaterThan(1_000_000);
    expect(r.facts.bigMac).toMatchObject({
      indexEntity: 'Euro area',
      dollarPrice: expect.stringMatching(/^\d+\.\d\d$/),
    });
    expect(r.facts.bigMac!.source.licenseUrl).toMatch(/^https:\/\//);
  });

  it('meldet unbekannte Städte mit 404', () => {
    expect(() => E.cityFacts('atlantis')).toThrow(
      expect.objectContaining({ status: 404, code: 'CITY_NOT_FOUND' }),
    );
  });
});
