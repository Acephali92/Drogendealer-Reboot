import { afterEach, describe, expect, it } from 'vitest';
import { MIN_TICK_DELAY_MS, jittered, msUntilTickRefresh, tickJitterMs } from './tickSync';
import { noteServerDate, resetServerOffset, serverNow } from './serverTime';

const TICK = 10 * 60_000;

describe('tickJitterMs', () => {
  it('streut bei 10-Minuten-Takt zwischen 5 und 60 s', () => {
    expect(tickJitterMs(TICK, () => 0)).toBe(5_000);
    expect(tickJitterMs(TICK, () => 1)).toBe(60_000);
  });

  it('bleibt bei kurzen Takten unter 10 % des Takts', () => {
    expect(tickJitterMs(30_000, () => 1)).toBe(3_000);
    expect(tickJitterMs(30_000, () => 0)).toBe(300);
  });
});

describe('msUntilTickRefresh', () => {
  const now = 1_000_000;

  it('wartet bis zur Taktgrenze plus Versatz', () => {
    expect(msUntilTickRefresh(now + 120_000, now, TICK, 7_000)).toBe(127_000);
  });

  it('wartet höchstens einen Takt, auch wenn die Grenze weit weg liegt (vor Weltbeginn)', () => {
    expect(msUntilTickRefresh(now + 5 * TICK, now, TICK, 7_000)).toBe(TICK + 7_000);
  });

  it('lädt bei überschrittener Grenze nach kurzer Mindestpause statt in einer Schleife', () => {
    expect(msUntilTickRefresh(now - 60_000, now, TICK, 5_000)).toBe(MIN_TICK_DELAY_MS);
  });

  it('nimmt ohne bekannte Grenze einen Takt', () => {
    expect(msUntilTickRefresh(null, now, TICK, 5_000)).toBe(TICK + 5_000);
  });
});

describe('jittered', () => {
  it('streut ±20 % um den Grundwert', () => {
    expect(jittered(60_000, 0.2, () => 0)).toBe(48_000);
    expect(jittered(60_000, 0.2, () => 1)).toBe(72_000);
    expect(jittered(60_000, 0.2, () => 0.5)).toBe(60_000);
  });
});

describe('serverNow', () => {
  afterEach(resetServerOffset);

  it('rechnet den Versatz aus dem Date-Header ein (Client-Uhr geht 2 Minuten nach)', () => {
    const local = Date.parse('2026-12-15T12:00:00Z');
    noteServerDate('Tue, 15 Dec 2026 12:02:00 GMT', local);
    expect(serverNow(local + 1_000)).toBe(local + 121_000);
  });

  it('ignoriert fehlende oder ungültige Header', () => {
    noteServerDate(null, 5);
    noteServerDate('kein Datum', 5);
    expect(serverNow(1_000)).toBe(1_000);
  });
});
