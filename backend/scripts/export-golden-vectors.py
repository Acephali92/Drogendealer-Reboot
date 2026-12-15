#!/usr/bin/env python3
"""Exports reference values from the game design's verify.py as JSON for the backend tests.

docs/game-design/tools/verify.py (Agent 2) is the reference implementation of every formula.
This script imports it read-only and writes backend/test/golden/golden-vectors.json:

  examples    every EX-* example as computed by verify.py
  parameters  parameters.toml parsed by Python's tomllib (parser conformance check)
  rng         exact F-GLB-01 / F-GLB-02 values for a grid of inputs
  formulas    unrounded economy and trade formulas (F-ECO-01…09, F-TRD-01…06) for every market
              and a grid of inputs, plus market tick trajectories (economy.md §5), T-103;
              laundering (T-121), travel (F-TRV-01…05, T-202) and calendar events (F-CTY-04, T-131)
  sources     SHA-256 of parameters.toml and verify.py the file was generated from

Usage (run from anywhere, standard library only, Python >= 3.11):
  python3 -I backend/scripts/export-golden-vectors.py          # (re)write the JSON file
  python3 -I backend/scripts/export-golden-vectors.py --check  # fail if the file is outdated

Floats are written with repr() precision by the json module, so JavaScript's JSON.parse yields
bit-identical doubles.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import sys
import tomllib
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DESIGN = REPO / "docs" / "game-design"
VERIFY = DESIGN / "tools" / "verify.py"
PARAMS = DESIGN / "parameters.toml"
OUTPUT = REPO / "backend" / "test" / "golden" / "golden-vectors.json"

RNG_SEEDS = ["demo-server", "s3cr3t-server-seed"]
RNG_TICKS = [0, 1, 144, 1_000_000]
RNG_ENTITIES = ["berlin/gras", "fight/8812", "player/ä€😀"]
RNG_INDICES = [0, 1, 7]


def load_verify():
    spec = importlib.util.spec_from_file_location("verify", VERIFY)
    if spec is None or spec.loader is None:
        raise SystemExit(f"cannot load {VERIFY}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# Market tick trajectories (economy.md §5): markets, seed and length.
TICK_MARKETS = [("berlin", "gras"), ("rotterdam", "kokain"), ("mars", "sternenstaub")]
TICK_SEED = "golden-tick"
TICK_COUNT = 3_000
TICK_SNAPSHOT_EVERY = 250


def pick_event(v, u: float):
    """F-ECO-09 event choice, exactly as the loop in verify.py inv_monte_carlo."""
    acc = 0.0
    for name, ev in v.EVENTS.items():
        acc += ev["probability"]
        if u < acc:
            return name
    return None


def tick_trajectory(v, cid: str, g: str) -> list[dict]:
    """economy.md §5 for one market, the same steps as verify.py inv_monte_carlo.

    Returns the state after every tick in which an event starts or ends, and every
    TICK_SNAPSHOT_EVERY ticks."""
    S, x, active, left = v.target_stock(cid, g), 0.0, None, 0
    out = []
    for t in range(TICK_COUNT):
        changed = False
        ev_s = ev_d = 1.0
        if active is None:
            name = pick_event(v, v.rng_uniform(TICK_SEED, t, f"{cid}/{g}", 0))
            if name is not None:
                active, left, changed = name, v.EVENTS[name]["duration"], True
                S = v.apply_event_shock(S, name)
        if active is not None:
            ev_s, ev_d = v.EVENTS[active]["supply_mult"], v.EVENTS[active]["demand_mult"]
            left -= 1
            if left <= 0:
                active, left, changed = None, 0, True
        x = v.noise_step(x, v.GOODS[g]["volatility"], v.rng_normal(TICK_SEED, t, f"{cid}/{g}", 1))
        S = v.stock_step(S, v.target_stock(cid, g, ev_s))
        if changed or t % TICK_SNAPSHOT_EVERY == 0 or t == TICK_COUNT - 1:
            out.append({"tick": t, "stock": S, "noise": x, "event": active, "left": left,
                        "price": v.market_price(cid, g, S, x, ev_d)})
    return out


def laundering(v) -> dict:
    """Money laundering, controls, loan shark and professions (T-121), unrounded from verify.py."""
    amounts = [1, 99_999, 150_000, 1_000_000, 5_000_000, 100_000_000, 500_000_000, 2_000_000_000]
    gambling = [
        {"x": x, "L": L, "used": used, "u": u, **v.gambling(x, L, used, u)}
        for x in amounts for L in (0, 5, 20) for used in (0, 150_000) for u in (0.0, 0.5, 0.969025, 0.999999)
    ]
    tiers = [
        {"tier": t, "x": x, "L": L, "used": used, **v.tier_wash(t, x, L, used)}
        for t in ("strawman", "shell", "foundation") for x in amounts for L in (0, 2, 10, 15, 20)
        for used in (0, 900_000)
    ]
    k = v.P["loan_shark"]
    repay_total = v.round_half_up(k["amount"] * k["repay_factor"])
    loans = [{"revenue": e, "outstanding_before": o, **v.loan_shark_repay(e, o)}
             for e in (0, 1, 99, 100_000, 3_333_333) for o in (0, 1, 50_000, repay_total)]
    eligible = [{"vehicles": ve, "weapons": w, "cash": c, "bank": b, "open": op,
                 "eligible": v.loan_shark_eligible(ve, w, c, b, op)}
                for ve in (0, 1, 2) for w in (0, 1) for c in (0, 15_000, 19_999, 20_000)
                for b in (0, 4_999, 5_000) for op in (False, True)]
    busts = []
    for cargo in ({}, {"kokain": 200}, {"gras": 37, "kokain": 3, "pilze": 11}):
        for police in (0.0, 0.35, 0.8):
            for L in (0, 4, 20):
                for cash in (0, 500_000, 2_000_000):
                    b = v.bust(cargo, police, L, cash)
                    busts.append({"cargo": cargo, "police": police, "L": L, "cash": cash, **b})
    return {
        "gambling": gambling,
        "tiers": tiers,
        "tiers_available": {str(L): v.tiers_available(L) for L in range(0, 21)},
        "papers": [{"credits": c, **v.papers_event(c)} for c in (0, 1, 3, 950_000_000, 123_456_789)],
        "loan_repay_total": repay_total,
        "loan_repay": loans,
        "loan_eligible": eligible,
        "bust": busts,
        "risk_over": [{"p": p, "ticks": n, "value": v.risk_over(p, n)}
                      for p in (0.0, 0.00108, 0.009, 0.5) for n in (1, 144, 1_008)],
        "level": [{"xp": xp, "level": v.level(xp), "xp_for_level": v.xp_for_level(min(xp, 20))}
                  for xp in (0, 99, 100, 2_500, 9_999, 10_000, 39_999, 40_000, 10**9)],
        "xp_finanzen": [{"washed": w, "xp": v.xp_gain("finanzen", washed_ct=w)}
                        for w in (0, 99, 100, 864_000, 150_000_000)],
        "xp_handel": [{"volume": w, "xp": v.xp_gain("handel", volume_ct=w)}
                      for w in (0, 1_126_303, 99_999_999)],
    }


def travel(v) -> dict:
    """Travel formulas F-TRV-01…05 and F-CTY-02 (T-202), unrounded from verify.py.

    Every road connection with the train and every vehicle; control probabilities for a grid of
    cargo, heat, hiding bonus and Schmuggel level on a few connections.
    """
    routes = []
    for key, d in sorted(v.P["distances"].items()):
        a, b = key.split("-")
        routes.append({
            "a": a, "b": b, "d": d,
            "train": {"ticks": v.travel_ticks(d, v.TRV["train_speed"]), "cost": v.train_cost(d)},
            "vehicles": {veh: {"ticks": v.travel_ticks(d, spec["speed"]), "fuel_a": v.fuel_cost(d, veh, a),
                               "fuel_b": v.fuel_cost(d, veh, b)}
                         for veh, spec in v.P["vehicles"].items()},
        })
    cargos = [{}, {"kokain": 200}, {"gras": 37, "kokain": 3, "pilze": 11}, {"gras": 6_000}]
    pairs = [("hamburg", "rotterdam"), ("muenchen", "rotterdam"), ("berlin", "leipzig"),
             ("amsterdam", "berlin")]
    controls = []
    for a, b in pairs:
        for cargo in cargos:
            for H in (0.0, 10.0, 100.0):
                for hide in (0.0, 0.3):
                    for L in (0, 4, 30):
                        controls.append({"a": a, "b": b, "cargo": cargo, "H": H, "hide": hide, "L": L,
                                         **v.control_probability(a, b, cargo, H, hide, L)})
    return {
        "heat_decay": [{"city": c, "H": H, "ticks": n, "value": v.heat_decay(H, c, n)}
                       for c in v.P["city"] for H in (50.0, 99.9) for n in (0, 1, 144, 1_000)],
        "routes": routes,
        "cargo_heat": [{"cargo": c, "hv": v.cargo_heat(c)[0], "g": v.cargo_heat(c)[1]} for c in cargos],
        "control": controls,
        "police_pressure": [{"police": p, "H": H, "value": v.police_pressure(p, H)}
                            for p in (0.0, 0.35, 0.8) for H in (0.0, 30.0, 100.0)],
        "xp_schmuggel": [{"km": km, "hv": hv, "xp": v.xp_gain("schmuggel", km=km, hv=hv)}
                         for km in (0, 99, 289, 820) for hv in (0.0, 0.25, 24.0)],
    }


def formulas(v) -> dict:
    """Unrounded reference values of the economy and trade formulas (T-103)."""
    eco = v.ECO
    markets = []
    for cid, g in v.markets():
        st = v.target_stock(cid, g)
        prices = [
            {"S": st * f, "x": x, "ev_d": 1.0, "price": v.market_price(cid, g, st * f, x)}
            for f, x in ((0.01, 0.0), (0.5, 0.25), (1.0, 0.0), (2.0, -0.3), (50.0, 0.0))
        ] + [
            {"S": st, "x": 0.1, "ev_d": ev["demand_mult"],
             "price": v.market_price(cid, g, st, 0.1, ev["demand_mult"])}
            for ev in v.EVENTS.values()
        ]
        mo = v.max_order(st)
        buys = []
        for q in sorted({1, max(1, mo // 2), mo}):
            if q < 1 or q > mo:
                continue
            for L, x in ((0, 0.0), (7, 0.2)):
                cost, s_after = v.buy_cost(cid, g, st, q, L, x)
                buys.append({"S": st, "q": q, "L": L, "x": x, "ev_d": 1.0, "cost": cost, "S_after": s_after})
        sells = []
        for q in (1, 50, 1_000):
            for L, x in ((0, 0.0), (20, -0.2)):
                rev, s_after = v.sell_revenue(cid, g, st, q, L, x)
                sells.append({"S": st, "q": q, "L": L, "x": x, "ev_d": 1.0, "revenue": rev, "S_after": s_after})
        # Trade during a market event: the price contains M_d (F-ECO-06 inside F-TRD-01/02, TD-021).
        for ev_d in sorted({ev["demand_mult"] for ev in v.EVENTS.values()} - {1.0}):
            q = max(1, mo // 2)
            if q <= mo:
                cost, s_after = v.buy_cost(cid, g, st, q, 3, 0.1, ev_d)
                buys.append({"S": st, "q": q, "L": 3, "x": 0.1, "ev_d": ev_d, "cost": cost, "S_after": s_after})
            rev, s_after = v.sell_revenue(cid, g, st, 50, 3, 0.1, ev_d)
            sells.append({"S": st, "q": 50, "L": 3, "x": 0.1, "ev_d": ev_d, "revenue": rev, "S_after": s_after})
        markets.append({
            "city": cid, "good": g,
            "demand": v.demand(cid, g), "supply_level": v.supply_level(cid, g),
            "ref_stock": v.ref_stock(cid, g), "target_stock": st,
            "equilibrium_price": v.equilibrium_price(cid, g),
            "price_K": v.price_K(cid, g), "max_order": mo,
            "events": {name: {"ref_stock": v.ref_stock(cid, g, ev["demand_mult"]),
                              "target_stock": v.target_stock(cid, g, ev["supply_mult"]),
                              "shocked": v.apply_event_shock(st, name)}
                       for name, ev in v.EVENTS.items()},
            "prices": prices, "buy": buys, "sell": sells,
        })
    integrals = []
    for cid, g in TICK_MARKETS:
        lo, hi = v.price_bounds(g)
        K = v.price_K(cid, g)
        st = v.target_stock(cid, g)
        for a, b in ((0.001 * st, 0.01 * st), (0.01 * st, 3 * st), (0.5 * st, 1.5 * st), (st, 100 * st), (2 * st, 2 * st)):
            integrals.append({"eps": eco["elasticity"], "K": K, "a": a, "b": b, "pmin": lo, "pmax": hi,
                              "value": v.price_integral(K, a, b, lo, hi)})
    acc, bounds = 0.0, []
    for ev in v.EVENTS.values():
        acc += ev["probability"]
        bounds += [math.nextafter(acc, 0.0), acc]
    pick_u = sorted(set([i / 64 for i in range(64)] + [0.0] + bounds))
    return {
        "markets": markets,
        "price_integral": integrals,
        "spread": [{"L": L, "spread": v.spread(L)} for L in (0, 1, 5, 19, 20, 50, 100)],
        "spoiled_quantity": [{"good": g, "q0": q0, "dt": dt, "q": v.spoiled_quantity(q0, g, dt)}
                             for g in v.GOODS for q0 in (100, 7_777) for dt in (0, 1, 144, 1_008, 10_000)],
        "trade_heat": [{"good": g, "H": H, "value": V, "heat": v.trade_heat(H, V, g)}
                       for g in v.GOODS for H in (0.0, 50.0, 99.9) for V in (0, 123_456, 1_000_000_000)],
        "carry_capacity": [{"vehicle": veh, "capacity": v.carry_capacity(veh)}
                           for veh in [None, *v.P["vehicles"]]],
        "pick_event": [{"u": u, "event": pick_event(v, u)} for u in pick_u],
        "half_life": [{"lambda": lam, "ticks": v.half_life(lam)}
                      for lam in (eco["reversion_rate"], 0.01, 0.5, 0.9)],
        "stock_after": [{"S0": s0, "S_target": 1_000.0, "ticks": n, "S": v.stock_after(s0, 1_000.0, n)}
                        for s0 in (1.0, 500.0, 5_000.0) for n in (0, 1, 34, 144)],
        "laundering": laundering(v),
        "travel": travel(v),
        "calendar": calendar(v),
        # Until verify.py has heat_decay_calendar (PR #122, Agent 2) the grid is left out (T-133 WIP).
        **({"heat_calendar": heat_calendar(v)} if hasattr(v, "heat_decay_calendar") else {}),
        "ticks": {"seed": TICK_SEED, "count": TICK_COUNT,
                  "markets": [{"city": cid, "good": g, "initial_stock": v.target_stock(cid, g),
                               "snapshots": tick_trajectory(v, cid, g)} for cid, g in TICK_MARKETS]},
    }


CALENDAR_YEARS = range(2026, 2031)
# Overlapping events in one city, to pin the multiplication order of F-CTY-04 (TOML order, start 1):
# (1.1 · 1.2) · 1.4 differs from (1.4 · 1.2) · 1.1 in float64.
# The real calendar has at most one event per city and day (INV-19), so it never exercises this.
CALENDAR_SYNTHETIC = {
    "a": {"name": "A", "city": "berlin", "anchor": "fixed", "from": "12-28", "to": "01-03",
          "demand": {"kokain": 1.1, "gras": 1.3}, "police": 1.1},
    "b": {"name": "B", "city": "berlin", "anchor": "fixed", "from": "12-31", "to": "01-01",
          "demand": {"kokain": 1.2, "speed": 1.7}, "police": 1.2},
    "c": {"name": "C", "city": "berlin", "anchor": "fixed", "from": "12-30", "to": "01-02",
          "demand": {"kokain": 1.4}, "police": 1.4},
    "d": {"name": "D", "city": "hamburg", "anchor": "fixed", "from": "01-01", "to": "01-01",
          "demand": {}, "police": 1.5},
    "e": {"name": "E", "city": "berlin", "anchor": "easter", "from": -70, "to": 70,
          "demand": {"gras": 1.1}, "police": 1.3},
}


def calendar(v) -> dict:
    """F-CTY-04: Easter Sundays, the active days of every event and the factors of every city on
    each of those days (verify.py easter_sunday, calendar_active, calendar_factors, police_eff)."""
    from datetime import date, timedelta

    days = [d for y in CALENDAR_YEARS for d in
            (date(y, 1, 1) + timedelta(days=i) for i in range((date(y + 1, 1, 1) - date(y, 1, 1)).days))]

    def factors(cities, on):
        out = []
        for d in on:
            for c in cities:
                demand, police = v.calendar_factors(c, d)
                if demand or police != 1.0:
                    out.append({"date": str(d), "city": c, "demand": demand, "police": police,
                                "police_eff": v.police_eff(c, d)})
        return out

    active = {key: [str(d) for d in days if v.calendar_active(ev, d)] for key, ev in v.CAL.items()}
    event_days = sorted({d for d in days if any(v.calendar_active(ev, d) for ev in v.CAL.values())})
    real = factors(sorted({ev["city"] for ev in v.CAL.values()}), event_days)
    saved = v.CAL
    try:
        v.CAL = CALENDAR_SYNTHETIC
        probe = [date(2027, 12, 27), date(2027, 12, 28), date(2027, 12, 31), date(2028, 1, 1), date(2028, 1, 4),
                 v.easter_sunday(2028) - timedelta(days=70), v.easter_sunday(2028) + timedelta(days=71)]
        synthetic = {"events": CALENDAR_SYNTHETIC, "factors": factors(["berlin", "hamburg"], probe)}
    finally:
        v.CAL = saved
    return {
        "easter": [{"year": y, "date": str(v.easter_sunday(y))} for y in range(1990, 2101)],
        "active_days": {"years": [CALENDAR_YEARS.start, CALENDAR_YEARS.stop - 1], "events": active},
        "factors": real,
        "synthetic": synthetic,
    }


# Epochs (local midnight Europe/Berlin) and intervals for the piecewise heat decay (T-133): the setup of
# EX-CTY-07, both daylight saving days, the Oktoberfest from start to end, and the dev world start.
HEAT_EPOCHS = [(2027, 12, 29), (2028, 3, 25), (2028, 10, 28), (2027, 9, 19), (2026, 1, 1)]
HEAT_INTERVALS = [(0, 0), (0, 1), (137, 155), (143, 145), (100, 300), (0, 4 * 144), (10, 18 * 144)]


def heat_calendar(v) -> list[dict]:
    """F-CTY-01 piecewise per Berlin day with π_eff (T-133): verify.py heat_decay_calendar for every city
    of the earth, each epoch and interval. epochMs is the epoch as Unix milliseconds (TickClock)."""
    from datetime import datetime

    out = []
    for y, m, d in HEAT_EPOCHS:
        epoch = datetime(y, m, d, tzinfo=v.BERLIN)
        for c in v.P["city"]:
            for a, b in HEAT_INTERVALS:
                out.append({"epochMs": int(epoch.timestamp() * 1000), "city": c, "H": 50.0, "from": a, "to": b,
                            "value": v.heat_decay_calendar(50.0, c, epoch, a, b)})
    return out


def build() -> str:
    v = load_verify()
    rng = [
        {
            "seed": seed,
            "tick": tick,
            "entity": entity,
            "k": k,
            "uniform": v.rng_uniform(seed, tick, entity, k),
            "normal": v.rng_normal(seed, tick, entity, k),
        }
        for seed in RNG_SEEDS
        for tick in RNG_TICKS
        for entity in RNG_ENTITIES
        for k in RNG_INDICES
    ]
    data = {
        "generatedBy": "backend/scripts/export-golden-vectors.py",
        "sources": {
            "parameters.toml": sha256_file(PARAMS),
            "verify.py": sha256_file(VERIFY),
        },
        "examples": {ex_id: fn() for ex_id, fn in sorted(v.EXAMPLES.items())},
        "formulas": formulas(v),
        "parameters": tomllib.loads(PARAMS.read_text(encoding="utf-8")),
        "rng": rng,
    }
    return json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"


def main(argv: list[str]) -> int:
    content = build()
    if "--check" in argv:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.exists() else ""
        if current != content:
            print(
                f"{OUTPUT.relative_to(REPO)} is outdated: parameters.toml or verify.py changed.\n"
                "Regenerate with: python3 -I backend/scripts/export-golden-vectors.py",
                file=sys.stderr,
            )
            return 1
        print("golden vectors up to date")
        return 0
    OUTPUT.write_text(content, encoding="utf-8")
    print(f"wrote {OUTPUT.relative_to(REPO)} ({len(content)} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
