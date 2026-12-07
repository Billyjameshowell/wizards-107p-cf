import { latestOf } from "./freshness";
import { finiteNumber } from "./archive";
import {
  extractSectionNumber,
  isCompListing,
  isPlaceholderOpponent,
  keepFromTypeIn,
  normalizeRow,
  pairFromTypeIn,
  roundMoney,
  SEASON_COST_DEFAULT,
  type CompListing,
} from "./book";
import { offerAsOf, type LoggedInstantOffer } from "./instant-offer";
import {
  bestExpectedOffer,
  detectLikelySales,
  isNationalTv,
  isWeekendGame,
  keepingSentence,
  modelExplainer,
  NOT_ENOUGH_DATA,
  offersNearTip,
  planSeason,
  SEASON_CUSHION_DEFAULT,
  sitSuggestion,
  saleOutcomeRows,
  soldSuggestion,
  suggestionFromOffer,
  takeInstantSuggestion,
  withKeeping,
  opponentTier,
  type AskOffer,
  type CashGame,
  type CompSnap,
  type MarketRow,
  type PriceProjection,
  type ProbableSale,
  type SaleOutcomeRow,
  type SeasonOutlook,
} from "./price-model";
import { isQuoteListing, learnQuote, quoteGame, tipBucket, type MarketQuote, type OwnSale, type QuoteListing } from "./quote";
import { daysUntil, type Demand, type ModelAsk } from "./pricing";

/**
 * Public price trends. Aggregates only: no raw pulls, listings, or payloads.
 * Similar seats match the book: sections 107, 108, 118, and 119, rows J–T,
 * at least two seats. Arena-wide prices are left out.
 */

export const SIMILAR_SEATS = "Sections 107, 108, 118, and 119, rows J through T";

/** Cheapest has to be at least this share of the median or it is an arena floor, not a similar seat. */
const CHEAPEST_FLOOR = 0.25;

/**
 * Which reading wins when a day has several. "partial" is a listings pull that
 * saved fewer listings than the comps it counted (the Sep 22 pulls kept the
 * first 50), so its middle leans cheap.
 */
const RANK = { listings: 5, column: 4, partial: 3, going: 2, live: 1 } as const;

export type TrendPull = {
  id: number;
  pulledAt: string;
  etDate: string;
  source: string;
  gameDate: string | null;
  opponent: string | null;
  median: number | null;
  getIn: number | null;
  liveAsk: number | null;
  compCount?: number | null;
  listingCount?: number | null;
  legacyLabel: string | null;
  /** Legacy backfill only. Never copied onto the public report. */
  payload: unknown;
};

export type TrendListing = {
  pullId: number;
  section: string | null;
  row: string | null;
  quantity: number | null;
  price: number | null;
  active: number | boolean | null;
};

export type TrendsGameSeed = {
  date: string;
  opponent: string;
  weekday: string;
  timeEt: string;
  type: string;
  demand: Demand | null;
  bookMedian: number | null;
  notes?: string;
  nationalTv?: boolean;
  /** Wizards win rate on the morning of the check, when we have one. */
  wizardsWinRate?: number | null;
  /** Ticketmaster event id from the book. The grid links with this. */
  tmEventId?: string | null;
  /** Book Sit / Sell / TBD. Missing means not flagged as keeping. */
  sitOrSell?: string;
  sold?: boolean;
  listedAsk?: number | null;
  /** What the sold pair actually brought after fees. */
  soldKeepTotal?: number | null;
};

export type TrendPoint = {
  date: string;
  daysOut: number;
  median: number;
  cheapest: number | null;
};

export type TrendsGame = {
  date: string;
  opponent: string;
  weekday: string;
  timeEt: string;
  type: string;
  daysOut: number | null;
  checks: number;
  series: TrendPoint[];
  latestMedian: number | null;
  latestCheapest: number | null;
  /** Percent change versus the check on or before 7 days earlier. Null when that check is missing. */
  change7d: number | null;
  /** Percent change from the first median to the latest. */
  changeSinceFirst: number | null;
  /** The price model's ask: the number to type today, per seat. The book and grid read this same ask. */
  ask: number | null;
  /** Chance the pair sells before tip at `ask`. */
  askChance: number | null;
  /** Expected pair cash after the fee at `ask`. */
  askExpected: number | null;
  keep: number | null;
  pair: number | null;
  projection: PriceProjection;
  /** Book choice. Sit means the seats stay out of the cash plan. */
  sitOrSell: string;
  sold: boolean;
  /** Cash already in from a sold pair. */
  banked: number;
  /** Candidate asks for the season cash plan. Empty when the game is sold or past. */
  offers: AskOffer[];
  /** Latest guaranteed payout logged for this game. */
  instantOffer: { total: number; perTicket: number; seen: string; seenAt: string } | null;
  /** ISO time of the newest similar-seat check for this game. */
  compsCheckedAt: string | null;
  /** Close to tip, every ask is expected to clear less than the instant offer. */
  takeInstant: boolean;
  /** Ticketmaster event id, when the book has one. */
  tmEventId: string | null;
  /** Today's section quote. Null after tip, for a placeholder, and before a price. */
  market: MarketQuote | null;
};

export type DaysOutBucket = {
  /** Midpoint of a 14-day bucket, in days before tip. */
  daysOut: number;
  /** Median of (that day's median / the game's first median). 1 means unchanged. */
  index: number;
  count: number;
};

export type TrendsReport = {
  today: string;
  section: string;
  row: string;
  seats: number[];
  band: string;
  firstCheck: string | null;
  lastCheck: string | null;
  /** ISO time of the newest similar-seat check across all games. */
  lastPulledAt: string | null;
  /** ISO time of the newest logged instant offer. */
  lastOfferAt: string | null;
  gamesWithChecks: number;
  games: TrendsGame[];
  daysOutCurve: DaysOutBucket[];
  /** Plain-language note. No fit internals. */
  modelNote: string;
  /** What the ask has learned from sold pairs and from his own sales. Null until something has moved. */
  learningNote: string | null;
  early: boolean;
  /** Cash already in, expected cash still out, and the chance of clearing the goal. */
  outlook: SeasonOutlook;
};

type Kind = keyof typeof RANK;

type Observation = {
  gameDate: string;
  etDate: string;
  pulledAt: string;
  opponent: string | null;
  median: number;
  cheapest: number | null;
  /** Comparable seats that day, when the pull saved a count. */
  supply: number | null;
  kind: Kind;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function payloadRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function money(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed == null || parsed <= 0) return null;
  return parsed;
}

/** Drop a cheap number that is the arena floor, not a similar seat. */
export function plausibleCheapest(cheapest: number | null, median: number): number | null {
  if (cheapest == null || cheapest <= 0 || median <= 0) return null;
  if (cheapest > median) return null;
  if (cheapest < median * CHEAPEST_FLOOR) return null;
  return roundMoney(cheapest);
}

function isBandLabel(label: string): boolean {
  const text = label.toLowerCase();
  return (
    text.includes("jt_median") ||
    text.includes("j-t median") ||
    text.includes("107/108/118/119")
  );
}

/**
 * Middle and cheapest of the same similar-seat pool the book uses.
 * One lone cheapest Section 107 Row P seat is left out.
 */
export function bandQuote(
  listings: readonly CompListing[],
): { median: number; cheapest: number; count: number } | null {
  const serious = listings.filter((listing) => {
    if (!isCompListing(listing)) return false;
    return typeof listing.price === "number" && Number.isFinite(listing.price) && listing.price > 0;
  });
  if (serious.length === 0) return null;

  const floor = Math.min(...serious.map((listing) => Math.round((listing.price ?? 0) * 100)));
  const atFloor = serious.filter((listing) => Math.round((listing.price ?? 0) * 100) === floor);
  let pool = serious;
  const lone = atFloor[0];
  if (
    atFloor.length === 1 &&
    lone &&
    extractSectionNumber(lone.section) === "107" &&
    normalizeRow(lone.row) === "P"
  ) {
    pool = serious.filter((listing) => listing !== lone);
  }
  const prices = pool
    .map((listing) => listing.price)
    .filter((price): price is number => typeof price === "number" && price > 0)
    .sort((a, b) => a - b);
  if (prices.length === 0) return null;
  const mid = Math.floor(prices.length / 2);
  const median =
    prices.length % 2 === 1 ? prices[mid] : ((prices[mid - 1] ?? 0) + (prices[mid] ?? 0)) / 2;
  const cheapest = prices[0];
  if (median == null || cheapest == null) return null;
  return { median: roundMoney(median), cheapest: roundMoney(cheapest), count: prices.length };
}

function toComp(row: TrendListing): CompListing {
  return {
    active: row.active === true || row.active === 1,
    section: row.section ?? undefined,
    row: row.row ?? undefined,
    quantity: row.quantity ?? undefined,
    price: row.price ?? undefined,
  };
}

function fromLegacy(pull: TrendPull): Observation | null {
  if (!pull.gameDate || !DAY.test(pull.etDate)) return null;
  const label = pull.legacyLabel ?? "";
  if (!isBandLabel(label)) return null;
  const payload = payloadRecord(pull.payload);
  const going = money(payload?.going_price);
  const floor = money(payload?.["107p_floor"]);
  const live = money(pull.liveAsk) ?? money(payload?.live_107_ask);
  const getIn = money(pull.getIn) ?? money(payload?.get_in);
  const median = going ?? live;
  if (median == null) return null;
  return {
    gameDate: pull.gameDate,
    etDate: pull.etDate,
    pulledAt: pull.pulledAt,
    opponent: pull.opponent,
    median,
    cheapest: plausibleCheapest(floor ?? getIn, median),
    supply: supplyOf(pull),
    kind: going != null ? "going" : "live",
  };
}

function observePull(pull: TrendPull, listings: readonly CompListing[]): Observation | null {
  if (!pull.gameDate || !DAY.test(pull.gameDate) || !DAY.test(pull.etDate)) return null;
  const quote = listings.length > 0 ? bandQuote(listings) : null;
  if (quote) {
    const partial = pull.compCount != null && listings.length < pull.compCount;
    return {
      gameDate: pull.gameDate,
      etDate: pull.etDate,
      pulledAt: pull.pulledAt,
      opponent: pull.opponent,
      median: quote.median,
      cheapest: quote.cheapest,
      supply: quote.count,
      kind: partial ? "partial" : "listings",
    };
  }
  if (pull.source === "apify") return null;
  if (pull.source === "legacy-box") return fromLegacy(pull);
  const median = money(pull.median);
  if (median == null) return null;
  return {
    gameDate: pull.gameDate,
    etDate: pull.etDate,
    pulledAt: pull.pulledAt,
    opponent: pull.opponent,
    median,
    cheapest: plausibleCheapest(money(pull.getIn), median),
    supply: supplyOf(pull),
    kind: "column",
  };
}

function supplyOf(pull: TrendPull): number | null {
  const count = pull.compCount ?? pull.listingCount;
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
  return Math.round(count);
}

/**
 * A repeated identical "live" median is a carried snapshot when the game also
 * has a real moving median. Keep the first time that dollar shows up.
 */
function dropCarriedLive(rows: readonly Observation[]): Observation[] {
  const byGame = new Map<string, Observation[]>();
  for (const row of rows) {
    const list = byGame.get(row.gameDate) ?? [];
    list.push(row);
    byGame.set(row.gameDate, list);
  }
  const kept: Observation[] = [];
  for (const list of byGame.values()) {
    const hasFresher = list.some((row) => row.kind !== "live");
    const seen = new Set<number>();
    const sorted = list
      .slice()
      .sort((a, b) => a.etDate.localeCompare(b.etDate) || a.pulledAt.localeCompare(b.pulledAt));
    for (const row of sorted) {
      if (row.kind === "live" && hasFresher) {
        const key = Math.round(row.median);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      kept.push(row);
    }
  }
  return kept;
}

function prefer(current: Observation, next: Observation): Observation {
  const currentRank = RANK[current.kind];
  const nextRank = RANK[next.kind];
  const winner =
    nextRank > currentRank
      ? next
      : currentRank > nextRank
        ? current
        : current.pulledAt <= next.pulledAt
          ? next
          : current;
  const other = winner === current ? next : current;
  const cheapest = winner.cheapest ?? other.cheapest;
  const supply = winner.supply ?? other.supply;
  if (cheapest === winner.cheapest && supply === winner.supply) return winner;
  return { ...winner, cheapest, supply };
}

function onePerDay(rows: readonly Observation[]): Map<string, Observation> {
  const days = new Map<string, Observation>();
  for (const row of rows) {
    const key = `${row.gameDate}|${row.etDate}`;
    const existing = days.get(key);
    days.set(key, existing ? prefer(existing, row) : row);
  }
  return days;
}

function percent(from: number, to: number): number | null {
  if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(to)) return null;
  return Math.round(((to - from) / from) * 1000) / 10;
}

function addDays(ymd: string, days: number): string {
  const time = Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

function change7d(series: readonly TrendPoint[]): number | null {
  const last = series[series.length - 1];
  if (!last) return null;
  const target = addDays(last.date, -7);
  let prior: TrendPoint | null = null;
  for (const point of series) {
    if (point.date <= target) prior = point;
  }
  if (!prior) return null;
  return percent(prior.median, last.median);
}

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left == null || right == null) return null;
  return (left + right) / 2;
}

function daysOutCurve(games: readonly TrendsGame[]): DaysOutBucket[] {
  const buckets = new Map<number, number[]>();
  for (const game of games) {
    const first = game.series[0]?.median;
    if (first == null || first <= 0) continue;
    for (const point of game.series) {
      if (point.daysOut < 0) continue;
      const start = Math.floor(point.daysOut / 14) * 14;
      const list = buckets.get(start) ?? [];
      list.push(point.median / first);
      buckets.set(start, list);
    }
  }
  const curve: DaysOutBucket[] = [];
  for (const [start, values] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    if (values.length < 3) continue;
    const index = medianOf(values);
    if (index == null) continue;
    curve.push({
      daysOut: start + 7,
      index: Math.round(index * 1000) / 1000,
      count: values.length,
    });
  }
  return curve;
}

function emptyProjection(sentence = NOT_ENOUGH_DATA): PriceProjection {
  return {
    enough: false,
    price: null,
    low: null,
    high: null,
    sentence,
    early: false,
    todayPrice: null,
    todayLow: null,
    todayHigh: null,
    suggestion: null,
  };
}

function marketRow(
  seed: TrendsGameSeed,
  point: { date: string; daysOut: number; median: number; supply: number | null; instantPerTicket: number | null },
): MarketRow {
  return {
    gameDate: seed.date,
    snapshotDate: point.date,
    daysOut: point.daysOut,
    median: point.median,
    tier: opponentTier(seed.opponent, seed.demand),
    weekend: isWeekendGame(seed.weekday, seed.date),
    nationalTv: isNationalTv(seed.notes, seed.nationalTv),
    winRate: seed.wizardsWinRate ?? null,
    supply: point.supply,
    instantPerTicket: point.instantPerTicket,
    weekday: seed.weekday,
    tip: tipBucket(seed.timeEt),
    preseason: seed.type === "preseason",
  };
}

export function buildTrendsReport(input: {
  today: string;
  games: readonly TrendsGameSeed[];
  pulls: readonly TrendPull[];
  listings: readonly TrendListing[];
  section?: string;
  row?: string;
  seats?: number[];
  breakEven?: number;
  cushion?: number;
  instantOffers?: readonly LoggedInstantOffer[];
  ownSales?: readonly OwnSale[];
}): TrendsReport {
  return assembleTrends(input);
}

/** Same cleaned rows the trends page fits, so a saved cron fit matches the page. */
export function cleanedMarketRows(input: {
  today: string;
  games: readonly TrendsGameSeed[];
  pulls: readonly TrendPull[];
  listings: readonly TrendListing[];
  instantOffers?: readonly LoggedInstantOffer[];
}): MarketRow[] {
  return marketGames(input).market;
}

export function cashGamesFor(
  games: readonly TrendsGame[],
  keeping: (game: TrendsGame) => boolean,
): CashGame[] {
  return games.map((game) => ({
    date: game.date,
    opponent: game.opponent,
    keeping: keeping(game),
    sold: game.sold,
    banked: game.banked,
    offers: game.offers,
  }));
}

/** Vanished comparable pairs. Possible sales, not sure ones. */
export function proxySales(pulls: readonly TrendPull[], listings: readonly TrendListing[]): ProbableSale[] {
  return detectLikelySales(compSnaps(pulls, listings));
}

/**
 * Same-day section 107 boards and how those pairs ended, for the quote to learn from.
 * Pulls after `today` are left out, so a past day is not priced with later sales.
 */
export function learningEvidence(
  pulls: readonly TrendPull[],
  listings: readonly TrendListing[],
  today: string,
): { boards: QuoteListing[][]; outcomes: SaleOutcomeRow[]; snaps: readonly CompSnap[] } {
  const snaps = compSnaps(pulls, listings);
  const groups = new Map<string, QuoteListing[]>();
  for (const snap of snaps) {
    if (snap.section !== "107" || snap.daysOut < 0 || snap.etDate > today) continue;
    const key = `${snap.gameDate}|${snap.etDate}|${snap.pulledAt}`;
    const list = groups.get(key) ?? [];
    list.push({
      section: snap.section,
      row: snap.row,
      quantity: snap.quantity,
      price: snap.price,
      active: true,
    });
    groups.set(key, list);
  }
  return { boards: [...groups.values()], outcomes: saleOutcomeRows(snaps, today), snaps };
}

type MarketInput = {
  today: string;
  games: readonly TrendsGameSeed[];
  pulls: readonly TrendPull[];
  listings: readonly TrendListing[];
  instantOffers?: readonly LoggedInstantOffer[];
  ownSales?: readonly OwnSale[];
};

/** Per-game series and the cleaned market rows. The refit needs only this part. */
function marketGames(input: MarketInput): {
  seeds: Map<string, TrendsGameSeed>;
  games: TrendsGame[];
  market: MarketRow[];
  latestSupply: Map<string, number | null>;
} {
  const listingsByPull = new Map<number, CompListing[]>();
  for (const row of input.listings) {
    const list = listingsByPull.get(row.pullId) ?? [];
    list.push(toComp(row));
    listingsByPull.set(row.pullId, list);
  }

  const observed: Observation[] = [];
  for (const pull of input.pulls) {
    const row = observePull(pull, listingsByPull.get(pull.id) ?? []);
    if (row) observed.push(row);
  }
  const daily = onePerDay(dropCarriedLive(observed));
  const byGame = new Map<string, Observation[]>();
  for (const row of daily.values()) {
    const list = byGame.get(row.gameDate) ?? [];
    list.push(row);
    byGame.set(row.gameDate, list);
  }

  const seeds = new Map<string, TrendsGameSeed>();
  for (const game of input.games) {
    if (DAY.test(game.date)) seeds.set(game.date, game);
  }
  for (const [gameDate, rows] of byGame) {
    if (seeds.has(gameDate)) continue;
    const opponent = rows.find((row) => row.opponent)?.opponent ?? "Home game";
    seeds.set(gameDate, {
      date: gameDate,
      opponent,
      weekday: "",
      timeEt: "",
      type: "",
      demand: null,
      bookMedian: null,
    });
  }

  const market: MarketRow[] = [];
  const latestSupply = new Map<string, number | null>();
  const games: TrendsGame[] = [];
  for (const seed of seeds.values()) {
    const rows = (byGame.get(seed.date) ?? [])
      .slice()
      .sort((a, b) => a.etDate.localeCompare(b.etDate) || a.pulledAt.localeCompare(b.pulledAt));
    const series: TrendPoint[] = [];
    for (const row of rows) {
      const pointDays = daysUntil(seed.date, row.etDate);
      if (pointDays == null) continue;
      series.push({
        date: row.etDate,
        daysOut: pointDays,
        median: roundMoney(row.median),
        cheapest: row.cheapest == null ? null : roundMoney(row.cheapest),
      });
      // The fit only reads full listing pulls (Oct 8 on). Older readings are a
      // different measure (hand-collected middles, get-ins, a 50-listing cap)
      // and sit far below the same games' later prices, which the fit would
      // otherwise read as prices climbing toward tip.
      if (pointDays >= 0 && row.kind === "listings") {
        market.push(
          marketRow(seed, {
            date: row.etDate,
            daysOut: pointDays,
            median: row.median,
            supply: row.supply,
            instantPerTicket: offerAsOf(input.instantOffers ?? [], seed.date, row.etDate)?.perTicket ?? null,
          }),
        );
        latestSupply.set(seed.date, row.supply);
      }
    }
    const compsCheckedAt = rows.length > 0 ? rows[rows.length - 1]!.pulledAt : null;
    const daysOut = daysUntil(seed.date, input.today);
    const latest = series[series.length - 1] ?? null;
    const first = series[0] ?? null;
    let latestCheapest: number | null = null;
    for (let index = series.length - 1; index >= 0; index -= 1) {
      const cheapest = series[index]?.cheapest;
      if (cheapest != null) {
        latestCheapest = cheapest;
        break;
      }
    }
    games.push({
      date: seed.date,
      opponent: seed.opponent,
      weekday: seed.weekday,
      timeEt: seed.timeEt,
      type: seed.type,
      daysOut,
      checks: series.length,
      series,
      latestMedian: latest?.median ?? null,
      latestCheapest,
      change7d: change7d(series),
      changeSinceFirst: first && latest ? percent(first.median, latest.median) : null,
      ask: null,
      askChance: null,
      askExpected: null,
      keep: null,
      pair: null,
      projection: daysOut == null ? emptyProjection() : emptyProjection(NOT_ENOUGH_DATA),
      sitOrSell: seed.sitOrSell ?? "",
      sold: seed.sold === true,
      banked: !seed.sold
        ? 0
        : seed.soldKeepTotal != null && seed.soldKeepTotal >= 0
          ? seed.soldKeepTotal
          : seed.listedAsk != null && seed.listedAsk > 0
            ? pairFromTypeIn(seed.listedAsk)
            : 0,
      offers: [],
      instantOffer: loggedFloor(input.instantOffers ?? [], seed.date, input.today),
      takeInstant: false,
      compsCheckedAt,
      tmEventId: seed.tmEventId ?? null,
      market: null,
    });
  }

  return { seeds, games, market, latestSupply };
}

/**
 * The one model ask for a game: the season plan's leaned ask for a for-sale
 * game, else the most-expected-cash offer (Sit games, so the price is ready if
 * he flips one). None for sold or played games.
 */
export function modelAskFor(
  game: Pick<TrendsGame, "date" | "sold" | "daysOut" | "offers">,
  outlook: Pick<SeasonOutlook, "asks">,
): AskOffer | null {
  if (game.sold || (game.daysOut != null && game.daysOut < 0)) return null;
  return outlook.asks[game.date] ?? bestExpectedOffer(game.offers);
}

/** Model ask per game date, the compact form the book reads. */
export function modelAsksOf(report: Pick<TrendsReport, "games">): Record<string, ModelAsk> {
  const out: Record<string, ModelAsk> = {};
  for (const game of report.games) {
    if (game.ask == null || game.ask <= 0) continue;
    const market = game.market;
    out[game.date] = {
      ask: game.ask,
      chance: game.askChance,
      expected: game.askExpected,
      allIn: market?.allIn ?? null,
      low: market?.low ?? null,
      high: market?.high ?? null,
      sectionCount: market?.sectionCount ?? null,
      neighborCount: market?.neighborCount ?? null,
      cheapest107: market?.cheapest107 ?? null,
      delta: market?.delta ?? null,
      fair: market?.fair ?? null,
      curve: market?.curve ?? null,
      learned: market?.learned ?? null,
    };
  }
  return out;
}

/** Latest full comp board on or before today. A partial pull (fewer rows than it counted) is skipped. */
function latestBoards(
  pulls: readonly TrendPull[],
  listings: readonly TrendListing[],
  today: string,
): Map<string, { listings: TrendListing[]; daysOut: number; median: number | null; count: number | null }> {
  const byPull = new Map<number, TrendListing[]>();
  for (const row of listings) {
    const list = byPull.get(row.pullId) ?? [];
    list.push(row);
    byPull.set(row.pullId, list);
  }
  const byGame = new Map<string, TrendPull[]>();
  for (const pull of pulls) {
    if (!pull.gameDate || !DAY.test(pull.etDate) || pull.etDate > today || pull.source === "apify") continue;
    const list = byGame.get(pull.gameDate) ?? [];
    list.push(pull);
    byGame.set(pull.gameDate, list);
  }
  const out = new Map<string, { listings: TrendListing[]; daysOut: number; median: number | null; count: number | null }>();
  for (const [gameDate, rows] of byGame) {
    const ordered = rows
      .slice()
      .sort((a, b) => b.etDate.localeCompare(a.etDate) || b.pulledAt.localeCompare(a.pulledAt));
    for (const pull of ordered) {
      const daysOut = daysUntil(gameDate, pull.etDate);
      if (daysOut == null || daysOut < 0) continue;
      const board = (byPull.get(pull.id) ?? []).filter((row) => isQuoteListing(row));
      const partial = pull.compCount != null && board.length > 0 && board.length < pull.compCount;
      if (partial) continue;
      if (board.length > 0) {
        out.set(gameDate, { listings: board, daysOut, median: null, count: null });
        break;
      }
      if (pull.median != null && pull.median > 0) {
        out.set(gameDate, { listings: [], daysOut, median: pull.median, count: pull.compCount ?? null });
        break;
      }
    }
  }
  return out;
}

function assembleTrends(
  input: MarketInput & {
    section?: string;
    row?: string;
    seats?: number[];
    breakEven?: number;
    cushion?: number;
  },
): TrendsReport {
  const { seeds, games, market } = marketGames(input);
  const evidence = learningEvidence(input.pulls, input.listings, input.today);
  const factors = learnQuote({
    rows: market,
    today: input.today,
    boards: evidence.boards,
    outcomes: evidence.outcomes,
    snaps: evidence.snaps,
    ownSales: input.ownSales,
  });
  const boards = latestBoards(input.pulls, input.listings, input.today);
  for (const game of games) {
    const seed = seeds.get(game.date);
    const past = game.daysOut != null && game.daysOut < 0;
    if (past) {
      game.projection = emptyProjection("");
      continue;
    }
    // A placeholder slot (no opponent yet) is not a game to price from similar games.
    if (!seed || game.daysOut == null || isPlaceholderOpponent(seed.opponent) || game.sold) continue;
    const board = boards.get(game.date);
    const hasRows = (board?.listings.length ?? 0) > 0;
    const quoted = quoteGame({
      listings: board?.listings ?? [],
      daysOut: game.daysOut,
      compDaysOut: board?.daysOut ?? game.series[game.series.length - 1]?.daysOut ?? game.daysOut,
      opponent: seed.opponent,
      demand: seed.demand,
      weekday: seed.weekday,
      date: seed.date,
      timeEt: seed.timeEt,
      type: seed.type,
      notes: seed.notes,
      nationalTv: seed.nationalTv,
      listedAsk: seed.listedAsk ?? null,
      summaryMedian: hasRows ? null : (board?.median ?? game.latestMedian),
      summaryCount: hasRows ? null : (board?.count ?? null),
      factors,
    });
    game.market = quoted;
    const offer: AskOffer = {
      ask: quoted.seller,
      chance: quoted.saleChance,
      pair: pairFromTypeIn(quoted.seller),
      expected: quoted.expected,
    };
    const guarded = offersNearTip([offer], game.instantOffer?.total ?? null, game.daysOut);
    // Keep the quote even when the instant offer wins, so the grid still has a list price.
    game.offers = [offer];
    game.takeInstant = guarded.takeInstant;
    game.projection = {
      enough: true,
      price: quoted.tip,
      low: quoted.low,
      high: quoted.high,
      sentence: quoted.sentence,
      early: factors.source === "prior" && !quoted.usedComps,
      todayPrice: quoted.seller,
      todayLow: quoted.low,
      todayHigh: quoted.high,
      suggestion: suggestionFromOffer(offer),
    };
  }

  const planOptions = {
    breakEven: input.breakEven ?? SEASON_COST_DEFAULT,
    cushion: input.cushion ?? SEASON_CUSHION_DEFAULT,
  };
  const cash = cashGamesFor(games, (game) => game.sitOrSell === "Sit");
  const outlook = planSeason(cash, planOptions);
  for (const game of games) {
    if (game.sold) {
      game.projection = { ...game.projection, suggestion: soldSuggestion(game.banked) };
      continue;
    }
    if (game.sitOrSell === "Sit") {
      const flipped = planSeason(withKeeping(cash, game.date, false), planOptions);
      game.projection = { ...game.projection, suggestion: sitSuggestion(keepingSentence(outlook, flipped, true)) };
      continue;
    }
    if (game.takeInstant && game.instantOffer) {
      game.projection = {
        ...game.projection,
        suggestion: takeInstantSuggestion(game.instantOffer.total, game.instantOffer.perTicket),
      };
      continue;
    }
    const chosen = outlook.asks[game.date];
    if (!chosen) continue;
    game.projection = { ...game.projection, suggestion: suggestionFromOffer(chosen) };
  }
  for (const game of games) {
    const offer = modelAskFor(game, outlook);
    if (!offer) continue;
    game.ask = offer.ask;
    game.askChance = offer.chance;
    game.askExpected = offer.expected;
    game.keep = keepFromTypeIn(offer.ask);
    game.pair = pairFromTypeIn(offer.ask);
  }

  games.sort((a, b) => a.date.localeCompare(b.date) || a.opponent.localeCompare(b.opponent));

  let firstCheck: string | null = null;
  let lastCheck: string | null = null;
  let gamesWithChecks = 0;
  for (const game of games) {
    if (game.checks === 0) continue;
    gamesWithChecks += 1;
    const start = game.series[0]?.date ?? null;
    const end = game.series[game.series.length - 1]?.date ?? null;
    if (start && (firstCheck == null || start < firstCheck)) firstCheck = start;
    if (end && (lastCheck == null || end > lastCheck)) lastCheck = end;
  }

  return {
      today: input.today,
      section: input.section ?? "107",
      row: input.row ?? "P",
      seats: input.seats ?? [1, 2],
      band: SIMILAR_SEATS,
      firstCheck,
      lastCheck,
      lastPulledAt: latestOf(games.map((g) => g.compsCheckedAt)),
      lastOfferAt: latestOf((input.instantOffers ?? []).map((o) => o.observedAt)),
      gamesWithChecks,
      games,
      daysOutCurve: daysOutCurve(games),
      modelNote: modelExplainer(),
      learningNote: factors.learned,
      early: factors.source === "prior",
      outlook,
  };
}

function loggedFloor(
  offers: readonly LoggedInstantOffer[],
  gameDate: string,
  today: string,
): TrendsGame["instantOffer"] {
  const offer = offerAsOf(offers, gameDate, today);
  if (!offer) return null;
  return { total: offer.total, perTicket: offer.perTicket, seen: offer.observedAt.slice(0, 10), seenAt: offer.observedAt };
}

// One refit asks for the same snaps three times (fit, snapshot, likely sales). They are a
// pure function of the two arrays, so keep the last result per listings array.
const snapCache = new WeakMap<readonly TrendListing[], { pulls: readonly TrendPull[]; snaps: readonly CompSnap[] }>();

function compSnaps(pulls: readonly TrendPull[], listings: readonly TrendListing[]): readonly CompSnap[] {
  const cached = snapCache.get(listings);
  if (cached?.pulls === pulls) return cached.snaps;
  const snaps = buildCompSnaps(pulls, listings);
  snapCache.set(listings, { pulls, snaps });
  return snaps;
}

function buildCompSnaps(pulls: readonly TrendPull[], listings: readonly TrendListing[]): CompSnap[] {
  const pullById = new Map(pulls.map((pull) => [pull.id, pull]));
  const byPull = new Map<number, TrendListing[]>();
  for (const row of listings) {
    const list = byPull.get(row.pullId) ?? [];
    list.push(row);
    byPull.set(row.pullId, list);
  }
  const snaps: CompSnap[] = [];
  for (const [pullId, rows] of byPull) {
    const pull = pullById.get(pullId);
    if (!pull?.gameDate || !DAY.test(pull.etDate)) continue;
    const daysOut = daysUntil(pull.gameDate, pull.etDate);
    if (daysOut == null) continue;
    const comps = rows.map(toComp);
    const quote = bandQuote(comps);
    for (const row of rows) {
      const comp = toComp(row);
      if (!isCompListing(comp) || typeof comp.price !== "number" || comp.price <= 0) continue;
      snaps.push({
        gameDate: pull.gameDate,
        etDate: pull.etDate,
        pulledAt: pull.pulledAt,
        daysOut,
        section: extractSectionNumber(comp.section) ?? "",
        row: normalizeRow(comp.row) ?? "",
        quantity: comp.quantity ?? 0,
        price: comp.price,
        supply: quote?.count ?? null,
        median: quote?.median ?? null,
      });
    }
  }
  return snaps;
}

