# Project creation, 0.5.5

Project -> New project accepts a name, folder, requested final duration and directives. The folder picker runs locally on the Mac; MP4/MOV/M4V are probed recursively in filename order. No automatic visual selection or GPT request runs during import. All content is represented in <=50.2-second segments on the existing timeline. Original files are referenced and never changed.

New data is under app/Projekt/<UUID>, completed via staging-directory rename. Legacy project files remain in place. Each project has its own inventory, plan, directives, conversation, proposals, undo/redo, view, preview cache and export record. URLs /session/p/<UUID> bind every request to its project, including concurrent browser windows. Context instances are cached as promises to avoid duplicate dialogue mutexes. Legacy tools are available from the legacy project only; updates remain global.

Export and preview freeze clips.json with the existing frozen plan. Python reads this inventory with legacy fallback, while tool/renderer code remains shared. New project exports use the first source's display dimensions at 25 fps; preview is 480x270 at 25 fps. Missing audio gets silence. Existing project export settings remain unchanged. New projects do not auto-import music or GPS overlays. Metadata states that images/GPS have not been analyzed.

Validation: project isolation, invalid paths/empty folders, original byte preservation, scoped HTTP routes/origin protection, batch revisions and undo, direct-player logic, source route, view persistence, preview reset, frozen project export/preview inventories. Browser-created synthetic project and switched between projects. Probing and encoder processes mocked in tests; no real media encoding or live GPT call was tested. The environment lacks a usable Python interpreter/ffmpeg and external-media access. Folder chooser is not exercised by automated tests.

No new runtime modules outside the updater's nine-file allowlist. No user project data or media belongs in this repository. Signed OTA install/rollback is tested separately before publication.

## 0.5.6 project management

Spara projekt writes an immutable checkpoint of project metadata, clip references, plan, timeline edits/history/view, dialogue/proposal/undo and directives. The button includes edited directives and rejects a stale timeline revision before changing them. Checkpoints exclude media, rendered caches and exports. Existing autosave continues.

Radera sets a persistent archive marker without moving or deleting any project files. Archived projects appear under Raderade projekt with Återställ. This preserves detached render paths, exports and media. Both legacy and new projects support archive/restore; the HTML shell and project manager stay reachable even when legacy is archived. Every data request revalidates archive state, including cached contexts. Save/archive/restore are exclusive with other API mutations in the running server.

Tests added: immutable save checkpoints, stale save rejection without directive overwrite, archive persistence across manager restart, restoration, original/export preservation, legacy archive/restore and HTTP rejection of stale-window writes. Browser verified save confirmation and project list; deletion confirmation was displayed, but browser automation could not complete its native dialog. Delete/restore completion tested through actual HTTP endpoints instead.
