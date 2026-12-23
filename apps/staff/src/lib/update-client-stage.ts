import type { SupabaseClient } from "@supabase/supabase-js";

export type UpdateClientStageResult =
  | { ok: true; previousTitle: string; nextTitle: string }
  | { ok: false; error: string };

/**
 * Apply a client stage change after write access has already been verified.
 * Stage order is not restricted — earlier stages (e.g. Intake after Job
 * Development) are allowed.
 */
export async function updateClientStageForAdmin(
  admin: SupabaseClient,
  clientId: string,
  milestoneId: string
): Promise<UpdateClientStageResult> {
  const { data: client, error: clientErr } = await admin
    .from("clients")
    .select("id, current_service_id, current_stage_id, full_name, contact_email")
    .eq("id", clientId)
    .maybeSingle();

  if (clientErr || !client?.current_service_id) {
    return { ok: false, error: "Client not found or has no service" };
  }

  const { data: milestone, error: msErr } = await admin
    .from("service_milestones")
    .select("id, title")
    .eq("id", milestoneId)
    .eq("service_id", client.current_service_id)
    .maybeSingle();

  if (msErr || !milestone) {
    return { ok: false, error: "Invalid milestone for this client’s service" };
  }

  const prevStageId = client.current_stage_id as string | null;
  let prevTitle = "";
  if (prevStageId) {
    const { data: prev } = await admin
      .from("service_milestones")
      .select("title")
      .eq("id", prevStageId)
      .maybeSingle();
    prevTitle = String(prev?.title ?? "");
  }

  const { error: updErr } = await admin
    .from("clients")
    .update({
      current_stage_id: milestoneId,
      last_activity_at: new Date().toISOString(),
    })
    .eq("id", clientId);

  if (updErr) {
    return { ok: false, error: updErr.message ?? "Update failed" };
  }

  const nextTitle = String(milestone.title ?? "");
  const fromIntake =
    /phase\s*1\s*:\s*intake/i.test(prevTitle) || /^needs\s+intake$/i.test(prevTitle.trim());
  const leftIntake =
    fromIntake &&
    !/phase\s*1\s*:\s*intake/i.test(nextTitle) &&
    !/^needs\s+intake$/i.test(nextTitle.trim());
  if (leftIntake) {
    const { markIntakeReadyToBill } = await import("@wayfinder/supabase/intake-billing");
    await markIntakeReadyToBill(admin, { clientId, reason: "intake_stage" });
  }

  return { ok: true, previousTitle: prevTitle, nextTitle };
}
