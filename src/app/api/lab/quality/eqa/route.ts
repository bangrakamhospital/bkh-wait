import { assertSameOriginWrite } from "@/lib/admin/api";
import { pgQuery, withPgTransaction } from "@/lib/db/pg";
import { assertSameOriginRead, errorResponse, json, readJsonBody, validation } from "@/lib/http";
import { fiscalRange } from "@/lib/lab/period";
import { parseEqaInput, parseId } from "@/lib/lab/quality";
import { parsed, unwrap } from "@/lib/lab/quality-api";
import { requireLabEditor } from "@/lib/lab/quality-access";
import { createEqa, deleteEqa, listEqaRounds, listPrograms, updateEqa } from "@/lib/lab/quality-store";

/**
 * EQA rounds (lab editors and admins, db/027).
 *   GET    ?fy=2570          -> { programs, rounds }  rounds of that fiscal year
 *   POST   body EqaInput     -> { round }   new round
 *   PUT    body EqaInput+id  -> { round }   edit
 *   DELETE ?id=<id>          -> { ok: true }
 * Every write is audited (audit_log, action lab_quality.lab_eqa_round.*).
 */

const CONFLICT = "มีรอบนี้ของโปรแกรมนี้ในวันที่เดียวกันอยู่แล้ว";

export async function GET(request: Request) {
  try {
    assertSameOriginRead(request.headers);
    await requireLabEditor();
    const fy = new URL(request.url).searchParams.get("fy") ?? "";
    if (!/^25\d{2}$/.test(fy)) throw validation("ปีงบประมาณไม่ถูกต้อง");
    const { from, to } = fiscalRange(Number(fy));
    const db = { query: pgQuery };
    const [programs, rounds] = await Promise.all([listPrograms(db), listEqaRounds(db, from, to)]);
    return json({ programs, rounds });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/eqa");
  }
}

export async function POST(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    if ("id" in body) throw validation("รอบใหม่ต้องไม่มี id");
    const input = parsed(parseEqaInput(body));
    const round = unwrap(await withPgTransaction((tx) => createEqa(tx, input, actor)), CONFLICT);
    return json({ round }, 201);
  } catch (err) {
    return errorResponse(err, "api/lab/quality/eqa");
  }
}

export async function PUT(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    const id = parseId(body.id);
    if (id === null) throw validation("ไม่ระบุรอบที่จะแก้ไข");
    const input = parsed(parseEqaInput(body));
    const round = unwrap(await withPgTransaction((tx) => updateEqa(tx, id, input, actor)), CONFLICT);
    return json({ round });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/eqa");
  }
}

export async function DELETE(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    assertSameOriginWrite(request.headers);
    const id = parseId(new URL(request.url).searchParams.get("id"));
    if (id === null) throw validation("ไม่ระบุรอบที่จะลบ");
    unwrap(await withPgTransaction((tx) => deleteEqa(tx, id, actor)));
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/eqa");
  }
}
