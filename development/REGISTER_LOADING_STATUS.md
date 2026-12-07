# Register loading — 0.5.23 candidate

Base main: d8cae9682133fc9155ee881673c6999267ed0286 (0.5.22, release 23).

A shared profile list previously loaded only after both project instructions and the project profile had loaded successfully. A failure in either project request hid the shared profiles. The dialog also never refreshed the catalog after its first successful load. This defect is reproduced with synthetic failures; it is not confirmed as the exact live cause of the reported blank list. A different running program directory can still hold a different catalog.

The dialog now reads shared profiles independently, reports successful count, distinguishes unreadable/corrupt data from an empty catalog, refreshes on reopen, and has an explicit “Läs om profiler” button. Existing unsaved profile drafts are kept. Shared profiles can be edited even if project instructions fail; applying/saving project instructions stays disabled until those have loaded. A stale profile save preserves the user's draft as a new, explicit copy rather than overwriting another window's edit. Reopen/reload only reads; it never creates or replaces the register file.

Runtime change: timeline.html only. No server, schema, project, original media, private instructions or profile data changes. No GPS draft included. No requirement for Python/FFmpeg testing since they are unchanged.

Verification: verify-register-loading.cjs reproduces each independent project failure, catalog failure/corruption/empty status, retries, reopening, draft retention and stale writes. verify-register-ui.cjs covers creation, selection, editing and application to projects. All fixtures contain fictional instructions; no uploaded private register is included in source or tests. DOM/HTTP are simulated; actual native UI and user installation require verification after OTA installation.

Additional verification: integration, batch/dialog, AI UI, run-log tests passed. The existing media UI test failed on unchanged 0.5.22 as well: its mock omitted showImportWarnings. Adding that missing mock (no media runtime change) makes it pass. Signed package installation and rollback with the original 0.5.0 updater passed, preserving a synthetic private register, launcher, timeline edits and imported-media fixture. Only timeline.html differs among the nine runtime files.
