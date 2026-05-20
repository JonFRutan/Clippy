# Clippy

**Entirely made by Claude**  

A Chrome extension that overlays a clip selector directly on YouTube's video player.  
Drag the start/end handles, preview the exact segment, then download as MP4 or MP3 via a local `yt-dlp` server that starts automatically at login.

```
┌─────────────────────────────────────────────────────────────────┐
│  ←─────[■══════════════════════════■]───────────────────────→   │
│         start handle                end handle (draggable)      │
│  00:01:23                                            00:04:56   │
│  [▶ Preview]  [☐ Full video]  [MP4 ▾]  [1080p ▾]  [⬇ Clip]    │
└─────────────────────────────────────────────────────────────────┘
         (overlay appears at the top of the YouTube player on hover)
```

## Requirements

- **Python 3.9+** (only needed to run `install.py` directly — not needed if using `Clippy-Setup.exe`)
- yt-dlp, ffmpeg, flask — installed automatically by the installer with your permission

---

## Setup (one time)

### Option A — Windows executable (easiest, no Python required)

1. Download `Clippy-Setup.exe` from the [latest release](../../releases/latest)
2. Double-click it — it will ask permission before installing anything
3. Load the extension in Chrome when prompted

### Option B — run the installer script directly (Python required)

```bash
# Windows
python install.py

# Linux
python install.py
```

Then load the extension:
- Open `chrome://extensions/`
- Enable **Developer mode** (top-right toggle)
- Click **Load unpacked** → select the `extension/` folder

That's it. The server runs in the background and starts automatically at login.

---

## Usage

Navigate to any YouTube video. Hover over the player — the Clippy bar appears at the top.

| Element | What it does |
|---|---|
| **Drag handles** | Set start / end of the clip by dragging the white circles on the timeline |
| **Click track** | Click anywhere on the bar to snap the nearest handle to that position |
| **▶ Preview** | Plays exactly the selected segment in-place; click ⏹ Stop to cancel |
| **Full video** | Hides handles and downloads the entire video |
| **MP4 / MP3** | Output format; choosing MP3 hides the quality selector |
| **Quality** | Target resolution for MP4 (`Best` picks the highest available) |
| **⬇ Clip** | Sends the job to the local server; progress appears inline |

Files are saved to `~/Downloads/Clippy/` with the video title as the filename.

---

## Architecture

```
YouTube page
  └─ content_script.js    injects overlay inside #movie_player
       │  chrome.runtime.sendMessage
       ▼
  background.js (service worker)
       │  fetch() — bypasses PNA restriction
       ▼
  server/server.py  127.0.0.1:9420
       │  subprocess
       ▼
  yt-dlp  →  ~/Downloads/Clippy/
```

Content scripts can't `fetch()` to `localhost` directly — Chrome's Private Network Access (PNA) policy blocks it. The service worker proxies all requests because `host_permissions` grants it full access to `http://localhost:9420/*` without CORS constraints.

---

## Server management

**Linux (systemd)**
```bash
systemctl --user status  clippy     # health check / last logs
systemctl --user restart clippy     # pick up server code changes
journalctl --user -u clippy -f      # live log stream
python install.py --stop            # stop and disable auto-start
```

**Windows (Task Scheduler)**
```cmd
schtasks /query /tn Clippy          :: check status
schtasks /end   /tn Clippy          :: stop
schtasks /run   /tn Clippy          :: start
python install.py --stop            :: remove auto-start
```

Override port: set `CLIPPY_PORT=9421` in the environment where the server runs, then update the port in the extension popup too.

---

## Building the Windows executable

Push a tag (`git tag v1.0 && git push --tags`) and GitHub Actions builds `Clippy-Setup.exe` automatically via `.github/workflows/build.yml`. You can also build locally on a Windows machine:

```cmd
build_installer.bat
```

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Server offline` in overlay | Start the server (see management commands above) |
| Handles don't appear | Wait a second or two for video metadata to load |
| Overlay not showing | Hover over the video player |
