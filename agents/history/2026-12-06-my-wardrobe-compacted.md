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
