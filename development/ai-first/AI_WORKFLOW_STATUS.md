# AI-first editing candidate — not released

Latest public OTA remains 0.5.6. This candidate implements a first real automation engine rather than only metadata chat.

- Reads the existing register as primary instructions. Resolves target duration and supported effects with quoted registry evidence; unsupported requests stop without silently ignoring them.
- Extracts three actual JPEG samples per active clip through the installed ffmpeg. Supplies explicit --image attachments to the existing authenticated Codex CLI, with no shell/web tools or separate paid API.
- Requires structured observations and sample references; stores private image hashes, timestamps and model analysis. The model sees sampled stills, not continuous video or audio. These distinctions are explicit in prompts/status.
- Scores and chooses coarse excerpts within the requested duration, preserving timeline order. One revision-controlled transaction stores all edits and optional fades; undo/redo includes effects. Missing frames, invalid answers, changed sources/registry/project or cancellation prevent partial timeline application.
- Async status/cancellation endpoint and automatic-first-cut button. Active analysis blocks OTA and project save/archive actions. New/open/delete controls are prominent, with in-app deletion confirmation.
- Existing renderer gains optional short fades to/from black only when requested. Existing overlays remain; new music/GPS/titles and crossfades are not implemented. Direct source playback does not show rendered effects; rendered preview is still separate.

Validated local syntax, mocked visual-extraction/model workflow through real project/timeline APIs, registry and source preservation, atomic whole-cut undo/redo including effects, stale revision, failure and cancellation. Regression suites listed alongside the code. No user media was analyzed, no real GPT vision request was made and no movie encoded in this environment. Actual ffmpeg/Python and external-volume access are missing here. A real sample-media integration/encoding check and full browser workflow check are required before OTA publication. Do not call this version ready for installation.

The auto-editor development source is embedded as createAutoEditor on dialog.cjs to stay within the updater's existing runtime file allowlist. It must be re-embedded whenever the source changes.
