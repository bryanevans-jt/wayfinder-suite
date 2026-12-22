import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordFormalSubmission } from '@/lib/record-submission';
import { reportApiLoggedError } from '@/lib/api-error';
import {
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import { fillGvraSeTimesheetPdf } from '@/lib/gvra-se-timesheet-pdf';
import { NextResponse } from 'next/server';

function isTemplateMissingError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Official GVRA template missing/i.test(message);
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email?.endsWith('@thejoshuatree.org')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { reportData, wayfinderClientId } = body;
    if (!reportData || typeof reportData !== 'object') {
      return NextResponse.json({ error: 'reportData required' }, { status: 400 });
    }

    const data = reportData as Record<string, unknown>;
    const month = String(data.month ?? '').trim();
    if (!isGvraSe2027ServiceMonth(month)) {
      return NextResponse.json({ error: GVRA_SE_2027_MONTH_ERROR }, { status: 400 });
    }

    const clientName = String(data.clientName ?? '').trim();
    if (!clientName) {
      return NextResponse.json({ error: 'Client name required' }, { status: 400 });
    }

    const specialistName =
      String(data.seSpecialistName ?? '').trim() || user.email;

    let pdfBytes: Uint8Array;
    try {
      pdfBytes = await fillGvraSeTimesheetPdf({
        ...data,
        clientName,
        seSpecialistName: specialistName,
        month,
      });
    } catch (err) {
      if (isTemplateMissingError(err)) {
        return NextResponse.json(
          {
            error:
              'SE Time Sheet template is not installed yet. Place form-a.pdf under gvra-se-forms/ and retry.',
          },
          { status: 503 }
        );
      }
      throw err;
    }

    const admin = createAdminClient();
    const reportingMonth = `${month.slice(0, 4)}-${month.slice(5, 7)}`;
    await recordFormalSubmission(admin, {
      wayfinderClientId: wayfinderClientId || null,
      clientName,
      state: 'GA',
      reportTypeSlug: 'seTimeSheet',
      reportingMonth,
      submittedBy: user.id,
      submittedByName: specialistName,
      driveFileId: null,
      driveFileName: null,
      fieldSnapshot: {
        ...data,
        clientName,
        seSpecialistName: specialistName,
        month,
        pdfByteLength: pdfBytes.byteLength,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'SE Time Sheet recorded.',
    });
  } catch (e) {
    return reportApiLoggedError('api/reports/se-timesheet', e);
  }
}
