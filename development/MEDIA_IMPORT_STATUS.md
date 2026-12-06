# Media selection — release candidate 0.5.8 / 9

Explicit single/multiple MP4/MOV/M4V selection in new and existing projects, including movie files stored in the application folder. Selected paths are validated and deduplicated; siblings are not scanned. Existing edits and source files preserved. Appending is revision checked and undoable.

Validation: 12 automated suites: media-ui, project-server, projects, project-management, project-render, integration, batch, direct-player, direct-source, view, preview-reset, split-preview. UI handlers verified to send chosen paths; cancellation retains selection; failure remains visible and retryable. HTTP tests cover creation, append, invalid inputs, deduplication, Unicode/spaces, undo, isolation and direct-source inventory. DOM, media probing, streaming, rendering and model dependencies are mocked. No real video encoding or paid AI calls performed.

Native picker: Peter's screenshot shows the standalone JXA picker open in normal Terminal with a real MOV selectable. Successful return from that picker and full end-to-end import of real media in this candidate have not been independently observed. Peter reports media imports into his currently installed timeline; that does not establish candidate installation.

Signed OTA installation and rollback are tested separately against the original 0.5.0 updater with local package transport before publication. No auto-install on the user's Mac.

This release does not add automatic visual editing, effects or color-project functionality.

Publication verified: 0.5.8 / release 9 on main at a34cec457112247d3039129a1efafc185db223d1. Manifest and all nine runtime assets read back from GitHub main and compared byte-for-byte with the signed local package. Previous versions retained. User installation not modified.
