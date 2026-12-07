# GPS integration candidate — not an OTA release

Base: main d8cae9682133fc9155ee881673c6999267ed0286, published OTA 0.5.22 / release 23. Main checked before editing on 2026-12-07. No manifest, release number, original movie or installed application changed.

## Implemented

- Explicit GPS action in timeline, with controls/report under Settings. Uses the installed `telemetri.cjs` and existing local ExifTool/place list; no network or new AI calls.
- Serial source-file reading, progress, per-source errors, restart/interruption indication. Missing/unreadable/untimed data are skipped; existing overlays retained. No inferred locations.
- GPS position deltas produce speed only over a user-selected threshold (default 80 km/h). Rejects gaps, clock discontinuity and speeds over 180 km/h. This does not classify sporty driving. Height is labelled GPS height, not verified terrain elevation.
- Nearest local place within 2.5 km, with GeoNames attribution. Missing place database reported. Uses continuous observed coverage for captions.
- Derived overlays commit atomically through the existing timeline lock/revision and history. Undo/redo, save checkpoints, trimming/splitting, export snapshots share the same state. Conflicts preserve newer edits.
- Direct preview uses discreet text labels; it is not the legacy graphical gauge. Overlays are hidden during seeking, rendered playback and raw-material review to avoid incorrect time mapping. GPS state changes invalidate the rendered-preview signature; ordinary splits retain it.
- Export uses existing graphical gauge in installed `graphics.py`. Wrapper isolates generated ASS files by segment (the uploaded legacy function reuses its `n` argument inside its speed loop), and caps place captions at recorded coverage. Preview cache includes that limit.
- Build embeds new JS helpers in existing allowlisted `timeline.cjs`; UI embedded in `timeline.html`. Third changed runtime file is `alperna-engine/render-from-app.py`. No new runtime file required.

## Verification actually run

Mac bundled Node: `verify-gps.cjs`, `verify-gps-ui.cjs`, `verify-integration.cjs`, `verify-batch.cjs`, `verify-color.cjs`, `verify-direct-player.cjs`, `verify-split-preview.cjs`, `verify-ai-ui.cjs`, `verify-projects.cjs`, `verify-project-management.cjs` passed. GPS/camera data, media probes, DOM and model responses are simulated. No claim of real-camera/end-to-end export verification.

## Blocking before OTA

- `verify-gps-render.py` was written but could not run: `/usr/bin/python3` invokes xcode-select, which reports no developer tools. The dependency-runtime lookup also failed. Do not describe the Python adapter as tested.
- External volume is not readable from this execution environment (EACCES). Finder app control times out. User reports Finder reads the disk normally; do not ask for more disk-permission changes as a presumed fix.
- Attachment text was successfully read for both legacy modules, but the selected-attachment local-byte helper could not reserve its workspace directory; no replacement was attempted. Existing installed modules remain external dependencies.
- Need execute Python test, test with actual installed graphics/FFmpeg and at least one actual camera GPS fixture, visually check preview placement (including fullscreen), confirm place database, then build/sign a new allowlisted OTA and verify install/rollback/readback. No OTA package has been built or published for this candidate.
- Current extraction relies on the existing legacy reader's timed GPS format. GoPro-specific formats and DJI `.LRF` fallback are not newly implemented or validated. A source may correctly report no usable GPS even if a separate companion file contains it.
- No automatic GPS scan after media import/AI, no background wake lock/cancellation for this draft. Scan launch is explicit. Raw-material view hides overlays. AI still does not analyze GPS for story selection.

Build: run `node build-gps.cjs` and `node make-view.cjs`. The editable timeline source is `timeline-gps-source.cjs`; generated runtime is `timeline.cjs`.
