import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import {
  resolveGvraSeTimesheetTemplatePath,
  resolveGvraSeMonthlyTemplatePath,
} from "./template-paths";
import { fillGvraSeTimesheetPdf } from "./timesheet-fill";
import { fillGvraSeMonthly2027Pdf } from "./monthly-fill";

describe("GVRA SE PDF fill (requires local templates)", () => {
  it("fills timesheet and duplicates page 6 when entries exceed 30", async () => {
    if (!resolveGvraSeTimesheetTemplatePath()) {
      // Templates are gitignored; skip in CI without local files.
      return;
    }

    const entries = Array.from({ length: 36 }, (_, i) => ({
      serviceDate: `2027-01-${String((i % 28) + 1).padStart(2, "0")}`,
      startTime: "09:00",
      endTime: "10:00",
      durationMinutes: 60,
      inCommunity: i % 2 === 0,
      isDirect: i % 3 !== 0,
      categories: ["discovery", i % 5 === 0 ? "other" : "admin"],
      otherDescription: i % 5 === 0 ? "Misc task" : null,
    }));

    const pdf = await fillGvraSeTimesheetPdf({
      participantName: "Test Participant",
      specialistName: "Test Specialist",
      providerName: "Joshua Tree Service Group",
      datesOfService: "01/01/2027 - 01/31/2027",
      entries,
    });

    assert.ok(pdf.byteLength > 10_000);
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
    assert.equal(doc.getPageCount(), 9); // 7 + 2 overflow
    const form = doc.getForm();
    assert.equal(form.getTextField("Participant Name").getText(), "Test Participant");
    assert.equal(form.getTextField("Date_1").getText()?.includes("01/"), true);
    // Overflow rename targets
    assert.equal(form.getTextField("Date_31").getText()?.length! > 0, true);
    assert.equal(form.getTextField("Page Number_1").getText(), "1");
    assert.equal(form.getTextField("Total Pages_1").getText(), "9");
  });

  it("fills monthly progress report header fields", async () => {
    if (!resolveGvraSeMonthlyTemplatePath()) return;

    const pdf = await fillGvraSeMonthly2027Pdf({
      specialistName: "Completer Name",
      reportData: {
        model: "Traditional",
        jobSeekerName: "Test Participant",
        counselorName: "Test Counselor",
        seProviderName: "Joshua Tree Service Group",
        employmentGoal: "Retail associate",
        dateRangeCovers: "01/01/2027 - 01/31/2027",
        dateReportSubmitted: "2027-02-01",
        hoursOfCoaching: "12",
        medicalConsiderations: "None noted",
        sensory: "N/A",
        assistiveTechnology: "None",
        releaseOfInformation: "Discussed",
        jobDevelopment: "Outreach to three employers.",
        ongoingSupports: "Weekly coaching.",
        potentialBarriers: "Transportation",
        extendedServices: "Family supports identified.",
      },
    });

    assert.ok(pdf.byteLength > 10_000);
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
    assert.equal(doc.getPageCount(), 12);
    const form = doc.getForm();
    assert.equal(form.getTextField("SE Participants Name").getText(), "Test Participant");
    assert.equal(
      form.getTextField("SE Employment Specialist Name").getText(),
      "Completer Name"
    );
    assert.equal(form.getCheckBox("Traditional").isChecked(), true);
  });
});
