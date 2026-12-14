"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { Workbook } from "exceljs";
import {
  LAB_TAT_ROWS,
  PROVINCIAL_PERIODS,
  type HistoryClinic,
  type HistorySegment,
  type LabTatCell,
  type LabTatSegment,
  type OpdHistory,
} from "@/lib/opd/history-types";
import type { HistoryStd, HistoryStdLine } from "@/lib/opd/history-std-types";
import { PROVINCE_MEASURES } from "@/lib/opd/province-types";
import { buttonGhostClass } from "../../ui";
import {
  LAB_TAT_NOTES,
  SUPPRESSED_TEXT,
  WEEKDAY_NAMES,
  XRAY_TAT_NOTES,
  describeChange,
  fmtPeriodRange,
  fmtThaiDate,
  fmtThaiMonth,
  labTatDaysNote,
  sortClinics,
  stepsFilterLabel,
} from "./historyFormat";

type Cell = string | number | null;
type Table = { name: string; title: string; columns: string[]; rows: Cell[][]; footer?: Cell[][] };

const BORDER = { style: "thin" as const, color: { argb: "FFD4D4D8" } };
const NO_TIME = "ไม่มีข้อมูลเวลา";

const num = (s: HistorySegment, v: number | null): Cell => (s.suppressed ? SUPPRESSED_TEXT : v === null ? NO_TIME : v);
const segCells = (s: HistorySegment): Cell[] => [
  num(s, s.avgMinutes),
  num(s, s.medianMinutes),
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
  "ชีตอื่นนอกจาก \"query มาตรฐาน\" และ \"เวลาแลป\" เป็นส่วนเสริมตามนิยามเดิมของระบบ (ไม่ใช่ query มาตรฐาน: เฉพาะผู้พบแพทย์ที่ห้องตรวจ ตัดค่าติดลบหรือเกิน 480 นาที) ตัวเลขจึงไม่ตรงกับชีต query มาตรฐาน";
const STD_NOTES = [
  "นิยามตาม query มาตรฐานจังหวัด: ทุก visit ที่ main_dep อยู่ในตารางแผนก (รวม ER งานที่ไม่พบแพทย์ และนอกสถานที่) แยกตาม main_dep",
  "รอคัดกรอง = ลงทะเบียน → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ, รอรับยา = แพทย์ตรวจเสร็จ → จ่ายยาครั้งสุดท้าย (ไม่มียา = 0), รวมทั้งหมด = ลงทะเบียน → รับยา",
  "แต่ละช่วงคิดจากคนที่มีเวลาครบของช่วงนั้น (คอลัมน์ คน) ขั้นตอนบวกกันจึงไม่เท่ากับรวมทั้งหมด; ใช้เวลาของวัน ค่าติดลบนับรวมในค่าเฉลี่ยตามมาตรฐาน",
  "ตัวเลขชุดเดียวกับแท็บแบบจังหวัด; ปกปิด = กลุ่มที่มีน้อยกว่า 5 ราย หรือปกปิดคู่กับกลุ่มเล็ก",
];
const NO_DATA = "ไม่มีข้อมูล";

/** One line of the standard sheet: name, visits, then avg + n of the four measures. */
function stdRow(l: HistoryStdLine): Cell[] {
  const c = l.cell;
  return [
    l.name,
    c.suppressed ? SUPPRESSED_TEXT : c.visits,
    ...PROVINCE_MEASURES.flatMap((m) => {
      const x = c.measures[m.key];
      if (x.suppressed) return [SUPPRESSED_TEXT, SUPPRESSED_TEXT];
      return [x.avg === null ? NO_DATA : x.avg, x.n];
    }),
  ];
}

/** First sheet: the province's standard query (db/022) of the page's filter: hospital, departments, trend. */
function addStdSheet(wb: Workbook, data: OpdHistory, std: HistoryStd | null): void {
  const ws = wb.addWorksheet("query มาตรฐาน");
  const filter = stepsFilterLabel(data.stepsFilter);
  ws.addRow([`เวลารอผู้ป่วยนอกตาม query มาตรฐานจังหวัด (นาที) ตัวกรอง ${filter}`]).font = { bold: true, size: 13 };
  ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
  if (!std) {
    ws.addRow(["ยังไม่มีข้อมูลตาม query มาตรฐาน"]);
    return;
  }
  ws.addRow([`มีข้อมูลตาม query มาตรฐาน ${std.days} จาก ${std.calendarDays} วัน (วันที่ขาดคือยังไม่ได้คำนวณ)`]);
  ws.addRow([]);
  const columns = [
    "แผนก (opd_name) / ช่วง",
    "จำนวน (visit)",
    ...PROVINCE_MEASURES.flatMap((m) => [`${m.label} เฉลี่ย (นาที)`, `${m.label} (คน)`]),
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
  add(stdRow(std.total), true);
  std.departments.forEach((l) => add(stdRow(l), false));
  if (std.trend.length > 1) {
    ws.addRow([]);
    ws.addRow([`ทั้งโรงพยาบาล ราย${std.granularity === "day" ? "วัน" : "เดือน"}`]).font = { bold: true };
    std.trend.forEach((l) => add(stdRow({ ...l, name: l.key.length === 7 ? fmtThaiMonth(l.key) : fmtThaiDate(l.key) }), false));
  }
  ws.addRow([]);
  [...STD_NOTES, `ค่าติดลบในช่วงนี้ ${std.negatives} จาก ${std.values} ค่า (ทุกกลุ่ม)`, OTHER_SHEETS_NOTE].forEach(
    (n) => (ws.addRow([n]).font = { color: { argb: "FF666666" } }),
  );
  ws.views = [{ state: "frozen", ySplit: head.number, xSplit: 1 }];
  columns.forEach((_, i) => {
    ws.getColumn(i + 1).width = i === 0 ? 34 : 14;
  });
}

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

/**
 * Second sheet: "เวลาแลป" (db/020), the three periods one below the other. The page shows only the shift
 * of the filter; the sheet keeps all three and says so.
 */
function addLabSheet(wb: Workbook, data: OpdHistory): void {
  const ws = wb.addWorksheet("เวลาแลป");
  const l = data.labTat;
  ws.addRow(["เวลาแลปและ X-ray เฉลี่ย (นาที) ทั้งโรงพยาบาล"]).font = { bold: true, size: 13 };
  ws.addRow([`${data.period.label} (${fmtPeriodRange(data.period.from, data.period.to)})`]);
  ws.addRow([labSheetScope(data)]).font = { bold: true };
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

/** The lab sheet's rows against the page's filter. */
function labSheetScope(data: OpdHistory): string {
  const shift = PROVINCIAL_PERIODS.find((p) => p.key === data.stepsFilter.shift)?.label ?? data.stepsFilter.shift;
  return `ชีตนี้แสดงครบทั้ง 3 ช่วง (ทั้งวัน เช้า บ่าย) และทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง (บนหน้าเว็บแสดงเฉพาะช่วง${shift}ตามตัวกรอง)`;
}

async function buildAndDownload(data: OpdHistory, std: HistoryStd | null): Promise<void> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "bkh-wait";
  wb.created = new Date();

  const scope = data.trendClinicCode
    ? (data.clinics.find((c) => c.clinicCode === data.trendClinicCode)?.clinicName ?? data.trendClinicCode)
    : "ทุกแผนก";
  const notes = [
    `ปกปิด = ค่านั้นมีผู้ป่วยน้อยหรือถูกปกปิดเพื่อป้องกันการย้อนคำนวณ จึงไม่แสดงตัวเลข (ไม่ใช่ 0); "${NO_TIME}" = ไม่มีข้อมูลเวลา`,
    "ค่าเฉลี่ยและมัธยฐานคำนวณจากผู้ป่วยทุกรายที่วัดเวลาได้ ไม่ใช่การเฉลี่ยค่ารายวัน; ค่าที่ติดลบหรือเกิน 480 นาทีไม่นำมาคำนวณ",
    "ตัวเลขคำนวณจากเวลาที่บันทึกในระบบ การบันทึกไม่ครบหรือล่าช้าส่งผลต่อตัวเลข",
    "แนวโน้ม วันในสัปดาห์ และรายชั่วโมง แสดงตามขอบเขตแผนกที่ระบุ; ตารางแผนกแสดงทุกแผนก; ชีตเหล่านี้ไม่ขึ้นกับตัวกรองช่วงที่มาลงทะเบียนและกลุ่มผู้ป่วย",
    OTHER_SHEETS_NOTE,
  ];

  addStdSheet(wb, data, std);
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
    ["ตัวกรอง (ชีต query มาตรฐาน)", stepsFilterLabel(data.stepsFilter)],
    ["ชีตเวลาแลป", "แสดงครบทั้ง 3 ช่วง (ทั้งวัน เช้า บ่าย) และทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง"],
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
  const f = data.stepsFilter;
  const filterPart = f.isDefault ? "" : `-${f.shift}-${f.group}`;
  a.download = `opd-wait-history-${data.period.from}_${data.period.to}${clinicPart}${filterPart}-${bangkokStamp()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads exactly the displayed figures as .xlsx; exceljs is loaded only on click. */
export function HistoryExportButton({ data, std }: { data: OpdHistory; std: HistoryStd | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const onClick = async () => {
    setBusy(true);
    setError(false);
    try {
      await buildAndDownload(data, std);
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
