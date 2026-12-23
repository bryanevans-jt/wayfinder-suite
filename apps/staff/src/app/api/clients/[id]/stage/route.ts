import { assertStaffClientWriteAccess } from "@/lib/es-client-access";
import { updateClientStageForAdmin } from "@/lib/update-client-stage";
import {
  finishActionFailure,
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import { assertNotPreviewMutation } from "@wayfinder/supabase/preview-server";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

type Body = {
  milestoneId?: string;
};

function revalidateClientPaths(clientId: string) {
  revalidatePath("/dashboard/clients");
  revalidatePath(`/dashboard/clients/${clientId}`);
  revalidatePath("/dashboard/counselor");
  revalidatePath(`/dashboard/counselor/clients/${clientId}`);
  revalidatePath("/dashboard/billable-hours");
  revalidatePath("/dashboard/timesheet");
  revalidatePath("/dashboard/supervisor");
}

/**
 * Stage-only mutation path for client pages.
 * Directors may POST here (under `/api/clients`) without opening the broader
 * `/dashboard/clients/[id]` server-action surface.
 */
export async function POST(request: Request, context: RouteContext) {
  const route = "api/clients/stage";
  let actorUserId: string | undefined;

  try {
    await assertNotPreviewMutation();
  } catch (err) {
    const failure = await finishActionFailure(
      "staff",
      route,
      err,
      {},
      "Read-only preview — exit preview to make changes."
    );
    return NextResponse.json(failure, { status: 403 });
  }

  const { id: clientId } = await context.params;
  if (!clientId?.trim()) {
    return NextResponse.json({ ok: false, error: "Client is required." }, { status: 400 });
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }

  const milestoneId = body.milestoneId?.trim();
  if (!milestoneId) {
    return NextResponse.json({ ok: false, error: "Select a stage" }, { status: 400 });
  }

  try {
    const { admin, userId } = await assertStaffClientWriteAccess(clientId);
    actorUserId = userId;

    const result = await updateClientStageForAdmin(admin, clientId, milestoneId);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    revalidateClientPaths(clientId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save stage";
    if (message === "Forbidden") {
      return NextResponse.json({ ok: false, error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
    }
    if (message === "Client not assigned to you") {
      return NextResponse.json({ ok: false, error: USER_FACING_FORBIDDEN }, { status: 403 });
    }
    const failure = await finishActionFailure(
      "staff",
      route,
      err,
      { userId: actorUserId },
      "We could not save this stage."
    );
    return NextResponse.json(failure, { status: 500 });
  }
}
