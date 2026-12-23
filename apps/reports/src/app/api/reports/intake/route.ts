import { Readable } from 'stream';
import { google } from 'googleapis';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getGoogleAuth, sendEmail } from '@/lib/google';
import {
  buildIntakeFilename,
  getIntakeFormsFolderId,
  INTAKE_SERVICE_OPTIONS,
} from '@/lib/intake';
import { buildFinalIntakePdf } from '@/lib/intake-server-pdf';
import { reportApiLoggedError } from '@/lib/api-error';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 60;

const VALID_SERVICES = new Set(INTAKE_SERVICE_OPTIONS.map((o) => o.value));

function getExt(name: string): string {
  return name.split('.').pop()?.toLowerCase() || '';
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

    const formData = await request.formData();
    const clientName = (formData.get('clientName') as string)?.trim() || '';
    const service = (formData.get('service') as string)?.trim() || '';
    const date = (formData.get('date') as string)?.trim() || '';
    const specialistName =
      (formData.get('specialistName') as string)?.trim() ||
      user.user_metadata?.full_name ||
      user.email ||
      '';

    if (!clientName) {
      return NextResponse.json({ error: 'Client name required' }, { status: 400 });
    }
    if (!service || !VALID_SERVICES.has(service as (typeof INTAKE_SERVICE_OPTIONS)[number]['value'])) {
      return NextResponse.json({ error: 'Valid service required' }, { status: 400 });
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: 'Valid date required (YYYY-MM-DD)' }, { status: 400 });
    }

    const mergedPdfEntry = formData.get('mergedPdf');
    const docEntries = formData.getAll('docs');
    const extraEntries = formData.getAll('files');

    let mergedPdfBuffer: Buffer | null = null;
    if (mergedPdfEntry instanceof File && mergedPdfEntry.size > 0) {
      mergedPdfBuffer = Buffer.from(await mergedPdfEntry.arrayBuffer());
    }

    const docFiles: { buffer: Buffer; ext: string; name: string }[] = [];
    for (const entry of docEntries) {
      if (!(entry instanceof File) || entry.size === 0) continue;
      const ext = getExt(entry.name);
      if (ext !== 'doc' && ext !== 'docx') {
        return NextResponse.json(
          { error: `Unexpected document type: ${entry.name}` },
          { status: 400 }
        );
      }
      docFiles.push({
        buffer: Buffer.from(await entry.arrayBuffer()),
        ext,
        name: entry.name,
      });
    }

    const extraFiles: { buffer: Buffer; ext: string; name: string }[] = [];
    for (const entry of extraEntries) {
      if (!(entry instanceof File) || entry.size === 0) continue;
      extraFiles.push({
        buffer: Buffer.from(await entry.arrayBuffer()),
        ext: getExt(entry.name),
        name: entry.name,
      });
    }

    if (!mergedPdfBuffer && docFiles.length === 0 && extraFiles.length === 0) {
      return NextResponse.json(
        { error: 'Please upload at least one file (PDF, Word, JPG, PNG, or HEIC).' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: config } = await admin
      .from('admin_config')
      .select('drive_folders')
      .limit(1)
      .maybeSingle();
    const folders = (config?.drive_folders as Record<string, string>) || {};
    const folderId = getIntakeFormsFolderId(folders.intake_forms);

    const auth = await getGoogleAuth();
    const pdfBuffer = await buildFinalIntakePdf(auth, {
      folderId,
      mergedPdfBuffer,
      docFiles,
      extraFiles,
    });

    const fileName = buildIntakeFilename(clientName, service, specialistName, date);
    const drive = google.drive({ version: 'v3', auth });
    const uploaded = await drive.files.create({
      supportsAllDrives: true,
      requestBody: { name: fileName, parents: [folderId] },
      media: {
        mimeType: 'application/pdf',
        body: Readable.from(pdfBuffer),
      },
      fields: 'id',
    });

    await admin.from('intake_form_submissions').insert({
      date,
      client_name: clientName,
      service,
      specialist_name: specialistName,
      file_name: fileName,
      drive_file_id: uploaded.data.id || null,
      user_email: user.email,
    });

    await sendEmail(auth, {
      to: user.email,
      subject: `Intake Form Submitted - ${clientName}`,
      text: `Hello ${specialistName},\n\nYour intake form for ${clientName} (${service}) dated ${date} has been submitted successfully. The combined PDF is attached for your records.\n\nThank you!`,
      attachments: [
        {
          filename: fileName,
          content: pdfBuffer.toString('base64'),
          encoding: 'base64' as const,
          mimeType: 'application/pdf',
        },
      ],
    });

    return NextResponse.json({
      success: true,
      message:
        'Intake form submitted successfully! You will receive a confirmation email with the PDF attached.',
    });
  } catch (e) {
    return reportApiLoggedError('api/reports/intake', e);
  }
}
