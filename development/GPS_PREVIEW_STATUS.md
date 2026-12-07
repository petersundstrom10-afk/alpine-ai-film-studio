# GPS/direct-preview continuation — development only, no OTA

Base main: b0ef0b7855972713ea48900ed8d3dd10e3a14cdd (0.5.24, release 25). Main checked before changes. Rebased the previous GPS draft onto this runtime, preserving desktop launcher, unreadable AI clip handling, and profile loading fixes.

User clarified slow rendering means Renderad förhandsfilm, not final export. Immediate existing workflow: Direktvisning → Spela tidslinjen bypasses full preview rendering. The preview code currently reads original media for schema-1 projects and encodes all selected segments at 480x270/25 fps, with two jobs, then mixes audio/assembles. It becomes playable only when the full preview finishes. No timing measurements from the user's Mac, no claimed speedup, no encoder changes.

Changes in this continuation:
- Integrated the GPS timeline/direct-view draft with 0.5.24 without replacing newer UI behavior.
- A missing or malformed placename list no longer prevents camera GPS speed/height extraction. Its error is reported separately.
- GPS reader/child process waits now have a 45-second bound; stalled process receives SIGKILL and the next source can be checked. Tests verify timeout continuation with a kill stub; the old legacy reader remains the runtime dependency.
- Clear copy: clips without GPS remain in the film. Direct viewing avoids waiting for full-film rendering; GPS labels require a successful scan.

Passed: verify-gps (including missing places and decoder timeout), verify-gps-ui, verify-integration, verify-register-loading, verify-split-preview, verify-direct-player, verify-ai-ui. Synthetic GPS, media/DOM/model stubs; no real user film involved.

Still blocked before OTA:
- No accessible mounted film/program disk from this executor. /Volumes/Namnlös resolves to a root-owned execute-only directory; actual source metadata and installed tools cannot be inspected.
- The Python render adapter remains untested. xcode-select -p still fails with no active developer directory, and the previous /usr/bin/python3 invocation could not run. No Python/FFmpeg runtime available in workspace. No developer tools installed by us.
- Need run verify-gps-render.py, check actual camera timed GPS and local placename database, verify overlay positions and real export/rendered preview. No claim GPS is absent in user's footage.
- Previous GPS caveats remain: no new GoPro/DJI companion-file format support, no automated GPS scan, no GPS classification of sporty riding. No OS/disk-freeze recovery claim.

Public branch contains only program code and synthetic tests. updates/manifest.json and versions are unchanged; published OTA remains 0.5.24.
