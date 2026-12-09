"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { Workbook } from "exceljs";
import {
  LAB_TAT_ROWS,
  NO_LAB_TOTAL_LABEL,
  PROVINCIAL_PERIODS,
  PROVINCIAL_ROWS,
  PROVINCIAL_TARGET_MINUTES,
  SERVICE_STEPS,
  SERVICE_TOTAL_LABEL,
  type HistoryClinic,
  type HistoryNoLab,
  type HistorySegment,
  type HistorySteps,
  type LabTatCell,
  type LabTatSegment,
  type OpdHistory,
  type ProvincialCell,
} from "@/lib/opd/history-types";
import { buttonGhostClass } from "../../ui";
import {
  COUNT_COLUMN_LABEL,
  LAB_TAT_NOTES,
  LOW_SHARE_PERCENT,
  NO_LAB_MEANING,
  OFFSITE_HISTORY_NOTE,
  PROVINCIAL_NOTES,
  PROVINCIAL_VERDICT_TEXT,
  SUPPRESSED_TEXT,
  WEEKDAY_NAMES,
  XRAY_TAT_NOTES,
  describeChange,
  fmtPeriodRange,
  fmtThaiDate,
  fmtThaiMonth,
  labTatDaysNote,
  noLabDaysNote,
  noLabState,
  provincialDaysNote,
  provincialState,
  provincialVerdict,
  sortClinics,
  stepsShare,
} from "./historyFormat";

type Cell = string | number | null;
type Table = { name: string; title: string; columns: string[]; rows: Cell[][]; footer?: Cell[][] };

const BORDER = { style: "thin" as const, color: { argb: "FFD4D4D8" } };
const NO_TIME = "ไม่มีข้อมูลเวลา";

const num = (s: HistorySegment, v: number | null): Cell => (s.suppressed ? SUPPRESSED_TEXT : v === null ? NO_TIME : v);
const segCells = (s: HistorySegment): Cell[] => [
  num(s, s.avgMinutes),
  num(s, s.medianMinutes),
  num(s, s.p90Minutes),
  s.suppressed ? SUPPRESSED_TEXT : s.n,
  s.base,
];
const changeCell = (c: HistoryClinic["screenToDoctorChange"]): Cell => {
  if (c === null) return describeChange(null).text;
  return c.changeMinutes === null ? describeChange(c).text : c.changeMinutes;
};

const clinicRow = (name: string, c: Omit<HistoryClinic, "clinicCode" | "clinicName">): Cell[] => [
  name,
  c.seen,
  ...segCells(c.screenToDoctor),
  changeCell(c.screenToDoctorChange),
  ...segCells(c.doctorToRx),
  changeCell(c.doctorToRxChange),
];

function buildTables(data: OpdHistory): Table[] {
  const segHead = (p: string): string[] => [
    `${p} เฉลี่ย (นาที)`,
    `${p} มัธยฐาน (นาที)`,
    `${p} P90 (นาที)`,
    `${p} วัดเวลาได้ (ราย)`,
    `${p} ควรมีเวลา (ราย)`,
    `${p} เปลี่ยนแปลงจากช่วงก่อน (นาที, ลบ = เร็วขึ้น)`,
  ];
  const clinics = sortClinics(data.clinics, "screen");
  const key = (k: string): string => (k.length === 7 ? fmtThaiMonth(k) : fmtThaiDate(k));
  return [
    {
      name: "แผนก",
      title: "เวลารอแยกตามแผนก (เรียงจากซักประวัติ → พบแพทย์ เฉลี่ยมากไปน้อย)",
      columns: ["แผนก", "พบแพทย์ (ราย)", ...segHead("ซักประวัติ → พบแพทย์"), ...segHead("พบแพทย์ → รับยา")],
      rows: clinics.map((c) => clinicRow(c.clinicName, c)),
      footer: [clinicRow("รวมทุกแผนก", data.totals)],
    },
    {
      name: "แนวโน้ม",
      title: `แนวโน้มเวลารอเฉลี่ย${data.granularity === "day" ? "รายวัน" : "รายเดือน"}`,
      columns: [
        data.granularity === "day" ? "วันที่" : "เดือน",
        "พบแพทย์ (ราย)",
        "ซักประวัติ → พบแพทย์ เฉลี่ย (นาที)",
        "พบแพทย์ → รับยา เฉลี่ย (นาที)",
      ],
      rows: data.trend.map((p) => [
        key(p.key),
        p.seen,
        num(p.screenToDoctor, p.screenToDoctor.avgMinutes),
        num(p.doctorToRx, p.doctorToRx.avgMinutes),
      ]),
    },
    {
      name: "วันในสัปดาห์",
      title: "เวลารอเฉลี่ยตามวันในสัปดาห์",
      columns: [
        "วัน",
        "จำนวนวันที่มีข้อมูล",
        "พบแพทย์ (ราย)",
        "ซักประวัติ → พบแพทย์ เฉลี่ย (นาที)",
        "พบแพทย์ → รับยา เฉลี่ย (นาที)",
      ],
      rows: [...data.weekdays]
        .sort((a, b) => a.weekday - b.weekday)
        .map((w) => [
          `วัน${WEEKDAY_NAMES[w.weekday]}`,
          w.days,
          w.seen,
          num(w.screenToDoctor, w.screenToDoctor.avgMinutes),
          num(w.doctorToRx, w.doctorToRx.avgMinutes),
        ]),
    },
    {
      name: "รายชั่วโมง",
      title: "ซักประวัติ → พบแพทย์ เฉลี่ยตามชั่วโมงที่แพทย์เริ่มตรวจ (ไม่ใช่ชั่วโมงที่มาถึง)",
      columns: ["ชั่วโมงที่เริ่มตรวจ", "พบแพทย์ (ราย)", "เฉลี่ย (นาที)", "วัดเวลาได้ (ราย)"],
      rows: data.hours
        .filter((h) => h.seen > 0)
        .map((h) => [
          `${String(h.hour).padStart(2, "0")}:00-${String(h.hour).padStart(2, "0")}:59`,
          h.seen,
          h.suppressed ? SUPPRESSED_TEXT : h.avgMinutes === null ? NO_TIME : h.avgMinutes,
          h.suppressed ? SUPPRESSED_TEXT : h.n,
        ]),
    },
  ];
}

const bangkokStamp = (): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const g = (t: string): string => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}${g("month")}${g("day")}-${g("hour")}${g("minute")}`;
};

const sanitize = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, "");

const OTHER_SHEETS_NOTE =
  "ชีตอื่นนอกจาก \"สรุป 6 ขั้นตอน\" \"แบบจังหวัด\" และ \"เวลาแลป\" นับจากผู้ป่วยคนละกลุ่มกับชีตสรุป 6 ขั้นตอน (ซักประวัติ → พบแพทย์ และ พบแพทย์ → รับยา นับแยกกัน) ตัวเลขจึงไม่ตรงกัน";
const STEPS_GROUP_NOTE =
  "คำนวณจากผู้ป่วยที่มีเวลาครบทุกขั้นตอน เรียงลำดับถูกต้อง และไม่มีขั้นตอนใดเกิน 8 ชั่วโมง ไม่รวมผู้ป่วยที่ไม่ได้รับยา; เวลาเฉลี่ยเป็นนาที ขั้นตอนบวกกันได้เท่ากับรวม; จำนวนผู้ป่วยนับเป็นครั้งที่มารับบริการ (มาหลายครั้งนับหลายครั้ง); สัดส่วน = ผู้ป่วยที่ใช้คิดเวลาเฉลี่ย / ผู้ป่วยที่พบแพทย์ ปัดเป็นเปอร์เซ็นต์เต็ม ถ้าต่ำกว่า " + LOW_SHARE_PERCENT + "% ถือว่าข้อมูลน้อย ไม่ควรใช้แทนทั้งแผนกหรือเทียบกับแผนกอื่น (เกณฑ์ของหน้านี้ ไม่ใช่เกณฑ์ทางการ)";
const NO_DATA = "ไม่มีข้อมูล";
const NO_LAB_NOTE = `${NO_LAB_TOTAL_LABEL} = เวลารวมเฉลี่ย (ลงทะเบียน → จ่ายยา) ของผู้ป่วยชุดเดียวกับ "${SERVICE_TOTAL_LABEL}" เฉพาะรายที่ไม่มีแลป; ${NO_LAB_MEANING} (ไม่มีรายการสั่งตรวจแลปของครั้งนั้นเลย); คิดเฉพาะวันที่คำนวณแล้ว`;

/** Rounded whole percentage shown on the page: 0 for n = 0 and < 1%, blank when base = 0, "ปกปิด" when suppressed. */
function shareCell(s: HistorySteps): Cell {
  const sh = stepsShare(s);
  return sh.suppressed ? SUPPRESSED_TEXT : sh.percent;
}

const NOT_CALCULATED = "ยังไม่ได้คำนวณ";

/** "รวม (ไม่มีแลป)", its n and base (numbers stay numbers). */
function noLabCells(nl: HistoryNoLab): Cell[] {
  switch (noLabState(nl)) {
    case "suppressed":
      return [SUPPRESSED_TEXT, SUPPRESSED_TEXT, SUPPRESSED_TEXT];
    case "notCalculated":
      return [NOT_CALCULATED, NOT_CALCULATED, NOT_CALCULATED];
    case "none":
      return [NO_DATA, nl.n, nl.base];
    default:
      return [nl.totalMinutes, nl.n, nl.base];
  }
}

/** One row of the six-line summary: label, five steps, total, no-lab total + n + base, n, base, share. */
function stepsRow(name: string, s: HistorySteps, nl: HistoryNoLab): Cell[] {
  if (s.suppressed) {
    return [name, ...SERVICE_STEPS.map(() => SUPPRESSED_TEXT), SUPPRESSED_TEXT, ...noLabCells(nl), SUPPRESSED_TEXT, s.base, shareCell(s)];
  }
  if (s.steps === null || s.totalMinutes === null) {
    return [name, ...SERVICE_STEPS.map(() => NO_DATA), NO_DATA, ...noLabCells(nl), s.n ?? 0, s.base, shareCell(s)];
  }
  const steps = s.steps;
  return [name, ...SERVICE_STEPS.map((x) => steps[x.key]), s.totalMinutes, ...noLabCells(nl), s.n, s.base, shareCell(s)];
}

/** First sheet: the hospital's six-line summary, overall and per clinic. */
function addStepsSheet(wb: Workbook, data: OpdHistory): void {
  const ws = wb.addWorksheet("สรุป 6 ขั้นตอน");
  ws.addRow(["ขั้นตอนการบริการ: เวลาเฉลี่ยของผู้ป่วยนอก (นาที)"]).font = { bold: true, size: 13 };
  ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
  if (data.daysWithoutSteps > 0) {
    ws.addRow([`มี ${data.daysWithoutSteps} วันที่ยังไม่ได้คำนวณเวลาตามขั้นตอน จึงไม่นับในชีตนี้`]);
  }
  const noLabDays = noLabDaysNote(data.daysWithData, data.daysWithoutNoLab);
  if (noLabDays) ws.addRow([noLabDays]);
  ws.addRow([]);
  const columns = [
    "แผนก",
    ...SERVICE_STEPS.map((s, i) => `${i + 1}. ${s.label} (นาที)`),
    `${SERVICE_TOTAL_LABEL} (นาที)`,
    `${NO_LAB_TOTAL_LABEL} (นาที)`,
    "ผู้ป่วยที่ไม่มีแลป (ราย)",
    `จาก${COUNT_COLUMN_LABEL}ในวันที่คำนวณได้ (ราย)`,
    `${COUNT_COLUMN_LABEL} (ราย)`,
    "ผู้ป่วยที่พบแพทย์ (ราย)",
    "สัดส่วนที่ใช้คำนวณ (%)",
  ];
  const head = ws.addRow(columns);
  head.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF115E59" } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  const add = (vals: Cell[], bold: boolean) => {
    const row = ws.addRow(vals);
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      // Text is stored as a string and never evaluated as a formula, even when it starts with = + - @.
      if (typeof vals[i - 1] === "string") cell.numFmt = "@";
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (bold) cell.font = { bold: true };
    });
  };
  add(stepsRow("ภาพรวมทุกแผนก", data.totals.serviceSteps, data.totals.serviceStepsNoLab), true);
  data.clinics.forEach((c) => add(stepsRow(c.clinicName, c.serviceSteps, c.serviceStepsNoLab), false));
  ws.addRow([]);
  [STEPS_GROUP_NOTE, NO_LAB_NOTE, OFFSITE_HISTORY_NOTE, OTHER_SHEETS_NOTE].forEach((n) => (ws.addRow([n]).font = { color: { argb: "FF666666" } }));
  ws.views = [{ state: "frozen", ySplit: head.number, xSplit: 1 }];
  columns.forEach((_, i) => {
    ws.getColumn(i + 1).width = i === 0 ? 26 : 18;
  });
}

/** One row of the provincial sheet: period, group, n, seen, 3 waits, total, verdict, screening, doctor. */
function provincialRow(period: string, group: string, c: ProvincialCell): Cell[] {
  const state = provincialState(c);
  if (state === "suppressed") {
    return [period, group, SUPPRESSED_TEXT, c.seen, ...Array<Cell>(7).fill(SUPPRESSED_TEXT)];
  }
  if (state === "none") return [period, group, c.n, c.seen, ...Array<Cell>(7).fill(NO_DATA)];
  const v = provincialVerdict(c.total);
  return [period, group, c.n, c.seen, c.waitScreen, c.waitDoctor, c.waitRx, c.total, v ? PROVINCIAL_VERDICT_TEXT[v] : null, c.screen, c.doctor];
}

/** Second sheet: "แบบจังหวัด" (db/019), the three periods one below the other, as on the page. */
function addProvincialSheet(wb: Workbook, data: OpdHistory): void {
  const ws = wb.addWorksheet("แบบจังหวัด");
  const p = data.provincial;
  ws.addRow(["เวลารอเฉลี่ยแบบจังหวัด (นาที) ทั้งโรงพยาบาล"]).font = { bold: true, size: 13 };
  ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
  const days = provincialDaysNote(data.daysWithData, p.daysWithGroups);
  if (p.daysWithGroups === 0) ws.addRow(["ยังไม่คำนวณ: ช่วงนี้ยังไม่มีวันที่คำนวณตารางแบบจังหวัด"]);
  else if (days) ws.addRow([days]);
  ws.addRow([]);
  const columns = [
    "ช่วง",
    "กลุ่ม",
    "ผู้รับบริการที่มีเวลาครบ (ราย)",
    "ผู้ป่วยที่พบแพทย์ (ราย)",
    "รอคัดกรอง (นาที)",
    "รอพบแพทย์ (นาที)",
    "รอรับยา (นาที)",
    "รวม (นาที)",
    `เกณฑ์ ${PROVINCIAL_TARGET_MINUTES} นาที`,
    "ซักประวัติ ไม่นับในรวม (นาที)",
    "แพทย์ตรวจ ไม่นับในรวม (นาที)",
  ];
  const head = ws.addRow(columns);
  head.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF115E59" } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  const add = (vals: Cell[], bold: boolean) => {
    const row = ws.addRow(vals);
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      // Text is stored as a string and never evaluated as a formula, even when it starts with = + - @.
      if (typeof vals[i - 1] === "string") cell.numFmt = "@";
      else if (i >= 5 && typeof vals[i - 1] === "number") cell.numFmt = "0.0";
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (bold) cell.font = { bold: true };
    });
  };
  if (p.daysWithGroups > 0) {
    for (const period of PROVINCIAL_PERIODS) {
      const t = p.periods[period.key];
      PROVINCIAL_ROWS.forEach((r) => add(provincialRow(period.label, r.label, t.rows[r.key]), false));
      add(provincialRow(period.label, "รวม", t.total), true);
    }
  }
  ws.addRow([]);
  PROVINCIAL_NOTES.forEach((n) => (ws.addRow([n]).font = { color: { argb: "FF666666" } }));
  ws.addRow(["ผู้ป่วยที่พบแพทย์ = จำนวนที่พบแพทย์ในกลุ่มนั้น คิดเวลาเฉลี่ยเฉพาะรายที่มีเวลาครบทุกขั้นตอน"]).font = {
    color: { argb: "FF666666" },
  };
  ws.views = [{ state: "frozen", ySplit: head.number, xSplit: 2 }];
  columns.forEach((_, i) => {
    ws.getColumn(i + 1).width = i === 1 ? 32 : i === 0 ? 10 : 16;
  });
}

/** Average, n and the over-60 / over-120 shares of one segment ("ปกปิด" / "ไม่มีข้อมูล" without a value). */
function tatCells(s: LabTatSegment, shares: boolean): Cell[] {
  const hidden = (k: number) => Array<Cell>(k).fill(SUPPRESSED_TEXT);
  if (s.suppressed) return hidden(shares ? 4 : 2);
  const v = s.avgMinutes === null ? NO_DATA : s.avgMinutes;
  return shares ? [v, s.n, s.over60Pct ?? NO_DATA, s.over120Pct ?? NO_DATA] : [v, s.n];
}

/** One row of the lab sheet: period, group, lab visits, 3 segments, shares, dropped, X-ray. */
function labRow(period: string, group: string, c: LabTatCell): Cell[] {
  return [
    period,
    group,
    c.labVisits,
    ...tatCells(c.collect, false),
    ...tatCells(c.process, false),
    ...tatCells(c.total, true),
    c.total.suppressed ? SUPPRESSED_TEXT : c.total.dropped,
    c.xrayVisits,
    ...tatCells(c.xray, true).slice(0, 3),
  ];
}

/** Third sheet: "เวลาแลป" (db/020), the three periods one below the other, as on the page. */
function addLabSheet(wb: Workbook, data: OpdHistory): void {
  const ws = wb.addWorksheet("เวลาแลป");
  const l = data.labTat;
  ws.addRow(["เวลาแลปและ X-ray เฉลี่ย (นาที) ทั้งโรงพยาบาล"]).font = { bold: true, size: 13 };
  ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
  const days = labTatDaysNote(data.daysWithData, l.daysWithLab);
  if (l.daysWithLab === 0) ws.addRow(["ยังไม่คำนวณ: ช่วงนี้ยังไม่มีวันที่คำนวณเวลาแลป"]);
  else if (days) ws.addRow([days]);
  ws.addRow([]);
  const columns = [
    "ช่วง",
    "กลุ่ม",
    "ผู้ป่วยที่มีแลป (ราย)",
    "รอรับสิ่งส่งตรวจ (นาที)",
    "รอรับสิ่งส่งตรวจ (ราย)",
    "แลปดำเนินการ (นาที)",
    "แลปดำเนินการ (ราย)",
    "รวม สั่ง→ได้ผล (นาที)",
    "รวม สั่ง→ได้ผล (ราย)",
    "รวมเกิน 60 นาที (%)",
    "รวมเกิน 120 นาที (%)",
    "รวม: ตัดออก ติดลบหรือเกิน 8 ชม. (ราย)",
    "ผู้ป่วยที่สั่ง X-ray (ราย)",
    "X-ray ขอ→รับเข้าห้อง (นาที)",
    "X-ray ขอ→รับเข้าห้อง (ราย)",
    "X-ray เกิน 60 นาที (%)",
  ];
  const head = ws.addRow(columns);
  head.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF115E59" } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  const decimals = new Set([4, 6, 8, 14]);
  const add = (vals: Cell[], bold: boolean) => {
    const row = ws.addRow(vals);
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      // Text is stored as a string and never evaluated as a formula, even when it starts with = + - @.
      if (typeof vals[i - 1] === "string") cell.numFmt = "@";
      else if (decimals.has(i) && typeof vals[i - 1] === "number") cell.numFmt = "0.0";
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (bold) cell.font = { bold: true };
    });
  };
  if (l.daysWithLab > 0) {
    for (const period of PROVINCIAL_PERIODS) {
      const t = l.periods[period.key];
      LAB_TAT_ROWS.forEach((r) => add(labRow(period.label, r.label, t.rows[r.key]), false));
      add(labRow(period.label, "รวม", t.total), true);
    }
  }
  ws.addRow([]);
  [...LAB_TAT_NOTES, ...XRAY_TAT_NOTES].forEach((n) => (ws.addRow([n]).font = { color: { argb: "FF666666" } }));
  ws.views = [{ state: "frozen", ySplit: head.number, xSplit: 2 }];
  columns.forEach((_, i) => {
    ws.getColumn(i + 1).width = i === 1 ? 14 : i === 0 ? 10 : 16;
  });
}

async function buildAndDownload(data: OpdHistory): Promise<void> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "bkh-wait";
  wb.created = new Date();

  const scope = data.trendClinicCode
    ? (data.clinics.find((c) => c.clinicCode === data.trendClinicCode)?.clinicName ?? data.trendClinicCode)
    : "ทุกแผนก";
  const notes = [
    `ปกปิด = ค่านั้นมีผู้ป่วยน้อยหรือถูกปกปิดเพื่อป้องกันการย้อนคำนวณ จึงไม่แสดงตัวเลข (ไม่ใช่ 0); "${NO_TIME}" = ไม่มีข้อมูลเวลา`,
    "ค่าเฉลี่ย มัธยฐาน และ P90 คำนวณจากผู้ป่วยทุกรายที่วัดเวลาได้ ไม่ใช่การเฉลี่ยค่ารายวัน; ค่าที่ติดลบหรือเกิน 480 นาทีไม่นำมาคำนวณ",
    "ตัวเลขคำนวณจากเวลาที่บันทึกในระบบ การบันทึกไม่ครบหรือล่าช้าส่งผลต่อตัวเลข",
    "แนวโน้ม วันในสัปดาห์ และรายชั่วโมง แสดงตามขอบเขตแผนกที่ระบุ; ตารางแผนกแสดงทุกแผนก",
    OTHER_SHEETS_NOTE,
  ];

  addStepsSheet(wb, data);
  addProvincialSheet(wb, data);
  addLabSheet(wb, data);

  const info = wb.addWorksheet("ช่วงเวลา");
  info.getColumn(1).width = 34;
  info.getColumn(2).width = 80;
  info.addRow(["สถิติเวลารอย้อนหลัง ผู้ป่วยนอก โรงพยาบาลบางระกำ"]).font = { bold: true, size: 14 };
  const kv: [string, Cell][] = [
    ["ช่วงเวลาที่เลือก", data.period.label],
    ["วันที่", fmtPeriodRange(data.period.from, data.period.to)],
    ["จำนวนวันในช่วง (ปฏิทิน)", data.daysInPeriod],
    ["จำนวนวันที่มีข้อมูล", data.daysWithData],
    ["วันที่มีข้อมูลแต่ไม่มีเวลารายขั้นตอน", data.daysWithoutSegments],
    ["ขอบเขตแผนก (แนวโน้ม วันในสัปดาห์ รายชั่วโมง)", scope],
    ["เปรียบเทียบกับ", data.previous ? `${data.previous.label} (${fmtPeriodRange(data.previous.from, data.previous.to)})` : "ไม่มีช่วงเปรียบเทียบ"],
    ["ช่วงที่ขอถูกตัดให้เหลือเฉพาะวันที่มีข้อมูล", data.period.clamped ? "ใช่" : "ไม่"],
    ["แหล่งข้อมูล", "ข้อมูลสรุปผู้ป่วยนอกรายวันที่ปิดยอดแล้ว (ไม่รวมวันนี้) จากระบบ HOSxP ของโรงพยาบาล"],
    ["ออกรายงานเมื่อ (เวลาไทย)", bangkokStamp()],
  ];
  for (const [k, v] of kv) {
    const r = info.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    if (typeof v === "string") r.getCell(2).numFmt = "@";
  }
  info.addRow([]);
  notes.forEach((n) => (info.addRow([n]).font = { color: { argb: "FF666666" } }));

  const border = BORDER;
  for (const t of buildTables(data)) {
    const ws = wb.addWorksheet(t.name);
    ws.addRow([t.title]).font = { bold: true, size: 13 };
    ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
    ws.addRow([]);
    const head = ws.addRow(t.columns);
    head.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF115E59" } };
      c.alignment = { vertical: "middle", wrapText: true };
    });
    const add = (vals: Cell[], bold: boolean) => {
      const row = ws.addRow(vals);
      row.eachCell({ includeEmpty: true }, (cell, i) => {
        const v = vals[i - 1];
        // Text is stored as a string and never evaluated as a formula, even when it starts with = + - @.
        if (typeof v === "string") cell.numFmt = "@";
        cell.border = { top: border, bottom: border, left: border, right: border };
        if (bold) cell.font = { bold: true };
      });
    };
    t.rows.forEach((r) => add(r, false));
    t.footer?.forEach((r) => add(r, true));
    ws.addRow([]);
    notes.forEach((n) => (ws.addRow([n]).font = { color: { argb: "FF666666" } }));
    ws.views = [{ state: "frozen", ySplit: head.number, xSplit: 1 }];
    t.columns.forEach((c, i) => {
      ws.getColumn(i + 1).width = i === 0 ? 26 : Math.min(Math.max(c.length * 0.9, 12), 28);
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const clinicPart = data.trendClinicCode ? `-${sanitize(data.trendClinicCode)}` : "";
  a.download = `opd-wait-history-${data.period.from}_${data.period.to}${clinicPart}-${bangkokStamp()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads exactly the displayed figures as .xlsx; exceljs is loaded only on click. */
export function HistoryExportButton({ data }: { data: OpdHistory }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const onClick = async () => {
    setBusy(true);
    setError(false);
    try {
      await buildAndDownload(data);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      {error ? (
        <span role="alert" className="text-xs text-red-800">
          ดาวน์โหลดไม่สำเร็จ ลองใหม่อีกครั้ง
        </span>
      ) : null}
      <button type="button" onClick={() => void onClick()} disabled={busy} className={buttonGhostClass}>
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />}
        {busy ? "กำลังสร้างไฟล์..." : "ดาวน์โหลด Excel"}
      </button>
    </span>
  );
}
