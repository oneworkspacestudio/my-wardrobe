package wardrobe

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

const maxPhoto = 12 << 20
const maxCutout = 5 << 20
const cutoutExtension = ".cutout.png"

var accountPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

func accountKey(u apphost.User) string {
	if u.Issuer != "" && u.Subject != "" {
		return fmt.Sprintf("%x", sha256.Sum256([]byte(u.Issuer+"\x00"+u.Subject)))
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte("local\x00"+u.ID)))
}

func openDrive(path, issuer, guardURL, token string) (*os.Root, error) {
	if !filepath.IsAbs(path) {
		return nil, errors.New("configure an absolute My Drive photo root")
	}
	if issuer != "" || guardURL != "" || token != "" {
		u, err := url.Parse(guardURL)
		if err != nil || u.Scheme != "http" || u.User != nil || u.RawQuery != "" || u.Fragment != "" ||
			u.Port() == "" || !net.ParseIP(u.Hostname()).IsLoopback() || u.Path != "/_integration/wardrobe/storage" || token == "" {
			return nil, errors.New("My Wardrobe requires its loopback My Drive storage guard")
		}
	}
	for p := filepath.Clean(path); ; p = filepath.Dir(p) {
		if _, err := os.Lstat(p); err == nil {
			if err = apphost.RejectReparse(p); err != nil {
				return nil, err
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		if filepath.Dir(p) == p {
			break
		}
	}
	if guardURL == "" {
		if err := os.MkdirAll(filepath.Join(path, "users"), 0700); err != nil {
			return nil, err
		}
	}
	return os.OpenRoot(path)
}

func (a *App) verifyDrive(ctx context.Context, user apphost.User) error {
	if a.guardURL == "" {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, "GET", a.guardURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+a.guardToken)
	req.Header.Set("X-Wardrobe-Subject", user.Subject)
	req.Header.Set("X-Wardrobe-Issuer", user.Issuer)
	res, err := a.guardClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New("My Drive storage unavailable")
	}
	return nil
}

func (a *App) accountDrive(account string, create bool) (*os.Root, error) {
	if !accountPattern.MatchString(account) {
		return nil, errors.New("invalid photo account")
	}
	dir := filepath.Join("users", account)
	if create {
		err := a.drive.Mkdir(dir, 0700)
		if err != nil && !errors.Is(err, os.ErrExist) {
			return nil, err
		}
	}
	for _, part := range []string{"users", dir} {
		if err := apphost.RejectReparse(filepath.Join(a.drive.Name(), part)); err != nil {
			return nil, err
		}
	}
	return a.drive.OpenRoot(dir)
}

func writePhoto(root *os.Root, name string, data []byte) error {
	tmp := fmt.Sprintf(".%x.partial", rand.Text())
	file, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return root.Rename(tmp, name)
}

func description(kind Kind, name, note string) (string, string, bool) {
	name, note = strings.TrimSpace(name), strings.TrimSpace(note)
	if name == "" {
		name = kind.Label
	}
	valid := utf8.ValidString(name) && utf8.ValidString(note) && utf8.RuneCountInString(name) <= 80 &&
		utf8.RuneCountInString(note) <= 400 && !strings.ContainsAny(name, "\r\n\x00") && !strings.ContainsRune(note, 0)
	return name, note, valid
}

type capture struct {
	id, kind, name, note string
	enhance, describe    bool
	photo, cutout        []byte
}

func readCapture(reader *multipart.Reader) (capture, error) {
	var in capture
	seen := make(map[string]bool)
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			return in, nil
		}
		if err != nil {
			return in, err
		}
		field := part.FormName()
		if seen[field] {
			return in, errors.New("duplicate form field")
		}
		seen[field] = true
		limit := int64(2000)
		if field == "photo" {
			limit = maxPhoto
		} else if field == "cutout" {
			limit = maxCutout
		}
		data, err := io.ReadAll(io.LimitReader(part, limit+1))
		if err != nil || int64(len(data)) > limit {
			return in, errors.New("capture field too large")
		}
		part.Close()
		switch field {
		case "id":
			in.id = string(data)
		case "kind":
			in.kind = string(data)
		case "name":
			in.name = string(data)
		case "note":
			in.note = string(data)
		case "enhance":
			in.enhance = string(data) == "true"
		case "describe":
			in.describe = string(data) == "true"
		case "photo":
			in.photo = data
		case "cutout":
			in.cutout = data
		default:
			return in, errors.New("unexpected capture field")
		}
	}
}

func decodePhoto(data []byte, allowPNG bool) (image.Image, error) {
	cfg, typ, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (typ != "jpeg" && !(typ == "png" && allowPNG)) || cfg.Width < 1 || cfg.Height < 1 ||
		cfg.Width > 5200 || cfg.Height > 5200 || int64(cfg.Width)*int64(cfg.Height) > 16_000_000 {
		return nil, errors.New("invalid or oversized image")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, err
}

func (a *App) add(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxPhoto+maxCutout+16_384)
	reader, err := r.MultipartReader()
	if err != nil {
		apphost.Problem(w, 400, "Choose a garment photo")
		return
	}
	in, err := readCapture(reader)
	kind, valid := kindFor(in.kind)
	name, note, validText := description(kind, in.name, in.note)
	if err != nil || !valid || !validText || !idPattern.MatchString(in.id) {
		apphost.Problem(w, 400, "Check the photo, garment type and description")
		return
	}
	img, err := decodePhoto(in.photo, true)
	if err != nil {
		apphost.Problem(w, 400, "Choose a supported JPEG or PNG photo under 12 MB")
		return
	}
	var normalized bytes.Buffer
	if err = jpeg.Encode(&normalized, img, &jpeg.Options{Quality: 88}); err != nil {
		apphost.Problem(w, 400, "Could not prepare this photo")
		return
	}
	var cutout []byte
	var cutoutKind string
	if len(in.cutout) > 0 {
		cutout, err = prepareCutout(in.cutout, kind)
		if err != nil {
			apphost.Problem(w, 400, "Retake the photo in the guide for this garment type")
			return
		}
		cutoutKind = kind.ID
	}
	user := apphost.Current(r).User
	account := accountKey(user)
	if err = a.verifyDrive(r.Context(), user); err != nil {
		apphost.Problem(w, 503, "My Drive storage is unavailable. Try again shortly.")
		return
	}
	a.mutate.Lock()
	defer a.mutate.Unlock()
	var deleted int
	err = a.h.DB.QueryRowContext(r.Context(), "SELECT deleted FROM garments WHERE account=? AND id=?", account, in.id).Scan(&deleted)
	if err == nil {
		if deleted != 0 {
			apphost.Problem(w, 409, "This capture was removed. Start a new capture.")
			return
		}
		apphost.JSON(w, 200, map[string]string{"id": in.id})
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		a.h.DBError(w, err)
		return
	}
	var count int
	if err = a.h.DB.QueryRowContext(r.Context(), "SELECT count(*) FROM garments WHERE account=? AND deleted=0", account).Scan(&count); err != nil {
		a.h.DBError(w, err)
		return
	}
	if count >= 1000 {
		apphost.Problem(w, 409, "Your wardrobe has reached 1,000 garments")
		return
	}
	aiStatus := "off"
	if in.enhance {
		if a.key(account) == "" {
			apphost.Problem(w, 409, "Add your image API key or save without enhancement")
			return
		}
		aiStatus = "queued"
	}
	describeStatus := "off"
	if in.describe {
		if a.descriptionKey(account) == "" {
			apphost.Problem(w, 409, "Add your DeepSeek API key or save without a description")
			return
		}
		describeStatus = "queued"
	}
	drive, err := a.accountDrive(account, true)
	if err != nil {
		apphost.Problem(w, 503, "Could not open your My Drive photo folder")
		return
	}
	defer drive.Close()
	file := in.id + ".jpg"
	if err = writePhoto(drive, file, normalized.Bytes()); err != nil {
		apphost.Problem(w, 503, "Could not save this photo to My Drive")
		return
	}
	cutoutFile := in.id + cutoutExtension
	if cutoutKind != "" {
		if err = writePhoto(drive, cutoutFile, cutout); err != nil {
			drive.Remove(file)
			apphost.Problem(w, 503, "Could not save this cutout to My Drive")
			return
		}
	}
	_, err = a.h.DB.Exec(`INSERT INTO garments(account,id,kind,name,note,created,ai,cutout_kind,describe) VALUES(?,?,?,?,?,?,?,?,?)`,
		account, in.id, kind.ID, name, note, time.Now().UTC().Format(time.RFC3339Nano), aiStatus, cutoutKind, describeStatus)
	if err != nil {
		drive.Remove(file)
		if cutoutKind != "" {
			drive.Remove(cutoutFile)
		}
		a.h.DBError(w, err)
		return
	}
	wake(a.scanWake)
	wake(a.aiWake)
	apphost.JSON(w, 201, map[string]string{"id": in.id})
}

func (a *App) photo(w http.ResponseWriter, r *http.Request) {
	account, id := accountKey(apphost.Current(r).User), r.PathValue("id")
	if !idPattern.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	var ai string
	var hasCutout bool
	if err := a.h.DB.QueryRowContext(r.Context(), "SELECT ai, cutout_kind=kind FROM garments WHERE account=? AND id=? AND deleted=0", account, id).Scan(&ai, &hasCutout); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
		} else {
			a.h.DBError(w, err)
		}
		return
	}
	ext, mime := ".jpg", "image/jpeg"
	if r.URL.Query().Get("variant") == "enhanced" && ai == "ready" {
		ext, mime = ".png", "image/png"
	} else if r.URL.Query().Get("variant") == "cutout" {
		if !hasCutout {
			http.NotFound(w, r)
			return
		}
		ext, mime = cutoutExtension, "image/png"
	}
	drive, err := a.accountDrive(account, false)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer drive.Close()
	file, err := drive.Open(id + ext)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil || !stat.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", mime)
	http.ServeContent(w, r, id+ext, stat.ModTime(), file)
}

func palette(img image.Image) string {
	b := img.Bounds()
	var colors = map[[3]uint32]int{}
	var best [3]uint32
	var count int
	for row := 0; row < 20; row++ {
		for col := 0; col < 20; col++ {
			x := b.Min.X + b.Dx()*(col+10)/40
			y := b.Min.Y + b.Dy()*(row+10)/40
			r, g, bl, _ := img.At(x, y).RGBA()
			key := [3]uint32{r >> 13, g >> 13, bl >> 13}
			colors[key]++
			if colors[key] > count {
				best, count = key, colors[key]
			}
		}
	}
	c := color.RGBA{R: uint8(best[0]*32 + 16), G: uint8(best[1]*32 + 16), B: uint8(best[2]*32 + 16), A: 255}
	return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B)
}

// A guided frame uses the same dimensions and placement as the avatar layer.
func prepareCutout(data []byte, kind Kind) ([]byte, error) {
	height := 0
	switch kind.Layer {
	case "top":
		height = 552
	case "bottom":
		height = 640
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || height == 0 || cfg.Width != 880 || cfg.Height != height {
		return nil, errors.New("unexpected cutout frame")
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	opaque, ok := img.(interface{ Opaque() bool })
	if !ok || opaque.Opaque() {
		return nil, errors.New("cutout requires transparency")
	}
	// Re-encode the pixels to discard metadata and trailing bytes.
	return encodePNG(img)
}

func encodePNG(img image.Image) ([]byte, error) {
	var out bytes.Buffer
	err := png.Encode(&out, img)
	return out.Bytes(), err
}
