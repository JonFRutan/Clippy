#!/usr/bin/env python3
"""Clippy local server — receives clip requests from the browser extension and
runs yt-dlp in background threads."""

import os
import platform
import shutil
import sys
import uuid
import subprocess
import threading
from flask import Flask, request, jsonify
from flask_cors import CORS

app = Flask(__name__)
CORS(app)  # open CORS for local use; fine since server only binds to 127.0.0.1

OUTPUT_DIR = os.path.expanduser("~/Downloads/Clippy")
PORT       = int(os.environ.get("CLIPPY_PORT", 9420))
WINDOWS    = platform.system() == 'Windows'

jobs: dict[str, dict] = {}


def _venv_scripts_dir() -> str:
    """Return the Scripts/bin directory of the venv running this server."""
    return os.path.dirname(sys.executable)


def find_tool(name: str) -> str:
    """Return the path to a CLI tool, preferring the active venv over PATH."""
    exe = name + '.exe' if WINDOWS else name
    venv_path = os.path.join(_venv_scripts_dir(), exe)
    if os.path.isfile(venv_path):
        return venv_path
    return shutil.which(name) or name


def find_ffmpeg() -> str | None:
    """Return path to ffmpeg: system install first, then imageio-ffmpeg bundle."""
    sys_ffmpeg = shutil.which('ffmpeg')
    if sys_ffmpeg:
        return sys_ffmpeg
    venv_ffmpeg = os.path.join(_venv_scripts_dir(), 'ffmpeg.exe' if WINDOWS else 'ffmpeg')
    if os.path.isfile(venv_ffmpeg):
        return venv_ffmpeg
    try:
        import imageio_ffmpeg  # bundled ffmpeg shipped inside the pip wheel
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return None


YTDLP  = find_tool('yt-dlp')
FFMPEG = find_ffmpeg()


def run_ytdlp(job_id: str, url: str, start_time, end_time, fmt: str, quality: str):
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    cmd = [YTDLP]

    if FFMPEG:
        cmd += ['--ffmpeg-location', FFMPEG]

    if fmt == "mp3":
        cmd += ["-x", "--audio-format", "mp3"]
    else:
        if quality != "best":
            cmd += [
                "-f",
                f"bestvideo[height<={quality}]+bestaudio/bestvideo[height<={quality}]+bestaudio/best",
                "--merge-output-format", "mp4",
            ]
        else:
            cmd += ["-f", "bestvideo+bestaudio/best", "--merge-output-format", "mp4"]

    if start_time or end_time:
        start = start_time or "0"
        end   = end_time   or "inf"
        cmd  += ["--download-sections", f"*{start}-{end}", "--force-keyframes-at-cuts"]

    cmd += [
        "--no-playlist",
        "--newline",          # one progress line per output, not overwriting
        "-o", os.path.join(OUTPUT_DIR, "%(title)s.%(ext)s"),
        url,
    ]

    jobs[job_id]["status"] = "running"
    jobs[job_id]["cmd"]    = " ".join(cmd)

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        jobs[job_id]["proc"] = proc   # stored for cross-platform termination
        log: list[str] = []

        for raw in proc.stdout:
            line = raw.rstrip()
            if not line:
                continue
            log.append(line)
            jobs[job_id]["log"] = log[-30:]

            # Parse "[download]  67.5% of ..." progress lines
            if "[download]" in line and "%" in line:
                try:
                    pct = float(line.split("%")[0].strip().rsplit(None, 1)[-1])
                    jobs[job_id]["progress"] = pct
                except (ValueError, IndexError):
                    pass

        proc.wait()
        if proc.returncode == 0:
            jobs[job_id].update({"status": "done", "progress": 100})
        else:
            tail = "\n".join(jobs[job_id].get("log", [])[-5:])
            jobs[job_id].update(
                {"status": "error", "error": f"yt-dlp exited with code {proc.returncode}\n{tail}"}
            )

    except FileNotFoundError:
        jobs[job_id].update(
            {"status": "error", "error": f"yt-dlp not found at {YTDLP!r}. Run install.py to set up dependencies."}
        )
    except Exception as exc:
        jobs[job_id].update({"status": "error", "error": str(exc)})


@app.route("/ping")
def ping():
    return jsonify({"ok": True, "output_dir": OUTPUT_DIR})


@app.route("/clip", methods=["POST"])
def clip():
    data = request.get_json(force=True, silent=True) or {}
    url  = (data.get("url") or "").strip()
    if not url:
        return jsonify({"error": "url is required"}), 400

    job_id = uuid.uuid4().hex[:8]
    jobs[job_id] = {"status": "queued", "progress": 0, "log": []}

    threading.Thread(
        target=run_ytdlp,
        args=(
            job_id,
            url,
            data.get("start_time"),
            data.get("end_time"),
            data.get("format", "mp4"),
            str(data.get("quality", "best")),
        ),
        daemon=True,
    ).start()

    return jsonify({"job_id": job_id})


@app.route("/status/<job_id>")
def status(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        return jsonify({"error": "unknown job"}), 404
    # Exclude the non-serialisable Popen object before returning JSON
    return jsonify({k: v for k, v in job.items() if k != "proc"})


@app.route("/cancel/<job_id>", methods=["POST"])
def cancel(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        return jsonify({"error": "unknown job"}), 404
    proc: subprocess.Popen | None = job.get("proc")
    if proc and proc.poll() is None:
        proc.terminate()   # works on Windows and Linux (unlike os.kill + SIGTERM)
        job["status"] = "cancelled"
        return jsonify({"ok": True})
    return jsonify({"error": "process not running"}), 404


if __name__ == "__main__":
    print(f"✂  Clippy server  →  http://localhost:{PORT}")
    print(f"   Output dir     →  {OUTPUT_DIR}")
    print(f"   yt-dlp         →  {YTDLP}")
    print(f"   ffmpeg         →  {FFMPEG or 'not found'}")
    app.run(host="127.0.0.1", port=PORT, debug=False, threaded=True)
