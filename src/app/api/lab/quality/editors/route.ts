import { assertSameOriginWrite } from "@/lib/admin/api";
import { pgQuery, withPgTransaction } from "@/lib/db/pg";
import { assertSameOriginRead, errorResponse, json, readJsonBody, validation } from "@/lib/http";
import { cleanField } from "@/lib/auth/request";
import { parsePrincipal } from "@/lib/lab/quality";
import { parsed, unwrap } from "@/lib/lab/quality-api";
import { requireLabEditor } from "@/lib/lab/quality-access";
import { grantEditor, listEditors, listGrantableUsers, revokeEditor } from "@/lib/lab/quality-store";

/**
 * Who may key in lab IQC / EQA besides the admins (admin only, db/027).
 *   GET                                   -> { editors, users }  users = approved staff (Provider ID)
 *   POST   body { principal, name? }      -> { editor }   "sso:<sub>" or a WAIT_USERS name
 *   DELETE ?principal=<principal>         -> { ok: true }
 * Audited (audit_log, action lab_quality.lab_editor.*). Applies on the
 * editor's next request.
 */

export async function GET(request: Request) {
  try {
    assertSameOriginRead(request.headers);
    await requireLabEditor({ adminOnly: true });
    const db = { query: pgQuery };
    const [editors, users] = await Promise.all([listEditors(db), listGrantableUsers(db)]);
    return json({ editors, users });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/editors");
  }
}

export async function POST(request: Request) {
  try {
    const { actor } = await requireLabEditor({ adminOnly: true });
    const body = await readJsonBody(request);
    if (Object.keys(body).some((k) => k !== "principal" && k !== "name")) throw validation("ข้อมูลที่ส่งมาไม่ถูกต้อง");
    const principal = parsed(parsePrincipal(body.principal));
    const name = cleanField(body.name, 200);
    const editor = unwrap(await withPgTransaction((tx) => grantEditor(tx, principal, name, actor)), "ผู้ใช้นี้มีสิทธิ์กรอกข้อมูลอยู่แล้ว");
    return json({ editor }, 201);
  } catch (err) {
    return errorResponse(err, "api/lab/quality/editors");
  }
}

export async function DELETE(request: Request) {
  try {
    const { actor } = await requireLabEditor({ adminOnly: true });
    assertSameOriginWrite(request.headers);
    const principal = parsed(parsePrincipal(new URL(request.url).searchParams.get("principal")));
    unwrap(await withPgTransaction((tx) => revokeEditor(tx, principal, actor)));
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err, "api/lab/quality/editors");
  }
}
