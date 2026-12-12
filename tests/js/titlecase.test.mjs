import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const WEB_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const UiText = require(path.join(WEB_ROOT, 'js', 'uiText.js'));

test('toTitleCase formats multi-word UI labels cleanly while preserving acronyms', () => {
  assert.equal(UiText.toTitleCase('Shop & bill'), 'Shop & Bill');
  assert.equal(UiText.toTitleCase('AI scanning'), 'AI Scanning');
  assert.equal(UiText.toTitleCase('Server & sync'), 'Server & Sync');
  assert.equal(UiText.toTitleCase('Backup & restore'), 'Backup & Restore');
  assert.equal(UiText.toTitleCase('Export csv & json / pdf / jpeg'), 'Export CSV & JSON / PDF / JPEG');
  assert.equal(UiText.toTitleCase('Default upi note (optional)'), 'Default UPI Note (Optional)');
  assert.equal(UiText.toTitleCase('gstin (optional, 15 characters)'), 'GSTIN (Optional, 15 Characters)');
  assert.equal(UiText.toTitleCase('Reset to default'), 'Reset To Default');
  assert.equal(UiText.toTitleCase('Recalculate from bills'), 'Recalculate From Bills');
  assert.equal(UiText.toTitleCase('First-time setup…'), 'First-Time Setup…');
  assert.equal(UiText.toTitleCase('Choose new number'), 'Choose New Number');
});

test('toTitleCase preserves Hindi Devanagari, date formats, file extensions, and full sentences', () => {
  assert.equal(UiText.toTitleCase('विशाल नर्सरी'), 'विशाल नर्सरी');
  assert.equal(UiText.toTitleCase('Genda (गेंदा)'), 'Genda (गेंदा)');
  assert.equal(UiText.toTitleCase('Format dd/MM/yyyy'), 'Format dd/MM/yyyy');
  assert.equal(UiText.toTitleCase('Import a .ttf or .woff2 font'), 'Import A .ttf Or .woff2 Font');
  assert.equal(UiText.toTitleCase('Applies to this app only.'), 'Applies to this app only.');
  assert.equal(
    UiText.toTitleCase('You have unsaved changes. Discard them?'),
    'You have unsaved changes. Discard them?'
  );
});
