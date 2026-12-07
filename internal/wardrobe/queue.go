package wardrobe

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"image"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

type job struct{ account, id, kind string }

func (a *App) scanLoop(ctx context.Context) {
	tick := time.NewTicker(4 * time.Second)
	defer tick.Stop()
	for ctx.Err() == nil {
		for ctx.Err() == nil && a.scanOne(ctx) {
		}
		select {
		case <-ctx.Done():
		case <-a.scanWake:
		case <-tick.C:
		}
	}
}

func (a *App) scanOne(ctx context.Context) bool {
	a.h.Freeze.RLock()
	defer a.h.Freeze.RUnlock()
	a.mutate.Lock()
	defer a.mutate.Unlock()
	var j job
	err := a.h.DB.QueryRowContext(ctx, `SELECT account,id FROM garments WHERE deleted=0 AND scan='queued' ORDER BY created LIMIT 1`).Scan(&j.account, &j.id)
	if err == nil {
		col, status := "#677f73", "failed"
		if img, err := a.original(j); err == nil {
			col, status = palette(img), "ready"
		}
		_, err := a.h.DB.ExecContext(ctx, "UPDATE garments SET color=?,scan=? WHERE account=? AND id=?", col, status, j.account, j.id)
		return err == nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return false
	}
	if err = a.h.DB.QueryRowContext(ctx, `SELECT account,id FROM garments WHERE deleted=1 ORDER BY created LIMIT 1`).Scan(&j.account, &j.id); err != nil {
		return false
	}
	root, err := a.accountDrive(j.account, false)
	if err == nil {
		defer root.Close()
		for _, ext := range []string{".jpg", ".png", cutoutExtension} {
			if err = root.Remove(j.id + ext); err != nil && !errors.Is(err, os.ErrNotExist) {
				return false
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return false
	}
	_, err = a.h.DB.ExecContext(ctx, "UPDATE garments SET deleted=2,ai='off',describe='off',photo_description='' WHERE account=? AND id=?", j.account, j.id)
	return err == nil
}

func (a *App) readOriginal(j job) ([]byte, error) {
	drive, err := a.accountDrive(j.account, false)
	if err != nil {
		return nil, err
	}
	defer drive.Close()
	f, err := drive.Open(j.id + ".jpg")
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, maxPhoto+1))
}

func (a *App) original(j job) (image.Image, error) {
	photo, err := a.readOriginal(j)
	if err != nil {
		return nil, err
	}
	return decodePhoto(photo, false)
}

func (a *App) key(account string) string {
	a.credentials.RLock()
	defer a.credentials.RUnlock()
	return a.keys[account]
}

func (a *App) descriptionKey(account string) string {
	a.credentials.RLock()
	defer a.credentials.RUnlock()
	return a.descriptionKeys[account]
}

func (a *App) setKey(w http.ResponseWriter, r *http.Request) {
	var in struct{ Key, Provider string }
	if !apphost.Decode(w, r, &in) {
		return
	}
	in.Key = strings.TrimSpace(in.Key)
	if len(in.Key) > 512 || strings.ContainsFunc(in.Key, func(c rune) bool { return c < 33 || c > 126 }) {
		apphost.Problem(w, 400, "Enter a valid API key")
		return
	}
	if in.Provider != "" && in.Provider != "openai" && in.Provider != "deepseek" {
		apphost.Problem(w, 400, "Choose a supported AI provider")
		return
	}
	a.mutate.Lock()
	defer a.mutate.Unlock()
	a.credentials.Lock()
	defer a.credentials.Unlock()
	account := accountKey(apphost.Current(r).User)
	keys, path := &a.keys, a.keyPath
	if in.Provider == "deepseek" {
		keys, path = &a.descriptionKeys, a.descriptionKeyPath
	}
	next := make(map[string]string, len(*keys)+1)
	for k, v := range *keys {
		next[k] = v
	}
	if in.Key == "" {
		delete(next, account)
	} else {
		next[account] = in.Key
	}
	if err := apphost.SavePrivateSetting(path, next); err != nil {
		a.h.DBError(w, err)
		return
	}
	*keys = next
	wake(a.aiWake)
	apphost.JSON(w, 200, map[string]bool{"configured": in.Key != ""})
}

func (a *App) queueAI(w http.ResponseWriter, r *http.Request) {
	a.mutate.Lock()
	defer a.mutate.Unlock()
	account, id := accountKey(apphost.Current(r).User), r.PathValue("id")
	if a.key(account) == "" {
		apphost.Problem(w, 409, "Add your image API key in Settings")
		return
	}
	result, err := a.h.DB.ExecContext(r.Context(), `UPDATE garments SET ai='queued'
		WHERE account=? AND id=? AND deleted=0 AND ai IN ('off','failed','interrupted','disabled')`, account, id)
	if a.updated(w, result, err) {
		wake(a.aiWake)
		apphost.JSON(w, 202, map[string]bool{"queued": true})
	}
}

func (a *App) aiLoop(ctx context.Context) {
	tick := time.NewTicker(4 * time.Second)
	defer tick.Stop()
	for ctx.Err() == nil {
		for ctx.Err() == nil {
			enhanced := a.enhanceOne(ctx)
			described := ctx.Err() == nil && a.describeOne(ctx)
			if !enhanced && !described {
				break
			}
		}
		select {
		case <-ctx.Done():
		case <-a.aiWake:
		case <-tick.C:
		}
	}
}

func (a *App) claim(ctx context.Context) (job, string, bool) {
	a.h.Freeze.RLock()
	defer a.h.Freeze.RUnlock()
	a.mutate.Lock()
	defer a.mutate.Unlock()
	var j job
	err := a.h.DB.QueryRowContext(ctx, `UPDATE garments SET ai='working'
		WHERE (account,id) = (SELECT account,id FROM garments WHERE deleted=0 AND ai='queued' ORDER BY created LIMIT 1)
		RETURNING account,id,kind`).Scan(&j.account, &j.id, &j.kind)
	return j, a.key(j.account), err == nil
}

func (a *App) enhanceOne(ctx context.Context) bool {
	j, key, ok := a.claim(ctx)
	if !ok {
		return false
	}
	status := "disabled"
	var result []byte
	if key != "" {
		var err error
		original, err := a.readOriginal(j)
		if err == nil {
			result, err = a.enhance(ctx, j, key, original)
		}
		status = "failed"
		if err != nil {
			a.h.Log.Warn("garment enhancement unavailable", "reason", err.Error())
		}
	}
	if ctx.Err() != nil {
		return false
	}
	a.h.Freeze.RLock()
	defer a.h.Freeze.RUnlock()
	a.mutate.Lock()
	defer a.mutate.Unlock()
	var deleted int
	if err := a.h.DB.QueryRowContext(ctx, "SELECT deleted FROM garments WHERE account=? AND id=?", j.account, j.id).Scan(&deleted); err != nil || deleted != 0 {
		return true
	}
	if len(result) > 0 {
		root, err := a.accountDrive(j.account, false)
		if err == nil {
			defer root.Close()
			if err = writePhoto(root, j.id+".png", result); err == nil {
				status = "ready"
			}
		}
	}
	_, err := a.h.DB.ExecContext(ctx, "UPDATE garments SET ai=? WHERE account=? AND id=?", status, j.account, j.id)
	return err == nil
}

func (a *App) enhance(ctx context.Context, j job, key string, original []byte) ([]byte, error) {
	kind, ok := kindFor(j.kind)
	if !ok {
		return nil, errors.New("garment type unavailable")
	}
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	fields := map[string]string{
		"model": "gpt-image-2.5-flare", "background": "transparent", "output_format": "png",
		"size": "1024x1024", "quality": "medium",
		"prompt": "Produce one clean, centered, flat-lay catalogue image of the " + kind.Label +
			" shown in the reference. Isolate only the garment on transparency. Preserve its actual color, pattern, seams and silhouette. Leave an even margin. No person, hanger, text, shadows or added decoration.",
	}
	for name, value := range fields {
		if err := form.WriteField(name, value); err != nil {
			return nil, errors.New("could not prepare image settings")
		}
	}
	part, err := form.CreateFormFile("image", "garment.jpg")
	if err != nil {
		return nil, errors.New("could not prepare image upload")
	}
	if _, err = part.Write(original); err != nil {
		return nil, errors.New("could not prepare image upload")
	}
	if err = form.Close(); err != nil {
		return nil, errors.New("could not prepare image upload")
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.openai.com/v1/images/edits", &body)
	if err != nil {
		return nil, errors.New("could not prepare provider request")
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", form.FormDataContentType())
	res, err := a.imageClient.Do(req)
	if err != nil {
		return nil, errors.New("provider connection failed or timed out")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New("provider rejected enhancement (" + http.StatusText(res.StatusCode) + ")")
	}
	var out struct {
		Data []struct {
			Image []byte `json:"b64_json"`
		}
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 21<<20)).Decode(&out); err != nil || len(out.Data) != 1 {
		return nil, errors.New("provider image could not be read")
	}
	raw := out.Data[0].Image
	img, err := decodePhoto(raw, true)
	if err != nil {
		return nil, errors.New("provider returned an invalid image")
	}
	if opaque, ok := img.(interface{ Opaque() bool }); !ok || opaque.Opaque() {
		return nil, errors.New("provider image lacked a transparent background")
	}
	return encodePNG(img)
}
