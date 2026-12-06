# GoPro USB import – 0.5.21 / release 22

Optional **Hämta från GoPro** dialog on the timeline. This is a preview implementation based on Open GoPro 2.0. No physical MISSION 1 PRO or HERO camera has been tested. Hardware acceptance remains pending until Peter's camera arrives.

## Behavior

- Discover only the camera addresses on attached GoPro-shaped USB IPv4 subnets (`172.2X.1YZ.51`); no LAN-wide scan, arbitrary browser-supplied URL, Wi-Fi setup, Python install or cloud service.
- Enable USB control, identify the camera, check API version and recording/busy state, list MP4 files, and release USB control after the operation. Refuse an actively recording camera. No shutter, delete or format requests.
- Select individual or multiple movies; import into a new project or append to the current project. Camera timestamps determine order, then original camera path breaks ties. Appending preserves existing timeline order.
- Byte-preserving transfer to `GoPro-import` under the program folder, on the same disk as the installation (Namnlös in Peter's installation). The UI displays the destination before import. Embedded GPMF remains in the unchanged MP4; this feature does not interpret GPS, altitude or speed, build overlays or use LRV proxies.
- Check space, camera file size/identity before and after transfer, streamed byte count, HTTP length when supplied, SHA-256 readback from disk and ffprobe video readability. The camera supplies no verified remote checksum; local readback is not an end-to-end remote hash comparison.
- Reuse a previous complete copy only after verifying its identity, size, stored SHA-256 and video readability. Changed or unrecognized local files are preserved, never overwritten. Distinct camera/media identities get separate paths.
- Skip invalid/non-video catalog entries and selected files that disappeared (404) or cannot be decoded. Connection loss, full disk or inconsistent transfer aborts the job without appending a partial selection to the project. Already copied originals remain reusable on retry.
- Progress per file and byte progress for the current transfer; cancel before committing the project. All selected readable files are committed together; append is one undo/redo step. The final project-commit phase cannot be cancelled. Revision is checked before copying and at commit. Mutating project/AI actions and OTA installation are blocked during a camera operation.
- Nothing initiates paid model requests or starts AI automatically. Select a saved instruction profile and start AI from the timeline after import.

## Packaging

`gopro-import.cjs` is development source embedded by `build-camera.cjs` into the existing `studio-server.cjs`. `camera-ui.js` is inlined by `make-view.cjs`. The signed OTA still contains only the nine allowlisted runtime files; no runtime dependency or allowed-file expansion.

## Verification

- `verify-gopro.cjs`: real local HTTP transport against a simulated camera, USB discovery address filtering, safe media paths, file ordering, exact bytes, identity/hash reuse across restart, no overwrite of changed local files, cancellation/partial cleanup, unreadable video, full disk, disconnect, stale revision, no camera deletion/shutter. ffprobe is simulated.
- `verify-gopro-server.cjs`: the built runtime server and real project/timeline implementations with a simulated camera and ffprobe. Creates a project, appends, deduplicates, preserves trims, undo/redo, direct-source HTTP playback bytes, stale revisions, same-origin and concurrent mutation guards.
- Interactive browser check with that synthetic server: open camera dialog, deselect all, select one movie, choose new project, enter name, import, see success and open a one-clip timeline. Synthetic fixture bytes are not playable video; this check validates the import UI and timeline integration, not camera codec playback.
- Existing `verify-project-server.cjs`, `verify-integration.cjs`, `verify-ai-ui.cjs` passed: project management, direct source routing, instructions, revisions, source preservation, bridge, inline scripts/IDs and unchanged AI controls.

## Still to verify with real hardware

USB enumeration/permission flow and firmware behavior on Peter's Macs; a short actual MISSION 1 PRO MP4 transfer followed by playback and then multiple movies. No transfer-speed or remaining-time claim. No automatic resume of an incomplete file or interrupted process; complete copies can be reused after a new scan. A crash may leave hidden partial files in the import cache; no user-file cleanup is performed. Camera import receipts and copied footage are private local data, not release content.

## Official protocol references consulted

- https://gopro.github.io/OpenGoPro/
- https://github.com/gopro/OpenGoPro/blob/main/demos/python/sdk_wireless_camera_control/open_gopro/gopro_wired.py
- https://github.com/gopro/OpenGoPro/blob/main/demos/python/sdk_wireless_camera_control/open_gopro/api/http_commands.py
- https://github.com/gopro/OpenGoPro/blob/main/demos/python/sdk_wireless_camera_control/open_gopro/models/media_list.py
- https://gopro.github.io/OpenGoPro/docs/ble/statuses/
