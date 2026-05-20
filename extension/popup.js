const dot       = document.getElementById('dot');
const srvStatus = document.getElementById('srv-status');
const srvDir    = document.getElementById('srv-dir');

chrome.storage.sync.get(['port'], ({ port = 9420 }) => ping(port));

async function ping(port) {
  try {
    const res  = await fetch(`http://localhost:${port}/ping`);
    const data = await res.json();
    if (data.ok) {
      dot.className   = 'dot on';
      srvStatus.textContent = 'Server online';
      srvDir.textContent    = data.output_dir;
    }
  } catch {
    dot.className   = 'dot off';
    srvStatus.textContent = 'Server offline';
    srvDir.textContent    = 'Run: python install.py';
  }
}
