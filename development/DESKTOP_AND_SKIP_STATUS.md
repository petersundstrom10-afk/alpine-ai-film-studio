# Alpine AI Film Studio 0.5.24 — desktop entry point and unreadable clips

## Behavior

- Settings → Skapa skrivbordsikon creates a macOS application bundle with a custom alpine/play icon. Nothing is installed on Desktop merely by downloading/installing OTA.
- The bundle stores the current installation directory locally, not a version number, application copy or server port. Launch reuses a responding local Film Studio instance, otherwise opens that installation's Starta.command in Terminal. Thus subsequent installed OTA versions use the same icon.
- Missing disk/start file produces a dialog. Recreating our own icon can rebind a moved installation. Unrelated apps and symlinks are preserved; an alternative name is used if necessary. No films, projects or profiles are copied into the launcher.
- AI analysis skips missing/unreadable source clips or failed image extraction. Source/image reads have a 45-second bound; a timed-out decoder is killed with SIGKILL and the promise rejects independently of its close event. Cancellation interrupts in-flight extraction/read waiting.
- Skipped clips are recorded individually with clip/file/sample/error and excluded from a successful draft. They are NOT described as visually analyzed. The final message reports exclusions and the run log retains details. An all-unreadable run leaves the timeline unchanged.
- A successful draft still uses one atomic revision with undo/redo. Disk-full/resource errors, changed source/project/directives, invalid model responses, and model service errors still stop the run; these are not silently treated as bad films.
- Existing profile loading fix remains. GPS draft is not part of this release.

## Validation

- verify-desktop: app/plist/executable/icon, repeated creation, install path unchanged across runtime version change, hostile path characters, current-instance reuse, stale/foreign address rejection, missing disk, moved installation and existing-app preservation. UI/HTTP executables substituted; no real Desktop changed.
- Native plutil validates Info.plist; native sips reads the generated 512px ICNS (128/256/512 representations).
- verify-desktop-ui: Settings button, duplicate click suppression, success/error/retry (DOM/HTTP mocked).
- verify-gopro-server: actual HTTP server with embedded launcher; same-origin and method guards; temporary Desktop creation, same launcher from project routes; existing camera import/project/undo/direct source tests unchanged (camera/ffprobe simulated).
- verify-skip-analysis: real synthetic decoder process ignoring SIGTERM is killed on deadline; corrupt and missing source clips skipped; later clips analyzed; no evidence invented for skips; original bytes unchanged; one-step undo/redo; all-bad and disk-full protections; cancellation.
- verify-run-log, verify-auto-editor, verify-ai-ui, verify-register-loading, verify-integration, verify-global-selection, verify-long-film (601 clips), verify-batch, verify-unified-timeline passed. AI models/media are synthetic; no paid AI calls or user films used.
- Signed OTA installation and rollback tested with the original 0.5.0 updater and local transport, preserving synthetic private register, original camera file, edits and permanent launcher.

## Limits

Not tested by double-clicking in the user's Finder or against the user's external drive. The desktop bundle is a launcher for the existing interface, not a newly native video editor. It follows the latest INSTALLED version; it does not install updates automatically. Disk access permissions and a renamed/missing drive can still require action in macOS.

The submitted running report ended during image sampling, without a recorded error; it does not prove a corrupt file caused the freeze. This change bounds decoder/image-read stalls. It cannot recover an OS-wide freeze or a completely unavailable project disk, nor resume an interrupted process automatically. Normal model/network errors continue to be reported as failures.
