# Liquid Glass Music Player & Video Studio

A local-first music player and music-video maker. The original Liquid Glass player remains available without the new audio-reactive effects; Create video is a separate workflow.

## Run locally

Requirements: Python 3.12+, FFmpeg and FFprobe on PATH. The bundled Playwright dependency downloads its own Chromium for offline exports.

    python -m venv .venv

Activate the environment (.venv\Scripts\activate on Windows; source .venv/bin/activate on Linux/macOS), then:

    python -m pip install -r requirements.txt
    python -m playwright install chromium
    python app.py

On Linux, if browser system libraries are missing, use python -m playwright install --with-deps chromium.

Open http://127.0.0.1:5000. No npm installation, API keys, or third-party services are required.

## Player

Choose Player and drop a single audio/video file anywhere on the home page, or click the upload button. Track metadata and embedded cover are extracted automatically. The original glass layout and progress bar remain; controls are Space (play/pause), R (restart), F (fullscreen), V (minimal layout), H (hide navigation/control overlay). If browser autoplay is blocked, click Play.

## Create video

1. Choose Create video and drop a track. The original audio is retained locally; a lightweight stereo Opus copy is generated for preview and the audio is analyzed before editing.
2. Change the cover if desired, edit title and artist, select Classic / Liquid Pulse / Deep House / Club / Spectrum, or combine individual effects as Custom. Intensity controls the strength of the effects.
3. Preview any point using the position slider or play/pause the preview. Exports use the same scene drawing code and timestamp-indexed audio features, not a screen recording.
4. Choose 9:16 (1080×1920), 16:9 (1920×1080), or 1:1 (1080×1080), and 30/60 FPS. Optionally select a segment using start/end seconds. By default the entire track is exported.
5. Export MP4, watch progress, then download. Cancel stops the current export. Video rendering can take longer than the track itself on slower machines, especially at 60 FPS.

The MP4 is H.264 (yuv420p) with stereo AAC audio from the original source, not from the preview Opus. A single Chromium renderer draws frames and streams them to FFmpeg without storing thousands of image files. The vertical layout leaves room for platform overlays; actual social-app UI and duration limits may differ.

## Audio-reactive visual design

The offline NumPy FFT analysis samples the decoded audio at 60 feature frames per second. It derives bass/mid/treble energy, low-frequency attack envelopes, 24 spectrum bands, and 32 signed waveform peaks. Beat-like accents follow the audio instead of a fixed BPM animation; they are not guaranteed to identify musical downbeats or separate instruments in every mix.

The preview and export use the same timestamp-indexed data and Canvas scene. Pulse, palette-derived ambient glow, glass refraction-like ripple, waveform, and spectrum aura are independent toggles. The cover itself is never warped; its aspect ratio is preserved. The unused legacy audioMotion-analyzer npm and Flask-SocketIO dependencies were replaced/removed: the deterministic offline analysis does not need them, and no Socket.IO events were used.

## Data and limits

Local-only by default: the Flask server binds to 127.0.0.1. Do not expose this personal tool directly to the internet; it is not an authenticated multi-tenant production service.

Projects have random identifiers and separate directories under data/ (override with LIQUID_GLASS_DATA). Uploads are limited to 300 MB and tracks to 20 minutes; covers to 25 MB. Only one video export runs at a time to limit CPU/RAM load. Old projects (24 hours since last use) are cleaned on new uploads; active exports are not removed. After a server restart, open studio links can be re-exported, but in-memory export status is lost. Files can be manually removed while the server is stopped. Set PORT to choose another local port.

## Tests

    python -m unittest discover -s tests -v

CI runs on a GitHub-hosted Windows runner and tests the actual browser drag-and-drop path, player, Studio layout controls, synthetic audio analysis, cover replacement, selected-segment rendering to H.264/AAC MP4, output probing, and project isolation. The synthetic test uses no external media.

The upstream contributor branch patch-1 is intentionally isolated; fork-specific development belongs in main.
