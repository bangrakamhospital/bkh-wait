// The แบบจังหวัด tab's choices (pure): groups and the links.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { provinceHref, rangeHref } from "../src/components/opd/province/provinceFormat.ts";
import { PROVINCE_GROUPS, PROVINCE_TXT_GROUPS } from "../src/lib/opd/province-types.ts";

describe("PROVINCE_TXT_GROUPS", () => {
  it("is the txt query's four groups and all, in the keys of the stats", () => {
    assert.deepEqual(
      PROVINCE_TXT_GROUPS.map((g) => g.key),
      PROVINCE_GROUPS.map((g) => g.key),
    );
    assert.deepEqual(
      PROVINCE_TXT_GROUPS.map((g) => g.label),
      ["นัด ไม่มี LAB/X-RAY", "นัด มี LAB/X-RAY", "มาเอง ไม่มี LAB/X-RAY", "มาเอง มี LAB/X-RAY", "รวม"],
    );
  });
});

describe("provinceHref", () => {
  it("leaves the defaults out and keeps the choices", () => {
    assert.equal(provinceHref({ shift: "all" }), "/opd/province");
    assert.equal(provinceHref({ shift: "am", month: "2026-01" }), "/opd/province?shift=am&month=2026-01");
    assert.equal(rangeHref("pm", { from: "2026-01-01", to: "2026-01-10", month: null }), "/opd/province?shift=pm&from=2026-01-01&to=2026-01-10");
    assert.equal(rangeHref("all", { from: "2026-01-01", to: "2026-01-31", month: "2026-01" }), "/opd/province?month=2026-01");
  });
});
