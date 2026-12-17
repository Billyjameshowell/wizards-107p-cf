import { pairFromTypeIn, roundMoney, SEASON_COST_DEFAULT, type Game } from "./book";
import { soldKeepTotalOf } from "./book-pricing";

/**
 * Monthly season status for the $6,000 goal.
 *
 * The goal is split across months in proportion to planned Sell cash: what a
 * sold pair already paid, the pair keep at a stored list price, or (for a
 * game still ahead with no list price) the pair keep already on the book.
 * That is the same 95% keep as the book. Pair keep = typed price × 1.90.
 *
 * If no Sell game has a dollar amount, the split uses the Sell-game count.
 *
 * A game whose night has passed counts only money already in. A game still
 * ahead counts that money plus what's still possible: the current list price
 * if it's listed, otherwise the ask on the book. A listing that was taken
 * down is not still possible.
 *
 * Covered means that sum. On track means covered reaches the month's share.
 * Close means covered is at least 80% of the share and still short. Behind
 * means it's further short. Games with no price and no sale add nothing to
 * the split; the card still counts them as didn't-sell or taken down.
 *
 * The trends page has a separate outlook (a $6,900 cushion and the chance a
 * price sells). This dashboard does not use that. It answers whether each
 * month's prices cover that month's share of $6,000.
 */

export const SEASON_MONTHS = [
  "2026-10",
  "2026-11",
  "2026-12",
  "2027-01",
  "2027-02",
  "2027-03",
  "2027-04",
] as const;

/** Covered / share at or above this, and still short, is "close". */
export const CLOSE_OF_SHARE = 0.8;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export type TrackTone = "on-track" | "close" | "behind" | "none";
export type PlanBasis = "cash" | "count";
export type MonthWhen = "past" | "current" | "future";

export type MonthStatus = {
  key: string;
  label: string;
  when: MonthWhen;
  games: number;
  sit: number;
  /** Sit games still listed. They stay out of the Sell counts and the cash split. */
  sitListed: number;
  sell: number;
  other: number;
  listed: number;
  sold: number;
  /** Currently listed plus already sold, against the month's Sell games. */
  listedOrSold: number;
  /** Sell games whose night passed without a sale, including listings that expired. */
  expired: number;
  /** Listings taken down before the game, not sold. */
  removed: number;
  /** Sell games still ahead that are not listed yet. */
  waiting: number;
  banked: number;
  stillPossible: number;
  /** Planned dollars, or 1 per Sell game when the season has no prices. */
  weight: number;
  /** Sell games with no price and no sale, when the split is by dollars. */
  unpriced: number;
  target: number;
  covered: number;
  gap: number;
  tone: TrackTone;
};

export type SeasonStatus = {
  months: MonthStatus[];
  games: number;
  sit: number;
  sitListed: number;
  sell: number;
  other: number;
  listed: number;
  sold: number;
  listedOrSold: number;
  expired: number;
  removed: number;
  waiting: number;
  banked: number;
  stillPossible: number;
  covered: number;
  target: number;
  gap: number;
  tone: TrackTone;
  basis: PlanBasis;
};

type Fate = "sold" | "listed" | "expired" | "removed" | "waiting";

export function monthLabel(key: string): string {
  const month = Number(key.slice(5, 7));
  const name = MONTH_NAMES[month - 1];
  if (!name || !/^\d{4}$/.test(key.slice(0, 4))) return key;
  return `${name} ${key.slice(0, 4)}`;
}

function moneyOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return roundMoney(value);
}

function isSell(game: Game): boolean {
  return game.sit_or_sell === "Sell";
}

/** How a Sell game stands. Sit and undecided games are not passed here. */
function sellFate(game: Game, today: string): Fate {
  if (game.sold) return "sold";
  const text = `${game.notes ?? ""} ${game.tm_portal?.note ?? ""}`;
  const status = (game.tm_portal?.status ?? "").trim().toLowerCase();
  // "Expired unsold" notes also mention the Ticketmaster removal email. That is an expiry, not a pull.
  if (/expired unsold/i.test(text) || status === "expired" || status === "expired unsold") return "expired";
  if (/removed from ticketmaster/i.test(text) || status === "removed" || status === "taken down") return "removed";
  const upcoming = game.date >= today;
  if (game.listed && upcoming) return "listed";
  if (!upcoming) return "expired";
  if (typeof game.listed_ask === "number" && game.listed_ask > 0) return "removed";
  return "waiting";
}

/** Pair keep at a per-seat ask. $49 → $93.10. */
function pairAt(ask: number): number {
  return pairFromTypeIn(Math.max(1, Math.round(ask)));
}

/**
 * Dollars this Sell game contributes to the split.
 * Sold: money already kept. Otherwise a stored list price, even after the
 * listing is gone. A game still ahead with no list price uses the pair keep
 * on the book (the ask). A past game with no price contributes nothing.
 */
function planDollars(game: Game, today: string): number | null {
  if (!isSell(game)) return null;
  if (game.sold) {
    const sold = soldKeepTotalOf(game);
    if (sold != null) return sold;
    return moneyOrNull(game.cash_both_after_fee);
  }
  if (typeof game.listed_ask === "number" && game.listed_ask > 0) return pairAt(game.listed_ask);
  if (game.date < today) return null;
  const cash = moneyOrNull(game.cash_both_after_fee);
  if (cash != null && cash > 0) return cash;
  if (typeof game.model_ask === "number" && game.model_ask > 0) return pairAt(game.model_ask);
  return null;
}

/** What an unsold game still ahead can still bring. Taken-down listings contribute nothing. */
function stillPossible(game: Game, today: string): number {
  if (!isSell(game) || game.sold || game.date < today) return 0;
  const fate = sellFate(game, today);
  if (fate === "expired" || fate === "removed") return 0;
  if (fate === "listed" && typeof game.listed_ask === "number" && game.listed_ask > 0) return pairAt(game.listed_ask);
  const cash = moneyOrNull(game.cash_both_after_fee);
  if (cash != null && cash > 0) return cash;
  if (typeof game.model_ask === "number" && game.model_ask > 0) return pairAt(game.model_ask);
  return 0;
}

function bankedOf(game: Game): number {
  if (!isSell(game) || !game.sold) return 0;
  return soldKeepTotalOf(game) ?? moneyOrNull(game.cash_both_after_fee) ?? 0;
}

function toneFor(sell: number, covered: number, target: number): TrackTone {
  if (sell === 0 || !(target > 0)) return "none";
  if (covered + 0.001 >= target) return "on-track";
  if (covered + 0.001 >= target * CLOSE_OF_SHARE) return "close";
  return "behind";
}

function monthWhen(key: string, todayKey: string): MonthWhen {
  if (key < todayKey) return "past";
  if (key > todayKey) return "future";
  return "current";
}

function monthKeys(games: readonly Game[]): string[] {
  const keys = new Set<string>(SEASON_MONTHS);
  for (const game of games) {
    const key = game.date.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(key)) keys.add(key);
  }
  return [...keys].sort();
}

function allocate(goal: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0) || !(goal > 0)) return weights.map(() => 0);
  const shares = weights.map((weight) => (weight > 0 ? roundMoney((goal * weight) / total) : 0));
  let drift = roundMoney(goal - shares.reduce((sum, share) => sum + share, 0));
  if (drift !== 0) {
    for (let i = shares.length - 1; i >= 0; i -= 1) {
      if (weights[i]! > 0) {
        shares[i] = roundMoney(shares[i]! + drift);
        break;
      }
    }
  }
  return shares;
}

export function monthlyStatus(
  games: readonly Game[],
  todayEt: string,
  seasonCost = SEASON_COST_DEFAULT,
): SeasonStatus {
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayEt) ? todayEt : "1970-01-01";
  const todayKey = today.slice(0, 7);
  const goal = Number.isFinite(seasonCost) && seasonCost > 0 ? roundMoney(seasonCost) : 0;
  const priced = games.some((game) => planDollars(game, today) != null);
  const basis: PlanBasis = priced ? "cash" : "count";

  const draft = monthKeys(games).map((key) => {
    const rows = games.filter((game) => game.date.slice(0, 7) === key);
    let sit = 0;
    let sitListed = 0;
    let sell = 0;
    let other = 0;
    let listed = 0;
    let sold = 0;
    let expired = 0;
    let removed = 0;
    let waiting = 0;
    let banked = 0;
    let possible = 0;
    let weight = 0;
    let unpriced = 0;
    for (const game of rows) {
      if (game.sit_or_sell === "Sit") {
        sit += 1;
        if (game.listed && !game.sold && game.date >= today) sitListed += 1;
        continue;
      }
      if (!isSell(game)) {
        other += 1;
        continue;
      }
      sell += 1;
      const fate = sellFate(game, today);
      if (fate === "sold") sold += 1;
      else if (fate === "listed") listed += 1;
      else if (fate === "expired") expired += 1;
      else if (fate === "removed") removed += 1;
      else waiting += 1;
      banked += bankedOf(game);
      possible += stillPossible(game, today);
      const dollars = planDollars(game, today);
      if (basis === "count") weight += 1;
      else if (dollars != null && dollars > 0) weight += dollars;
      else unpriced += 1;
    }
    return {
      key,
      label: monthLabel(key),
      when: monthWhen(key, todayKey),
      games: rows.length,
      sit,
      sitListed,
      sell,
      other,
      listed,
      sold,
      listedOrSold: listed + sold,
      expired,
      removed,
      waiting,
      banked: roundMoney(banked),
      stillPossible: roundMoney(possible),
      weight: roundMoney(weight),
      unpriced,
    };
  });

  const shares = allocate(goal, draft.map((month) => month.weight));
  const months: MonthStatus[] = draft.map((month, index) => {
    const target = shares[index] ?? 0;
    const covered = roundMoney(month.banked + month.stillPossible);
    const gap = roundMoney(covered - target);
    return { ...month, target, covered, gap, tone: toneFor(month.sell, covered, target) };
  });

  const sum = (pick: (month: MonthStatus) => number) => roundMoney(months.reduce((total, month) => total + pick(month), 0));
  const banked = sum((month) => month.banked);
  const stillPossibleTotal = sum((month) => month.stillPossible);
  const covered = roundMoney(banked + stillPossibleTotal);
  const seasonSell = months.reduce((total, month) => total + month.sell, 0);
  return {
    months,
    games: months.reduce((total, month) => total + month.games, 0),
    sit: months.reduce((total, month) => total + month.sit, 0),
    sitListed: months.reduce((total, month) => total + month.sitListed, 0),
    sell: seasonSell,
    other: months.reduce((total, month) => total + month.other, 0),
    listed: months.reduce((total, month) => total + month.listed, 0),
    sold: months.reduce((total, month) => total + month.sold, 0),
    listedOrSold: months.reduce((total, month) => total + month.listedOrSold, 0),
    expired: months.reduce((total, month) => total + month.expired, 0),
    removed: months.reduce((total, month) => total + month.removed, 0),
    waiting: months.reduce((total, month) => total + month.waiting, 0),
    banked,
    stillPossible: stillPossibleTotal,
    covered,
    target: goal,
    gap: roundMoney(covered - goal),
    tone: toneFor(Math.max(seasonSell, goal > 0 ? 1 : 0), covered, goal),
    basis,
  };
}
