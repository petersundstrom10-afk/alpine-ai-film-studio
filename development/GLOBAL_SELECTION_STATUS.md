# Whole-film comparison — 0.5.20, release 21

## Behavior

Selecting **Hela tidslinjen** now performs an editorial comparison after the existing image-sampling pass. Trials of three or ten clips retain their previous behavior. The first pass still uses three or ten actual JPEG samples per active clip through the existing authenticated Codex invocation; no separate paid API is introduced.

Eligible candidates (first-pass `keep:true`) are compared in batches of at most 60 descriptions. The model assigns content themes, priority and a reason, reusing a shared theme vocabulary. A second text-only planning call compares aggregate theme capacities, chronology sections and representative observations from across the candidate set, and assigns relative time weights according to the same saved register. This is hierarchical text comparison, not a second visual analysis of the complete footage. At most 48 themes are accepted; invalid responses are retried once and then fail without editing.

The engine turns the validated weights into capped budgets in integer video frames. Zero-weight themes and zero-priority candidates are excluded. Strong candidates are selected within each theme with diminishing returns for the same portion of the timeline, reducing concentration on similar early footage. This is semantic balancing, not pixel-level duplicate detection or optical-flow analysis. Selection cannot exceed the desired duration or extend any candidate outside its existing, validated image-based interval. Existing timeline order, including manually split IDs, stays unchanged. It can produce a shorter film when eligible material is insufficient.

Project-private `grouping.json` and `global-plan.json` record the decisions, input revision, rules hash and evidence hash under the existing analysis directory. Saved timeline color evidence combines the original image-based reason with the separate editorial reason; observations are never replaced with invented visual facts. The final state exposes a compact theme/time summary in **AI:s helhetsplan och motiveringar**. No private analysis artifacts are part of the OTA payload.

Both passes complete before the existing atomic timeline write. Revision, rules and source signatures are rechecked. A failure, cancellation or conflict leaves the AI edits unapplied; the completed result can be undone in one step. No resume support was added. The remaining-time estimate explicitly covers the image pass; the comparison/planning phases display separate status instead of a misleading zero-minute countdown.

## Verification

- `verify-global-selection.cjs`: multiple themes versus pure local-score selection, capped proportional frame allocation, excluded themes, existing order including negative split IDs, 125-clip batching, embedded runtime, ETA phase, color coverage, undo, planner failures, cancellation and rule/source/revision changes during planning.
- `verify-long-film.cjs`: 601 source segments, 1,803 sample attachments, 11 description batches and one global planning response, full evidence coverage, 60-second test budget and atomic undo.
- `verify-auto-editor.cjs`, `verify-analysis-level.cjs`: existing timing retries, 3/10 attachments, saved level, source protection and cancellation.
- `verify-ten-clips.cjs`, `verify-ai-imports.cjs`, `verify-integration.cjs`, `verify-project-server.cjs`: existing trial scope, media handling, real timeline/HTTP wiring, direct source routes and project isolation preserved.
- `verify-ai-ui.cjs`: new comparison/planning progress labels, truthful ETA phase, global summary display, request options and error handling.

All model responses and extracted images in these tests are synthetic fixtures. They test mechanics and safety, not aesthetic quality or live-account behavior. No real user media or live model requests were used. Peter's actual film remains the qualitative acceptance test.

## Build and compatibility

Run `node build-ai-engine.cjs` to embed `global-selection.cjs` and `auto-editor.cjs` inside the existing `dialog.cjs` runtime file, then `node make-view.cjs`. No new runtime module is required by the nine-file updater. The normal signed release builder produces the OTA. Existing versions and private project files are preserved. Installation is performed by the user after active work finishes.
