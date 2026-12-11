const editorOrigin = 'diagram://editor';

function isEditorOrigin(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'diagram:' && url.hostname === 'editor' && url.port === '' &&
      url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

function allowClipboardWrite(request) {
  const { contents, trustedContents, permission, details } = request;
  if (!contents || contents !== trustedContents || permission !== 'clipboard-sanitized-write') return false;
  if (details?.isMainFrame !== true || !isEditorOrigin(details.requestingUrl)) return false;
  if (Object.hasOwn(request, 'requestingOrigin') && !isEditorOrigin(request.requestingOrigin)) return false;
  return true;
}

module.exports = { editorOrigin, allowClipboardWrite };
