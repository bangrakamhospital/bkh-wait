// The แบบจังหวัด tab's choices (pure): groups per period and the links.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { provinceHref, rangeHref } from "../src/components/opd/province/provinceFormat.ts";
import { provinceGroupsFor } from "../src/lib/opd/province-types.ts";

describe("provinceGroupsFor", () => {
  it("shows A1-A4 / W1-W4 for the whole day and only the period's groups for เช้า / บ่าย", () => {
    assert.deepEqual(
      provinceGroupsFor("spclty", "all").map((g) => g.key),
      ["A1", "A2", "A3", "A4", "W1", "W2", "W3", "W4", "total"],
    );
    assert.deepEqual(
      provinceGroupsFor("spclty", "am").map((g) => g.key),
      ["A1", "A3", "W1", "W3", "total"],
    );
    assert.deepEqual(
      provinceGroupsFor("spclty", "pm").map((g) => g.key),
      ["A2", "A4", "W2", "W4", "total"],
    );
    assert.deepEqual(
      provinceGroupsFor("dep", "am").map((g) => g.key),
      ["appt", "apptLx", "walkIn", "walkInLx", "total"],
    );
  });
});

describe("provinceHref", () => {
  it("leaves the defaults out and keeps the choices", () => {
    assert.equal(provinceHref({ shift: "all" }), "/opd/province");
    assert.equal(provinceHref({ shift: "am", basis: "spclty", definition: "txt", month: "2026-01" }), "/opd/province?def=txt&shift=am&month=2026-01");
    assert.equal(provinceHref({ shift: "pm", basis: "dep", definition: "txt" }), "/opd/province?by=dep&shift=pm");
    assert.equal(
      rangeHref({ shift: "all", basis: "spclty", definition: "manual" }, { from: "2026-01-01", to: "2026-01-10", month: null }),
      "/opd/province?from=2026-01-01&to=2026-01-10",
    );
  });
});
