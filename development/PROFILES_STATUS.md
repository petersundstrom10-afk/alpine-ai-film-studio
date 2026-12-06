# Multiple instruction profiles — 0.5.15

The register now separates the shared profile editor from the current film. Named profiles can be created, selected, updated by stable ID, or copied into another profile. Applying a profile explicitly copies its text to the film while retaining project additions. Saving a shared profile never silently changes existing projects. In-session drafts survive profile selection changes; unsaved drafts do not survive closing the application. No deletion UI is included.

Validation: verify-register-ui.cjs tests create/select/update/copy, in-session drafts, independent project additions and persistence across a fresh UI session. verify-integration.cjs passes. verify-project-server.cjs passes real HTTP register revision checks, project isolation, backup and origin protection. Browser fixture verifies separate panels and switching Enduro to Adventure without changing film instructions. AI processing and runtime backend are unchanged. No paid model calls or private media used.

## 0.5.17 simplification
Visible seven-row saved-profile list and New profile button. Removed starter suggestions and duplicate action. New always starts blank. On initial open select a profile matching film base text, otherwise no selection (never silently show unrelated first profile). Existing saved profiles are not deleted or migrated. Updated mocked UI regression test verifies blank creation, saved list, update, switching drafts and matching profile reload; integration test passes. No new backend functionality.
