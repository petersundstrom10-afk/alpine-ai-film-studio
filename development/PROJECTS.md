# Project creation, 0.5.5

Project -> New project accepts a name, folder, requested final duration and directives. The folder picker runs locally on the Mac; MP4/MOV/M4V are probed recursively in filename order. No automatic visual selection or GPT request runs during import. All content is represented in <=50.2-second segments on the existing timeline. Original files are referenced and never changed.

New data is under app/Projekt/<UUID>, completed via staging-directory rename. Legacy project files remain in place. Each project has its own inventory, plan, directives, conversation, proposals, undo/redo, view, preview cache and export record. URLs /session/p/<UUID> bind every request to its project, including concurrent browser windows. Context instances are cached as promises to avoid duplicate dialogue mutexes. Legacy tools are available from the legacy project only; updates remain global.

Export and preview freeze clips.json with the existing frozen plan. Python reads this inventory with legacy fallback, while tool/renderer code remains shared. New project exports use the first source's display dimensions at 25 fps; preview is 480x270 at 25 fps. Missing audio gets silence. Existing project export settings remain unchanged. New projects do not auto-import music or GPS overlays. Metadata states that images/GPS have not been analyzed.

Validation: project isolation, invalid paths/empty folders, original byte preservation, scoped HTTP routes/origin protection, batch revisions and undo, direct-player logic, source route, view persistence, preview reset, frozen project export/preview inventories. Browser-created synthetic project and switched between projects. Probing and encoder processes mocked in tests; no real media encoding or live GPT call was tested. The environment lacks a usable Python interpreter/ffmpeg and external-media access. Folder chooser is not exercised by automated tests.

No new runtime modules outside the updater's nine-file allowlist. No user project data or media belongs in this repository. Signed OTA install/rollback is tested separately before publication.
