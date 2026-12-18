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
2. Change the cover if desired, edit title and artist, select Classic / Liquid Pulse / Deep House / Club / Spectrum / Luxury House, or combine individual effects as Custom. Global intensity is the default for every effect; expand Individual effect intensity to override any one effect with an independent 0–100% value, or Reset to follow the global value again.
3. In Layout, position title and artist independently (original, above cover, or inside cover top/center/bottom). Keep the progress bar in its original position, move it directly below the cover, or overlay it at the top/center/bottom of the cover. Show timestamps by default at the artist font size (100%); adjust 10–500% or hide them entirely to reclaim their layout space. Waveform settings include under track info, center of free space, above progress, and inside cover top/center/bottom, plus height (10–300%), thickness (10–400%), and opacity (0–100%). Very large settings may intentionally overlap or extend past the frame; no artificial constraint is imposed. Preview any point using the position slider or play/pause the preview. Exports use the same scene drawing code and timestamp-indexed audio features, not a screen recording.
4. Choose 9:16 (1080×1920), 16:9 (1920×1080), or 1:1 (1080×1080), and 30/60 FPS. Optionally select a segment using start/end seconds. By default the entire track is exported.
5. Export MP4, watch progress, then download. Cancel stops the current export. Video rendering can take longer than the track itself on slower machines, especially at 60 FPS.

The MP4 is H.264 (yuv420p) with stereo AAC audio from the original source, not from the preview Opus. A single Chromium renderer draws frames and streams them to FFmpeg without storing thousands of image files. The vertical layout leaves room for platform overlays; actual social-app UI and duration limits may differ.

## Audio-reactive visual design

The offline NumPy FFT analysis samples the decoded audio at 60 feature frames per second. It derives bass/mid/treble energy, low-frequency attack envelopes, 24 spectrum bands, and 32 signed waveform peaks. Beat-like accents follow the audio instead of a fixed BPM animation; they are not guaranteed to identify musical downbeats or separate instruments in every mix.

The preview and export use the same timestamp-indexed data and Canvas scene. Pulse, palette-derived ambient glow, glass refraction-like ripple, waveform, and spectrum aura remain independent toggles. Additional cover effects are palette-derived Cover Light Pulse, Glass Shimmer, edge-biased Cover Ripple (optional image displacement), and Cover Motion (inner zoom/drift without resizing the outer artwork frame). The original image file is never modified. The source aspect ratio is retained; enabling motion or optical ripple can crop or displace its rendered pixels slightly. Luxury House combines subtle cover lighting, shimmer, inner motion, and the original liquid effects. The unused legacy audioMotion-analyzer npm and Flask-SocketIO dependencies were replaced/removed: the deterministic offline analysis does not need them, and no Socket.IO events were used.

## Data and limits

Local-only by default: the Flask server binds to 127.0.0.1. Do not expose this personal tool directly to the internet; it is not an authenticated multi-tenant production service.

Projects have random identifiers and separate directories under data/ (override with LIQUID_GLASS_DATA). Uploads are limited to 300 MB and tracks to 20 minutes; covers to 25 MB. Only one video export runs at a time to limit CPU/RAM load. Old projects (24 hours since last use) are cleaned on new uploads; active exports are not removed. After a server restart, open studio links can be re-exported, but in-memory export status is lost. Files can be manually removed while the server is stopped. Set PORT to choose another local port.

## Tests

    python -m unittest discover -s tests -v

CI runs on a GitHub-hosted Windows runner and tests the restored black home page, browser drag-and-drop path, player, Studio layout controls and waveform anchors, timestamp visibility and size settings, independent effect intensities, synthetic audio analysis, cover replacement, selected-segment rendering with cover overlays/effects to H.264/AAC MP4, output probing, and project isolation. The synthetic test uses no external media.

The upstream contributor branch patch-1 is intentionally isolated; fork-specific development belongs in main.
