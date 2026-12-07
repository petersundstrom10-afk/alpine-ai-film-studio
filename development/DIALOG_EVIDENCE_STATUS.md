# Dialog evidence integration — development candidate, 2026-12-07

Not an OTA release. Based on main 0fa7b569533e9ef5f7da52e26615fab05554562b (published OTA 0.5.21, release 22).

The editing dialog now receives prior sampled-image observations through the same project's timeline color-review endpoint. Evidence is associated with matching clip/source identities, limited to the selected clip when present, and explicitly labelled as previous text observations. Current editing instructions take priority over old selection reasons. Associated intervals are NOT exact sample timestamps or evidence for every frame. This does not inspect new images, audio, continuous motion, GPS or current source-file contents.

The prompt requires separation of prior observations and assumptions and forbids invented event boundaries. Missing evidence is reported as missing. At most 24 evidence segments (1200 observation / 800 reason characters each) are sent, with an omitted count. Unanalyzed clips receive no invented observations. Timeline revision changes between metadata and evidence reads stop the request before model invocation. A selected clip beyond the first 400 clips is now included in the metadata context.

Proposal validation, explicit apply, one-transaction undo and registry/revision guards remain unchanged. No originals, private directives or real project data were used in development. No paid model calls were made.

## Validation performed

Node 24.22.3 on Linux:
- verify-dialog-evidence.cjs: source matching, missing/duplicate evidence, context bounds, real timeline + dialog integration, selected clip isolation, current directives, read-only advice, proposal/apply/undo, AI undo removing evidence, selected clip 450 in a 451-clip project, and revision race before model invocation.
- verify-batch.cjs: transaction atomicity, undo/redo, invalid and stale proposals, selected-clip protection.
- verify-integration.cjs: timeline bridge, rules, selection, editing, export snapshot, inline syntax and unique DOM IDs.
- verify-ai-ui.cjs: AI controls and project/revision handling.
- verify-auto-editor.cjs: analysis orchestration and failures with simulated image extraction/model output.
- verify-color.cjs: evidence intervals, manual corrections, revision protection and undo.
- verify-direct-player.cjs: direct playback behavior with mocked media.
- build-ai-engine.cjs followed by verify-dialog-evidence.cjs: embedded engine rebuild retains dialog integration.
- git diff --check.

Model replies and media behavior are mocked. No real GPT response quality, actual footage playback or macOS app behavior was tested here.

## Release blocker

The Mac working directory and its private OTA signing key are unavailable in this environment. No key was copied, replaced or generated. No manifest/version number or published runtime was changed. Only development files are committed on a separate branch. Before release, review the candidate on the Mac, test the dialog with actual previously analyzed footage, run the signed-package installation/rollback checks, and publish the next available version atomically against the current main SHA. Existing nine-file packaging is preserved: runtime changes are limited to dialog.cjs and generated timeline.html.
