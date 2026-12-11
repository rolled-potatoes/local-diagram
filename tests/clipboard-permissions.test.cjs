const test = require('node:test');
const assert = require('node:assert/strict');
const { allowClipboardWrite } = require('../desktop/clipboard-permissions.cjs');

const editor = {};
const frame = { requestingUrl: 'diagram://editor/index.html', isMainFrame: true };
const request = (overrides = {}) => ({
  contents: editor,
  trustedContents: editor,
  permission: 'clipboard-sanitized-write',
  details: frame,
  ...overrides,
});

test('allows sanitized clipboard writes from the trusted editor main frame', () => {
  assert.equal(allowClipboardWrite(request()), true);
  assert.equal(allowClipboardWrite(request({ requestingOrigin: 'diagram://editor' })), true);
});

test('denies clipboard reads and every permission except sanitized writes', () => {
  for (const permission of ['clipboard-read', 'clipboard-write', 'notifications', 'unknown']) {
    assert.equal(allowClipboardWrite(request({ permission })), false, permission);
  }
});

test('denies requests outside the trusted editor main frame and origin', () => {
  assert.equal(allowClipboardWrite(request({ contents: {} })), false);
  assert.equal(allowClipboardWrite(request({ details: { ...frame, isMainFrame: false } })), false);
  assert.equal(allowClipboardWrite(request({ details: { isMainFrame: true } })), false);
  assert.equal(allowClipboardWrite(request({ details: { ...frame, requestingUrl: 'https://editor.example/' } })), false);
  assert.equal(allowClipboardWrite(request({ details: { ...frame, requestingUrl: 'diagram://editor.evil/index.html' } })), false);
  assert.equal(allowClipboardWrite(request({ details: { ...frame, requestingUrl: 'diagram://user@editor/index.html' } })), false);
  assert.equal(allowClipboardWrite(request({ details: { ...frame, requestingUrl: 'diagram://editor:81/index.html' } })), false);
  assert.equal(allowClipboardWrite(request({ requestingOrigin: 'diagram://untrusted' })), false);
  assert.equal(allowClipboardWrite(request({ requestingOrigin: undefined })), false);
});
