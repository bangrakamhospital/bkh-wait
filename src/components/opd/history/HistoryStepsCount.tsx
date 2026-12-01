import { fmtNum } from "../../format";
import { LOW_SHARE_LABEL, SUPPRESSED_TEXT, type StepsShare } from "./historyFormat";

/** Amber text badge (never colour alone) for a small share. */
export function LowShareBadge() {
  return (
    <span className="ml-1 inline-block whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
      {LOW_SHARE_LABEL}
    </span>
  );
}

/** "1,995 จาก 3,409" with the share below; suppressed shows only the base, never a percentage or badge. */
export function StepsCount({ share, unit = false }: { share: StepsShare; unit?: boolean }) {
  const rai = unit ? " ราย" : "";
  if (share.suppressed) {
    return (
      <>
        <span className="block text-base font-medium text-slate-700">{SUPPRESSED_TEXT}</span>
        <span className="block text-xs text-slate-600">จาก {fmtNum(share.base)} ราย</span>
      </>
    );
  }
  return (
    <>
      <span className="block text-base font-semibold tabular-nums text-slate-900">
        {fmtNum(share.n)} จาก {fmtNum(share.base)}
        {rai}
      </span>
      {share.percentText ? (
        <span className="block text-xs text-slate-700">
          {share.percentText} ของผู้ป่วยที่พบแพทย์
          {share.low ? <LowShareBadge /> : null}
        </span>
      ) : null}
    </>
  );
}
