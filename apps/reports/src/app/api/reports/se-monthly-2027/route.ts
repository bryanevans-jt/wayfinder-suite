import { Readable } from 'stream';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getGoogleAuth, sendEmail } from '@/lib/google';
import { recordFormalSubmission } from '@/lib/record-submission';
import { resolveSeMonthlyAlerts } from '@/lib/resolve-report-alerts';
import { generateClientId } from '@/lib/utils';
import { reportApiLoggedError } from '@/lib/api-error';
import {
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import { fillGvraSeMonthly2027Pdf } from '@/lib/gvra-se-monthly-2027-pdf';
import { renderTemplatedFlatEmail } from '@wayfinder/supabase/render-templated-email';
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

    const admin = createAdminClient();
    const { data: config, error: configError } = await admin
      .from('admin_config')
      .select('drive_folders, doc_templates')
      .limit(1)
      .maybeSingle();
    if (configError) throw new Error(`Config error: ${configError.message}`);
    const folders = (config?.drive_folders as Record<string, string>) || {};
    const folderId = folders.se_monthly;
    if (!folderId) {
      return NextResponse.json(
        {
          error:
            'Drive folders must be configured in Admin Portal before submitting reports.',
        },
        { status: 400 }
      );
    }

    const dataToSave = { ...(reportData as Record<string, unknown>) };
    if (Array.isArray(dataToSave.model)) {
      dataToSave.model = (dataToSave.model as string[]).join(', ');
    }

    const clientName = String(dataToSave.jobSeekerName ?? '').trim();
    const normalizedClientId = generateClientId(clientName);
    if (!normalizedClientId) {
      return NextResponse.json({ error: 'Client name required' }, { status: 400 });
    }

    const lastSubmittedMonth = month ? `${month.slice(0, 4)}-${month.slice(5, 7)}` : null;
    const specialistName =
      String(typedEsName ?? '').trim() ||
      String(dataToSave.seSpecialistName ?? '').trim() ||
      user.email;

    await admin.from('monthly_se_reports').upsert(
      {
        client_id: normalizedClientId,
        wayfinder_client_id: wayfinderClientId || null,
        job_seeker_name: dataToSave.jobSeekerName,
        se_specialist_name: dataToSave.seSpecialistName,
        se_provider_name: dataToSave.seProviderName,
        counselor_name: dataToSave.counselorName,
        employment_goal: dataToSave.employmentGoal,
        date_range_covers: dataToSave.dateRangeCovers,
        hours_of_coaching: dataToSave.hoursOfCoaching ?? dataToSave.directHours,
        model: dataToSave.model,
        medical_considerations: dataToSave.medicalConsiderations,
        behavioral_health_considerations: dataToSave.behavioralHealthConsiderations,
        sensory: dataToSave.sensory,
        assistive_technology: dataToSave.assistiveTechnology,
        release_of_information: dataToSave.releaseOfInformation,
        job_development: dataToSave.jobDevelopment,
        ongoing_supports: dataToSave.ongoingSupports,
        potential_barriers: dataToSave.potentialBarriers,
        extended_services: dataToSave.extendedServices,
        last_submitted: new Date().toISOString(),
        last_submitted_month: lastSubmittedMonth,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'client_id' }
    );

    let pdfBytes: Uint8Array;
    try {
      pdfBytes = await fillGvraSeMonthly2027Pdf(
        dataToSave,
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

    const auth = await getGoogleAuth();
    const drive = (await import('googleapis')).google.drive({ version: 'v3', auth });
    const fileName = `${clientName || 'Unknown Client'} - ${month || 'Date'} - GVRA SE Monthly Report 2027.pdf`;
    const uploaded = await drive.files.create({
      supportsAllDrives: true,
      requestBody: { name: fileName, parents: [folderId] },
      media: {
        mimeType: 'application/pdf',
        body: Readable.from(Buffer.from(pdfBytes)),
      },
      fields: 'id',
    });

    const driveFileId = uploaded.data.id ?? null;

    await recordFormalSubmission(admin, {
      wayfinderClientId: wayfinderClientId || null,
      clientName,
      state: 'GA',
      reportTypeSlug: 'seMonthly2027',
      reportingMonth: lastSubmittedMonth,
      submittedBy: user.id,
      submittedByName: specialistName,
      driveFileId,
      driveFileName: fileName,
      fieldSnapshot: dataToSave,
    });

    if (wayfinderClientId && lastSubmittedMonth) {
      await resolveSeMonthlyAlerts(admin, wayfinderClientId, lastSubmittedMonth);
    }

    const mail = await renderTemplatedFlatEmail(admin, 'report_se_monthly_completed', {
      client_name: clientName,
      specialist_name: String(dataToSave.seSpecialistName ?? ''),
      report_name: 'GVRA SE Monthly Report 2027',
    });
    await sendEmail(auth, {
      to: user.email,
      subject: mail.subject,
      text: mail.text,
      attachments: [
        {
          filename: fileName,
          content: Buffer.from(pdfBytes).toString('base64'),
          encoding: 'base64',
        },
      ],
    });

    return NextResponse.json({
      success: true,
      driveFileId,
      pdfBase64: Buffer.from(pdfBytes).toString('base64'),
    });
  } catch (e) {
    return reportApiLoggedError('api/reports/se-monthly-2027', e);
  }
}