/** GVRA Traditional Supported Employment contact-log activity categories (2027 forms). */

/** First month GVRA SE 2027 contact-log / timesheet forms apply (YYYY-MM-01). */
export const GVRA_SE_EFFECTIVE_MONTH = "2027-01-01";

export const GVRA_SE_ACTIVITY_CATEGORIES = [
  "resume_building",
  "interview_prep",
  "applications",
  "discovery",
  "employer_engagement",
  "job_coaching",
  "extended_support_coordination",
  "admin",
  "other",
] as const;

export type GvraSeActivityCategory = (typeof GVRA_SE_ACTIVITY_CATEGORIES)[number];

export const GVRA_SE_ACTIVITY_CATEGORY_LABELS: Record<GvraSeActivityCategory, string> = {
  resume_building: "Resume building",
  interview_prep: "Interview/prep",
  applications: "Application(s)",
  discovery: "Discovery",
  employer_engagement: "Employer Engagement",
  job_coaching: "Job Coaching",
  extended_support_coordination: "Extended Support Coordination",
  admin: "Admin",
  other: "Other",
};

const CATEGORY_SET = new Set<string>(GVRA_SE_ACTIVITY_CATEGORIES);

export function isGvraSeActivityCategory(value: unknown): value is GvraSeActivityCategory {
  return typeof value === "string" && CATEGORY_SET.has(value);
}

export function gvraSeActivityCategoryLabel(
  slug: GvraSeActivityCategory | string
): string {
  if (isGvraSeActivityCategory(slug)) {
    return GVRA_SE_ACTIVITY_CATEGORY_LABELS[slug];
  }
  return slug;
}

/** True when serviceDate (or month key) is on/after GVRA_SE_EFFECTIVE_MONTH. */
export function isGvraSeFormsEffective(
  serviceDateOrMonth: string | null | undefined
): boolean {
  const raw = (serviceDateOrMonth ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) && !/^\d{4}-\d{2}$/.test(raw)) {
    return false;
  }
  const ymd = raw.length === 7 ? `${raw}-01` : raw;
  return ymd >= GVRA_SE_EFFECTIVE_MONTH;
}

/**
 * Parse unknown input into stable category slug keys.
 * Drops invalid values; dedupes; preserves catalog order.
 */
export function parseGvraSeActivityCategories(
  input: unknown
): GvraSeActivityCategory[] {
  const raw: unknown[] = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,|]/).map((s) => s.trim())
      : [];

  const seen = new Set<GvraSeActivityCategory>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const slug = item.trim();
    if (isGvraSeActivityCategory(slug)) {
      seen.add(slug);
    }
  }

  return GVRA_SE_ACTIVITY_CATEGORIES.filter((slug) => seen.has(slug));
}

export type GvraSeActivityValidation = {
  ok: boolean;
  categories: GvraSeActivityCategory[];
  other: string | null;
  error?: string;
};

/**
 * Validate category multi-select + optional Other description.
 * Empty selection is allowed (nullable / older entries). When `other` is selected,
 * a non-empty description is required.
 */
export function validateGvraSeActivityCategories(input: {
  categories?: unknown;
  other?: unknown;
}): GvraSeActivityValidation {
  const categories = parseGvraSeActivityCategories(input.categories);
  const otherRaw =
    typeof input.other === "string" ? input.other.trim() : input.other == null ? "" : "";
  const other = otherRaw.length > 0 ? otherRaw : null;

  if (categories.includes("other") && !other) {
    return {
      ok: false,
      categories,
      other: null,
      error: "Describe the Other GVRA activity.",
    };
  }

  if (!categories.includes("other") && other) {
    return {
      ok: false,
      categories,
      other,
      error: "Other description is only used when Other is selected.",
    };
  }

  return { ok: true, categories, other };
}

/** Normalize nullable boolean from form/API payloads (yes/no/blank). */
export function parseNullableBoolean(input: unknown): boolean | null | undefined {
  if (input === undefined) return undefined;
  if (input === null || input === "") return null;
  if (typeof input === "boolean") return input;
  if (typeof input === "string") {
    const v = input.trim().toLowerCase();
    if (v === "true" || v === "yes" || v === "1") return true;
    if (v === "false" || v === "no" || v === "0") return false;
    if (v === "" || v === "null") return null;
  }
  if (typeof input === "number") {
    if (input === 1) return true;
    if (input === 0) return false;
  }
  return undefined;
}
