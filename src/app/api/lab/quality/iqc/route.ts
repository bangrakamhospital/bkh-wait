import { assertSameOriginWrite } from "@/lib/admin/api";
import { pgQuery, withPgTransaction } from "@/lib/db/pg";
import { assertSameOriginRead, errorResponse, json, readJsonBody, validation } from "@/lib/http";
import { isMonthKey, parseId, parseIqcInput } from "@/lib/lab/quality";
import { parsed, unwrap } from "@/lib/lab/quality-api";
import { requireLabEditor } from "@/lib/lab/quality-access";
import { deleteIqc, listIqcMonth, listTests, upsertIqc } from "@/lib/lab/quality-store";

/**
 * IQC monthly rows (lab editors and admins, db/027).
 *   GET    ?month=YYYY-MM                       -> { tests, rows }
 *   PUT    body IqcInput (one test x level x month) -> { row }   insert or replace
 *   DELETE ?test=<id>&level=1..3&month=YYYY-MM  -> { ok: true }
 * Every write is audited (audit_log, action lab_quality.lab_iqc_month.*).
 */

export async function GET(request: Request) {
  try {
    assertSameOriginRead(request.headers);
    await requireLabEditor();
    const month = new URL(request.url).searchParams.get("month");
    if (!isMonthKey(month)) throw validation("เดือนต้องอยู่ในรูปแบบ YYYY-MM");
    const db = { query: pgQuery };
    const [tests, rows] = await Promise.all([listTests(db), listIqcMonth(db, month)]);
    return json({ tests, rows });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/iqc");
  }
}

export async function PUT(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const input = parsed(parseIqcInput(await readJsonBody(request)));
    const row = unwrap(await withPgTransaction((tx) => upsertIqc(tx, input, actor)));
    return json({ row });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/iqc");
  }
}

export async function DELETE(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    assertSameOriginWrite(request.headers);
    const q = new URL(request.url).searchParams;
    const testId = parseId(q.get("test"));
    const level = parseId(q.get("level"));
    const month = q.get("month");
    if (testId === null || level === null || level > 3 || !isMonthKey(month)) throw validation("ระบุรายการที่จะลบไม่ถูกต้อง");
    unwrap(await withPgTransaction((tx) => deleteIqc(tx, testId, level, month, actor)));
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/iqc");
  }
}
