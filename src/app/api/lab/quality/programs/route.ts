import { pgQuery, withPgTransaction } from "@/lib/db/pg";
import { assertSameOriginRead, errorResponse, json, readJsonBody, validation } from "@/lib/http";
import { parseId, parseProgramInput } from "@/lib/lab/quality";
import { parsed, unwrap } from "@/lib/lab/quality-api";
import { requireLabEditor } from "@/lib/lab/quality-access";
import { createProgram, listPrograms, updateProgram } from "@/lib/lab/quality-store";

/**
 * EQA programme master (lab editors and admins, db/027). No DELETE: deactivate.
 *   GET                         -> { programs }
 *   POST body EqaProgramInput   -> { program }
 *   PUT  body + id              -> { program }
 */

const CONFLICT = "ชื่อโปรแกรมนี้มีอยู่แล้ว";

export async function GET(request: Request) {
  try {
    assertSameOriginRead(request.headers);
    await requireLabEditor();
    return json({ programs: await listPrograms({ query: pgQuery }) });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/programs");
  }
}

export async function POST(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    if ("id" in body) throw validation("โปรแกรมใหม่ต้องไม่มี id");
    const input = parsed(parseProgramInput(body));
    const program = unwrap(await withPgTransaction((tx) => createProgram(tx, input, actor)), CONFLICT);
    return json({ program }, 201);
  } catch (err) {
    return errorResponse(err, "api/lab/quality/programs");
  }
}

export async function PUT(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    const id = parseId(body.id);
    if (id === null) throw validation("ไม่ระบุโปรแกรมที่จะแก้ไข");
    const input = parsed(parseProgramInput(body));
    const program = unwrap(await withPgTransaction((tx) => updateProgram(tx, id, input, actor)), CONFLICT);
    return json({ program });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/programs");
  }
}
