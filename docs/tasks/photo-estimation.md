# Task: Photo Estimation

## Goal

Let the user snap/upload a photo of the area needing construction; AI uses the image to
refine or add to the estimate.

## Scope

- Capture or upload an image of the work area.
- Send image to the server-side AI step to refine the material/quote estimate.
- Image runs through Directus / companion service — never AI-from-frontend.

## Phase 1 (placeholders)

- [x] Photo capture screen with a placeholder image area + "take/upload" buttons (no-op).
- [x] No real camera/AI yet.

> Built 2026-06-29 (`src/app/(quote)/photo.tsx`). Optional step: a tappable dashed dropzone plus
> "Take photo" / "Choose from library" buttons that all set the draft's `photoAdded` flag (no real
> capture yet). Once added, a placeholder thumbnail tile (✓ "Photo added") shows with a Remove
> action. Continue stays enabled since the photo is skippable. Layout telegraphs the eventual
> capture UX so Phase 3 can swap in `expo-image-picker` without changing it.

## Phase 3 plan (drafted 2026-10-14, approved 2026-12-03)

The server side is already built (estimate-requests extension, section 2): `guards.js` checks
photo ownership, type and size on each request, and `photos.js` resizes them and sends them
to the AI. **Nothing can upload a photo yet,** so the feature isn't live. The frontend has
two halves:

| Half | What it includes | Size |
|---|---|---|
| **P1: capture and upload** | Real camera/library on the Photo step, up to 3 photos, resized and uploaded to Directus, file ids kept in the draft. | Small to medium |
| **P2: estimates use them** | Materials step wired to `estimate_requests`: send with the photo ids, poll, progressive tier cards, photo notes, error state. | The full estimate frontend section |

P2 needs section 2 deployed (`tasks/phase3-section2-deploy.md`) before it can be tested on the phone.

### P1 detail

1. **Directus permissions (maintainer, in the admin).** App User on `directus_files`:
   - **Create:** field-limited to what an upload needs.
   - **Read:** only `uploaded_by = $CURRENT_USER`.
   - **Delete:** only `uploaded_by = $CURRENT_USER`, so removing a photo cleans up the file.
   - Nothing for Public.
2. **Packages:** `expo-image-picker` (camera and library, works in Expo Go) and
   `expo-image-manipulator` (resizing), installed with `npx expo install` and checked against
   the SDK 58 docs. Camera and photo-library permission wording goes in `app.json`.
3. **Draft shape:** replace `photoAdded: boolean` with `photos: DraftPhoto[]`
   (`{ localUri, fileId, status: 'uploading' | 'uploaded' | 'failed' }`). Only
   `quote-payload.ts` references `photoAdded` today.
4. **Photo step:**
   - "Take photo" opens the camera; "Library" opens the picker, multi-select up to 3.
   - Up to 3 real thumbnails, each with a status light (amber uploading, green done,
     red + Retry) and Remove, which also deletes the uploaded file.
   - Each photo is resized to ≤ 1600 px JPEG on the phone first, a few hundred KB instead of
     several MB. This also converts HEIC.
   - The upload starts in the background as soon as a photo is picked, so Continue is never
     blocked. Photos stay optional.
   - Permission denied → a short message with a link to Settings.
5. **Upload helper:** `src/lib/photo-upload.ts` uses the SDK's `uploadFiles` with React
   Native `FormData`, signed in as the user. (Built without the `quote-photos` folder: it
   needs a folder id and an admin step, and nothing reads by folder yet.)
6. **Left for later:** showing photos when a saved quote is reopened (needs P2's estimate
   link), and cleaning up photos from abandoned drafts.
7. **Checks:**
   - lint and `tsc` stay clean.
   - The maintainer tests on the phone: camera, multi-pick from the library, a 4th photo
     refused, remove, airplane mode → Retry, permission denied.
   - Confirm `uploaded_by` is set on the file in Directus.

### Decisions (maintainer, 2026-12-03)

1. **Scope:** deploy section 2 + P1 now; P2 next.
2. **Upload timing:** on pick.
3. **Who builds it:** built directly, then a fresh reviewer subagent read the diff.

### P1 — built 2026-12-03 (branch `photo-p1`, off `ui-rebuild`)

Built on `ui-rebuild` because the rebuild rewrote `photo.tsx`; it merges after `ui-rebuild`.
lint and `tsc` are clean. The maintainer confirmed on 2026-12-03 that uploading works on the
phone; the individual checks below are still unticked.

Files: `src/app/(quote)/photo.tsx`, `src/lib/photo-upload.ts` (new),
`src/context/quote-draft.tsx`, `src/components/quote-baseline.tsx`, `src/lib/quote-payload.ts`,
`app.json` (picker permission strings; mic permission off), `package.json`
(`expo-image-picker`, `expo-image-manipulator`, `expo-file-system`).

Review (fresh subagent) found one blocker, now fixed: SDK 58's `expo/fetch` rejects React
Native's `{ uri, name, type }` FormData parts, so the photo is sent as an `expo-file-system`
`File`. Its smaller findings were fixed too: upload state survives the screen unmounting, no
double Retry, a hard cap at 3, an error on an empty upload response, and native image handles
are always released.

**Maintainer steps:**

- [ ] **Devbox `docker-compose.yml`, before granting the permissions below.** Under the
  `directus` service's `environment:` (no spaces after the commas), then
  `docker compose up -d directus`:

  ```yaml
  FILES_MAX_UPLOAD_SIZE: "10mb"
  FILES_MIME_TYPE_ALLOW_LIST: "image/jpeg,image/png,image/heic,image/heif"
  IMPORT_IP_DENY_LIST: "0.0.0.0/0,::/0"
  ```

  - The first two apply to every upload on the instance, the admin's included.
  - The third turns off `POST /files/import`. Anyone with Create can call it to make the
    server fetch a URL (the LAN included), and the first two limits don't apply to it. It also
    blocks the Flows "Webhook / Request URL" operation. Not yet tested on the box.
- [ ] **Directus admin — App User policy → `directus_files`:**
  - **Create:** only the fields `storage`, `filename_download`, `type`, `title`, `folder`.
    **Never all fields:** Directus 11.13 sets `uploaded_by` from the login, but a client that
    is allowed to send the field can overwrite it and file a photo under someone else's name.
  - **Read:** all fields, custom filter `uploaded_by` *Equals* `$CURRENT_USER`.
  - **Delete:** the same filter.
  - **Update:** none. **Public:** none.
  - Save, reopen, confirm it stuck, then run `scripts/probe-permissions.sh` (Group I).
- [ ] **Phone (Expo Go), on the Photo step:**
  - Take photo: the camera opens, the photo shows as "Uploading…" then "Uploaded".
  - Choose from library: multi-pick 3; the picker won't let you pick more than the slots left.
  - With 3 photos the add buttons are replaced by "That's the maximum of 3 photos".
  - Remove one: it disappears, and in the admin the file is gone from File Library.
  - Airplane mode → pick a photo → "Upload failed" + Retry; airplane mode off → Retry →
    "Uploaded".
  - Deny the camera (Settings → Expo Go → Camera off) → Take photo shows the message;
    Open Settings goes to Settings.
  - Cancel the wizard with photos added → the discard prompt appears. Add then remove all
    photos on a fresh quote → Cancel closes without the prompt.
  - Larger Text at max: the Retry / Remove buttons wrap under the status, nothing clips.
  - VoiceOver: each row reads "Photo N", the status, then Retry / Remove photo N.
- [ ] **Admin:** an uploaded file has `uploaded_by` = your user, type `image/jpeg`, and is a
  few hundred KB with a long side of ≤ 1600 px.

## Later

- [ ] `expo-image-picker` (+ `expo-camera` for live capture).
- [ ] Upload image to Directus file storage.
- [ ] Feed image into AI estimation (see [ai-material-estimation](./ai-material-estimation.md)).

## Open questions

- Is the photo a refinement of the dimension-based estimate, or an alternative entry path?
- What does the AI actually extract from the image (surface area? condition? material type?)?

## Status

- [x] Phase 1: placeholder capture screen built (2026-06-29)
- [x] P1: real capture + upload to Directus, built 2026-12-03 on `photo-p1`, upload works on the phone
- [ ] P2: Materials step sends photo ids with `estimate_requests` (needs section 2 deployed)
