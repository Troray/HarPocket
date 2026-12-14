chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;

  if (message.action === 'createBlobUrl') {
    try {
      const blob = new Blob(message.parts as string[], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      sendResponse({ url });
    } catch (err) {
      sendResponse({ error: err instanceof Error ? err.message : String(err) });
    }
    return false;
  }

  if (message.action === 'revokeBlobUrl' && typeof message.url === 'string') {
    URL.revokeObjectURL(message.url);
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
