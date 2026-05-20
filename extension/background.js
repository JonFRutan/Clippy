// Service worker — proxies all localhost requests on behalf of content scripts.
// This avoids CORS / Private Network Access restrictions that apply to content
// scripts (which run in the page's origin). Service workers get full access to
// any host listed in host_permissions without needing CORS headers.

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set({ port: 9420 });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== 'clippy-fetch') return false;

  chrome.storage.sync.get(['port'], ({ port = 9420 }) => {
    const url = `http://localhost:${port}${msg.path}`;
    const init = msg.body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg.body) }
      : { method: 'GET' };

    fetch(url, init)
      .then(r => r.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
  });

  return true; // keep message channel open for async response
});
