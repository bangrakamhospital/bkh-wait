// Unit tests of the current-census queries (scripts/lib/hosxp.mjs).
// The SQL runs on HOSxP (MariaDB), so these check the statements sent and
// the mapping of synthetic rows only (no hospital figures, no identifiers).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  fetchBedOccupants,
  fetchSpcltyCensus,
  fetchWardCensus,
  STILL_ADMITTED,
} from "../scripts/lib/hosxp.mjs";

/** A fake HOSxP connection that records each statement and returns `rows`. */
function fakeHis(rows = []) {
  const sent = [];
  return {
    sent,
    async query(sql, params) {
      sent.push({ sql, params });
      return rows;
    },
  };
}

/** The SQL with STILL_ADMITTED taken out, to find any other "current" test. */
const withoutStillAdmitted = (sql) => sql.split(STILL_ADMITTED).join("<STILL_ADMITTED>");

describe("STILL_ADMITTED", () => {
  it("keeps a patient whose discharge time is still ahead (planned discharge entered early)", () => {
    assert.match(STILL_ADMITTED, /i\.dchdate IS NULL/);
    assert.match(STILL_ADMITTED, /TIMESTAMP\(i\.dchdate, COALESCE\(i\.dchtime, '00:00:00'\)\) > NOW\(\)/);
  });
});

describe("current census queries", () => {
  const cases = [
    ["fetchWardCensus", fetchWardCensus],
    ["fetchSpcltyCensus", fetchSpcltyCensus],
    ["fetchBedOccupants", fetchBedOccupants],
  ];
  for (const [name, fn] of cases) {
    it(`${name} counts "still admitted", not just dchdate IS NULL`, async () => {
      const his = fakeHis();
      await fn(his);
      assert.equal(his.sent.length, 1);
      const { sql } = his.sent[0];
      assert.ok(sql.includes(STILL_ADMITTED), "uses STILL_ADMITTED");
      assert.doesNotMatch(
        withoutStillAdmitted(sql),
        /dchdate IS NULL\s*(AND|\)|,|$)/,
        "no bare dchdate IS NULL as the current-patient test",
      );
    });
  }

  it("fetchWardCensus keeps rows of a discharge later today (dchdate >= today) and counts past discharges only", async () => {
    const his = fakeHis();
    await fetchWardCensus(his);
    const { sql } = his.sent[0];
    assert.match(sql, /i\.dchdate >= CURDATE\(\)/);
    assert.ok(sql.includes(`i.dchdate <=> CURDATE() AND NOT ${STILL_ADMITTED}`), "discharged_today = already past");
  });

  it("fetchWardCensus maps rows and never reports more beds in use than patients", async () => {
    const his = fakeHis([
      { ward_code: "A", occupied: "3", beds_in_use: 3, admitted_today: "3", discharged_today: "0" },
      { ward_code: "B", occupied: "2", beds_in_use: 5, admitted_today: null, discharged_today: "1" },
    ]);
    const m = await fetchWardCensus(his);
    assert.deepEqual(m.get("A"), { occupied: 3, bedsInUse: 3, admittedToday: 3, dischargedToday: 0 });
    assert.deepEqual(m.get("B"), { occupied: 2, bedsInUse: 2, admittedToday: 0, dischargedToday: 1 });
  });
});
