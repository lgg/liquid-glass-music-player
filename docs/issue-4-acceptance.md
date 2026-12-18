# Issue #4 remediation audit

This follow-up addresses the gaps identified after PR #5. The original issue remains authoritative. Tests are synthetic and local; hardware-specific review must not be inferred from Windows hosted CI.

| Area | Remediation / evidence |
|---|---|
| Typography | Server face inventory, nearest embeddable face, common FontFace bytes in preview/frame/MP4; warning/fallback; schema and manifest tests. |
| Content alignment | Animated pulse/spectrum bounds and visible card/content union; original positioning retained; center and progress-mode browser tests. |
| Player | Hidden controls, pointer/focus, two-tap touch, reduced motion. |
| Effects | Separate six scene implementations, palette/speed/scale/opacity/response/blend; bass/onset-triggered rings with bounded active pulses; moving interference caustics; preset isolation; deterministic pixel change tests. |
| Glass | Rounded-bevel displacement of live composited backdrop; reflected actual backdrop and Schlick-style edge, independent controls; CPU path and equivalent optional WebGL2 shader. |
| Audio | Measured periodic onsets and ordinal gaps, conservative unknown, integer frame index beat events, silence and legacy sensitivity; direct synthetic tests. |
| Auto Dynamics | Sustained role estimation, energy + spectral novelty + onset density, uncertain energy fallback, smooth deterministic role/activity envelope; section status and tests. |
| Video | Silent lossless remux if compatible, VP9 fallback at original geometry, browser decode probe, bounded seek/loop, media leases, missing references fall back; integration ffprobe and FFT audio isolation. |
| Blend | Per-effect scoped compositing and bounded additive alpha, no overlay on typography. |
| Workflow | Staged media restoration, history commits after success, serialized draft saves/revisions, saved position/preset/guides, per-group reset and explicit full-screen overlay. |
| Presentation | Clip-relative progress clamped, independent signature sizing, original visual/audio fades and dimensions; schema and integration tests. |
| Quality and efficiency | CPU fast interpolation, reusable buffers, bounded optical map, real WebGL2 sampling + comparison/fallback, per-stage metrics, RSS sampling, PNG/JPEG decoded sample error, cancellation watcher. |
| Manual verification | Real Soul/House artistic review, RTX 3060 hardware GPU throughput and long 4K encode are explicitly not covered by synthetic tests. |

Automated acceptance is valid only for the exact green PR head and verified merged tree. The CI log is the source of measured benchmark results. Do not equate browser capability with accelerated performance.

The first hosted run exercised actual shader sampling and found a visual regression: bass rings started behind the artwork. Ring expansion now begins near the bevel and moves outward faster, without fabricating a beat. The next SHA also adds touch/fullscreen/preset isolation, media collection, stale draft protection and additional source timing/RSS coverage.

Final visual/workflow audit distinguishes velvet folds, curved particle trails and narrow moving sweep beams, releases detached scene resources, and stages fonts together with media. The combined-effect test checks all six compositing modes, zero opacity, additive brightness and opacity-state isolation; logo geometry is checked independently of card scale. The full-HD/4K benchmark uses strong synthetic audio features with both existing and new effects, and audio fade validation measures the 1500 Hz source component.

Post-audit regression fixes: draft/history snapshots retain the temporary built-in preset baseline (portable custom styles remain independent); switching from Midnight/Glass to legacy presets after Undo/Redo or reload restores the original material, response parameters and background source. Older drafts without a baseline fall back to defaults for unrecoverable overrides. The Original background cache is invalidated on output-width changes, even when the preview canvas is unchanged; browser tests compare Full HD, 4K, custom resolution and the actual downloaded 4K PNG. Existing analysis migration is deliberately out of scope by owner decision: new uploads into an empty data directory use the current analyzer.
