import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordFormalSubmission } from '@/lib/record-submission';
import { reportApiLoggedError } from '@/lib/api-error';
import {
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import { fillGvraSeMonthly2027Pdf } from '@/lib/gvra-se-monthly-2027-pdf';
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
    const { reportData, typedEsName, signatureData, wayfinderClientId } = body;
    if (!reportData || typeof reportData !== 'object') {
      return NextResponse.json({ error: 'reportData required' }, { status: 400 });
    }

    const month = String((reportData as Record<string, unknown>).month ?? '').trim();
    if (!isGvraSe2027ServiceMonth(month)) {
      return NextResponse.json({ error: GVRA_SE_2027_MONTH_ERROR }, { status: 400 });
    }

    const clientName = String(
      (reportData as Record<string, unknown>).jobSeekerName ?? ''
    ).trim();
    if (!clientName) {
      return NextResponse.json({ error: 'Client name required' }, { status: 400 });
    }

    const specialistName =
      String(typedEsName ?? '').trim() ||
      String((reportData as Record<string, unknown>).seSpecialistName ?? '').trim() ||
      user.email;

    let pdfBytes: Uint8Array;
    try {
      pdfBytes = await fillGvraSeMonthly2027Pdf(
        reportData as Record<string, unknown>,
        specialistName,
        typeof signatureData === 'string' ? signatureData : ''
      );
    } catch (err) {
      if (isTemplateMissingError(err)) {
        return NextResponse.json(
          {
            error:
              'GVRA SE Monthly Report 2027 template is not installed yet. Place form-b.pdf under gvra-se-forms/ and retry.',
          },
          { status: 503 }
        );
      }
      throw err;
    }

    // When the official template fill succeeds, record formal submission structure.
    const admin = createAdminClient();
    const reportingMonth = `${month.slice(0, 4)}-${month.slice(5, 7)}`;
    await recordFormalSubmission(admin, {
      wayfinderClientId: wayfinderClientId || null,
      clientName,
      state: 'GA',
      reportTypeSlug: 'seMonthly2027',
      reportingMonth,
      submittedBy: user.id,
      submittedByName: specialistName,
      driveFileId: null,
      driveFileName: null,
      fieldSnapshot: {
        ...(reportData as Record<string, unknown>),
        pdfByteLength: pdfBytes.byteLength,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'GVRA SE Monthly Report 2027 recorded.',
    });
  } catch (e) {
    return reportApiLoggedError('api/reports/se-monthly-2027', e);
  }
}
