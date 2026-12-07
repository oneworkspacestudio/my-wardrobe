# My Wardrobe

My Wardrobe is a separately released native web app. The managed route is
`/wardrobe/` on the Workspace host. MyAccounts supplies the identity and
My Drive exposes a scoped read-only source for photos. Native SQLite holds
garment descriptions, layer choices, avatar tone and a durable processing queue.
The local loopback preview is separate from the managed storage contract.

Capture uses a phone camera or photo library. Save and add another retains
the garment type. The browser resizes photos and the server strips image
metadata. Local colour sampling runs in the background. User-requested OpenAI
enhancement uses a separate worker and server-protected per-account keys.
An interrupted provider call requires an explicit retry. The avatar uses
checked-in SVG paths and editable colours, independent of provider availability.

Workspace integration 25 owns the executable, compatibility file, guide and
licences. The complete suite installer, protected update and publication
receipts are recorded in the Workspace repository. GitHub Actions stays disabled.


## Guided photo cutouts

Preview.2 adds the per-account Photo cutouts setting and preserves preview.1
garments, outfit choices and provider settings. Top and bottom outlines share
the avatar's geometry with the live rear-camera guide and library alignment.
The browser saves a catalogue JPEG and a masked PNG. The server validates the
frame and re-encodes PNG pixels. Cutouts are separate scoped My Drive files,
and the avatar can layer them or use illustrations. Editing a garment type
keeps its cutout stored for the original type. This app-only update retains
the Workspace 146 launch contract, package namespace and installer guard.

Native browser tests upgraded a preview.1 database and checked the live
guide with a synthetic camera, library alignment, transparency, saved avatar
selection, setting persistence, cross-account isolation and removal. Phone
viewports were reviewed in Chrome. No physical camera or owner data was used.

## Photo library recovery and DeepSeek

Preview.3 keeps Add garment open when the native file chooser emits its
bubbling cancel event. The Photo library control now uses a direct file input.
The preview.2 release reproduced the lost dialog under the new regression.
Chromium and WebKit mobile emulation verified cancelling, reopening, selecting
a T-shirt photo, alignment and saving, plus the existing Avatar and photo
access checks. No physical phone was used.

An opt-in DeepSeek Flash vision request adds a searchable photo description
without overwriting the garment name or notes. DeepSeek and OpenAI use separate
protected account keys. The existing worker processes queued requests and marks
unconfirmed in-flight work interrupted at startup. A type change or deletion
prevents stale description results from appearing. Schema 3 preserves older
garments and settings. The provider request and result were tested with a mocked
transport, with no real API key or paid call.

## Android photo library

Preview.4 exposes the browser's visible Choose File control and lets Android
choose the source through its system chooser. The camera and alignment guide
retain their current controls. The capture form reports cancellation and photo
preparation, and retains the entered garment type and name after cancellation
or a failed decode.

Chrome on an isolated Android 15 emulator opened the native chooser and
preserved the draft after Back. The Windows Chrome mobile regression verified
retrying the picker, rejecting a non-image, aligning and saving top and bottom
photos, and displaying their cutouts in the fitting room. Existing data,
provider settings and key isolation are covered by the upgraded fixture.
