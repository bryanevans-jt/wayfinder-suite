import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_INTAKE_FORMS_FOLDER_ID,
  buildIntakeFilename,
  formatServiceStageLabel,
  getIntakeFormsFolderId,
  sanitizeDriveFilename,
} from './intake';

describe('sanitizeDriveFilename', () => {
  it('strips illegal Drive characters and collapses whitespace', () => {
    assert.equal(sanitizeDriveFilename('  Acme / Client: "A"  '), 'Acme - Client- -A-');
  });

  it('falls back when empty after sanitizing', () => {
    assert.equal(sanitizeDriveFilename('   '), 'Unknown');
    assert.equal(sanitizeDriveFilename(''), 'Unknown');
  });
});

describe('buildIntakeFilename', () => {
  it('builds the searchable Drive filename pattern', () => {
    assert.equal(
      buildIntakeFilename('Sample Client', 'Job Development', 'Sample Specialist', '2026-12-23'),
      'Sample Client - Job Development - Intake - Sample Specialist - 2026-12-23.pdf'
    );
  });
});

describe('getIntakeFormsFolderId', () => {
  it('prefers env, then admin config, then default', () => {
    const prev = process.env.INTAKE_FORMS_DRIVE_FOLDER_ID;
    try {
      delete process.env.INTAKE_FORMS_DRIVE_FOLDER_ID;
      assert.equal(getIntakeFormsFolderId('admin-folder'), 'admin-folder');
      assert.equal(getIntakeFormsFolderId(''), DEFAULT_INTAKE_FORMS_FOLDER_ID);
      assert.equal(getIntakeFormsFolderId(null), DEFAULT_INTAKE_FORMS_FOLDER_ID);

      process.env.INTAKE_FORMS_DRIVE_FOLDER_ID = 'env-folder';
      assert.equal(getIntakeFormsFolderId('admin-folder'), 'env-folder');
    } finally {
      if (prev === undefined) delete process.env.INTAKE_FORMS_DRIVE_FOLDER_ID;
      else process.env.INTAKE_FORMS_DRIVE_FOLDER_ID = prev;
    }
  });
});

describe('formatServiceStageLabel', () => {
  it('spells out Individual Job Placement', () => {
    assert.equal(formatServiceStageLabel('IJP'), 'Individual Job Placement');
    assert.equal(formatServiceStageLabel('CWAT'), 'CWAT');
  });
});
