# My Wardrobe

Take a photo of a garment, choose its type, and save it to your digital wardrobe. Use **Save & add another** to keep going. Browse by garment type or search by name, then open the fitting room to combine tops and bottoms or try a dress or coat on an illustrated avatar.

## Open My Wardrobe

My Wardrobe is an optional One Workspace app. Select it under **General** during setup or add it through **Updates**. It runs on your Workspace host and opens under **Apps â†’ My Wardrobe**. Sign in with MyAccounts. Your photos appear in the private **My Wardrobe Photos** source in My Drive after your first capture.

Take photos in good light with the garment laid flat. The app prepares a smaller, metadata-free copy of each photo and uses the centre to estimate a colour for the avatar. Tap a garment to edit the name, notes, type or avatar colour. The preview uses garment templates and shows colours and silhouettes. It gives no size or fit estimate.

## Use photo cutouts in the fitting room

Turn on **Use photo cutouts** in Settings. Select a top or bottom type when
adding a garment and open the camera guide. Lay the garment flat, align it
inside the outline, and take the photo. Under **Photo library**, tap
**Choose file** and select a photo. On Android, choose **Media picker** or
**Files** if the system asks which app to open. Use zoom and position to align
the photo with the outline.

Your wardrobe keeps the regular photo and a transparent cutout in My Drive.
The fitting room uses cutouts when available. Older captures and other
garment types keep their illustrated layers. Turn the setting off to switch
back to illustrations.

## Optional AI tools

Add a DeepSeek key under **Settings** to request a description of a garment’s
visible colour, pattern and details. Choose **Describe photo with DeepSeek**
when adding a garment or when viewing one you already saved. Descriptions
appear in the garment details and are included in search. Your own name and
notes stay in place.

Description requests send the selected photo to DeepSeek using your key and
may incur API charges. API keys are stored separately in the server’s
protected settings. [DeepSeek Vision API](https://api-docs.deepseek.com/guides/vision/)

Add an OpenAI API key under **Settings**, then opt in on each photo you want enhanced. The photo is sent to OpenAI using your key, which can incur API charges. You can keep adding garments while the server prepares the enhanced image. The underlying capture stays available and you can switch between both versions. API keys stay in the server's protected settings.

## Develop and package

Build with Go 1.27.3 and the Node version required by Vite 8. On Windows, use dedicated NTFS test data.

```powershell
npm ci
npm run build
go test ./...
go build -trimpath -o MyWardrobe.exe ./cmd/my-wardrobe
```

For a standalone loopback preview, set a synthetic `WORKSPACE_BOOTSTRAP_PASSWORD` in your shell and run `MyWardrobe.exe --data C:/path/to/synthetic-data --bootstrap-email wardrobe@example.test --no-browser`. Open `http://localhost:9051/` and select **Local preview sign-in**. Managed deployments use the suite's MyAccounts client, private My Drive source and protected update and backup paths.

`scripts/package.py` makes the Windows application package, with build provenance, release checksums, dependency notices and managed update metadata. Workspace release packaging and promotion use the organization builder and signed Android publisher.
