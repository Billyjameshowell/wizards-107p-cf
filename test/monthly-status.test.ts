import { describe, expect, it } from "vitest";
import fixture from "./fixtures/monthly-status.json";
import { pairFromTypeIn, type Game } from "../src/shared/book";
import { CLOSE_OF_SHARE, monthlyStatus, SEASON_MONTHS, type MonthStatus } from "../src/shared/monthly-status";

const games = fixture as Game[];
const TODAY = "2026-12-17";

function month(status: { months: MonthStatus[] }, key: string): MonthStatus {
  const found = status.months.find((item) => item.key === key);
  if (!found) throw new Error(`missing ${key}`);
  return found;
}

function game(over: Partial<Game>): Game {
  return {
    date: "2026-12-22",
    weekday: "Tue",
    time_et: "7:00 PM",
    opponent: "Toronto Raptors",
    type: "regular",
    sit_or_sell: "Sell",
    advised_ask: null,
    cash_both_after_fee: null,
    listed: false,
    listed_ask: null,
    sold: false,
    notes: "",
    ticketdata_url: null,
    ...over,
  };
}

describe("monthlyStatus", () => {
  const status = monthlyStatus(games, TODAY, 6000);

  it("always includes October through April, and rolls the fixture", () => {
    expect(status.months.map((item) => item.key).slice(0, 7)).toEqual([...SEASON_MONTHS]);
    expect(status.basis).toBe("cash");
    expect(status.games).toBe(11);
    expect(status.sit).toBe(2);
    expect(status.sell).toBe(8);
    expect(status.other).toBe(1);
    expect(status.listed).toBe(1);
    expect(status.sold).toBe(1);
    expect(status.listedOrSold).toBe(2);
    expect(status.expired).toBe(2);
    expect(status.removed).toBe(1);
    expect(status.waiting).toBe(3);
    expect(status.banked).toBe(200);
    expect(status.stillPossible).toBe(760);
    expect(status.covered).toBe(960);
    expect(status.target).toBe(6000);
    expect(status.tone).toBe("behind");

    const oct = month(status, "2026-10");
    expect(oct.when).toBe("past");
    expect(oct.games).toBe(3);
    expect(oct.sit).toBe(1);
    expect(oct.sell).toBe(2);
    expect(oct.listedOrSold).toBe(1);
    expect(oct.sold).toBe(1);
    expect(oct.expired).toBe(1);
    expect(oct.removed).toBe(0);
    expect(oct.banked).toBe(200);
    expect(oct.stillPossible).toBe(0);
    expect(oct.unpriced).toBe(1);
    expect(oct.target).toBe(1250);
    expect(oct.tone).toBe("behind");

    const nov = month(status, "2026-11");
    expect(nov.removed).toBe(1);
    expect(nov.expired).toBe(0);
    expect(nov.listedOrSold).toBe(0);
    expect(nov.sell).toBe(1);
    expect(nov.target).toBe(0);
    expect(nov.tone).toBe("none");

    const dec = month(status, "2026-12");
    expect(dec.when).toBe("current");
    expect(dec.listed).toBe(1);
    expect(dec.expired).toBe(1);
    expect(dec.waiting).toBe(1);
    expect(dec.listedOrSold).toBe(1);
    expect(dec.sell).toBe(3);
    expect(dec.banked).toBe(0);
    expect(dec.stillPossible).toBe(570);
    expect(dec.target).toBe(3562.5);
    expect(dec.tone).toBe("behind");

    const jan = month(status, "2027-01");
    expect(jan.when).toBe("future");
    expect(jan.waiting).toBe(1);
    expect(jan.stillPossible).toBe(190);
    expect(jan.target).toBe(1187.5);

    expect(month(status, "2027-02").unpriced).toBe(1);
    expect(month(status, "2027-02").tone).toBe("none");
    expect(month(status, "2027-03").other).toBe(1);
    expect(month(status, "2027-03").tone).toBe("none");
    expect(month(status, "2027-04").games).toBe(0);
    expect(month(status, "2027-04").tone).toBe("none");
  });

  it("makes month shares add up to the $6,000 goal", () => {
    const total = status.months.reduce((sum, item) => sum + item.target, 0);
    expect(Math.round(total * 100) / 100).toBe(6000);
  });

  it("ignores Sit cash, and a removal email inside an expired note", () => {
    expect(month(status, "2026-10").banked).toBe(200);
    expect(month(status, "2026-10").removed).toBe(0);
  });

  it("calls a past month on track only from money already in", () => {
    const out = monthlyStatus(
      [
        game({ date: "2026-10-10", sold: true, sold_keep_total: 4000, cash_both_after_fee: 4000 }),
        game({ date: "2026-12-22", cash_both_after_fee: 4000 }),
      ],
      TODAY,
      6000,
    );
    const oct = month(out, "2026-10");
    const dec = month(out, "2026-12");
    expect(oct.when).toBe("past");
    expect(oct.banked).toBe(4000);
    expect(oct.stillPossible).toBe(0);
    expect(oct.target).toBe(3000);
    expect(oct.tone).toBe("on-track");
    expect(dec.stillPossible).toBe(4000);
    expect(dec.target).toBe(3000);
    expect(dec.tone).toBe("on-track");
    expect(out.covered).toBe(8000);
    expect(out.tone).toBe("on-track");
  });

  it("does not treat a stale listed flag on a past game as still listed", () => {
    const out = monthlyStatus(
      [game({ date: "2026-10-30", listed: true, listed_ask: 80, notes: "" })],
      TODAY,
      6000,
    );
    const oct = month(out, "2026-10");
    expect(oct.listed).toBe(0);
    expect(oct.expired).toBe(1);
    expect(oct.stillPossible).toBe(0);
    expect(oct.weight).toBe(pairFromTypeIn(80));
    expect(oct.banked).toBe(0);
    expect(oct.tone).toBe("behind");
  });

  it("uses the current list price for a listed game and the book ask for one not listed yet", () => {
    const out = monthlyStatus(
      [
        game({ date: "2026-12-22", listed: true, listed_ask: 49 }),
        game({ date: "2027-01-05", model_ask: 80, cash_both_after_fee: null }),
      ],
      TODAY,
      6000,
    );
    expect(month(out, "2026-12").stillPossible).toBe(93.1);
    expect(month(out, "2026-12").listedOrSold).toBe(1);
    expect(month(out, "2027-01").waiting).toBe(1);
    expect(month(out, "2027-01").stillPossible).toBe(pairFromTypeIn(80));
  });

  it("marks close at 80% of the share and on track once the share is covered", () => {
    expect(CLOSE_OF_SHARE).toBe(0.8);
    const close = monthlyStatus([game({ date: "2027-01-05", cash_both_after_fee: 4800 })], TODAY, 6000);
    expect(month(close, "2027-01").target).toBe(6000);
    expect(month(close, "2027-01").covered).toBe(4800);
    expect(month(close, "2027-01").tone).toBe("close");
    expect(close.tone).toBe("close");

    const hit = monthlyStatus([game({ date: "2027-01-05", cash_both_after_fee: 6000 })], TODAY, 6000);
    expect(month(hit, "2027-01").tone).toBe("on-track");
    expect(hit.tone).toBe("on-track");
  });

  it("splits by Sell-game count when no game has a price, and fixes a leftover penny", () => {
    const out = monthlyStatus(
      [
        game({ date: "2026-10-10" }),
        game({ date: "2026-10-12", opponent: "Nets" }),
        game({ date: "2026-11-04", opponent: "Hawks" }),
      ],
      TODAY,
      100,
    );
    expect(out.basis).toBe("count");
    expect(month(out, "2026-10").target).toBeCloseTo(66.67, 2);
    expect(month(out, "2026-11").target).toBeCloseTo(33.33, 2);
    const total = out.months.reduce((sum, item) => sum + item.target, 0);
    expect(Math.round(total * 100) / 100).toBe(100);
    expect(month(out, "2026-10").tone).toBe("behind");
    expect(month(out, "2026-10").stillPossible).toBe(0);
  });

  it("counts a game on today's date as still possible", () => {
    const out = monthlyStatus(
      [game({ date: TODAY, listed: true, listed_ask: 50, cash_both_after_fee: 95 })],
      TODAY,
      6000,
    );
    expect(month(out, "2026-12").stillPossible).toBe(95);
    expect(month(out, "2026-12").listed).toBe(1);
  });

  it("notes a Sit game that is still listed, and leaves it out of the Sell cash", () => {
    const out = monthlyStatus(
      [
        game({ date: "2026-12-18", sit_or_sell: "Sit", listed: true, listed_ask: 345, cash_both_after_fee: 655.5 }),
        game({ date: "2026-10-21", sit_or_sell: "Sit", listed: true, sold: false }),
      ],
      TODAY,
      6000,
    );
    expect(month(out, "2026-12").sit).toBe(1);
    expect(month(out, "2026-12").sitListed).toBe(1);
    expect(month(out, "2026-10").sitListed).toBe(0);
    expect(out.sitListed).toBe(1);
    expect(out.banked).toBe(0);
    expect(out.stillPossible).toBe(0);
    expect(out.sell).toBe(0);
  });

  it("does not bank a Sit game that was marked sold", () => {
    const out = monthlyStatus(
      [game({ date: "2026-10-21", sit_or_sell: "Sit", sold: true, sold_keep_total: 500, cash_both_after_fee: 500 })],
      TODAY,
      6000,
    );
    expect(out.banked).toBe(0);
    expect(out.sell).toBe(0);
    expect(month(out, "2026-10").sit).toBe(1);
  });
});
