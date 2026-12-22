import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "@wayfinder/supabase/schema-fallback";
import {
  parseContactLogExtrasFromRow,
  type GvraSeTimesheetContactLogExtras,
} from "@/lib/gvra-se-timesheet-pdf";

/**
 * Load Traditional SE contact-log extras for timesheet rows.
 * Returns empty map when the GVRA columns migration is not applied yet.
 */
export async function loadGvraSeContactLogExtrasByIds(
  admin: SupabaseClient,
  contactLogIds: string[]
): Promise<Map<string, GvraSeTimesheetContactLogExtras>> {
  const map = new Map<string, GvraSeTimesheetContactLogExtras>();
  const ids = [...new Set(contactLogIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return map;

  const { data, error } = await admin
    .from("contact_logs")
    .select("id, in_community, gvra_activity_categories, gvra_activity_other")
    .in("id", ids);

  if (error) {
    if (isMissingSchemaError(error.message)) return map;
    // Older DBs without the new columns: retry id-only (no extras).
    if (/in_community|gvra_activity/i.test(error.message)) return map;
    throw new Error(error.message);
  }

  for (const row of data ?? []) {
    const id = (row.id as string | undefined)?.trim();
    if (!id) continue;
    map.set(
      id,
      parseContactLogExtrasFromRow({
        id,
        in_community: (row.in_community as boolean | null | undefined) ?? null,
        gvra_activity_categories:
          (row.gvra_activity_categories as string[] | null | undefined) ?? null,
        gvra_activity_other:
          (row.gvra_activity_other as string | null | undefined) ?? null,
      })
    );
  }

  return map;
}
