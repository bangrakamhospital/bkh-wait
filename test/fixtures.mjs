// Synthetic rows for the tests (no hospital figures, no identifiers).

/**
 * A row of STD_SQL (scripts/lib/hosxp-opd-std.mjs) as mysql2 returns it.
 * Times in seconds of the day: registered 08:00, screen 08:10-08:20,
 * doctor 08:40-08:50, drug 09:20.
 */
export function stdRow(over = {}) {
  return {
    vn: "T1",
    main_dep: "001",
    spclty: "01",
    am: 1,
    appt: 0,
    closed: 1,
    offsite: 0,
    admitted: 0,
    delivery: 0,
    lab_xray: 0,
    items: "1|0",
    st: "28800|29400|30000|31200|31800",
    rx_sec: 33600,
    ...over,
  };
}
