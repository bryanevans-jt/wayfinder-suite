import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isDirectorMutationAllowedPath,
  vocationalDirectorMaySeeClient,
} from "@wayfinder/supabase/director-scope";
import { updateClientStageForAdmin } from "./update-client-stage";

type MilestoneRow = { id: string; title: string; service_id: string };
type ClientRow = {
  id: string;
  current_service_id: string | null;
  current_stage_id: string | null;
  full_name?: string | null;
  contact_email?: string | null;
};

type FakeQuery = {
  select: (...args: unknown[]) => FakeQuery;
  eq: (...args: unknown[]) => FakeQuery;
  update: (...args: unknown[]) => FakeQuery;
  maybeSingle: () => Promise<{ data: unknown; error: null }>;
  then?: unknown;
};

function createStageAdmin(opts: {
  client: ClientRow;
  milestones: MilestoneRow[];
}) {
  let updatedStageId: string | null = null;
  let updatePayload: Record<string, unknown> | null = null;

  const admin = {
    from(table: string) {
      const state: {
        filters: Record<string, unknown>;
        updating: boolean;
        patch: Record<string, unknown> | null;
      } = {
        filters: {},
        updating: false,
        patch: null,
      };

      const query: FakeQuery = {
        select() {
          return query;
        },
        update(patch: unknown) {
          state.updating = true;
          state.patch = (patch as Record<string, unknown>) ?? null;
          return query;
        },
        eq(col: unknown, val: unknown) {
          state.filters[String(col)] = val;
          return query;
        },
        async maybeSingle() {
          if (table === "clients" && !state.updating) {
            if (state.filters.id === opts.client.id) {
              return { data: opts.client, error: null };
            }
            return { data: null, error: null };
          }
          if (table === "service_milestones") {
            const id = state.filters.id as string | undefined;
            const serviceId = state.filters.service_id as string | undefined;
            const row = opts.milestones.find((m) => {
              if (id && m.id !== id) return false;
              if (serviceId && m.service_id !== serviceId) return false;
              return Boolean(id);
            });
            return { data: row ?? null, error: null };
          }
          return { data: null, error: null };
        },
      };

      (query as { then: typeof Promise.prototype.then }).then = ((
        onfulfilled?: ((value: { data: unknown; error: null }) => unknown) | null,
        onrejected?: ((reason: unknown) => unknown) | null
      ) => {
        if (table === "clients" && state.updating) {
          updatePayload = state.patch;
          updatedStageId = String(state.patch?.current_stage_id ?? "");
          return Promise.resolve({ data: null, error: null }).then(
            onfulfilled ?? undefined,
            onrejected ?? undefined
          );
        }
        return Promise.resolve({ data: null, error: null }).then(
          onfulfilled ?? undefined,
          onrejected ?? undefined
        );
      }) as typeof Promise.prototype.then;

      return query;
    },
  };

  return {
    admin: admin as unknown as SupabaseClient,
    getUpdatedStageId: () => updatedStageId,
    getUpdatePayload: () => updatePayload,
  };
}

describe("director client stage mutation path", () => {
  it("allows vocational director stage saves under /api/clients/.../stage", () => {
    assert.equal(
      isDirectorMutationAllowedPath(
        "/api/clients/client-1/stage",
        "vocational_director"
      ),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/clients/client-1/stage", "transition_director"),
      true
    );
  });

  it("does not newly permit other client-page server actions for directors", () => {
    // Server actions POST to the page URL; keep that blocked so applications,
    // job start date, meeting requests, and restore stay closed to directors.
    assert.equal(
      isDirectorMutationAllowedPath("/dashboard/clients/client-1", "vocational_director"),
      false
    );
    assert.equal(
      isDirectorMutationAllowedPath(
        "/dashboard/clients/client-1",
        "transition_director"
      ),
      false
    );
  });

  it("keeps non-director roles unrestricted by the director mutation allow-list", () => {
    assert.equal(
      isDirectorMutationAllowedPath("/dashboard/clients/client-1", "es"),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/dashboard/clients/client-1", "supervisor"),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/clients/client-1/stage", "es"),
      true
    );
  });

  it("still refuses demo and discarded clients for vocational directors", () => {
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: false }),
      true
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "discarded", isDemo: false }),
      false
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: true }),
      false
    );
  });
});

describe("updateClientStageForAdmin", () => {
  it("saves a regular-client stage change including a backward move to Intake", async () => {
    const serviceId = "svc-ijp";
    const jobDevId = "ms-job-dev";
    const intakeId = "ms-intake";
    const { admin, getUpdatedStageId, getUpdatePayload } = createStageAdmin({
      client: {
        id: "client-1",
        current_service_id: serviceId,
        current_stage_id: jobDevId,
        full_name: "Client One",
        contact_email: null,
      },
      milestones: [
        { id: intakeId, title: "Phase 1: Intake", service_id: serviceId },
        { id: jobDevId, title: "Job Development", service_id: serviceId },
      ],
    });

    const result = await updateClientStageForAdmin(admin, "client-1", intakeId);

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.previousTitle, "Job Development");
      assert.equal(result.nextTitle, "Phase 1: Intake");
    }
    assert.equal(getUpdatedStageId(), intakeId);
    assert.equal(getUpdatePayload()?.current_stage_id, intakeId);
    assert.equal(typeof getUpdatePayload()?.last_activity_at, "string");
  });

  it("rejects an invalid milestone for the client's service", async () => {
    const { admin, getUpdatedStageId } = createStageAdmin({
      client: {
        id: "client-1",
        current_service_id: "svc-ijp",
        current_stage_id: "ms-job-dev",
      },
      milestones: [
        { id: "ms-job-dev", title: "Job Development", service_id: "svc-ijp" },
        { id: "ms-other", title: "Phase 1: Intake", service_id: "svc-other" },
      ],
    });

    const result = await updateClientStageForAdmin(admin, "client-1", "ms-other");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /Invalid milestone/i);
    }
    assert.equal(getUpdatedStageId(), null);
  });
});
