import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { reportApiLoggedError, resolveReportErrorActor } from '@/lib/api-error';
import { NextResponse } from 'next/server';
import { canAccessReportAdmin } from '@/lib/report-access';

export async function GET() {
  const route = 'api/admin/config';
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email?.endsWith('@thejoshuatree.org')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!(await canAccessReportAdmin(supabase, user.id))) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
    }

    const actor = await resolveReportErrorActor();
    const admin = createAdminClient();
    const { data, error } = await admin.from('admin_config').select('*').limit(1).maybeSingle();
    if (error) return reportApiLoggedError(route, error, actor);

    const cfg = data || {
      drive_folders: {
        se_monthly: '',
        vpr_default: '',
        vpr_by_stage: {},
        jtsg_vmr: '',
        evf: '',
        jtsg_tsvs: '',
        intake_forms: '',
        signature_temp: '',
      },
      doc_templates: { se_monthly: '', vpr: '', jtsg_vmr: '', evf: '', jtsg_tsvs: '' },
      report_notification_recipients: [],
    };
    return NextResponse.json(cfg);
  } catch (e) {
    return reportApiLoggedError(route, e);
  }
}

export async function PATCH(request: Request) {
  const route = 'api/admin/config';
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email?.endsWith('@thejoshuatree.org')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!(await canAccessReportAdmin(supabase, user.id))) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
    }

    const actor = await resolveReportErrorActor();
    const body = await request.json();
    const admin = createAdminClient();
    const { data: existing } = await admin.from('admin_config').select('id').limit(1).single();
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    };
    if (body.drive_folders) updates.drive_folders = body.drive_folders;
    if (body.doc_templates) updates.doc_templates = body.doc_templates;
    if (Array.isArray(body.report_notification_recipients)) {
      updates.report_notification_recipients = body.report_notification_recipients;
    }

    const { error } = existing
      ? await admin.from('admin_config').update(updates).eq('id', existing.id)
      : await admin.from('admin_config').insert({ ...updates, id: crypto.randomUUID() });
    if (error) return reportApiLoggedError(route, error, actor);

    return NextResponse.json({ success: true });
  } catch (e) {
    return reportApiLoggedError(route, e);
  }
}
