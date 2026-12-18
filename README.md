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

## Personal styles and artwork

- **Saved presets & settings files:** Save as preset stores a named style in `data/presets.json` (or the configured `LIQUID_GLASS_DATA` folder), not browser cache. Export JSON creates a portable version-1 style file. Import via the button or drag a JSON onto the studio. Settings preserve layout, typography, effects and individual strengths, background, glass, bar, aspect ratio, frame rate, quality and resolution, without replacing the new song/cover or its clip range. Custom background PNGs are embedded. Track text is optional for JSON export/import; presets are style-only. Copy the JSON to another machine; missing installed font families fall back to Arial with a warning.
- **Cover:** Cover fills the square by cropping (center by default); Fit preserves the entire image, Stretch fills without maintaining proportions, Original uses source pixels at export scale. Choose vertical and horizontal anchors, zoom and offsets. Controls intentionally allow large offsets and oversizing.
- **Typography:** Choose installed system font families independently for title, artist and timestamps, plus size, weight, color, opacity and spacing. Browser and renderer use local machine fonts; import never installs fonts.
- **Liquid Glass:** Adjust card scale and position, artwork scale, padding, corner radii, opacity, blur and border, or turn the card off. Classic is the original-style translucent material. Optical refraction samples the actual background behind a rounded glass bevel using an approximate signed-distance/normal/Snell-law displacement and magnification; this is a screen-space optical simulation, not full 3D ray tracing.
- **Background:** Blurred cover, black, solid color, gradient or uploaded image. Adjust fit, zoom, blur, brightness, saturation and opacity. Separate Pulse, Light, Ripple, Motion, Shimmer, Bokeh and Light Rays effects are individually adjustable through the existing intensity controls.
- **Progress bar:** Independent filled/unfilled color and opacity, width, thickness, roundness and visibility.
- **Video:** Full HD or 4K (twice each Full HD dimension), three quality levels, CPU or optional NVIDIA NVENC. The app probes actual encoding support and retries with CPU if NVENC fails. CPU is default; GPU and driver support depend on the machine. Test export renders up to eight seconds around the playhead; Save PNG frame renders the current frame at output size. Safe-zone guides are approximate social-app overlays for preview only and never burned into exported media.

## Audio-reactive visual design

The offline NumPy FFT analysis samples the decoded audio at 60 feature frames per second. It derives bass/mid/treble energy, low-frequency attack envelopes, 24 spectrum bands, and 32 signed waveform peaks. Beat-like accents follow the audio instead of a fixed BPM animation; they are not guaranteed to identify musical downbeats or separate instruments in every mix.

The preview and export use the same timestamp-indexed data and Canvas scene. Pulse, palette-derived ambient glow, glass refraction-like ripple, waveform, and spectrum aura remain independent toggles. Additional cover effects are palette-derived Cover Light Pulse, Glass Shimmer, edge-biased Cover Ripple (optional image displacement), and Cover Motion (inner zoom/drift without resizing the outer artwork frame). The original image file is never modified. The source aspect ratio is retained; enabling motion or optical ripple can crop or displace its rendered pixels slightly. Luxury House combines subtle cover lighting, shimmer, inner motion, and the original liquid effects. The unused legacy audioMotion-analyzer npm and Flask-SocketIO dependencies were replaced/removed: the deterministic offline analysis does not need them, and no Socket.IO events were used.

## Data and limits

Local-only by default: the Flask server binds to 127.0.0.1. Do not expose this personal tool directly to the internet; it is not an authenticated multi-tenant production service.

Projects have random identifiers and separate directories under data/ (override with LIQUID_GLASS_DATA). Uploads are limited to 300 MB and tracks to 20 minutes; covers and background uploads to 25 MB. Only one video export runs at a time to limit CPU/RAM load. Old projects (24 hours since last use) are cleaned on new uploads; active exports are not removed. Saved presets persist across server restarts and project cleanup. After a server restart, open studio links can be re-exported, but in-memory export status is lost. Files can be manually removed while the server is stopped. Set PORT to choose another local port.

## Tests

    python -m unittest discover -s tests -v

CI runs on a GitHub-hosted Windows runner and tests the restored black home page, browser drag-and-drop path, player, Studio layout controls and waveform anchors, timestamp visibility and size settings, independent effect intensities, synthetic audio analysis, cover replacement, selected-segment rendering with cover overlays/effects to H.264/AAC MP4, output probing, and project isolation. The synthetic test uses no external media.

The upstream contributor branch patch-1 is intentionally isolated; fork-specific development belongs in main.


## Studio upgrade (Issue #4)

New optical background effects: Light Ribbons, Liquid Caustics, Pulse Rings, Velvet Flow,
Particle Trails and Light Sweep. Enable them under Background; their individual expandable
panels select color, blend, opacity, speed, scale, audio source, sensitivity, attack/release
and response bounds. Their strengths are independently adjustable in Individual effect intensity.
Velvet Soul, Intimate Groove, Deep Glass and Midnight Luxury are built-in starting points.
All new effects, fades, marks and Auto Dynamics are opt-in. The original styles and defaults
remain available. Normal, Screen, Add, Soft Light, Overlay and Lighten use Canvas composite
operations, isolated from typography/artwork.

Typography supports independently selected title/artist/timestamp families, weights, italic,
underline and strikethrough, including combinations. Fonts missing from the system inventory
fall back to Arial on portable import; the browser selects the nearest available face/weight.

Content alignment in Liquid Glass can be Original, or independent horizontal/vertical
canvas anchors. Centering uses the card bounds when visible and content bounds when hidden;
manual offsets are relative to the selected anchor. Safe zones are guides only. The progress
visibility controls remain unchanged. The Presentation panel adds original or segment-relative
progress, black visual fades and independent export audio fades (durations clamped to clip
length; overlapping fades multiply), plus optional image or text signatures.

Audio Response uses the existing 60 Hz whole-track FFT and kick feature series. Automatic
tempo is a conservative periodic-onset estimate with confidence, or unknown. Manual BPM
and phase are relative to the original audio, not the clip. Beat division counts from the
first measured onset (automatic) or manual phase. Configurable attack/release is evaluated
from the complete feature series and cached, not applied as live-only frame smoothing.
Auto Dynamics uses a smooth whole-track energy envelope; no fixed verse/drop classification
is asserted for tracks with ambiguous structure. The base settings and toggles are unchanged.

Video backgrounds accept MP4/WebM up to 250 MB and 20 minutes, with at most 8,847,360 input
pixels. FFprobe verifies the container/video stream and FFmpeg normalizes to a silent,
browser-decodable VP8 WebM with a maximum side of 1920 pixels. This is a deliberate
compatibility/storage trade-off, not original-resolution video passthrough. Conversion is
local and may take time. Video is anchored/cropped and filtered by the existing background
controls; source time = absolute music time × speed + offset, wrapped or held at the end.
The preview, PNG and offline MP4 renderer seek the same silent asset before drawing. The
export maps only the original music stream into AAC. Optical mode samples the composited
background (including moving video and optical effects) with a cached bounded displacement
map. Thickness, magnification, chromatic fringe, edge highlight and reflectance are independent.
Optics are a screen-space approximation, not physical ray tracing.

Named presets and version-1 JSON retain all new style settings. A custom background PNG
continues to embed in JSON. Video and logo use durable content-addressed asset references
rather than large JSON blobs. They remain valid on the same installation after temporary
project expiration; on another installation choose/relink the original media. Missing
video falls back to cover and a missing image mark is disabled, with warnings. Import never
replaces music or cover. Newly selected images/video are deduplicated in `data/assets`,
with a 2 GiB local asset budget. Keep this folder together with presets when backing up.
Saved drafts pin projects beyond the 24-hour temporary-project TTL and can be reopened
from the originating browser's home page. Up to ten drafts are supported; discard releases
a project's pin (normal TTL cleanup applies). The local-first server is not a multi-user
authenticated service: restrict access to trusted clients and retain/delete the data
directory according to your privacy needs. To clear old media, stop the server, back up
the data directory, and remove only files no longer referenced by any draft or preset.
Assets are not silently deleted while undo history might still reference them.

Undo/redo stores bounded configuration snapshots and immutable media references, coalesces
slider drags, and supports Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z outside native text editing.
Each generated settings group has a reset; separately save a new preset or confirm an update.
Clean preview uses browser fullscreen (Escape to exit, Space for play/pause); A/B disables
effects only in preview without mutating the style. Main player controls use invisible
pointer hit areas, keyboard focus and low-opacity touch affordances.

Custom export dimensions must be even, 128–4096 per side, and at most 8,847,360 pixels
(about 34 MiB for one RGBA canvas, plus browser/optical/encoding buffers). Full HD/4K
and 30/60 FPS remain available. **Lossless PNG transport** avoids intermediate JPEG
compression but final H.264 remains lossy. Use Fast JPEG for throughput. Each export writes
`render-profile.json` in its project with audio analysis, frame drawing, video decode,
background, optical sampling, transport and encoder finalization timings (drawing includes
background/optics; transport includes pipe backpressure). Frame transport is bounded to one
frame; the optical scratch canvas is capped at 1000 pixels on its longest side and reuses
its image buffer. Video is streamed in 64 KiB chunks over an ephemeral loopback endpoint,
not embedded as a giant data URL or a frame archive.

CI includes synthetic media, browser scene determinism, schema/style round trips, draft
recovery, undo/redo, MP4 music-only audio and cancellation. The short Full HD/4K 30/60 FPS
heavy-video frame benchmark logs actual timings and canvas byte budgets, plus WebGL2
availability, and compares JPEG/PNG transport size and time. The stable Canvas/CPU path is
the default: a shader rewrite is not justified by a capability probe alone. NVENC is
probed for real encoding, with CPU fallback; it does not accelerate Canvas scene drawing.
Hardware-specific RTX 3060 performance, long 4K renders and subjective review of real
Soul/House tracks remain manual acceptance, not claimed by synthetic CI.
