import {
  canAccessFormalReporting,
  canEditOwnStaffProfile,
  isAdminRole,
  isAdminTierRole,
  isCounselorRole,
  isDirectorRole,
  isGvraSupervisorRole,
  isEsRole,
  isFieldSpecialistRole,
  isHospitalitySpecialistRole,
  isHrRole,
  isInstructorRole,
  isOperationsSpecialistRole,
  isSuperAdminRole,
  isSupervisorRole,
  isSupervisorTierRole,
  isTransitionDirectorRole,
  isTransitionSpecialistRole,
  isVocationalDirectorRole,
  isWrtAdminRole,
  staffHomePath,
} from "@wayfinder/supabase/roles";
import { canUseStaffPto } from "@wayfinder/supabase/staff-pto-shared";
import { canUseWrtFacilitation } from "@wayfinder/supabase/staff-wrt-shared";
import { buildRendezvousAppUrl, buildReportsAppUrl } from "@wayfinder/branding";

export { canAccessFormalReporting };

import type { WayfinderNavBadge } from "@wayfinder/branding";

export const COMMUNITY_PARTNERS_PATH = "/dashboard/community-partners";
export const TEAM_DIRECTORY_PATH = "/dashboard/team";
export const INTAKE_CALLS_PATH = "/dashboard/intake/calls";
export const TRAINING_CENTER_URL = "https://careers.thejoshuatree.org/training";

export const GVRA_SUPERVISOR_HOME_PATH = "/dashboard/gvra-supervisor";

const GVRA_PARTNER_BLOCKED_PREFIXES = [
  "/dashboard/clients",
  "/dashboard/community-partners",
  "/dashboard/employer-network",
  "/dashboard/messages",
  "/dashboard/exports",
  "/dashboard/reporting",
  "/dashboard/analytics",
  "/dashboard/super-admin",
  "/dashboard/admin",
  "/dashboard/supervisor",
  "/dashboard/operations",
  "/dashboard/compliance",
  "/dashboard/timesheet",
  "/dashboard/intake-billing",
  "/dashboard/time-clock",
  "/dashboard/billable-hours",
  "/dashboard/pto",
  "/dashboard/audit",
  "/dashboard/share-moments",
  "/dashboard/core-four",
  "/dashboard/pre-ets",
  "/dashboard/team",
  "/dashboard/intake",
];

const COUNSELOR_BLOCKED_PREFIXES = [...GVRA_PARTNER_BLOCKED_PREFIXES, GVRA_SUPERVISOR_HOME_PATH];
const GVRA_SUPERVISOR_BLOCKED_PREFIXES = GVRA_PARTNER_BLOCKED_PREFIXES;

const PORTAL_PREFIXES = [
  "/dashboard/super-admin",
  "/dashboard/admin",
  "/dashboard/supervisor",
];

/** Pre-ETS-only staff (Transition Instructor / legacy instructor) may use these paths only. */
const PRE_ETS_INSTRUCTOR_ALLOWED_PREFIXES = [
  "/dashboard/pre-ets",
  "/dashboard/pto",
  "/dashboard/feedback",
  "/dashboard/help",
  "/dashboard/profile",
  "/dashboard/team",
  "/dashboard/core-four",
  "/dashboard/share-moments",
  "/api/pre-ets",
  "/api/staff-pto",
  "/api/feedback",
  "/api/profile",
  "/api/team-directory",
  "/api/team-moments",
  "/api/notifications",
  "/api/pre-ets-access",
];

export type StaffNavItem = {
  href: string;
  label: string;
  match: (pathname: string) => boolean;
  /** Open in a new tab (external product or careers site). */
  external?: boolean;
};

export type StaffNavSection = {
  /** Optional group label shown above a nav cluster. */
  label?: string;
  items: StaffNavItem[];
};

export type StaffNavOptions = {
  showCommunityPartners?: boolean;
  /** When true, hide Intake Calls / hospitality intake nav (direct ES/TS assign flow). */
  hideIntakeCallsNav?: boolean;
};

const billableHoursNav: StaffNavItem = {
  href: "/dashboard/billable-hours",
  label: "Billable Hours",
  match: (p) =>
    p.startsWith("/dashboard/billable-hours") || p.startsWith("/dashboard/timesheet"),
};

const ptoNav: StaffNavItem = {
  href: "/dashboard/pto",
  label: "PTO",
  match: (p) => p.startsWith("/dashboard/pto"),
};

function withPtoNav(items: StaffNavItem[], role: string | null): StaffNavItem[] {
  if (!canUseStaffPto(role) || items.some((i) => i.href === ptoNav.href)) {
    return items;
  }
  return [...items, ptoNav];
}

const reportingNav: StaffNavItem = {
  href: buildReportsAppUrl("/reports"),
  label: "Submit Reports",
  match: () => false,
  external: true,
};

const dataExportsNav: StaffNavItem = {
  href: "/dashboard/exports",
  label: "Download Exports",
  match: (p) => p === "/dashboard/exports",
};

const intakeBillingNav: StaffNavItem = {
  href: "/dashboard/intake-billing",
  label: "Intake Billing",
  match: (p) => p.startsWith("/dashboard/intake-billing"),
};

const ijpBillingNav: StaffNavItem = {
  href: "/dashboard/ijp-billing",
  label: "IJP Billing",
  match: (p) => p.startsWith("/dashboard/ijp-billing"),
};

const communityPartnersNav: StaffNavItem = {
  href: COMMUNITY_PARTNERS_PATH,
  label: "Community Partners",
  match: (p) =>
    p.startsWith(COMMUNITY_PARTNERS_PATH) || p.startsWith("/dashboard/employer-network"),
};

const teamDirectoryNav: StaffNavItem = {
  href: TEAM_DIRECTORY_PATH,
  label: "Team Directory",
  match: (p) => p.startsWith(TEAM_DIRECTORY_PATH),
};

const trainingCenterNav: StaffNavItem = {
  href: TRAINING_CENTER_URL,
  label: "Training Center",
  match: () => false,
  external: true,
};

const analyticsNav: StaffNavItem = {
  href: "/dashboard/analytics",
  label: "Explore Analytics",
  match: (p) => p === "/dashboard/analytics",
};

const complianceNav: StaffNavItem = {
  href: "/dashboard/compliance",
  label: "Compliance",
  match: (p) => p === "/dashboard/compliance",
};

const operationsNav: StaffNavItem = {
  href: "/dashboard/operations",
  label: "Team Operations",
  match: (p) => p === "/dashboard/operations",
};

const profileNav: StaffNavItem = {
  href: "/dashboard/profile",
  label: "My Profile",
  match: (p) => p === "/dashboard/profile",
};

const helpNav: StaffNavItem = {
  href: "/dashboard/help",
  label: "Help",
  match: (p) => p === "/dashboard/help",
};

const feedbackNav: StaffNavItem = {
  href: "/dashboard/feedback",
  label: "Report a problem or suggest a feature",
  match: (p) => p.startsWith("/dashboard/feedback"),
};

const coreFourNav: StaffNavItem = {
  href: "/dashboard/core-four",
  label: "Core Four",
  match: (p) => p === "/dashboard/core-four",
};

const shareMomentsNav: StaffNavItem = {
  href: "/dashboard/share-moments",
  label: "Share a Moment",
  match: (p) => p === "/dashboard/share-moments",
};

const preEtsNav: StaffNavItem = {
  href: "/dashboard/pre-ets",
  label: "Pre-ETS",
  match: (p) => p.startsWith("/dashboard/pre-ets"),
};

const intakeCallsNav: StaffNavItem = {
  href: INTAKE_CALLS_PATH,
  label: "Intake Calls",
  match: (p) =>
    p.startsWith(INTAKE_CALLS_PATH) || p.startsWith("/dashboard/hospitality/intakes"),
};

const referralQueueNav: StaffNavItem = {
  href: "/dashboard/referrals",
  label: "Referral Queue",
  match: (p) => p.startsWith("/dashboard/referrals"),
};

const wrtFacilitationNav: StaffNavItem = {
  href: "/dashboard/wrt",
  label: "WRT",
  match: (p) => p.startsWith("/dashboard/wrt"),
};

function withWrtFacilitationNav(items: StaffNavItem[], role: string | null): StaffNavItem[] {
  if (!canUseWrtFacilitation(role) || items.some((i) => i.href === wrtFacilitationNav.href)) {
    return items;
  }
  return [...items, wrtFacilitationNav];
}

export const PRE_ETS_DASHBOARD_PATH = preEtsNav.href;

const rendezvousNav: StaffNavItem = {
  href: buildRendezvousAppUrl("/calendar"),
  label: "Rendezvous",
  match: () => false,
  external: true,
};

const cultureNavSection: StaffNavSection = {
  label: "Our Team",
  items: [teamDirectoryNav, coreFourNav, shareMomentsNav],
};

function withCultureAndHelp(sections: StaffNavSection[]): StaffNavSection[] {
  return withHelpSections([...sections, cultureNavSection]);
}

/** Supervisors / admins / super_admins / directors get Rendezvous under Our Team. */
function withRendezvousUnderOurTeam(
  sections: StaffNavSection[],
  role: string | null
): StaffNavSection[] {
  if (!isSupervisorTierRole(role) && !isDirectorRole(role)) return sections;
  return sections.map((section) => {
    if (section.label !== "Our Team") return section;
    if (section.items.some((item) => item.href === rendezvousNav.href)) return section;
    return { ...section, items: [...section.items, rendezvousNav] };
  });
}

function withHelpSections(sections: StaffNavSection[]): StaffNavSection[] {
  let out = sections;
  if (!out.some((s) => s.items.some((i) => i.href === helpNav.href))) {
    out = [...out, { items: [helpNav] }];
  }
  if (!out.some((s) => s.items.some((i) => i.href === feedbackNav.href))) {
    out = [...out, { items: [feedbackNav] }];
  }
  return out;
}

function withHelpAndProfile(sections: StaffNavSection[], role: string | null): StaffNavSection[] {
  let out = sections;
  if (canEditOwnStaffProfile(role)) {
    out = [...out, { label: "Account", items: [profileNav] }];
  }
  return withRendezvousUnderOurTeam(withCultureAndHelp(out), role);
}

/** Pre-ETS nav visibility — resolved server-side from pre_ets_settings.enabled_roles. */
export function showPreEtsNavForRole(_staffRole: string | null, showPreEtsNav = false): boolean {
  return showPreEtsNav;
}

function withPreEtsNav(items: StaffNavItem[], showPreEtsNav: boolean): StaffNavItem[] {
  if (!showPreEtsNav || items.some((item) => item.href === PRE_ETS_DASHBOARD_PATH)) {
    return items;
  }
  return [preEtsNav, ...items];
}

function maybePartners(items: StaffNavItem[], show: boolean): StaffNavItem[] {
  if (show) return items;
  return items.filter((i) => i.href !== COMMUNITY_PARTNERS_PATH);
}

function withTraining(items: StaffNavItem[]): StaffNavItem[] {
  if (items.some((i) => i.href === TRAINING_CENTER_URL)) return items;
  return [...items, trainingCenterNav];
}

export function isPreEtsStaffPath(pathname: string): boolean {
  return pathname === PRE_ETS_DASHBOARD_PATH || pathname.startsWith(`${PRE_ETS_DASHBOARD_PATH}/`);
}

/** Sidebar navigation grouped for clarity — daily work first, then oversight tools. */
export function staffNavSectionsForRole(
  staffRole: string | null,
  showAuditLink = false,
  showPreEtsNav = false,
  options: StaffNavOptions = {}
): StaffNavSection[] {
  const showCp = options.showCommunityPartners === true;
  const hideIntake = options.hideIntakeCallsNav === true;

  if (isCounselorRole(staffRole)) {
    return withHelpSections([
      {
        items: [
          {
            href: "/dashboard/counselor",
            label: "My Clients",
            match: (p) => p.startsWith("/dashboard/counselor"),
          },
        ],
      },
    ]);
  }

  if (isGvraSupervisorRole(staffRole)) {
    return withHelpSections([
      {
        items: [
          {
            href: GVRA_SUPERVISOR_HOME_PATH,
            label: "Counselors & Clients",
            match: (p) => p.startsWith(GVRA_SUPERVISOR_HOME_PATH),
          },
        ],
      },
    ]);
  }

  if (isDirectorRole(staffRole)) {
    const daily: StaffNavItem[] = [
      {
        href: "/dashboard/director",
        label: "Director Home",
        match: (p) => p.startsWith("/dashboard/director"),
      },
      {
        href: "/dashboard/clients",
        label: "Clients",
        match: (p) => p.startsWith("/dashboard/clients"),
      },
      billableHoursNav,
    ];
    if (isTransitionDirectorRole(staffRole) && showPreEtsNav) {
      daily.splice(2, 0, preEtsNav);
    }
    return withHelpAndProfile(
      [
        {
          label: "Oversight (view only)",
          items: daily,
        },
      ],
      staffRole
    );
  }

  if (isSuperAdminRole(staffRole)) {
    const items: StaffNavItem[] = [
      {
        href: "/dashboard/super-admin",
        label: "Super Admin Portal",
        match: (p) => p.startsWith("/dashboard/super-admin"),
      },
    ];
    if (showAuditLink) {
      items.push({
        href: "/dashboard/audit",
        label: "View as",
        match: (p) => p === "/dashboard/audit",
      });
    }
    return withHelpAndProfile(
      [
        { label: "Portal", items },
        {
          label: "Oversight",
          items: [
            {
              href: "/dashboard/intake-snapshot",
              label: "Intake Snapshot",
              match: (p) => p === "/dashboard/intake-snapshot",
            },
            operationsNav,
            complianceNav,
            analyticsNav,
          ],
        },
        {
          label: "Tools",
          items: withTraining(
            maybePartners(
              withPtoNav(
                [
                  referralQueueNav,
                  intakeBillingNav,
                  ijpBillingNav,
                  {
                    href: "/dashboard/wrt",
                    label: "WRT",
                    match: (p) => p.startsWith("/dashboard/wrt"),
                  },
                  ...(showPreEtsNav ? [preEtsNav] : []),
                  billableHoursNav,
                  reportingNav,
                  ...(hideIntake ? [] : [intakeCallsNav]),
                  communityPartnersNav,
                ],
                staffRole
              ),
              showCp
            )
          ),
        },
      ],
      staffRole
    );
  }

  if (isAdminRole(staffRole) || isOperationsSpecialistRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Portal",
          items: [
            {
              href: "/dashboard/admin",
              label: "Admin Portal",
              match: (p) => p.startsWith("/dashboard/admin"),
            },
            {
              href: "/dashboard/hr",
              label: "Operations Dashboard",
              match: (p) => p.startsWith("/dashboard/hr"),
            },
            {
              href: "/dashboard/hospitality",
              label: "Team Hospitality",
              match: (p) => p.startsWith("/dashboard/hospitality"),
            },
          ],
        },
        {
          label: "Oversight",
          items: [operationsNav, complianceNav, analyticsNav],
        },
        {
          label: "Tools",
          items: withTraining(
            maybePartners(
              withPtoNav(
                [
                  referralQueueNav,
                  intakeBillingNav,
                  ijpBillingNav,
                  {
                    href: "/dashboard/wrt",
                    label: "WRT",
                    match: (p) => p.startsWith("/dashboard/wrt"),
                  },
                  ...(showPreEtsNav ? [preEtsNav] : []),
                  billableHoursNav,
                  reportingNav,
                  ...(hideIntake ? [] : [intakeCallsNav]),
                  communityPartnersNav,
                ],
                staffRole
              ),
              showCp
            )
          ),
        },
      ],
      staffRole
    );
  }

  if (isSupervisorRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Daily Work",
          items: withPtoNav(
            [
              {
                href: "/dashboard/supervisor",
                label: "Regional Supervisor Portal",
                match: (p) => p.startsWith("/dashboard/supervisor"),
              },
              {
                href: "/dashboard/messages",
                label: "Messages",
                match: (p) => p === "/dashboard/messages",
              },
              billableHoursNav,
            ],
            staffRole
          ),
        },
        {
          label: "Oversight",
          items: [operationsNav, complianceNav, reportingNav, analyticsNav],
        },
        {
          label: "Tools",
          items: withTraining(
            maybePartners(
              withWrtFacilitationNav(
                withPreEtsNav([dataExportsNav, communityPartnersNav], showPreEtsNav),
                staffRole
              ),
              showCp
            )
          ),
        },
      ],
      staffRole
    );
  }

  if (staffRole === "accountant") {
    return withHelpAndProfile(
      [
        {
          label: "Accounts",
          items: withPreEtsNav(
            withPtoNav(
              [
                {
                  href: "/dashboard/clients",
                  label: "Clients",
                  match: (p) => p.startsWith("/dashboard/clients"),
                },
                intakeBillingNav,
                ijpBillingNav,
                billableHoursNav,
                dataExportsNav,
              ],
              staffRole
            ),
            showPreEtsNav
          ),
        },
        {
          label: "Reference",
          items: withTraining(maybePartners([communityPartnersNav], showCp)),
        },
      ],
      staffRole
    );
  }

  if (isHrRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "HR",
          items: withPreEtsNav(
            withPtoNav(
              [
                {
                  href: "/dashboard/hr",
                  label: "HR Dashboard",
                  match: (p) => p.startsWith("/dashboard/hr"),
                },
                referralQueueNav,
                ...(hideIntake ? [] : [intakeCallsNav]),
                intakeBillingNav,
                billableHoursNav,
                analyticsNav,
                dataExportsNav,
              ],
              staffRole
            ),
            showPreEtsNav
          ),
        },
      ],
      staffRole
    );
  }

  if (isHospitalitySpecialistRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Hospitality",
          items: maybePartners(
            withPtoNav(
              [
                {
                  href: "/dashboard/hospitality",
                  label: "Hospitality Dashboard",
                  match: (p) => p === "/dashboard/hospitality",
                },
                ...(hideIntake ? [] : [intakeCallsNav]),
                {
                  href: "/dashboard/hospitality/check-ins",
                  label: "Weekly Check-ins",
                  match: (p) => p.startsWith("/dashboard/hospitality/check-ins"),
                },
                ...(showCp
                  ? [
                      {
                        href: "/dashboard/hospitality/partner-check-ins",
                        label: "Partner Check-ins",
                        match: (p: string) =>
                          p.startsWith("/dashboard/hospitality/partner-check-ins"),
                      } satisfies StaffNavItem,
                      communityPartnersNav,
                    ]
                  : []),
                billableHoursNav,
              ],
              staffRole
            ),
            showCp
          ),
        },
      ],
      staffRole
    );
  }

  // Transition Instructor: Pre-ETS + PTO
  if (isInstructorRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Pre-ETS",
          items: withPtoNav([...(showPreEtsNav ? [preEtsNav] : [])], staffRole),
        },
      ],
      staffRole
    );
  }

  // Transition Specialist: ES shell + Pre-ETS (always when enabled for role / settings)
  if (isTransitionSpecialistRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Daily Work",
          items: withPreEtsNav(
            withPtoNav(
              [
                {
                  href: "/dashboard/clients",
                  label: "Clients",
                  match: (p) => p.startsWith("/dashboard/clients"),
                },
                {
                  href: "/dashboard/messages",
                  label: "Messages",
                  match: (p) => p === "/dashboard/messages",
                },
                billableHoursNav,
                reportingNav,
              ],
              staffRole
            ),
            true
          ),
        },
        {
          label: "Resources",
          items: withTraining(
            maybePartners(
              withWrtFacilitationNav(
                [communityPartnersNav, analyticsNav, dataExportsNav],
                staffRole
              ),
              showCp
            )
          ),
        },
      ],
      staffRole
    );
  }

  // Employment Specialist — no Pre-ETS (legacy wrt_admin uses the same shell; WRT Preview is admin-only)
  if (isEsRole(staffRole) || isWrtAdminRole(staffRole)) {
    return withHelpAndProfile(
      [
        {
          label: "Daily Work",
          items: withPtoNav(
            [
              {
                href: "/dashboard/clients",
                label: "Clients",
                match: (p) => p.startsWith("/dashboard/clients"),
              },
              {
                href: "/dashboard/messages",
                label: "Messages",
                match: (p) => p === "/dashboard/messages",
              },
              billableHoursNav,
              reportingNav,
            ],
            staffRole
          ),
        },
        {
          label: "Resources",
          items: withTraining(
            maybePartners(
              withWrtFacilitationNav(
                [communityPartnersNav, analyticsNav, dataExportsNav],
                staffRole
              ),
              showCp
            )
          ),
        },
      ],
      staffRole
    );
  }

  return withHelpAndProfile(
    [
      {
        items: [
          {
            href: "/dashboard/clients",
            label: "Clients",
            match: (p) => p.startsWith("/dashboard/clients"),
          },
          {
            href: "/dashboard/messages",
            label: "Messages",
            match: (p) => p === "/dashboard/messages",
          },
          dataExportsNav,
        ],
      },
    ],
    staffRole
  );
}

export function staffNavBadge(role: string | null | undefined): WayfinderNavBadge {
  if (isSuperAdminRole(role)) return "Super Admin";
  if (isAdminTierRole(role) && !isSuperAdminRole(role)) return "Admin";
  if (isDirectorRole(role)) return "Director";
  if (isSupervisorTierRole(role) && !isAdminTierRole(role)) return "Supervisor";
  if (isCounselorRole(role)) return "Counselor";
  if (isGvraSupervisorRole(role)) return "GVRA Supervisor";
  return "Pro";
}

export function staffHomeHref(role: string | null | undefined): string {
  return staffHomePath(role);
}

export function isCounselorBlockedStaffPath(pathname: string): boolean {
  return COUNSELOR_BLOCKED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isGvraSupervisorBlockedStaffPath(pathname: string): boolean {
  return GVRA_SUPERVISOR_BLOCKED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isGvraSupervisorOnlyStaffPath(pathname: string): boolean {
  return pathname === GVRA_SUPERVISOR_HOME_PATH || pathname.startsWith(`${GVRA_SUPERVISOR_HOME_PATH}/`);
}

export function isPreEtsInstructorBlockedStaffPath(pathname: string): boolean {
  if (pathname.startsWith("/walkthrough") || pathname === "/login" || pathname.startsWith("/auth")) {
    return false;
  }
  if (pathname === "/dashboard" || pathname === "/") {
    return false;
  }
  const scoped =
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/api/");
  if (!scoped) {
    return false;
  }
  return !PRE_ETS_INSTRUCTOR_ALLOWED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function portalPathForRole(role: string | null | undefined): string | null {
  if (isSuperAdminRole(role)) return "/dashboard/super-admin";
  if (isAdminRole(role) || isOperationsSpecialistRole(role)) return "/dashboard/admin";
  if (role === "supervisor") return "/dashboard/supervisor";
  return null;
}

export function isPortalPath(pathname: string): boolean {
  return PORTAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function portalPathAllowedForRole(
  pathname: string,
  role: string | null | undefined
): boolean {
  if (pathname.startsWith("/dashboard/super-admin")) {
    return isSuperAdminRole(role);
  }
  if (pathname.startsWith("/dashboard/admin")) {
    return isAdminTierRole(role);
  }
  if (pathname.startsWith("/dashboard/supervisor")) {
    return isSupervisorTierRole(role);
  }
  return true;
}

export function showStaffNotifications(role: string | null | undefined): boolean {
  const r = (role ?? "").trim().toLowerCase();
  return (
    isFieldSpecialistRole(r) ||
    isInstructorRole(r) ||
    isDirectorRole(r) ||
    r === "supervisor" ||
    r === "admin" ||
    r === "super_admin" ||
    r === "counselor" ||
    r === "accountant" ||
    r === "hr" ||
    r === "hospitality_specialist" ||
    isOperationsSpecialistRole(r)
  );
}

export function staffWorkspaceLabel(staffRole: string | null): string {
  if (isCounselorRole(staffRole)) return "Counselor Workspace";
  if (isGvraSupervisorRole(staffRole)) return "GVRA Supervisor Workspace";
  if (isSuperAdminRole(staffRole)) return "Super Admin";
  if (isAdminTierRole(staffRole)) return "Admin Workspace";
  if (isTransitionDirectorRole(staffRole)) return "Director of Transition Services";
  if (isVocationalDirectorRole(staffRole)) {
    return "Director of Development & Vocational Services";
  }
  if (isSupervisorRole(staffRole)) return "Regional Supervisor Workspace";
  if (isTransitionSpecialistRole(staffRole)) return "Transition Specialist";
  if (isEsRole(staffRole)) return "Employment Specialist";
  if (staffRole === "accountant") return "Accounts Specialist";
  if (isHrRole(staffRole)) return "HR Director Workspace";
  if (isHospitalitySpecialistRole(staffRole)) return "Hospitality Workspace";
  return "Team Member Workspace";
}
