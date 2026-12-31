import type { MoneyLoan, PersonChit } from '../types';
import {
  getCalendarMonthLabel,
  getCalendarYearMonth,
  getChitAdvanceStatus,
  getChitMonthState,
} from './chitMath';
import { addCalendarMonthsISO, getLoanLiveSummary } from './interestMath';

export interface AdvanceChitItem {
  chit: PersonChit;
  month: number;
  ym: string;
  amount: number;
}

export interface AdvanceLoanItem {
  loan: MoneyLoan;
  cycle: number;
  ym: string;
  amount: number;
}

export interface PersonNextAdvanceInfo {
  /** Calendar YYYY-MM of the earliest unpaid future month (e.g. '2027-01') */
  targetYM: string;
  /** Full month label (e.g. 'Jan 2027') */
  monthLabel: string;
  /** Short month label (e.g. 'Jan 27') */
  shortMonthLabel: string;
  /** Chits that have an unpaid installment in targetYM */
  chits: AdvanceChitItem[];
  /** Active loans whose next due cycle falls in targetYM */
  loans: AdvanceLoanItem[];
  /** Total rupee amount across all chits + loans due in targetYM */
  totalAmount: number;
  /** Total number of items (chits + loans) being paid in targetYM */
  itemCount: number;
  /** Highest advance-paid count across this person's active chits & loans */
  maxAdvancePaidMonths: number;
  /** Short label of the furthest future month already paid in advance (if any) */
  paidThroughShortLabel: string | null;
}

/**
 * Computes the earliest unpaid future calendar month across a person's active chits
 * (and optionally active interest loans), so "Pay All <Month>" pays all items for
 * that month together and then cleanly advances to the next month (Jan -> Feb -> Mar...).
 */
export function getPersonNextAdvanceInfo(
  chits: PersonChit[],
  loans: MoneyLoan[],
  includeInterest = true
): PersonNextAdvanceInfo | null {
  const chitCandidates: AdvanceChitItem[] = [];
  const loanCandidates: AdvanceLoanItem[] = [];
  let maxAdvancePaidMonths = 0;
  let maxPaidThroughYM: string | null = null;

  for (const c of chits) {
    if (c.status !== 'active') continue;
    const adv = getChitAdvanceStatus(c);
    if (adv.advancePaidMonths > maxAdvancePaidMonths) {
      maxAdvancePaidMonths = adv.advancePaidMonths;
    }
    if (adv.paidThroughMonth !== null) {
      const paidYM = getCalendarYearMonth(c.startMonth, adv.paidThroughMonth);
      if (!maxPaidThroughYM || paidYM > maxPaidThroughYM) {
        maxPaidThroughYM = paidYM;
      }
    }
    if (adv.nextAdvanceMonth === null) continue;
    const st = getChitMonthState(c, adv.nextAdvanceMonth);
    if (st.remaining <= 0) continue;
    const ym = getCalendarYearMonth(c.startMonth, adv.nextAdvanceMonth);
    chitCandidates.push({
      chit: c,
      month: adv.nextAdvanceMonth,
      ym,
      amount: st.remaining,
    });
  }

  if (includeInterest) {
    for (const l of loans) {
      if (l.status !== 'active') continue;
      const sum = getLoanLiveSummary(l);
      if (sum.advancePaidMonths > maxAdvancePaidMonths) {
        maxAdvancePaidMonths = sum.advancePaidMonths;
      }
      if (sum.monthlyInterestOnRemaining <= 0) continue;
      const ym = sum.nextDueDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      loanCandidates.push({
        loan: l,
        cycle: sum.nextDueCycle,
        ym,
        amount: sum.monthlyInterestOnRemaining,
      });
    }
  }

  let targetYM: string | null = null;
  for (const item of chitCandidates) {
    if (!targetYM || item.ym < targetYM) targetYM = item.ym;
  }
  for (const item of loanCandidates) {
    if (!targetYM || item.ym < targetYM) targetYM = item.ym;
  }

  if (!targetYM) return null;

  const chitsForMonth = chitCandidates.filter((item) => item.ym === targetYM);
  const loansForMonth = loanCandidates.filter((item) => item.ym === targetYM);
  const totalAmount =
    chitsForMonth.reduce((sum, i) => sum + i.amount, 0) +
    loansForMonth.reduce((sum, i) => sum + i.amount, 0);

  if (totalAmount <= 0) return null;

  const monthLabel = getCalendarMonthLabel(targetYM, 1);
  const shortMonthLabel = monthLabel.replace(' 20', ' ');
  const paidThroughShortLabel = maxPaidThroughYM
    ? getCalendarMonthLabel(maxPaidThroughYM, 1).replace(' 20', ' ')
    : null;

  return {
    targetYM,
    monthLabel,
    shortMonthLabel,
    chits: chitsForMonth,
    loans: loansForMonth,
    totalAmount,
    itemCount: chitsForMonth.length + loansForMonth.length,
    maxAdvancePaidMonths,
    paidThroughShortLabel,
  };
}

export interface PersonFullPaidLabels {
  /** Earliest fully-paid month across all active chits (e.g. 'Dec 26', 'Jan 27'), or null if no active chits / any chit due */
  chitsFullPaidShort: string | null;
  chitsFullPaidFull: string | null;
  /** Earliest fully-paid month across all active chits + active loans (e.g. 'Dec 26', 'Jan 27'), or null if any due */
  allFullPaidShort: string | null;
  allFullPaidFull: string | null;
}

/**
 * Computes which calendar month is fully paid for a person:
 * - chitsFullPaid*: highest month fully paid across ALL active chits (only when no chit has pending due)
 * - allFullPaid*: highest month fully paid across ALL active chits + active interest loans
 */
export function getPersonFullPaidLabels(
  chits: PersonChit[],
  loans: MoneyLoan[]
): PersonFullPaidLabels {
  const activeChits = chits.filter((c) => c.status === 'active');
  const activeLoans = loans.filter((l) => l.status === 'active');

  let minChitPaidYM: string | null = null;
  let anyChitDue = false;
  for (const c of activeChits) {
    let chitHasDue = false;
    for (let m = 1; m <= c.currentMonth; m++) {
      if (getChitMonthState(c, m).remaining > 0) {
        chitHasDue = true;
        break;
      }
    }
    if (chitHasDue) {
      anyChitDue = true;
      break;
    }
    const adv = getChitAdvanceStatus(c);
    const paidMonthIdx = adv.paidThroughMonth ?? c.currentMonth;
    const paidYM = getCalendarYearMonth(c.startMonth, paidMonthIdx);
    if (!minChitPaidYM || paidYM < minChitPaidYM) {
      minChitPaidYM = paidYM;
    }
  }

  const chitsYM = !anyChitDue && activeChits.length > 0 ? minChitPaidYM : null;

  let minLoanPaidYM: string | null = null;
  let anyLoanDue = false;
  for (const l of activeLoans) {
    const sum = getLoanLiveSummary(l);
    if (sum.interestBalanceDue > 0) {
      anyLoanDue = true;
      break;
    }
    const paidCycle = Math.max(0, sum.nextDueCycle - 1);
    const paidIso =
      paidCycle > 0 ? addCalendarMonthsISO(l.startDate, paidCycle) : l.startDate;
    const paidYM = paidIso.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(paidYM)) {
      if (!minLoanPaidYM || paidYM < minLoanPaidYM) {
        minLoanPaidYM = paidYM;
      }
    }
  }

  let allYM: string | null = null;
  if (!anyChitDue && !anyLoanDue) {
    if (chitsYM && minLoanPaidYM) {
      allYM = chitsYM < minLoanPaidYM ? chitsYM : minLoanPaidYM;
    } else {
      allYM = chitsYM ?? minLoanPaidYM;
    }
  }

  const chitsFullPaidFull = chitsYM ? getCalendarMonthLabel(chitsYM, 1) : null;
  const chitsFullPaidShort = chitsFullPaidFull ? chitsFullPaidFull.replace(' 20', ' ') : null;
  const allFullPaidFull = allYM ? getCalendarMonthLabel(allYM, 1) : null;
  const allFullPaidShort = allFullPaidFull ? allFullPaidFull.replace(' 20', ' ') : null;

  return {
    chitsFullPaidShort,
    chitsFullPaidFull,
    allFullPaidShort,
    allFullPaidFull,
  };
}

