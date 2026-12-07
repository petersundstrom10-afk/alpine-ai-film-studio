# 0.5.25 – whole excerpts and playback control

AI sample and whole-film selection now preserve the exact proposed excerpt boundaries. A remaining time budget cannot create a truncated final excerpt. Shorter fitting candidates are considered instead. Whole-film theme budgets are soft shares; unused time may be redistributed, while zero-weight themes remain excluded and the total duration cap remains strict. Films can finish shorter than requested. Chronological order, atomic revisions, color provenance and undo remain unchanged.

The timeline playback button uses larger 34 px SVG play/pause symbols in a 60 px high control with Swedish text, action labels and keyboard focus indication. It follows the existing direct player's playback callback; rendered preview retains native video controls.

Tests: whole-excerpt edge cases and 200 deterministic randomized budget sets; embedded sample integration; global selection and conflicts; 601-clip synthetic long-film run with 1,803 synthetic frames; direct playback; AI UI; color provenance; integration; run log; playback button states and generated JavaScript syntax. Synthetic images/models and DOM stubs are used, not real visual-analysis or listening tests.

This does not add motion/audio analysis, fades, new natural-boundary detection, GPS overlays or export acceleration. Original camera/export settings remain unchanged. Actual macOS visual appearance still needs Peter's review after installation.
