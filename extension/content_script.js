(function () {
  'use strict';

  // ─── Shared state ──────────────────────────────────────────────────────────
  let startSec = 0, endSec = 0;
  let dragging      = null;
  let previewActive = false;
  let pollTimer     = null;
  let mSR  = null;   // manual-panel shadow root
  let optsSR = null; // options-panel shadow root
  const syncFns = []; // callbacks registered by each UI component

  // ─── Utilities ─────────────────────────────────────────────────────────────

  function fmt(s) {
    s = Math.max(0, s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    return [h, m, sec].map(v => String(v).padStart(2, '0')).join(':');
  }

  function parseTC(str) {
    const parts = (str || '').trim().split(':').map(Number);
    if (parts.some(isNaN)) return null;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return null;
  }

  function getVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function serverFetch(path, body = null) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'clippy-fetch', path, body }, resp => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (resp?.ok) return resolve(resp.data);
        reject(new Error(resp?.error || 'No response'));
      });
    });
  }

  // syncAll calls every registered render function + the manual panel
  function syncManual() {
    if (!mSR) return;
    const si = mSR.getElementById('start-in');
    const ei = mSR.getElementById('end-in');
    if (!si.matches(':focus')) si.value = fmt(startSec);
    if (!ei.matches(':focus')) ei.value = fmt(endSec);
  }
  function syncAll() { syncFns.forEach(fn => fn()); syncManual(); }

  // ─── Preview ───────────────────────────────────────────────────────────────

  function togglePreview(btn) {
    const v = getVideo();
    if (previewActive) {
      v.pause(); v.currentTime = startSec;
      previewActive = false; btn.textContent = '▶ Preview';
    } else {
      v.currentTime = startSec; v.play();
      previewActive = true; btn.textContent = '⏹ Stop';
    }
  }

  // ─── Download + poll ───────────────────────────────────────────────────────

  async function startDownload(full, format, quality, statusEl, dlBtn, fillEl) {
    const url = `https://www.youtube.com/watch?v=${new URLSearchParams(location.search).get('v')}`;
    dlBtn.disabled = true; dlBtn.textContent = '…';
    setStatus(statusEl, '', 'Starting…');
    try {
      const data = await serverFetch('/clip', {
        url,
        start_time: full ? null : fmt(startSec),
        end_time:   full ? null : fmt(endSec),
        format, quality,
      });
      if (!data.job_id) throw new Error(data.error || 'No job ID');
      pollJob(data.job_id, statusEl, dlBtn, fillEl);
    } catch (e) {
      setStatus(statusEl, 'err', e.message.includes('No response') ? 'Server offline' : e.message);
      dlBtn.disabled = false; dlBtn.textContent = '⬇ Clip';
    }
  }

  function pollJob(jobId, statusEl, dlBtn, fillEl) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        const job = await serverFetch(`/status/${jobId}`);
        if (fillEl) fillEl.style.width = `${job.progress || 0}%`;
        if (job.status === 'done') {
          setStatus(statusEl, 'done', '✓ Saved!');
          clearInterval(pollTimer); dlBtn.disabled = false; dlBtn.textContent = '⬇ Clip';
          setTimeout(() => { statusEl.textContent = ''; statusEl.className = ''; }, 5000);
        } else if (job.status === 'error') {
          setStatus(statusEl, 'err', `✗ ${(job.error || '').split('\n')[0]}`);
          clearInterval(pollTimer); dlBtn.disabled = false; dlBtn.textContent = '⬇ Clip';
        } else {
          setStatus(statusEl, '', `${Math.round(job.progress || 0)}%`);
        }
      } catch { setStatus(statusEl, 'err', 'Server lost'); }
    }, 1000);
  }

  function setStatus(el, cls, text) { el.textContent = text; el.className = cls; }

  // ─── Progress-bar clip markers ─────────────────────────────────────────────
  // Injects the clip-range fill and two inward-pointing triangular handles
  // directly into YouTube's .ytp-progress-bar-container so they appear as
  // part of the native timeline.

  function buildProgressMarkers(player) {
    if (document.getElementById('clippy-markers')) return;
    const bar = player.querySelector('.ytp-progress-bar-container');
    if (!bar) { setTimeout(() => buildProgressMarkers(player), 500); return; }

    // Make bar a positioning context if it isn't already
    if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';

    const wrap = document.createElement('div');
    wrap.id = 'clippy-markers';
    Object.assign(wrap.style, {
      position: 'absolute', inset: '0',
      pointerEvents: 'none', zIndex: '25',
    });

    // Clip fill — semi-transparent red between the two handles
    const fill = document.createElement('div');
    Object.assign(fill.style, {
      position: 'absolute', top: '0', bottom: '0',
      background: 'rgba(204,0,0,0.38)',
      pointerEvents: 'none',
    });

    // Inward-pointing triangle handles.
    // Start (▶): base at left clip boundary, tip aims right into the clip.
    // End   (◀): base at right clip boundary, tip aims left into the clip.
    function makeHandle(id, clipPathVal, transformVal) {
      const h = document.createElement('div');
      h.id = id;
      Object.assign(h.style, {
        position: 'absolute', top: '0', bottom: '0',
        width: '13px',
        background: '#fff',
        clipPath: clipPathVal,
        transform: transformVal,
        cursor: 'ew-resize',
        pointerEvents: 'all',
        filter: 'drop-shadow(0 0 4px rgba(0,0,0,0.9))',
        transition: 'filter 0.12s',
        zIndex: '2',
      });
      h.addEventListener('mouseenter', () => {
        h.style.filter = 'drop-shadow(0 0 7px rgba(220,30,30,1))';
      });
      h.addEventListener('mouseleave', () => {
        if (dragging !== (id === 'clippy-hs' ? 'start' : 'end'))
          h.style.filter = 'drop-shadow(0 0 4px rgba(0,0,0,0.9))';
      });
      return h;
    }

    const hs = makeHandle('clippy-hs', 'polygon(0 0, 100% 50%, 0 100%)', 'translateX(0)');
    const he = makeHandle('clippy-he', 'polygon(100% 0, 0 50%, 100% 100%)', 'translateX(-100%)');

    wrap.append(fill, hs, he);
    bar.appendChild(wrap);

    // Render: update positions from startSec / endSec
    function render() {
      const d = getVideo()?.duration || 1;
      const sp = (startSec / d) * 100;
      const ep = (endSec   / d) * 100;
      fill.style.left  = `${sp}%`;
      fill.style.width = `${ep - sp}%`;
      hs.style.left = `${sp}%`;
      he.style.left = `${ep}%`;
    }
    syncFns.push(render);

    // Drag logic
    function xToTime(cx) {
      const r = bar.getBoundingClientRect();
      return Math.max(0, Math.min(1, (cx - r.left) / r.width)) * (getVideo()?.duration || 0);
    }
    function onMove(e) {
      const t = xToTime(e.clientX);
      if (dragging === 'start') startSec = Math.min(t, endSec - 0.5);
      else                      endSec   = Math.max(t, startSec + 0.5);
      syncAll();
    }
    function onUp() {
      const h = dragging === 'start' ? hs : he;
      h.style.filter = 'drop-shadow(0 0 4px rgba(0,0,0,0.9))';
      dragging = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup',   onUp);
    }
    function beginDrag(e, which) {
      e.preventDefault(); e.stopPropagation();
      dragging = which;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup',   onUp);
    }
    hs.addEventListener('mousedown', e => beginDrag(e, 'start'));
    he.addEventListener('mousedown', e => beginDrag(e, 'end'));
    // Prevent handle clicks from seeking the video
    wrap.addEventListener('click', e => e.stopPropagation());

    // Init once video duration is known
    function init() {
      const d = getVideo()?.duration;
      if (!d || isNaN(d)) return;
      startSec = 0; endSec = d; syncAll();
    }
    const v = getVideo();
    if (v?.readyState >= 1 && !isNaN(v.duration)) init();
    else v?.addEventListener('loadedmetadata', init, { once: true });
  }

  // ─── ✂ button in YouTube's control bar ────────────────────────────────────

  function buildClippyButton(player) {
    if (document.getElementById('clippy-btn')) return;
    const rightCtrl = player.querySelector('.ytp-right-controls');
    if (!rightCtrl) { setTimeout(() => buildClippyButton(player), 500); return; }

    const btn = document.createElement('button');
    btn.id        = 'clippy-btn';
    btn.className = 'ytp-button';
    btn.title     = 'Clippy';
    btn.setAttribute('aria-label', 'Clippy');
    // Scissors SVG scaled to match YouTube's button icons
    btn.innerHTML = `<svg height="100%" viewBox="0 0 24 24" width="100%" fill="white">
      <path d="M9.64 7.64c.23-.5.36-1.05.36-1.64 0-2.21-1.79-4-4-4S2 3.79 2 6s1.79 4 4 4c.59
        0 1.14-.13 1.64-.36L10 12l-2.36 2.36C7.14 14.13 6.59 14 6 14c-2.21 0-4 1.79-4
        4s1.79 4 4 4 4-1.79 4-4c0-.59-.13-1.14-.36-1.64L12 14l7 7h3v-1L9.64 7.64zM6
        8c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm0 12c-1.1 0-2-.89-2-2s.9-2
        2-2 2 .89 2 2-.9 2-2 2zm6-7.5c-.28 0-.5-.22-.5-.5s.22-.5.5-.5.5.22.5.5-.22.5-.5.5zM19
        3l-6 6 2 2 7-7V3z"/>
    </svg>`;
    Object.assign(btn.style, { width: '36px', height: '36px', opacity: '0.9' });

    btn.addEventListener('click', e => {
      e.stopPropagation();
      const panel = document.getElementById('clippy-opts');
      if (!panel) return;
      const open = panel.style.display !== 'none';
      panel.style.display = open ? 'none' : 'block';
      panel.style.pointerEvents = open ? 'none' : 'all';
      btn.style.opacity = open ? '0.9' : '1';
    });

    // Insert as the leftmost button in right controls
    rightCtrl.insertBefore(btn, rightCtrl.firstChild);
  }

  // ─── Options panel (Shadow DOM, above the ✂ button) ───────────────────────

  const OPTS_CSS = `
    :host { display: block; font-family: "YouTube Sans", Roboto, Arial, sans-serif; font-size: 13px; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    #panel {
      background: rgba(28,28,28,0.97);
      border: 1px solid #444;
      border-radius: 10px;
      box-shadow: 0 6px 24px rgba(0,0,0,0.75);
      color: #fff;
      padding: 12px 14px 10px;
      width: 280px;
    }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
    .row:last-child { margin-bottom: 0; }
    button {
      background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.3);
      border-radius: 14px; color: #fff; cursor: pointer;
      font: 12px/1.6 "YouTube Sans", Roboto, Arial, sans-serif;
      padding: 4px 12px; transition: background 0.15s; white-space: nowrap;
    }
    button:hover    { background: rgba(255,255,255,0.26); }
    button:disabled { opacity: 0.4; cursor: default; }
    #dl-btn { background: rgba(204,0,0,0.8); border-color: #cc0000; }
    #dl-btn:hover { background: #cc0000; }
    select {
      background: #222; border: 1px solid #555; border-radius: 5px; color: #fff;
      cursor: pointer; font: 12px/1.5 "YouTube Sans", Roboto, Arial, sans-serif; padding: 3px 7px;
    }
    select:focus { outline: none; border-color: #cc0000; }
    option { background: #222; color: #fff; }
    .chk { display: flex; align-items: center; gap: 5px; font-size: 12px; color: rgba(255,255,255,0.85); cursor: pointer; }
    .chk input { cursor: pointer; accent-color: #cc0000; }
    #status { font-size: 12px; color: rgba(255,255,255,0.7); margin-left: auto; }
    .done { color: #66bb6a; } .err { color: #ef5350; }
  `;

  const OPTS_HTML = `
    <div id="panel">
      <div class="row">
        <button id="preview-btn">▶ Preview</button>
        <label class="chk"><input type="checkbox" id="full-chk"> Full video</label>
      </div>
      <div class="row">
        <select id="fmt-sel">
          <option value="mp4">MP4</option>
          <option value="mp3">MP3</option>
        </select>
        <select id="qual-sel">
          <option value="best">Best</option>
          <option value="2160">4K</option>
          <option value="1080">1080p</option>
          <option value="720">720p</option>
          <option value="480">480p</option>
          <option value="360">360p</option>
        </select>
        <button id="dl-btn">⬇ Clip</button>
        <span id="status"></span>
      </div>
    </div>
  `;

  function buildOptionsPanel(player) {
    if (document.getElementById('clippy-opts')) return;

    const ctrlBar = player.querySelector('.ytp-chrome-bottom');
    const bottomOffset = ctrlBar ? ctrlBar.offsetHeight : 48;

    const host = document.createElement('div');
    host.id = 'clippy-opts';
    Object.assign(host.style, {
      position: 'absolute',
      bottom:   `${bottomOffset + 6}px`,
      right:    '8px',
      zIndex:   '63',
      display:  'none',
      pointerEvents: 'none',
    });

    optsSR = host.attachShadow({ mode: 'open' });
    optsSR.innerHTML = `<style>${OPTS_CSS}</style>${OPTS_HTML}`;
    player.appendChild(host);

    // Close panel when clicking outside the player
    document.addEventListener('mousedown', e => {
      if (e.target !== host && e.target !== document.getElementById('clippy-btn')) {
        host.style.display = 'none';
        host.style.pointerEvents = 'none';
        const b = document.getElementById('clippy-btn');
        if (b) b.style.opacity = '0.9';
      }
    }, { capture: true });

    const fullChk = optsSR.getElementById('full-chk');
    const fmtSel  = optsSR.getElementById('fmt-sel');
    const qualSel = optsSR.getElementById('qual-sel');

    // Sync full-video state to markers
    fullChk.addEventListener('change', e => {
      const full = e.target.checked;
      const hs = document.getElementById('clippy-hs');
      const he = document.getElementById('clippy-he');
      const fill = document.getElementById('clippy-markers')?.querySelector('div');
      if (hs) hs.style.display = full ? 'none' : '';
      if (he) he.style.display = full ? 'none' : '';
      if (mSR) mSR.getElementById('full-chk').checked = full;
    });

    fmtSel.addEventListener('change', e => {
      qualSel.style.visibility = e.target.value === 'mp3' ? 'hidden' : '';
      if (mSR) mSR.getElementById('fmt-sel').value = e.target.value;
    });

    optsSR.getElementById('preview-btn').addEventListener('click', e => {
      e.stopPropagation(); togglePreview(optsSR.getElementById('preview-btn'));
    });

    optsSR.getElementById('dl-btn').addEventListener('click', e => {
      e.stopPropagation();
      startDownload(
        fullChk.checked, fmtSel.value, qualSel.value,
        optsSR.getElementById('status'),
        optsSR.getElementById('dl-btn'),
        null,
      );
    });
  }

  // ─── YouTube right-click menu injection ────────────────────────────────────
  // Watches for YouTube's own .ytp-contextmenu overlay and appends
  // "Set clip start / end" items that look and feel native.

  function watchYouTubeContextMenu(player) {
    new MutationObserver(mutations => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1 && node.classList?.contains('ytp-contextmenu')) {
            injectContextItems(node);
          }
        }
      }
    }).observe(player, { childList: true });
  }

  function injectContextItems(menu) {
    const menuList = menu.querySelector('.ytp-panel-menu');
    if (!menuList) return;

    const t  = getVideo()?.currentTime ?? 0;
    const tc = fmt(t);

    function makeItem(label, timecode, onClick) {
      const item = document.createElement('div');
      item.className = 'ytp-menuitem';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '0');
      item.innerHTML = `
        <div class="ytp-menuitem-icon">
          <svg height="24" viewBox="0 0 24 24" width="24" fill="white" style="opacity:.7">
            <path d="M9.64 7.64c.23-.5.36-1.05.36-1.64 0-2.21-1.79-4-4-4S2 3.79 2 6s1.79 4 4
              4c.59 0 1.14-.13 1.64-.36L10 12l-2.36 2.36C7.14 14.13 6.59 14 6 14c-2.21 0-4
              1.79-4 4s1.79 4 4 4 4-1.79 4-4c0-.59-.13-1.14-.36-1.64L12 14l7 7h3v-1L9.64
              7.64zM6 8c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm0 12c-1.1 0-2-.89-2-2s.9-2
              2-2 2 .89 2 2-.9 2-2 2zm6-7.5c-.28 0-.5-.22-.5-.5s.22-.5.5-.5.5.22.5.5-.22.5-.5.5z
              M19 3l-6 6 2 2 7-7V3z"/>
          </svg>
        </div>
        <div class="ytp-menuitem-label">${label}</div>
        <div class="ytp-menuitem-content">${timecode}</div>
      `;
      item.addEventListener('click', () => { onClick(); menu.remove(); });
      return item;
    }

    const divider = document.createElement('div');
    divider.style.cssText = 'border-top:1px solid rgba(255,255,255,0.1);margin:4px 0;';

    const startItem = makeItem('Set clip start', tc, () => {
      startSec = Math.min(t, endSec - 0.5); syncAll();
    });
    const endItem = makeItem('Set clip end', tc, () => {
      endSec = Math.max(t, startSec + 0.5); syncAll();
    });

    menuList.prepend(divider, endItem, startItem);
  }

  // ─── Manual panel below the video (Shadow DOM) ─────────────────────────────

  const MANUAL_CSS = `
    :host { display: block; font-family: Roboto, Arial, sans-serif; font-size: 14px; margin: 12px 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    #panel { background: #212121; border: 1px solid #3d3d3d; border-radius: 12px; overflow: hidden; color: #e8e8e8; }
    #hdr { display: flex; align-items: center; justify-content: space-between; background: #272727; border-bottom: 1px solid #3d3d3d; padding: 10px 16px; }
    #title { font-size: 15px; font-weight: 600; }
    #toggle { background: none; border: none; color: #aaa; cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px; }
    #toggle:hover { color: #fff; }
    #body { padding: 14px 16px 12px; }
    .row { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 12px; margin-bottom: 12px; }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .lbl { color: #aaa; font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase; }
    .time-row { display: flex; gap: 6px; }
    .time-row input { background: #111; border: 1px solid #555; border-radius: 6px; color: #fff; font-family: "Roboto Mono", monospace; font-size: 14px; padding: 6px 10px; width: 98px; outline: none; }
    .time-row input:focus { border-color: #cc0000; }
    .time-row input:disabled { opacity: 0.35; }
    .now-btn { background: #2e2e2e; border: 1px solid #555; border-radius: 6px; color: #ccc; cursor: pointer; font-family: inherit; font-size: 12px; padding: 6px 10px; white-space: nowrap; }
    .now-btn:hover { background: #3a3a3a; color: #fff; }
    .now-btn:disabled { opacity: 0.35; cursor: default; }
    .chk-lbl { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #ccc; cursor: pointer; padding-bottom: 4px; }
    .chk-lbl input { cursor: pointer; accent-color: #cc0000; }
    .sel-grp { display: flex; flex-direction: column; gap: 5px; }
    .sel-grp select { background: #111; border: 1px solid #555; border-radius: 6px; color: #fff; cursor: pointer; font: 14px/1.5 Roboto, Arial, sans-serif; padding: 6px 10px; outline: none; }
    .sel-grp select:focus { border-color: #cc0000; }
    option { background: #212121; color: #fff; }
    #dl-btn { background: #cc0000; border: none; border-radius: 20px; color: #fff; cursor: pointer; font: 600 14px/1 Roboto, Arial, sans-serif; padding: 8px 22px; transition: background 0.15s; margin-left: auto; white-space: nowrap; }
    #dl-btn:hover { background: #e60000; }
    #dl-btn:disabled { opacity: 0.5; cursor: default; }
    #progress-track { background: #333; border-radius: 4px; height: 5px; overflow: hidden; flex: 1; min-width: 80px; }
    #progress-fill  { background: #cc0000; height: 100%; width: 0%; transition: width 0.3s; border-radius: 4px; }
    #status { font-size: 12px; color: #aaa; }
    .done { color: #66bb6a; } .err { color: #ef5350; }
    #srv-row { display: flex; align-items: center; gap: 7px; margin-top: 10px; font-size: 12px; color: #666; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: #555; flex-shrink: 0; }
    .dot.on { background: #4caf50; } .dot.off { background: #f44336; }
  `;

  const MANUAL_HTML = `
    <div id="panel">
      <div id="hdr"><span id="title">✂ Clippy</span><button id="toggle">−</button></div>
      <div id="body">
        <div class="row">
          <div class="field"><span class="lbl">Start</span>
            <div class="time-row">
              <input id="start-in" type="text" placeholder="00:00:00" spellcheck="false">
              <button class="now-btn" id="set-start">◀ Now</button>
            </div>
          </div>
          <div class="field"><span class="lbl">End</span>
            <div class="time-row">
              <input id="end-in" type="text" placeholder="00:00:00" spellcheck="false">
              <button class="now-btn" id="set-end">◀ Now</button>
            </div>
          </div>
          <label class="chk-lbl"><input type="checkbox" id="full-chk"> Full video</label>
        </div>
        <div class="row">
          <div class="sel-grp"><span class="lbl">Format</span>
            <select id="fmt-sel"><option value="mp4">MP4</option><option value="mp3">MP3</option></select>
          </div>
          <div class="sel-grp" id="qual-grp"><span class="lbl">Quality</span>
            <select id="qual-sel">
              <option value="best">Best</option><option value="2160">4K</option>
              <option value="1080">1080p</option><option value="720">720p</option>
              <option value="480">480p</option><option value="360">360p</option>
            </select>
          </div>
          <button id="dl-btn">⬇ Download</button>
        </div>
        <div class="row" id="progress-row" style="display:none;align-items:center">
          <div id="progress-track"><div id="progress-fill"></div></div>
          <span id="status"></span>
        </div>
        <div id="srv-row"><div class="dot" id="dot"></div><span id="srv-txt">Checking server…</span></div>
      </div>
    </div>
  `;

  function buildManual(anchor) {
    if (document.getElementById('clippy-mn')) return;
    const host = document.createElement('div');
    host.id = 'clippy-mn';
    mSR = host.attachShadow({ mode: 'open' });
    mSR.innerHTML = `<style>${MANUAL_CSS}</style>${MANUAL_HTML}`;
    anchor.after(host);
    wireManual();
    pingServer();
  }

  function wireManual() {
    const video   = getVideo();
    const startIn = mSR.getElementById('start-in');
    const endIn   = mSR.getElementById('end-in');
    const fullChk = mSR.getElementById('full-chk');
    const fmtSel  = mSR.getElementById('fmt-sel');
    const qualGrp = mSR.getElementById('qual-grp');
    const qualSel = mSR.getElementById('qual-sel');

    mSR.getElementById('toggle').addEventListener('click', () => {
      const body = mSR.getElementById('body'), btn = mSR.getElementById('toggle');
      const col = body.style.display === 'none';
      body.style.display = col ? '' : 'none'; btn.textContent = col ? '−' : '+';
    });

    function applyStart() { const t = parseTC(startIn.value); if (t !== null) { startSec = Math.min(t, endSec - 0.5); syncAll(); } }
    function applyEnd()   { const t = parseTC(endIn.value);   if (t !== null) { endSec = Math.max(t, startSec + 0.5); syncAll(); } }
    startIn.addEventListener('change', applyStart);
    endIn.addEventListener('change', applyEnd);
    startIn.addEventListener('keydown', e => { if (e.key === 'Enter') applyStart(); });
    endIn.addEventListener('keydown',   e => { if (e.key === 'Enter') applyEnd(); });

    mSR.getElementById('set-start').addEventListener('click', () => { startSec = Math.min(video.currentTime, endSec - 0.5); syncAll(); });
    mSR.getElementById('set-end').addEventListener('click',   () => { endSec = Math.max(video.currentTime, startSec + 0.5); syncAll(); });

    fullChk.addEventListener('change', e => {
      const full = e.target.checked;
      [startIn, endIn, mSR.getElementById('set-start'), mSR.getElementById('set-end')].forEach(el => el.disabled = full);
      const hs = document.getElementById('clippy-hs'), he = document.getElementById('clippy-he');
      if (hs) hs.style.display = full ? 'none' : '';
      if (he) he.style.display = full ? 'none' : '';
      if (optsSR) optsSR.getElementById('full-chk').checked = full;
    });

    fmtSel.addEventListener('change', e => {
      qualGrp.style.display = e.target.value === 'mp3' ? 'none' : '';
      if (optsSR) optsSR.getElementById('fmt-sel').value = e.target.value;
    });

    mSR.getElementById('dl-btn').addEventListener('click', () => {
      mSR.getElementById('progress-row').style.display = '';
      startDownload(fullChk.checked, fmtSel.value, qualSel.value,
        mSR.getElementById('status'), mSR.getElementById('dl-btn'),
        mSR.getElementById('progress-fill'));
    });
  }

  async function pingServer() {
    if (!mSR) return;
    const dot = mSR.getElementById('dot'), txt = mSR.getElementById('srv-txt');
    try {
      const d = await serverFetch('/ping');
      dot.className = 'dot on'; txt.textContent = `Online · ${d.output_dir}`;
    } catch {
      dot.className = 'dot off'; txt.textContent = 'Server offline — run: python install.py';
    }
  }

  // ─── Injection ─────────────────────────────────────────────────────────────

  function injectAll() {
    if (!location.pathname.startsWith('/watch')) return;
    const player = document.getElementById('movie_player');
    if (!player) { setTimeout(injectAll, 400); return; }

    // Each builder retries internally if YouTube's elements aren't ready yet
    buildProgressMarkers(player);
    buildOptionsPanel(player);
    buildClippyButton(player);
    watchYouTubeContextMenu(player);

    // Manual panel below video
    (function tryManual() {
      if (document.getElementById('clippy-mn')) return;
      const anchors = ['#above-the-fold', 'ytd-video-primary-info-renderer',
                        'ytd-watch-metadata', '#primary-inner', '#primary'];
      for (const sel of anchors) {
        const el = document.querySelector(sel);
        if (el) { buildManual(el); return; }
      }
      setTimeout(tryManual, 400);
    })();
  }

  function removeAll() {
    ['clippy-markers', 'clippy-opts', 'clippy-btn', 'clippy-mn'].forEach(id => {
      document.getElementById(id)?.remove();
    });
    syncFns.length = 0;
    mSR = optsSR = null;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    previewActive = false; dragging = null;
  }

  // ─── Navigation ────────────────────────────────────────────────────────────

  document.addEventListener('yt-navigate-finish', () => {
    removeAll();
    if (location.pathname.startsWith('/watch')) setTimeout(injectAll, 350);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectAll);
  else injectAll();

  new MutationObserver(() => {
    if (!document.getElementById('clippy-markers') && location.pathname.startsWith('/watch')) injectAll();
  }).observe(document.documentElement, { childList: true, subtree: false });
})();
