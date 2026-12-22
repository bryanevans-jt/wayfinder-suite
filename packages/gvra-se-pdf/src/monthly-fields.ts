import { formatDisplayDate } from "./timesheet-fields";

/** Re-export for monthly report date fields (MM/DD/YYYY). */
export function formatMonthlyReportDate(isoOrYmd: string | null | undefined): string {
  return formatDisplayDate((isoOrYmd ?? "").trim().slice(0, 10));
}

export const MONTHLY_MODEL_CHECKBOXES: Record<string, string> = {
  traditional: "Traditional",
  ips: "IPS",
  customized: "Customized",
};

export const MONTHLY_LEARNING_STYLE_CHECKBOXES: Record<string, string> = {
  learningStyleVisual: "Visual Spatial",
  learningStyleVerbal: "Verbal LinguisticReadWrite",
  learningStyleLogical: "Logical Mathematical",
  learningStylePhysical: "Physical KinestheticBodily",
  learningStyleAural: "Aural AuditoryMusical",
  learningStyleSocial: "Social Interpersonal",
  learningStyleSolitary: "Solitary Intrapersonal",
  learningStyleNaturalSupport: "Natural Support FamilyFriendsCoworkers",
};

export const MONTHLY_BARRIER_CHECKBOXES: Record<string, string> = {
  barrierChildcare: "Childcare needs",
  barrierCommunication: "Communication",
  barrierLegal: "Current legal troubles",
  barrierEndurance: "Endurancework tolerance",
  barrierHousing: "Housing instability",
  barrierInterpersonal: "Interpersonal skills",
  barrierInterview: "Interview skillsfear of interviewing",
  barrierMobility: "Mobility",
  barrierCriminalRecord: "Past criminal record",
  barrierMath: "Poor math skills",
  barrierReading: "Poor reading skills",
  barrierSelfCare: "SelfCare",
  barrierSelfDirection: "SelfDirection",
  barrierWaiver: "Waiver or State Funds",
  barrierOther: "Other Describe below",
};

const RESPONSIBLE_PERSONS_PDF: Record<number, string> = {
  1: "Responsible persons",
  2: "Responsible persons_2",
  3: "Responsible persons_3",
  4: "Responsible persons_4",
  5: "Responsible persons_5",
  6: "Responsible persons_6",
  7: "Responsible persons_7",
  8: "Responsible persons_8",
  9: "Responsible persons_9",
  10: "Responsible persons_10",
};

export function responsiblePersonPdfFieldName(index1: number): string | null {
  return RESPONSIBLE_PERSONS_PDF[index1] ?? null;
}

export function responsiblePersonFormKey(index1: number): string {
  return `responsiblePersons${index1}`;
}

/** Employer engagement table: form key suffixes → PDF field stem per row (1–8). */
export type EmployerEngagementColumn =
  | "date"
  | "business"
  | "contactType"
  | "contactPerson"
  | "infoLearned"
  | "participantInvolvement"
  | "nextSteps";

const EE_DATE: Record<number, string> = {
  1: "Date MoDayYrRow1",
  2: "Date MoDayYrRow2",
  3: "Date MoDayYrRow3",
  4: "Date MoDayYrRow4",
  5: "Date MoDayYrRow5",
  6: "Date MoDayYrRow6",
  7: "Date MoDayYrRow7",
  8: "Date MoDayYrRow8",
};

const EE_BUSINESS: Record<number, string> = {
  1: "Name of BusinessRow1",
  2: "Name of BusinessRow2",
  3: "Name of BusinessRow3",
  4: "Name of BusinessRow4",
  5: "Name of BusinessRow5",
  6: "Name of BusinessRow6",
  7: "Name of BusinessRow7",
  8: "Name of BusinessRow8",
};

const EE_CONTACT_TYPE: Record<number, string> = {
  1: "Type of Contact Inperson Phone call EmailRow1",
  2: "Type of Contact Inperson Phone call EmailRow2",
  3: "Type of Contact Inperson Phone call EmailRow3",
  4: "Type of Contact Inperson Phone call EmailRow4",
  5: "Type of Contact Inperson Phone call EmailRow5",
  6: "Type of Contact Inperson Phone call EmailRow6",
  7: "Type of Contact Inperson Phone call EmailRow7",
  8: "Type of Contact Inperson Phone call EmailRow8",
};

const EE_CONTACT_PERSON: Record<number, string> = {
  1: "Contact PersonRow1",
  2: "Contact PersonRow2",
  3: "Contact PersonRow3",
  4: "Contact PersonRow4",
  5: "Contact PersonRow5",
  6: "Contact PersonRow6",
  7: "Contact PersonRow7",
  8: "Contact PersonRow8",
};

const EE_INFO: Record<number, string> = {
  1: "Information Learned or Progress if employedRow1",
  2: "Information Learned or Progress if employedRow2",
  3: "Information Learned or Progress if employedRow3",
  4: "Information Learned or Progress if employedRow4",
  5: "Information Learned or Progress if employedRow5",
  6: "Information Learned or Progress if employedRow6",
  7: "Information Learned or Progress if employedRow7",
  8: "Information Learned or Progress if employedRow8",
};

const EE_PARTICIPANT: Record<number, string> = {
  1: "SE Participant involvement YesNo If yes howRow1",
  2: "SE Participant involvement YesNo If yes howRow2",
  3: "SE Participant involvement YesNo If yes howRow3",
  4: "SE Participant involvement YesNo If yes howRow4",
  5: "SE Participant involvement YesNo If yes howRow5",
  6: "SE Participant involvement YesNo If yes howRow6",
  7: "SE Participant involvement YesNo If yes howRow7",
  8: "SE Participant involvement YesNo If yes howRow8",
};

const EE_NEXT: Record<number, string> = {
  1: "Next StepsRow1",
  2: "Next StepsRow2",
  3: "Next StepsRow3",
  4: "Next StepsRow4",
  5: "Next StepsRow5",
  6: "Next StepsRow6",
  7: "Next StepsRow7",
  8: "Next StepsRow8",
};

const EE_MAP: Record<EmployerEngagementColumn, Record<number, string>> = {
  date: EE_DATE,
  business: EE_BUSINESS,
  contactType: EE_CONTACT_TYPE,
  contactPerson: EE_CONTACT_PERSON,
  infoLearned: EE_INFO,
  participantInvolvement: EE_PARTICIPANT,
  nextSteps: EE_NEXT,
};

export function employerEngagementFormKey(row1: number, column: EmployerEngagementColumn): string {
  const cap = column.charAt(0).toUpperCase() + column.slice(1);
  return `eeRow${row1}${cap}`;
}

export function employerEngagementPdfFieldName(
  row1: number,
  column: EmployerEngagementColumn
): string | null {
  if (row1 < 1 || row1 > 8) return null;
  return EE_MAP[column][row1] ?? null;
}

export const MONTHLY_EMPLOYER_ENGAGEMENT_ROW_COUNT = 8;