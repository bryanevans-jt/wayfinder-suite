import { Readable } from 'stream';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getGoogleAuth, sendEmail } from '@/lib/google';
import { recordFormalSubmission } from '@/lib/record-submission';
import { reportApiLoggedError } from '@/lib/api-error';
import {
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import { fillGvraSeTimesheetPdf } from '@/lib/gvra-se-timesheet-pdf';
import { renderTemplatedFlatEmail } from '@wayfinder/supabase/render-templated-email';
import {
  loadSeTimesheetSignature,
  normalizeSeTimesheetServiceMonth,
  updateSeTimesheetDriveFile,
} from '@wayfinder/supabase/gvra-se-timesheet-signatures';
import { NextResponse } from 'next/server';

function isTemplateMissingError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Official GVRA template missing/i.test(message);
}

function sanitizeDriveName(value: string): string {
  return value.replace(/[/\\:*?"<>|]/g, '-').trim() || 'Participant';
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
    const month = String(data.month ?? '').trim().slice(0, 7);
    if (!isGvraSe2027ServiceMonth(month)) {
      return NextResponse.json({ error: GVRA_SE_2027_MONTH_ERROR }, { status: 400 });
    }

    const clientName = String(data.clientName ?? data.participantName ?? '').trim();
    if (!clientName) {
      return NextResponse.json({ error: 'Client name required' }, { status: 400 });
    }

    const specialistName =
      String(data.seSpecialistName ?? data.specialistName ?? '').trim() || user.email;

    const admin = createAdminClient();
    const { data: config, error: configError } = await admin
      .from('admin_config')
      .select('drive_folders')
      .limit(1)
      .maybeSingle();
    if (configError) throw new Error(`Config error: ${configError.message}`);

    const folders = (config?.drive_folders as Record<string, string>) || {};
    const folderId = folders.se_timesheet || folders.se_monthly;
    if (!folderId) {
      return NextResponse.json(
        {
          error:
            'Drive folders must be configured in Admin Portal before submitting reports.',
        },
        { status: 400 }
      );
    }

    const clientId = typeof wayfinderClientId === 'string' ? wayfinderClientId.trim() : '';
    let signaturesPayload = data.signatures as Record<string, unknown> | undefined;
    if (clientId) {
      const sig = await loadSeTimesheetSignature(admin, clientId, `${month}-01`).catch(
        () => null
      );
      if (sig) {
        signaturesPayload = {
          participantDataUrl: sig.participant_signature_data_url,
          participantSignedAt: sig.participant_signed_at,
          guardianDataUrl: sig.guardian_signature_data_url,
          guardianSignedAt: sig.guardian_signed_at,
        };
      }
    }

    const fillInput = {
      ...data,
      clientName,
      seSpecialistName: specialistName,
      month,
      signatures: signaturesPayload,
    };

    let pdfBytes: Uint8Array;
    try {
      pdfBytes = await fillGvraSeTimesheetPdf(fillInput);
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

    const reportingMonth = `${month.slice(0, 4)}-${month.slice(5, 7)}`;
    const fileName = `${sanitizeDriveName(clientName)} - ${month} - SE Time Sheet.pdf`;

    const auth = await getGoogleAuth();
    const drive = (await import('googleapis')).google.drive({ version: 'v3', auth });
    const uploaded = await drive.files.create({
      supportsAllDrives: true,
      requestBody: { name: fileName, parents: [folderId] },
      media: {
        mimeType: 'application/pdf',
        body: Readable.from(pdfBytes),
      },
      fields: 'id',
    });

    const driveFileId = uploaded.data.id ?? null;

    await recordFormalSubmission(admin, {
      wayfinderClientId: clientId || null,
      clientName,
      state: 'GA',
      reportTypeSlug: 'seTimeSheet',
      reportingMonth,
      submittedBy: user.id,
      submittedByName: specialistName,
      driveFileId,
      driveFileName: fileName,
      fieldSnapshot: {
        ...data,
        clientName,
        seSpecialistName: specialistName,
        month,
        pdfByteLength: pdfBytes.byteLength,
      },
    });

    if (clientId && driveFileId) {
      const serviceMonth = normalizeSeTimesheetServiceMonth(`${month}-01`);
      if (serviceMonth) {
        await updateSeTimesheetDriveFile(admin, {
          clientId,
          serviceMonth,
          driveFileId,
          driveFileName: fileName,
        }).catch(() => undefined);
      }
    }

    const mail = await renderTemplatedFlatEmail(admin, 'report_se_monthly_completed', {
      client_name: clientName,
      specialist_name: specialistName,
      report_name: 'SE Time Sheet',
    });
    const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
    await sendEmail(auth, {
      to: user.email,
      subject: mail.subject,
      text: mail.text,
      attachments: [
        { filename: fileName, content: pdfBase64, encoding: 'base64' },
      ],
    });

    return NextResponse.json({
      success: true,
      driveFileId,
      pdfBase64,
      fileName,
      message:
        'SE Time Sheet submitted successfully! A copy is attached in the confirmation email.',
    });
  } catch (e) {
    return reportApiLoggedError('api/reports/se-timesheet', e);
  }
}