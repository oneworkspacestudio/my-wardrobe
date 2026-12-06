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
