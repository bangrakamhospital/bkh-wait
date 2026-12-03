/**
 * The ONE rule for which clinics' stored rows the web app shows, as SQL
 * conditions (constants only, no input). A clinic is left out when it is
 * hidden (visible = false) or merged into another clinic (merge_into,
 * db/014): the worker counts a merged clinic's visits in its target, so any
 * row of its own is from before the rule or from an older worker (rollback)
 * and is never shown as a room, nor added to the target.
 *
 * Every public and staff read path of src/lib/opd uses these.
 */

/** `c` = opd_clinic_config, LEFT JOINed (no row = shown). */
export const SHOWN_BY_CONFIG = "(coalesce(c.visible, true) AND c.merge_into IS NULL)";

/** `c` = the opd_clinic_catalog view. */
export const SHOWN_BY_CATALOG = "(c.visible AND c.merge_into IS NULL)";
