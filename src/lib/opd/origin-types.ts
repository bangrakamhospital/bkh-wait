// RESTRICTED contract: OPD figures by origin department (ovst.main_dep, e.g.
// premium clinic 053 or screening point 061) inside each exam room.
// Aggregates only: never HN, VN, names or per-visit rows.
//
// Staff only, same permission as GET /api/opd/waiters. Origin names can
// reveal sensitive care (e.g. rehab), and groups can be very small, so these
// figures are NOT suppressed and must never reach the public pages, public
// APIs, the central API (/api/v1/*), shared caches, logs or browser storage.

import type { HistorySteps } from "./history-types";

/** Waits above this (minutes) are flagged, as in the waiter list. */
export const ORIGIN_LONG_WAIT_MINUTES = 180;

/** A current waiting stage; the stages of a row never overlap. */
export type OriginWaiting = {
  count: number;
  /** Of those, waiting more than ORIGIN_LONG_WAIT_MINUTES. */
  over180: number;
  /** null when nobody waits. */
  longestMinutes: number | null;
};

/** Average of completed waits today; avgMinutes is null when n = 0. */
export type OriginAverage = { avgMinutes: number | null; n: number };

/** One exam room + origin department, today (as of the last OPD sync). */
export type LiveOrigin = {
  clinicCode: string;
  /** The board's name (display name, else the HOSxP name). */
  clinicName: string;
  /** "" when HOSxP has no origin department. */
  originCode: string;
  originName: string;
  /**
   * Not screened and not at the exam room yet. Time since REGISTRATION, so a
   * visit that was opened long before the patient came also looks long.
   * Counts over all origins of a room = the board's waitingNow - waitingForDoctor.
   */
  waitingScreen: OriginWaiting;
  /**
   * Waiting for the doctor (the board's waitingForDoctor). Time since the
   * latest screening, or since registration when not screened.
   */
  waitingDoctor: OriginWaiting;
  /** Seen by a doctor today; all origins of a room add up to the board's seenToday. */
  seen: number;
  /** Registration -> screening begin, visits seen today (0..480 min). */
  regToScreen: OriginAverage;
  /** Screening begin -> doctor exam start, visits seen today (the board's definition). */
  screenToDoctor: OriginAverage;
  /**
   * Today's visits without a doctor exam record that already left the queue
   * (pharmacy, cashier or home; not ER or admitted), at the room their
   * origin is routed to. Not necessarily a problem: the record may be
   * missing, or the service may not need an exam.
   */
  leftWithoutDoctor: number;
  /**
   * Today's visits marked in HOSxP as served outside the hospital
   * (ovst.at_hospital = N), at the room their origin is routed to; not ER or
   * admitted. They are in NO other figure of this row.
   */
  offsite: number;
};

/** Body of GET /api/opd/origins. The board's clinics, in board order; origins by most visits. */
export type LiveOrigins = {
  /** ISO time of the OPD sync; null when no origin data was synced today. */
  asOf: string | null;
  origins: LiveOrigin[];
};

/** One exam room + origin department in the selected period. */
export type HistoryOrigin = {
  clinicCode: string;
  /** Display name, else the room's stored name of the latest day used. */
  clinicName: string;
  originCode: string;
  originName: string;
  /** Never suppressed; same calculation as the six-line summary (docs/opd-history.md). */
  steps: HistorySteps;
};

/** Body of GET /api/opd/history/origins (same period parameters as /opd/history). */
export type HistoryOrigins =
  | {
      status: "ok";
      period: { from: string; to: string; label: string };
      /** Days with step data, and those of them that also have origin data. */
      daysWithSteps: number;
      daysWithOrigins: number;
      origins: HistoryOrigin[];
    }
  | { status: "invalid" | "empty"; message: string };
