# 0.5.12 — selectable ten-clip AI trial

Adds sample10 alongside the existing three-active-clip trial. Backend caps this scope at ten active timeline segments, reports actual count, and leaves later segments unchanged. Each analyzed segment still receives three image samples. Target minutes apply to the selected trial; untouched remainder adds to the complete film duration. Uses existing authenticated Codex workflow, no new API service.

Tests: ten-clip integration on 13 synthetic segments confirms exactly 10 model calls and 30 extracted frames, 60s selected output plus 150s untouched remainder, correct color coverage (500s assessed / 150s unassessed), atomic undo, invalid scope and original preservation. Existing AI safety/import/UI/server/color/unified timeline/integration suites pass. Model and image extraction are mocked; no real user footage or paid API calls used. Original updater signature/install/rollback verified locally before publication.
