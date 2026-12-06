# Tolerant media import — 0.5.16

Explicit selections skip missing or inaccessible paths, unsupported file types, failed probes and streams without valid video duration/dimensions. Directory imports continue past unreadable subfolders and corrupt videos. Root directory errors and missing ffprobe executable remain errors. No valid media means no project/import write. New projects retain skipped-file diagnostics in metadata; appended import returns diagnostics shown in the UI for that session. Existing projects are not automatically repaired if previously imported source files later disappear.

Tests passed: verify-skip-import.cjs (mixed explicit and folder input, missing/corrupt/unsupported/no-video files, all-invalid no-op, valid originals retained; probe mocked); verify-projects.cjs; verify-integration.cjs; verify-project-server.cjs (real HTTP import, revision safety, undo/redo, project isolation). No private footage or paid AI used.
