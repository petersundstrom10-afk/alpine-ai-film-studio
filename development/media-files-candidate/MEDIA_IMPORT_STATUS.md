# File-selection candidate — 2026-12-06

Not published as OTA. Production remains 0.5.7 / release 8.

Adds explicit single/multiple MP4/MOV/M4V selection to new projects and append-media dialogs. Explicit lists do not scan siblings; canonical paths are deduplicated and validated before writing. Appending remains revision-checked and undoable, preserving existing edits and original media.

Validation: verify-project-server passes explicit single/multiple selection in both workflows, cross-folder selection, Unicode/spaces, deduplication, rejection of empty/missing/directory/invalid selections without changes, and undo. Ten other regression suites pass: projects, project-management, project-render, integration, batch, direct-player, direct-source, view, preview-reset, split-preview. Probing/streaming/rendering/model dependencies are mocked. No real video encoding or paid AI calls performed.

Native UI check: the browser displays the new file button and calls the native picker. The execution environment fails with com.apple.hiservices-xpcservice Connection Invalid and NSXPCSharedListener ClientCallsAuxiliary/HostCallsAuxiliary Connection invalid. Thus native selection is NOT verified, and this candidate must not be called a completed OTA. Verify the picker in a normal macOS app launch before signing/publishing. User installation untouched.
