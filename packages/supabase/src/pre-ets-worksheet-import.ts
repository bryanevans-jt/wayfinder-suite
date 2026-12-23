import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPreEtsSettings, resolvePreEtsWorksheetServiceFields } from "./pre-ets-settings";
import {
  markBlankAuthAsNotApprovedWhenGroupHasAuthNumbers,
  parseDistrictWorksheet,
  type ParsedDistrictWorksheet,
  type ParsedWorksheetGroup,
} from "./pre-ets-worksheet-parser";
import {
  loadPreEtsDistrictServingMetrics,
  type PreEtsServingMetricsMonth,
} from "./pre-ets-serving-metrics";
import {
  linkPreEtsClassSetupToSchool,
  resolveWorksheetSchoolName,
  type SchoolNameResolutionWarning,
} from "./pre-ets-class-setup";
import {
  countPendingAuthorizationsForDistrictMonth,
  resolveAuthorizationForWorksheetRow,
  type AuthMatchStats,
} from "./pre-ets-worksheet-auth-match";
import { hideEmptyPreEtsProgramGroupsForMonth } from "./pre-ets-empty-pipeline-shells";
import { restorePreEtsProgramGroupFromWorksheetImport } from "./pre-ets-program-group-visibility";
import {
  applyWorksheetGroupMapping,
  findProgramGroupForWorksheetImport,
  loadWorksheetGroupMappings,
  normalizeWorksheetHeaderKey,
  programGroupMatchesWorksheetHeader,
  resolveWorksheetGroupMapping,
  worksheetGroupMappingMatchesParsedSchool,
} from "./pre-ets-worksheet-group-mapping";
import { fetchAllPostgrestRowsByIn } from "./postgrest-fetch-all";
import {
  maybeAutoReleaseServiceMonthAfterUpload,
  softHoldPreEtsRosterEntries,
} from "./pre-ets-field-release";
import { isPreEtsAuthorizationReleasedToField } from "./pre-ets-release";
import { notifyPreEtsRosterUpdated } from "./pre-ets-roster-released-notify";
import {
  mayRewritePreEtsProgramGroupInstructorName,
  preEtsServiceMonthUsesFrozenWorksheetInstructor,
  resolvePrimaryInstructorForSchool,
} from "./pre-ets-staff-assignments";

export type PreEtsYtdWarning = {
  participantId: string;
  fullName: string;
  currentYtd: number;
  unitsAdding: number;
  threshold: number;
};

export type SkippedEmptyWorksheetGroup = {
  schoolName: string;
  groupName: string;
  headerRaw: string;
};

export type NewlyCreatedWorksheetSchool = {
  schoolId: string;
  schoolName: string;
};

export type CommitWorksheetImportResult =
  | {
      ok: true;
      districtId: string;
      ytdWarnings: PreEtsYtdWarning[];
      authMatchStats: AuthMatchStats;
      schoolNameWarnings: SchoolNameResolutionWarning[];
      /** Parsed groups with no eligible students — no authorization/roster created. */
      skippedEmptyGroups: SkippedEmptyWorksheetGroup[];
      /** School/group names with roster activity in this commit (for Accounts notifications). */
      schoolGroupLabels: string[];
      serviceMonth: string;
      districtNumber: string;
      /** District-wide serving totals for this billing month after commit (PID students). */
      servingMetrics: PreEtsServingMetricsMonth | null;
      /**
       * Schools inserted by this commit that did not exist before. Uploader should
       * choose an Assignments-tab instructor (may leave blank / unassigned).
       */
      newSchools: NewlyCreatedWorksheetSchool[];
    }
  | { ok: false; error: string };

export type { SchoolNameResolutionWarning } from "./pre-ets-class-setup";

export type CommitWorksheetImportOptions = {
  /** Supervisor planning upload: commit from `parsed` without a separate approve step. */
  allowDirectCommit?: boolean;
  /** Re-apply a committed import after re-parsing stored `file_content` (clears month data first). */
  allowRecommit?: boolean;
};

export type ReprocessCommittedWorksheetImportResult =
  | (CommitWorksheetImportResult & { ok: true; reparsedGroupCount: number; reparsedStudentCount: number })
  | { ok: false; error: string };

/**
 * Instructor text for a program group on import.
 * Before Jan 2027: spreadsheet / mapping text.
 * Jan 2027+: Assignments-tab primary (or blank) — only applied on insert, or on
 * update when the service month is still current/future (never rewrite past months).
 */
async function resolveInstructorNameForProgramGroupImport(
  admin: SupabaseClient,
  input: {
    schoolId: string;
    serviceMonth: string;
    spreadsheetInstructorName: string | null | undefined;
  }
): Promise<string | null> {
  if (preEtsServiceMonthUsesFrozenWorksheetInstructor(input.serviceMonth)) {
    return input.spreadsheetInstructorName?.trim() || null;
  }
  const primary = await resolvePrimaryInstructorForSchool(admin, input.schoolId);
  return primary?.fullName?.trim() || null;
}

async function upsertProgramGroup(
  admin: SupabaseClient,
  input: {
    schoolId: string;
    officeId: string;
    importId: string;
    serviceMonth: string;
    group: ParsedWorksheetGroup;
    settings: Awaited<ReturnType<typeof loadPreEtsSettings>>;
    instructorName: string | null;
  }
): Promise<string | null> {
  const { serviceCode, serviceLabel } = resolvePreEtsWorksheetServiceFields(
    input.group.serviceCode,
    input.group.serviceLabel,
    input.settings
  );
  const headerKey = normalizeWorksheetHeaderKey(input.group.headerRaw);
  let existingId = await findProgramGroupForWorksheetImport(admin, {
    schoolId: input.schoolId,
    serviceMonth: input.serviceMonth,
    group: input.group,
  });

  if (existingId) {
    const { data: stored } = await admin
      .from("pre_ets_program_groups")
      .select("worksheet_header_key, header_raw")
      .eq("id", existingId)
      .maybeSingle();
    if (
      stored &&
      !programGroupMatchesWorksheetHeader(
        {
          worksheet_header_key: (stored.worksheet_header_key as string | null) ?? null,
          header_raw: String(stored.header_raw ?? ""),
        },
        input.group.headerRaw
      )
    ) {
      existingId = null;
    }
  }

  if (existingId) {
    const updatePayload: Record<string, unknown> = {
      worksheet_import_id: input.importId,
      header_raw: input.group.headerRaw,
      group_name: input.group.groupName,
      frequency: input.group.frequency,
      class_time: input.group.classTime,
      service_code: serviceCode,
      service_label: serviceLabel,
      worksheet_header_key: headerKey || null,
    };
    // Never rewrite instructor_name once the service month is a past record
    // (all months before Jan 2027, and past Jan-2027+ months). Current/future
    // Jan 2027+ months may refresh from the Assignments-tab primary.
    if (mayRewritePreEtsProgramGroupInstructorName(input.serviceMonth)) {
      updatePayload.instructor_name = input.instructorName;
    }

    await admin.from("pre_ets_program_groups").update(updatePayload).eq("id", existingId);
    return existingId;
  }

  const { data: programGroup, error: pgErr } = await admin
    .from("pre_ets_program_groups")
    .insert({
      school_id: input.schoolId,
      gvra_office_id: input.officeId,
      worksheet_import_id: input.importId,
      service_month: input.serviceMonth,
      header_raw: input.group.headerRaw,
      worksheet_header_key: headerKey || null,
      group_name: input.group.groupName,
      frequency: input.group.frequency,
      instructor_name: input.instructorName,
      class_time: input.group.classTime,
      service_code: serviceCode,
      service_label: serviceLabel,
    })
    .select("id")
    .single();

  if (pgErr || !programGroup) return null;
  return programGroup.id as string;
}

export type WorksheetImportActionResult = { ok: true } | { ok: false; error: string };

type WorksheetParseMeta = {
  rejectionReason?: string;
  rejectedAt?: string;
  rejectedBy?: string;
};

function parseMetaFromResult(parseResult: unknown): WorksheetParseMeta | null {
  if (!parseResult || typeof parseResult !== "object") return null;
  const meta = (parseResult as Record<string, unknown>)._meta;
  if (!meta || typeof meta !== "object") return null;
  return meta as WorksheetParseMeta;
}

export async function approveWorksheetImport(
  admin: SupabaseClient,
  importId: string,
  userId: string
): Promise<WorksheetImportActionResult> {
  const { data: imp, error } = await admin
    .from("pre_ets_worksheet_imports")
    .select("id, status, parse_result")
    .eq("id", importId)
    .maybeSingle();

  if (error || !imp) {
    return { ok: false, error: error?.message ?? "Import not found" };
  }
  if (imp.status === "committed") {
    return { ok: false, error: "Import already committed" };
  }
  if (imp.status === "rejected") {
    return { ok: false, error: "Import was rejected — upload a new file" };
  }

  const parsed = imp.parse_result as Record<string, unknown>;
  const { _meta: _removed, ...worksheetData } = parsed;

  await admin
    .from("pre_ets_worksheet_imports")
    .update({
      status: "approved",
      approved_by: userId,
      parse_result: worksheetData,
    })
    .eq("id", importId);

  return { ok: true };
}

export async function rejectWorksheetImport(
  admin: SupabaseClient,
  importId: string,
  userId: string,
  reason: string
): Promise<WorksheetImportActionResult> {
  const trimmed = reason.trim();
  if (!trimmed) {
    return { ok: false, error: "Rejection reason is required" };
  }

  const { data: imp, error } = await admin
    .from("pre_ets_worksheet_imports")
    .select("id, status, parse_result")
    .eq("id", importId)
    .maybeSingle();

  if (error || !imp) {
    return { ok: false, error: error?.message ?? "Import not found" };
  }
  if (imp.status === "committed") {
    return { ok: false, error: "Cannot reject a committed import" };
  }

  const parsed = (imp.parse_result ?? {}) as Record<string, unknown>;

  await admin
    .from("pre_ets_worksheet_imports")
    .update({
      status: "rejected",
      approved_by: null,
      parse_result: {
        ...parsed,
        _meta: {
          rejectionReason: trimmed,
          rejectedAt: new Date().toISOString(),
          rejectedBy: userId,
        },
      },
    })
    .eq("id", importId);

  return { ok: true };
}

export function worksheetRejectionReason(parseResult: unknown): string | null {
  return parseMetaFromResult(parseResult)?.rejectionReason ?? null;
}

export async function commitWorksheetImport(
  admin: SupabaseClient,
  importId: string,
  userId: string,
  options?: CommitWorksheetImportOptions
): Promise<CommitWorksheetImportResult> {
  const { data: imp, error: impErr } = await admin
    .from("pre_ets_worksheet_imports")
    .select("*")
    .eq("id", importId)
    .maybeSingle();

  if (impErr || !imp) {
    return { ok: false, error: impErr?.message ?? "Import not found" };
  }

  const allowRecommit = options?.allowRecommit === true;
  if (imp.status === "committed" && !allowRecommit) {
    return { ok: false, error: "Import already committed" };
  }
  if (imp.status === "rejected") {
    const reason = worksheetRejectionReason(imp.parse_result) ?? "Worksheet was rejected";
    return { ok: false, error: reason };
  }
  const allowDirect = options?.allowDirectCommit === true || allowRecommit;
  if (!allowDirect && imp.status !== "approved") {
    return { ok: false, error: "Worksheet must be approved before commit" };
  }
  if (
    allowDirect &&
    !allowRecommit &&
    imp.status !== "parsed" &&
    imp.status !== "approved"
  ) {
    return { ok: false, error: "Worksheet cannot be committed in its current state" };
  }

  const parsed = imp.parse_result as ParsedDistrictWorksheet;
  if (!parsed?.districtNumber || !parsed.serviceMonth || !parsed.schoolYear) {
    return { ok: false, error: "Parsed worksheet missing district, month, or school year" };
  }

  const settings = await loadPreEtsSettings(admin);
  const ytdThreshold = settings.ytd_unit_warning_threshold;
  const ytdWarnings: PreEtsYtdWarning[] = [];
  const warnedParticipants = new Set<string>();

  const authMatchStats: AuthMatchStats = {
    authorizationsMatched: 0,
    authorizationsCreated: 0,
    rosterEntriesUpdated: 0,
    unmatchedStudents: [],
    instructorSchoolsAssigned: 0,
    instructorNamesIgnored: 0,
    pendingAuthsRemaining: 0,
  };
  const schoolNameWarnings: SchoolNameResolutionWarning[] = [];
  const skippedEmptyGroups: SkippedEmptyWorksheetGroup[] = [];
  const schoolGroupLabels = new Set<string>();
  const newSchoolsById = new Map<string, NewlyCreatedWorksheetSchool>();

  const { data: district, error: distErr } = await admin
    .from("pre_ets_districts")
    .upsert(
      {
        gvra_district_number: parsed.districtNumber,
        school_year: parsed.schoolYear,
        label: parsed.districtLine,
      },
      { onConflict: "gvra_district_number,school_year" }
    )
    .select("id")
    .single();

  if (distErr || !district) {
    return { ok: false, error: distErr?.message ?? "Could not upsert district" };
  }

  const districtId = district.id as string;

  await admin
    .from("pre_ets_worksheet_imports")
    .update({ district_id: districtId })
    .eq("id", importId);

  const groupMappings = await loadWorksheetGroupMappings(admin, {
    schoolYear: parsed.schoolYear,
    districtId,
  });

  for (const office of parsed.offices) {
    const { data: officeRow, error: officeErr } = await admin
      .from("pre_ets_gvra_offices")
      .upsert(
        { district_id: districtId, name: office.name },
        { onConflict: "district_id,name" }
      )
      .select("id")
      .single();

    if (officeErr || !officeRow) continue;
    const officeId = officeRow.id as string;

    for (const group of office.groups) {
      // School + PID + name required; skip rows without PID or name; skip groups with zero PIDs.
      if (!group.schoolName.trim()) {
        skippedEmptyGroups.push({
          schoolName: group.schoolName || "(missing school)",
          groupName: group.groupName,
          headerRaw: group.headerRaw,
        });
        continue;
      }
      // Defense in depth for older parse_result JSON: blank A&I in a numbered group
      // is NOT APPROVED (whole-group blank stays pending).
      markBlankAuthAsNotApprovedWhenGroupHasAuthNumbers(group);

      const groupStudents = group.students.filter(
        (s) =>
          !s.notApproved &&
          s.participantId.trim().length > 0 &&
          s.studentName.trim().length > 0
      );
      if (groupStudents.length === 0) {
        skippedEmptyGroups.push({
          schoolName: group.schoolName,
          groupName: group.groupName,
          headerRaw: group.headerRaw,
        });
        continue;
      }

      const mapping = resolveWorksheetGroupMapping(groupMappings, group.headerRaw);
      if (mapping && worksheetGroupMappingMatchesParsedSchool(group.headerRaw, mapping)) {
        applyWorksheetGroupMapping(group, mapping);
      } else if (mapping) {
        group.groupName = mapping.canonical_group_name;
        group.instructorName = mapping.canonical_instructor_name;
      }

      const resolution = await resolveWorksheetSchoolName(admin, {
        districtId,
        schoolYear: parsed.schoolYear,
        districtNumber: parsed.districtNumber,
        worksheetSchoolName: group.schoolName,
      });

      if (resolution.warning) {
        schoolNameWarnings.push(resolution.warning);
      }

      let schoolName = resolution.resolvedName;
      let schoolId = mapping?.canonical_school_id ?? null;

      if (schoolId) {
        const { data: linkedSchool } = await admin
          .from("pre_ets_schools")
          .select("id, name")
          .eq("id", schoolId)
          .maybeSingle();
        if (linkedSchool?.id) {
          schoolName = linkedSchool.name as string;
        } else {
          schoolId = null;
        }
      }

      if (!schoolId) {
        const { data: existingSchool } = await admin
          .from("pre_ets_schools")
          .select("id")
          .eq("district_id", districtId)
          .eq("name", schoolName)
          .maybeSingle();

        const { data: school, error: schoolErr } = await admin
          .from("pre_ets_schools")
          .upsert(
            {
              district_id: districtId,
              gvra_office_id: officeId,
              name: schoolName,
            },
            { onConflict: "district_id,name" }
          )
          .select("id")
          .single();

        if (schoolErr || !school) continue;
        schoolId = school.id as string;
        if (!existingSchool?.id) {
          newSchoolsById.set(schoolId, {
            schoolId,
            schoolName,
          });
        }
      }

      const instructorNameForGroup = await resolveInstructorNameForProgramGroupImport(
        admin,
        {
          schoolId,
          serviceMonth: parsed.serviceMonth,
          spreadsheetInstructorName: group.instructorName,
        }
      );

      const programGroupId = await upsertProgramGroup(admin, {
        schoolId,
        officeId,
        importId,
        serviceMonth: parsed.serviceMonth,
        group,
        settings,
        instructorName: instructorNameForGroup,
      });

      if (!programGroupId) continue;

      const worksheetHeaderKey = normalizeWorksheetHeaderKey(group.headerRaw);

      await restorePreEtsProgramGroupFromWorksheetImport(admin, programGroupId);

      await linkPreEtsClassSetupToSchool(admin, {
        schoolYear: parsed.schoolYear,
        districtNumber: parsed.districtNumber,
        schoolName,
        schoolId,
        programGroupId,
        classTime: group.classTime,
      });

      const byAuth = new Map<string, typeof groupStudents>();

      for (const student of groupStudents) {
        const headerScope = worksheetHeaderKey || group.headerRaw.trim().toLowerCase();
        const key =
          student.authType === "individual"
            ? `ind:${student.participantId}:${student.authNumber || "pending"}:${headerScope}`
            : `grp:${student.authNumber || "pending"}:${headerScope}`;
        const list = byAuth.get(key) ?? [];
        list.push(student);
        byAuth.set(key, list);
      }

      for (const [, students] of byAuth) {
        const first = students[0];
        if (!first) continue;

        const authType =
          first.authType === "individual"
            ? "individual"
            : first.authType === "group"
              ? "group"
              : "pending";

        const resolved = await resolveAuthorizationForWorksheetRow(admin, {
          schoolId,
          serviceMonth: parsed.serviceMonth,
          schoolYear: parsed.schoolYear,
          programGroupId,
          worksheetHeaderKey,
          group,
          students,
          first,
          authType,
          settings,
        });

        if (!resolved) continue;

        const authId = resolved.authId;

        if (resolved.matchedPending) authMatchStats.authorizationsMatched++;
        if (resolved.createdNew) {
          authMatchStats.authorizationsCreated++;
          if (first.authNumber) {
            authMatchStats.unmatchedStudents.push({
              participantId: first.participantId,
              fullName: first.studentName,
              reason: "No pending authorization found — created new authorization",
            });
          }
        }

        const studentPayloadByParticipant = new Map<
          string,
          {
            participant_id: string;
            full_name: string;
            school_year: string;
            primary_school_id: string;
          }
        >();
        for (const row of students) {
          studentPayloadByParticipant.set(row.participantId, {
            participant_id: row.participantId,
            full_name: row.studentName,
            school_year: parsed.schoolYear,
            primary_school_id: schoolId,
          });
        }

        const studentPayload = [...studentPayloadByParticipant.values()];
        const studentBatch = await admin
          .from("pre_ets_students")
          .upsert(studentPayload, {
            onConflict: "participant_id,school_year",
          })
          .select("id, participant_id");

        let studentRows = studentBatch.data ?? [];
        if (studentBatch.error) {
          studentRows = [];
          for (const payload of studentPayload) {
            const { data: student } = await admin
              .from("pre_ets_students")
              .upsert(payload, {
                onConflict: "participant_id,school_year",
              })
              .select("id, participant_id")
              .maybeSingle();
            if (student) studentRows.push(student);
          }
        }
        if (studentRows.length === 0) continue;

        const studentIdByParticipant = new Map(
          studentRows.map((student) => [
            String(student.participant_id),
            String(student.id),
          ])
        );
        const studentIds = [...studentIdByParticipant.values()];

        const ytdPayload = studentIds.map((studentId) => ({
            student_id: studentId,
            school_year: parsed.schoolYear,
            billable_units: 0,
          }));
        const { error: ytdBatchError } = await admin
          .from("pre_ets_student_ytd_units")
          .upsert(ytdPayload,
          { onConflict: "student_id,school_year", ignoreDuplicates: true }
          );
        if (ytdBatchError) {
          for (const payload of ytdPayload) {
            await admin.from("pre_ets_student_ytd_units").upsert(payload, {
              onConflict: "student_id,school_year",
              ignoreDuplicates: true,
            });
          }
        }

        const ytdRows = await fetchAllPostgrestRowsByIn<{
          student_id: string;
          billable_units: number | null;
        }>(
          admin,
          "pre_ets_student_ytd_units",
          "student_id, billable_units",
          "student_id",
          studentIds,
          {
            order: { column: "id", ascending: true },
            applyFilters: (query) =>
              query.eq("school_year", parsed.schoolYear),
          }
        );
        const currentYtdByStudent = new Map(
          ytdRows.map((row) => [
            String(row.student_id),
            Number(row.billable_units ?? 0),
          ])
        );

        const rosterByStudent = new Map<
          string,
          {
            authorization_id: string;
            student_id: string;
            units_approved: number;
            class_time: string | null;
            invoice_number: string | null;
            billed_cents: number | null;
            not_approved: boolean;
            list_order: number;
            removed_at: null;
            removed_reason: null;
          }
        >();
        for (const row of students) {
          const studentId = studentIdByParticipant.get(row.participantId);
          if (!studentId) continue;
          const currentYtd = currentYtdByStudent.get(studentId) ?? 0;
          if (
            currentYtd + row.units > ytdThreshold &&
            !warnedParticipants.has(row.participantId)
          ) {
            warnedParticipants.add(row.participantId);
            ytdWarnings.push({
              participantId: row.participantId,
              fullName: row.studentName,
              currentYtd,
              unitsAdding: row.units,
              threshold: ytdThreshold,
            });
          }

          let billedCents: number | null = null;
          if (row.billed) {
            const amount = Number.parseFloat(row.billed.replace(/[^0-9.]/g, ""));
            if (Number.isFinite(amount)) billedCents = Math.round(amount * 100);
          }
          rosterByStudent.set(studentId, {
            authorization_id: authId,
            student_id: studentId,
            units_approved: row.units,
            class_time:
              row.classTime?.trim() || group.classTime?.trim() || null,
            invoice_number: row.invoiceNumber || null,
            billed_cents: billedCents,
            not_approved: false,
            list_order: row.listOrder,
            removed_at: null,
            removed_reason: null,
          });
        }

        const rosterPayload = [...rosterByStudent.values()];
        if (rosterPayload.length > 0) {
          const { error: rosterBatchError } = await admin
            .from("pre_ets_roster_entries")
            .upsert(rosterPayload, {
              onConflict: "authorization_id,student_id",
            });
          if (!rosterBatchError) {
            authMatchStats.rosterEntriesUpdated += rosterPayload.length;
          } else {
            for (const payload of rosterPayload) {
              const { error } = await admin
                .from("pre_ets_roster_entries")
                .upsert(payload, {
                  onConflict: "authorization_id,student_id",
                });
              if (!error) authMatchStats.rosterEntriesUpdated++;
            }
          }
        }

        // Soft-hold students dropped from the spreadsheet for this authorization.
        const { data: existingRoster } = await admin
          .from("pre_ets_roster_entries")
          .select("id, student_id, removed_at")
          .eq("authorization_id", authId);
        const keptIds = new Set(rosterByStudent.keys());
        const dropIds = (existingRoster ?? [])
          .filter((e) => !keptIds.has(e.student_id as string) && !e.removed_at)
          .map((e) => e.id as string);
        if (dropIds.length > 0) {
          await softHoldPreEtsRosterEntries(admin, dropIds, "removed_from_worksheet");
        }

        const { data: authMeta } = await admin
          .from("pre_ets_authorizations")
          .select("auth_number, auth_type, field_released_at, service_code")
          .eq("id", authId)
          .maybeSingle();
        if (
          authMeta &&
          isPreEtsAuthorizationReleasedToField({
            auth_number: authMeta.auth_number as string | null,
            auth_type: authMeta.auth_type as string,
            field_released_at: authMeta.field_released_at as string | null,
          }) &&
          dropIds.length > 0
        ) {
          await notifyPreEtsRosterUpdated(admin, {
            authorizationId: authId,
            schoolId,
            schoolLabel: schoolName,
            serviceMonth: parsed.serviceMonth,
            changeSummary: `${dropIds.length} student(s) removed from the active roster after spreadsheet update. Open Pre-ETS to review.`,
          });
        }

        if (!first.authNumber) {
          schoolGroupLabels.add(schoolName);
        }
      }
    }
  }

  authMatchStats.pendingAuthsRemaining = await countPendingAuthorizationsForDistrictMonth(
    admin,
    districtId,
    parsed.serviceMonth
  );

  // Spreadsheet instructor names must never create/change school assignments.
  authMatchStats.instructorSchoolsAssigned = 0;
  authMatchStats.instructorNamesIgnored = 0;

  let servingMetrics: PreEtsServingMetricsMonth | null = null;
  try {
    servingMetrics = await loadPreEtsDistrictServingMetrics(admin, {
      districtId,
      serviceMonth: parsed.serviceMonth,
    });
    servingMetrics = {
      ...servingMetrics,
      lastWorksheetCommittedAt: new Date().toISOString(),
    };
  } catch {
    servingMetrics = null;
  }

  const commitWarnings = {
    ytdWarnings,
    authMatchStats,
    schoolNameWarnings,
    skippedEmptyGroups,
    servingMetrics,
  };

  await admin
    .from("pre_ets_worksheet_imports")
    .update({
      status: "committed",
      committed_at: new Date().toISOString(),
      approved_by: userId,
      commit_warnings: commitWarnings,
    })
    .eq("id", importId);

  // Late uploads on/after the 20th auto-release next-month rosters to instructors.
  try {
    await maybeAutoReleaseServiceMonthAfterUpload(admin, {
      serviceMonth: parsed.serviceMonth,
      actorUserId: userId,
    });
  } catch {
    // Release must not block a successful commit.
  }

  // Hide leftover groups with no PIDs and no A&I for this district/month.
  try {
    await hideEmptyPreEtsProgramGroupsForMonth(admin, {
      serviceMonth: parsed.serviceMonth,
      actorUserId: userId,
      districtIds: [districtId],
    });
  } catch {
    // Visibility cleanup must not block a successful commit.
  }

  return {
    ok: true,
    districtId,
    ytdWarnings,
    authMatchStats,
    schoolNameWarnings,
    skippedEmptyGroups,
    schoolGroupLabels: [...schoolGroupLabels],
    serviceMonth: parsed.serviceMonth,
    districtNumber: parsed.districtNumber,
    servingMetrics,
    newSchools: [...newSchoolsById.values()].sort((a, b) =>
      a.schoolName.localeCompare(b.schoolName)
    ),
  };
}

/** Re-parse stored upload text and merge rosters (does not clear the district billing month). */
export async function reprocessCommittedWorksheetImport(
  admin: SupabaseClient,
  importId: string,
  userId: string
): Promise<ReprocessCommittedWorksheetImportResult> {
  const { data: imp, error: impErr } = await admin
    .from("pre_ets_worksheet_imports")
    .select("id, status, file_content, service_month, school_year, district_id, parse_result")
    .eq("id", importId)
    .maybeSingle();

  if (impErr || !imp) {
    return { ok: false, error: impErr?.message ?? "Import not found" };
  }
  if (imp.status !== "committed") {
    return { ok: false, error: "Only committed imports can be reprocessed from the stored file" };
  }
  const fileContent = typeof imp.file_content === "string" ? imp.file_content.trim() : "";
  if (!fileContent) {
    return {
      ok: false,
      error: "Original worksheet text is not stored for this import — upload the file again",
    };
  }

  const settings = await loadPreEtsSettings(admin);
  const parsed = parseDistrictWorksheet(fileContent, {
    notApprovedMarker: settings.not_approved_marker,
    groupAuthDigitCount: settings.group_auth_digit_count,
  });

  if (!parsed.districtNumber || !parsed.serviceMonth || !parsed.schoolYear) {
    return { ok: false, error: "Re-parse failed — district, month, or school year missing" };
  }

  await admin
    .from("pre_ets_worksheet_imports")
    .update({
      parse_result: parsed,
      service_month: parsed.serviceMonth,
      school_year: parsed.schoolYear,
    })
    .eq("id", importId);

  let commit: Awaited<ReturnType<typeof commitWorksheetImport>>;
  try {
    commit = await commitWorksheetImport(admin, importId, userId, {
      allowRecommit: true,
      allowDirectCommit: true,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Commit failed";
    return {
      ok: false,
      error: `Sync from stored file failed for district ${parsed.districtNumber}: ${detail}`,
    };
  }
  if (!commit.ok) {
    return { ok: false, error: commit.error };
  }

  return {
    ...commit,
    reparsedGroupCount: parsed.stats.groupCount,
    reparsedStudentCount: parsed.stats.studentCount,
  };
}
