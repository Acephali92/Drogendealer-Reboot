/**
 * Loan shark (F-ML-10, ADR-023 addendum), T-121. Its display name comes from parameters.toml.
 *
 * - Payout: MoneyTransaction EMERGENCY_LOAN (+amount as CASH, i.e. confiscatable black money).
 * - Repayment: automatically from every sale revenue (T-106 calls repayLoanFromRevenue) as
 *   MoneyTransaction LOAN_REPAYMENT with refId = loan id. Invariant L-2:
 *   repayTotal − Σ repayments = outstanding.
 * - A new loan only after full repayment; on account deletion the rest is forfeited (ADR-017).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  loanSharkEligible,
  loanSharkRepay,
  loanSharkRepayTotal,
  type GameParameters,
} from '../../domain/index.js';
import { AppError } from '../../lib/errors.js';
import { setJournalContext } from '../journal/context.js';
import { bookMoney } from '../money/ledger.js';
import { currentTick } from '../world/world-clock.js';

type Db = Prisma.TransactionClient | PrismaClient;

const openLoanOf = (db: Db, playerId: string) =>
  db.loanSharkLoan.findFirst({ where: { playerId, closedTick: null } });

async function eligibilityState(db: Db, playerId: string) {
  const [player, vehicles, weapons, open] = await Promise.all([
    db.player.findUniqueOrThrow({
      where: { id: playerId },
      select: { cash: true, bank: true, status: true },
    }),
    db.vehicle.count({ where: { playerId } }),
    db.playerEquipment.count({ where: { playerId, equipmentType: { slot: 'WEAPON' } } }),
    openLoanOf(db, playerId),
  ]);
  return { player, vehicles, weapons, open };
}

const loanView = (l: { principal: bigint; repayTotal: bigint; outstanding: bigint; openedTick: number }) => ({
  principal: l.principal,
  repayTotal: l.repayTotal,
  outstanding: l.outstanding,
  openedTick: l.openedTick,
});

/** GET /loan-shark: offer, conditions and the open loan. */
export async function getLoanSharkStatus(prisma: PrismaClient, params: GameParameters, playerId: string) {
  const s = await eligibilityState(prisma, playerId);
  const k = params.loan_shark;
  const conditions = {
    vehicles: { current: s.vehicles, max: k.max_vehicles, ok: s.vehicles <= k.max_vehicles },
    weapons: { current: s.weapons, max: k.max_weapons, ok: s.weapons <= k.max_weapons },
    assets: {
      current: s.player.cash + s.player.bank,
      maxExclusive: k.max_assets,
      ok: s.player.cash + s.player.bank < k.max_assets,
    },
    noOpenLoan: { ok: s.open === null },
    // Only in a city: not on the road, not during an open police control (T-201, PR #73).
    inCity: { ok: s.player.status === 'IDLE' },
  };
  return {
    name: k.name,
    amount: k.amount,
    repayTotal: loanSharkRepayTotal(params),
    repaymentRate: k.repayment_rate,
    eligible:
      conditions.inCity.ok &&
      loanSharkEligible(params, {
        vehicles: s.vehicles,
        weapons: s.weapons,
        cash: s.player.cash,
        bank: s.player.bank,
        openLoan: s.open !== null,
      }),
    conditions,
    openLoan: s.open ? loanView(s.open) : null,
  };
}

/** POST /loan-shark: pays the loan out as cash if all conditions hold (inside the caller's transaction). */
export async function takeLoan(tx: Prisma.TransactionClient, params: GameParameters, playerId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;
  const s = await eligibilityState(tx, playerId);
  if (s.player.status === 'DELETED') throw new AppError(404, 'PLAYER_NOT_FOUND', 'Player does not exist');
  if (s.player.status !== 'IDLE') {
    throw new AppError(
      409,
      'PLAYER_BUSY',
      'The loan shark only lends in a city, not while travelling or busy',
    );
  }
  const eligible = loanSharkEligible(params, {
    vehicles: s.vehicles,
    weapons: s.weapons,
    cash: s.player.cash,
    bank: s.player.bank,
    openLoan: s.open !== null,
  });
  if (!eligible) {
    const code = s.open ? 'LOAN_ALREADY_OPEN' : 'LOAN_NOT_ELIGIBLE';
    throw new AppError(409, code, 'The loan shark does not lend under these conditions');
  }
  const tick = await currentTick(tx);
  await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId } });
  const repayTotal = loanSharkRepayTotal(params);
  const loan = await tx.loanSharkLoan.create({
    data: {
      playerId,
      principal: params.loan_shark.amount,
      repayTotal,
      outstanding: repayTotal,
      openedTick: tick,
    },
  });
  const cash = await bookMoney(tx, {
    playerId,
    account: 'CASH',
    amount: params.loan_shark.amount,
    reason: 'EMERGENCY_LOAN',
    refId: loan.id,
  });
  return { loan: loanView(loan), cash };
}

/**
 * Building block for sales (T-106): after the sale revenue was booked, repays the open loan with
 * ⌈repayment_rate · revenue⌉ (at most the rest) inside the same transaction and journal context.
 * Returns what the player keeps. Without an open loan the player keeps everything.
 */
/** Repayment that a sale of `revenue` would trigger now (quote preview, no booking). */
export async function previewLoanRepayment(
  db: Db,
  params: GameParameters,
  playerId: string,
  revenue: bigint,
): Promise<{ repay: bigint; toPlayer: bigint }> {
  const loan = await openLoanOf(db, playerId);
  if (!loan || revenue <= 0n) return { repay: 0n, toPlayer: revenue };
  const { repay, toPlayer } = loanSharkRepay(params, revenue, loan.outstanding);
  return { repay, toPlayer };
}

export async function repayLoanFromRevenue(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  revenue: bigint,
): Promise<{ repay: bigint; toPlayer: bigint }> {
  const loan = await openLoanOf(tx, playerId);
  if (!loan || revenue <= 0n) return { repay: 0n, toPlayer: revenue };
  const r = loanSharkRepay(params, revenue, loan.outstanding);
  if (r.repay > 0n) {
    await bookMoney(tx, {
      playerId,
      account: 'CASH',
      amount: -r.repay,
      reason: 'LOAN_REPAYMENT',
      refId: loan.id,
    });
    const repaid = r.outstanding === 0n;
    await tx.loanSharkLoan.update({
      where: { id: loan.id },
      data: {
        outstanding: r.outstanding,
        ...(repaid ? { closedTick: await currentTick(tx), closeReason: 'REPAID' as const } : {}),
      },
    });
  }
  return { repay: r.repay, toPlayer: r.toPlayer };
}

/** Account deletion (ADR-017): the rest of an open loan is forfeited. */
export async function forfeitOpenLoan(tx: Prisma.TransactionClient, playerId: string): Promise<void> {
  await tx.loanSharkLoan.updateMany({
    where: { playerId, closedTick: null },
    data: { closedTick: await currentTick(tx), closeReason: 'FORFEITED' },
  });
}
