import { pgQuery, withPgTransaction } from "@/lib/db/pg";
import { assertSameOriginRead, errorResponse, json, readJsonBody, validation } from "@/lib/http";
import { parseId, parseTestInput } from "@/lib/lab/quality";
import { parsed, unwrap } from "@/lib/lab/quality-api";
import { requireLabEditor } from "@/lib/lab/quality-access";
import { createTest, listTests, updateTest } from "@/lib/lab/quality-store";

/**
 * IQC test master (lab editors and admins, db/027). No DELETE: deactivate.
 *   GET                    -> { tests }
 *   POST body QcTestInput  -> { test }
 *   PUT  body + id         -> { test }
 */

const CONFLICT = "รหัสรายการนี้มีอยู่แล้ว";

export async function GET(request: Request) {
  try {
    assertSameOriginRead(request.headers);
    await requireLabEditor();
    return json({ tests: await listTests({ query: pgQuery }) });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/tests");
  }
}

export async function POST(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    if ("id" in body) throw validation("รายการใหม่ต้องไม่มี id");
    const input = parsed(parseTestInput(body));
    const test = unwrap(await withPgTransaction((tx) => createTest(tx, input, actor)), CONFLICT);
    return json({ test }, 201);
  } catch (err) {
    return errorResponse(err, "api/lab/quality/tests");
  }
}

export async function PUT(request: Request) {
  try {
    const { actor } = await requireLabEditor();
    const body = await readJsonBody(request);
    const id = parseId(body.id);
    if (id === null) throw validation("ไม่ระบุรายการที่จะแก้ไข");
    const input = parsed(parseTestInput(body));
    const test = unwrap(await withPgTransaction((tx) => updateTest(tx, id, input, actor)), CONFLICT);
    return json({ test });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/tests");
  }
}
