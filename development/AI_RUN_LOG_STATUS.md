# Persistent AI run reports — development candidate 2026-12-07

Based on published main 0fa7b569533e9ef5f7da52e26615fab05554562b (OTA 0.5.21, release 22). Prepared for signed OTA 0.5.22, release 23. Does not include the separate prior-dialog-evidence candidate.

## Behavior

Each started AI run gets a unique run ID and a private run-log.json in its existing project tmp/ai-analysis-* directory. The report is atomically updated at source checks, image extraction, model attempts, result validation, selection and commit. Previous runs' reports remain in their directories. The project auto-edit.json continues to hold the latest status.

The report includes timestamps, source basename, clip ID and ordinal, image number, attempt, completed count, phase, global-planning progress, target duration, errors and a bounded tail of 160 events. It excludes directives, prompts, model replies and image contents. Error messages may contain source paths from filesystem/ffmpeg failures. No log is uploaded automatically. It is not a full transcript of every event in a large run.

Codex failures distinguish startup, 180-second timeout, output-size limit, process exit (code and signal), and invalid JSON. Raw Codex stdout/stderr are not logged. An exit code alone may still require further troubleshooting; the report must not infer the underlying provider/account error.

An interrupted running status is converted to a persistent failed report when the server instance next reads it. It reports process interruption without guessing whether sleep, shutdown or a crash caused it. Interruption during commit is explicitly marked uncertain; a successful apply is recorded as committed even if later status persistence fails. Disk-write failures can still prevent durable logging; in-memory status reports that problem. No automatic retry/resume of a full run is added.

UI: Visa AI-körningslogg on the main AI area opens the report under Settings. Kopiera rapport copies the latest report; manual selection is available if clipboard permission fails. Older per-run reports are retained on disk, not yet browsable through this UI. Old versions' failures cannot gain missing detail retroactively.

## Validation

Node 24.22.3/Linux, no paid AI calls or user footage:
- verify-run-log.cjs: persisted extraction failure, correct clip/file/image/step, restart, retained previous run, successful commit, uncertain interrupted commit, timeout, invalid timing after three attempts, cancellation, unchanged original.
- verify-auto-editor.cjs: existing selection, retry, transaction, undo and conflict regressions.
- verify-global-selection.cjs: whole-film planning, budgets, chronology, large batches, cancellation/conflict guards.
- verify-analysis-level.cjs: 3/10-image analysis, ETA, saved configuration.
- verify-ai-ui.cjs and verify-integration.cjs: existing UI behavior, inline syntax and unique IDs, project/timeline integration.
- build-ai-engine.cjs embeds logging into existing dialog.cjs; make-view.cjs generates timeline.html. Runtime file allowlist unchanged.

Model responses and frame extraction are mocked. Actual macOS execution, clipboard interaction and a real long-film overnight failure were not reproduced. The same automated suites were subsequently run successfully on macOS using the bundled Node runtime. The existing private key is available there for signing. The production 0.5.0 updater is used to test signed 0.5.22 staging, installation and rollback in an isolated fixture before atomic publication. No automatic installation into the user's app or access to private footage occurs. Actual overnight failure diagnosis and interactive clipboard validation remain pending.
