import { FlaskConical } from "lucide-react";

/** Accessible name of the mark: the patient waits for a lab result. */
export const LAB_WAITING_TEXT = "กำลังรอผลแลป";

/**
 * Small "waiting for a lab result" mark (icon + "แลป") next to a wait time.
 * Screen readers read LAB_WAITING_TEXT once; aggregate only, no patient data.
 */
export function LabMark({ withText = false }: { withText?: boolean }) {
  return (
    <span
      role="img"
      aria-label={LAB_WAITING_TEXT}
      title={LAB_WAITING_TEXT}
      className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium text-amber-700"
    >
      <FlaskConical aria-hidden className="h-3.5 w-3.5 shrink-0" />
      <span aria-hidden>{withText ? LAB_WAITING_TEXT : "แลป"}</span>
    </span>
  );
}
