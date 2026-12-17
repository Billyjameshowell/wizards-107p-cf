import { useEffect, useMemo, useState } from "react";
import { roundMoney, type Book } from "@shared/book";
import { latestOf } from "@shared/freshness";
import {
  monthlyStatus,
  type MonthStatus,
  type SeasonStatus,
  type TrackTone,
} from "@shared/monthly-status";
import { etYmd } from "@shared/pricing";
import { Fact, HowThisWorks, Loading, Message, PageShell } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { money } from "@/lib/money";

const TONE_CLASS: Record<TrackTone, string> = {
  "on-track": "border-transparent bg-emerald-700 text-white",
  close: "border-transparent bg-amber-700 text-white",
  behind: "border-transparent bg-red-700 text-white",
  none: "border-transparent bg-secondary text-secondary-foreground",
};

function badgeText(month: MonthStatus): string {
  if (month.sell === 0) return "No sales";
  if (month.tone === "none") return "No price";
  if (month.tone === "on-track") return "On track";
  if (month.tone === "close") return "Close";
  return "Behind";
}

function seasonBadge(tone: TrackTone): string {
  if (tone === "on-track") return "On track";
  if (tone === "close") return "Close";
  if (tone === "behind") return "Behind";
  return "No goal";
}

function coveredWords(month: MonthStatus): string {
  if (month.banked > 0 && month.stillPossible > 0) {
    return `${money(month.banked)} is in and ${money(month.stillPossible)} more is still possible`;
  }
  if (month.stillPossible > 0) return `${money(month.stillPossible)} is still possible`;
  return `${money(month.banked)} is in`;
}

function monthSentence(month: MonthStatus, goal: number): string {
  if (month.games === 0) return "No home games this month.";
  if (month.sell === 0) return "No Sell games this month.";
  if (!(month.target > 0)) {
    return `No price on these Sell games yet, so this month has no share of the ${money(goal)}.`;
  }
  const label = badgeText(month);
  const share = `this month's ${money(month.target)} share of the ${money(goal)}`;
  if (month.tone === "on-track") {
    return `${label}. ${coveredWords(month)}, which covers ${share}.`;
  }
  const short = money(roundMoney(month.target - month.covered));
  return `${label}. ${coveredWords(month)}, ${short} short of ${share}.`;
}

function unpricedNote(count: number): string {
  const games = count === 1 ? "1 sell game has" : `${count} sell games have`;
  return `${games} no price left on the book. This share uses games with a price or a sale.`;
}

function TrackBadge({ tone, label }: { tone: TrackTone; label: string }) {
  return <Badge className={TONE_CLASS[tone]}>{label}</Badge>;
}

function CountFacts({
  listedOrSold,
  sell,
  sold,
  expired,
  removed,
  waiting,
  other,
  sitListed,
}: {
  listedOrSold: number;
  sell: number;
  sold: number;
  expired: number;
  removed: number;
  waiting: number;
  other: number;
  sitListed: number;
}) {
  return (
    <>
      <Fact label="Listed or sold" value={sell > 0 ? `${listedOrSold} of ${sell}` : "—"} />
      <Fact label="Sold" value={String(sold)} />
      {expired > 0 ? <Fact label="Didn't sell" value={String(expired)} tone="text-sell-ink" /> : null}
      {removed > 0 ? <Fact label="Taken down" value={String(removed)} tone="text-sell-ink" /> : null}
      {waiting > 0 ? <Fact label="Not listed yet" value={String(waiting)} /> : null}
      {sitListed > 0 ? <Fact label="Sit, still listed" value={String(sitListed)} /> : null}
      {other > 0 ? <Fact label="Not decided" value={String(other)} /> : null}
    </>
  );
}

function SeasonCard({ status }: { status: SeasonStatus }) {
  const progress = status.target > 0 ? Math.min(100, (status.covered / status.target) * 100) : 0;
  const spare = status.gap > 0 ? `${money(status.gap)} over the ${money(status.target)} goal` : null;
  const short = status.gap < 0 ? `${money(Math.abs(status.gap))} short of the ${money(status.target)} goal` : null;
  const meet = status.gap === 0 ? `which meets the ${money(status.target)} goal` : null;
  const lead =
    status.stillPossible > 0
      ? `${money(status.banked)} is in, and ${money(status.stillPossible)} more is still possible. Together that's ${money(status.covered)}`
      : `${money(status.banked)} is in`;
  const ending = spare ?? short ?? meet;
  return (
    <Card className="gap-4 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-semibold text-navy">Season</h2>
        <TrackBadge tone={status.tone} label={seasonBadge(status.tone)} />
      </div>
      <p className="text-sm text-muted-foreground">
        {status.games} home {status.games === 1 ? "game" : "games"} · Sit {status.sit} · Sell {status.sell}
      </p>
      <div>
        <p className="text-sm text-muted-foreground">In or still possible</p>
        <p className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-3xl font-semibold tabular-nums tracking-tight text-navy">{money(status.covered)}</span>
          <span className="text-sm text-muted-foreground">of the {money(status.target)} goal</span>
        </p>
      </div>
      <Progress value={progress} aria-label="Season cash toward the goal" className="h-2" />
      <p className="text-sm text-muted-foreground">
        {lead}
        {ending ? `, ${ending}.` : "."}
      </p>
      <dl className="grid grid-cols-2 gap-3">
        <CountFacts
          listedOrSold={status.listedOrSold}
          sell={status.sell}
          sold={status.sold}
          expired={status.expired}
          removed={status.removed}
          waiting={status.waiting}
          other={status.other}
          sitListed={status.sitListed}
        />
      </dl>
      <dl className="grid grid-cols-2 gap-3 border-t pt-3">
        <Fact label="In so far" value={money(status.banked)} />
        <Fact label="Still possible" value={money(status.stillPossible)} />
      </dl>
    </Card>
  );
}

function MonthCard({ month, goal, basis }: { month: MonthStatus; goal: number; basis: SeasonStatus["basis"] }) {
  const progress = month.target > 0 ? Math.min(100, (month.covered / month.target) * 100) : 0;
  return (
    <Card className="gap-4 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-semibold text-navy">{month.label}</h2>
        <TrackBadge tone={month.tone} label={badgeText(month)} />
      </div>
      <p className="text-sm text-muted-foreground">
        {month.games} home {month.games === 1 ? "game" : "games"} · Sit {month.sit} · Sell {month.sell}
      </p>
      {month.sell > 0 ? (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <CountFacts
              listedOrSold={month.listedOrSold}
              sell={month.sell}
              sold={month.sold}
              expired={month.expired}
              removed={month.removed}
              waiting={month.waiting}
              other={month.other}
              sitListed={month.sitListed}
            />
          </dl>
          <dl className="grid grid-cols-2 gap-3 border-t pt-3">
            <Fact label="In so far" value={money(month.banked)} />
            <Fact label="Still possible" value={money(month.stillPossible)} />
            <Fact label="This month's share" value={money(month.target)} />
          </dl>
          {month.target > 0 ? (
            <Progress value={progress} aria-label={`${month.label} progress toward its share`} className="h-1.5" />
          ) : null}
        </>
      ) : null}
      <p className="text-sm leading-snug text-muted-foreground">{monthSentence(month, goal)}</p>
      {basis === "cash" && month.unpriced > 0 && month.target > 0 ? (
        <p className="text-sm leading-snug text-muted-foreground">{unpricedNote(month.unpriced)}</p>
      ) : null}
    </Card>
  );
}

export function StatusPage() {
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Season status · Wizards 107P";
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/book")
      .then((res) => {
        if (!res.ok) throw new Error("Could not load the book");
        return res.json() as Promise<Book>;
      })
      .then((data) => {
        if (!cancelled) setBook(data);
      })
      .catch(() => {
        if (!cancelled) setError("The book is unavailable right now. Try again in a minute.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <Message title="Season status" body={error} />;
  if (!book) return <Loading label="Opening season status" />;
  return <StatusView book={book} />;
}

function StatusView({ book }: { book: Book }) {
  const today = useMemo(() => etYmd(new Date()), []);
  const status = useMemo(
    () => monthlyStatus(book.games, today, book.season_cost),
    [book, today],
  );

  return (
    <PageShell
      title="Season status"
      current="status"
      subtitle={`Section ${book.section}, Row ${book.row} · October 2026 through April 2027`}
      updatedAt={latestOf(book.games.map((game) => game.comp_checked_at))}
    >
      <SeasonCard status={status} />
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {status.months.map((month) => (
          <MonthCard key={month.key} month={month} goal={status.target} basis={status.basis} />
        ))}
      </div>
      <HowThisWorks>
        <p>
          Each card is one month of home games. Sit is a game you're going to. Sell is a game meant to be sold.           Listed
          or sold counts Sell games on Ticketmaster right now plus Sell games already sold. Didn't sell is a Sell game
          whose night has passed. Taken down is a listing pulled before the game. A Sit game that is still listed is
          shown on its own. Its price stays out of the split.
        </p>
        <p>
          In so far is what you keep from sales. Still possible is what's left on games that haven't tipped: the price
          they're listed at now, or the ask on the book if they aren't listed yet.           You keep 95% of the price typed into
          Account Manager. The pair is that amount for each of the two seats.
        </p>
        <p>
          The {money(book.season_cost)} season cost is split across the months by those amounts. A month that has
          already finished is on track when the money in covers its share. This month and later months also count what's
          still possible. Green means the share is covered. Amber means at least 80% of the share is covered, with some
          still to go. Red means less than 80% is covered. A game with no price and no sale is left out of the split,
          and the card still counts it.
        </p>
      </HowThisWorks>
    </PageShell>
  );
}
