package wardrobe

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"os"
	"regexp"
	"sync"
	"time"

	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

const schema = `
CREATE TABLE garments (
 account TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#677f73',
 created TEXT NOT NULL, scan TEXT NOT NULL DEFAULT 'queued',
 ai TEXT NOT NULL DEFAULT 'off', deleted INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (account,id)
);
CREATE INDEX wardrobe_jobs ON garments (deleted, scan, ai, created);
CREATE TABLE outfit (
 account TEXT PRIMARY KEY, top TEXT NOT NULL, bottom TEXT NOT NULL, dress TEXT NOT NULL, tone TEXT NOT NULL
);
`

const photoCutoutSchema = `
ALTER TABLE garments ADD COLUMN cutout_kind TEXT NOT NULL DEFAULT '';
CREATE TABLE preferences (
 account TEXT PRIMARY KEY, photo_cutouts INTEGER NOT NULL CHECK(photo_cutouts IN (0,1))
);
`

const photoDescriptionSchema = `
ALTER TABLE garments ADD COLUMN describe TEXT NOT NULL DEFAULT 'off';
ALTER TABLE garments ADD COLUMN photo_description TEXT NOT NULL DEFAULT '';
CREATE INDEX wardrobe_descriptions ON garments (deleted, describe, created);
`

func migrate(h *apphost.Host) error {
	var current int
	if err := h.DB.QueryRow("SELECT coalesce(max(version),0) FROM host_migrations").Scan(&current); err != nil {
		return err
	}
	migrations := []string{schema, photoCutoutSchema, photoDescriptionSchema}
	if current > len(migrations) {
		return errors.New("app data needs a newer executable; restore a compatible backup to downgrade")
	}
	for index, migration := range migrations {
		version := index + 1
		if current >= version {
			continue
		}
		if err := h.Migrate(version, migration); err != nil {
			return err
		}
	}
	return nil
}

var idPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
var colorPattern = regexp.MustCompile(`^#[a-fA-F0-9]{6}$`)

type Kind struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Layer string `json:"layer"`
}

var kinds = []Kind{
	{"tshirt", "T-shirt", "top"}, {"shirt", "Shirt", "top"}, {"jumper", "Jumper", "top"},
	{"hoodie", "Hoodie", "top"}, {"blouse", "Blouse", "top"}, {"jacket", "Jacket", "top"},
	{"jeans", "Jeans", "bottom"}, {"trousers", "Trousers", "bottom"}, {"shorts", "Shorts", "bottom"},
	{"skirt", "Skirt", "bottom"}, {"dress", "Dress", "dress"}, {"coat", "Coat", "dress"},
	{"shoes", "Shoes", "other"}, {"accessory", "Accessory", "other"}, {"other", "Other", "other"},
}

func kindFor(id string) (Kind, bool) {
	for _, kind := range kinds {
		if kind.ID == id {
			return kind, true
		}
	}
	return Kind{}, false
}

type Garment struct {
	ID               string `json:"id"`
	Kind             string `json:"kind"`
	Name             string `json:"name"`
	Note             string `json:"note"`
	Color            string `json:"color"`
	Created          string `json:"created"`
	Scan             string `json:"scan"`
	AI               string `json:"ai"`
	HasCutout        bool   `json:"hasCutout"`
	Describe         string `json:"describe"`
	PhotoDescription string `json:"photoDescription"`
}

type Outfit struct {
	Top    string `json:"top"`
	Bottom string `json:"bottom"`
	Dress  string `json:"dress"`
	Tone   string `json:"tone"`
}

type App struct {
	h                        *apphost.Host
	drive                    *os.Root
	guardURL, guardToken     string
	guardClient, imageClient *http.Client
	mutate                   sync.Mutex
	credentials              sync.RWMutex
	keys                     map[string]string
	descriptionKeys          map[string]string
	keyPath                  string
	descriptionKeyPath       string
	scanWake, aiWake         chan struct{}
}

func New(h *apphost.Host, drive, guardURL, guardToken string) (*App, error) {
	if err := migrate(h); err != nil {
		return nil, err
	}
	root, err := openDrive(drive, h.Config.Issuer, guardURL, guardToken)
	if err != nil {
		return nil, err
	}
	h.CloseHooks = append(h.CloseHooks, root.Close)
	a := &App{
		h: h, drive: root, guardURL: guardURL, guardToken: guardToken,
		guardClient: boundedClient(8 * time.Second), imageClient: boundedClient(160 * time.Second),
		keyPath:            h.Config.Data + string(os.PathSeparator) + "image-provider.json",
		descriptionKeyPath: h.Config.Data + string(os.PathSeparator) + "deepseek-provider.json",
		keys:               map[string]string{}, descriptionKeys: map[string]string{},
		scanWake: make(chan struct{}, 1), aiWake: make(chan struct{}, 1),
	}
	if err := apphost.LoadPrivateSetting(a.keyPath, &a.keys); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if a.keys == nil {
		a.keys = map[string]string{}
	}
	if err := apphost.LoadPrivateSetting(a.descriptionKeyPath, &a.descriptionKeys); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	h.BackupPaths = append(h.BackupPaths, "image-provider.json", "deepseek-provider.json")
	// A provider call interrupted by a process exit may already have incurred a charge.
	// Ask the user before issuing it again. Local scans can safely resume.
	if _, err := h.DB.Exec(`UPDATE garments SET scan='queued' WHERE scan='working';
		UPDATE garments SET ai='interrupted' WHERE ai='working';
		UPDATE garments SET describe='interrupted' WHERE describe='working';`); err != nil {
		return nil, err
	}
	for pattern, fn := range map[string]http.HandlerFunc{
		"GET /api/wardrobe": a.state, "POST /api/garments": a.add,
		"PUT /api/garments/{id}": a.edit, "DELETE /api/garments/{id}": a.remove,
		"GET /api/garments/{id}/photo": a.photo, "POST /api/garments/{id}/enhance": a.queueAI,
		"POST /api/garments/{id}/describe": a.queueDescription,
		"PUT /api/outfit":                  a.putOutfit, "PUT /api/provider": a.setKey,
		"PUT /api/preferences": a.putPreferences,
	} {
		h.Mux.HandleFunc(pattern, h.Require(fn))
	}
	return a, nil
}

func boundedClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errors.New("unexpected upstream redirect")
		},
	}
}

func (a *App) state(w http.ResponseWriter, r *http.Request) {
	account := accountKey(apphost.Current(r).User)
	items := []Garment{}
	rows, err := a.h.DB.QueryContext(r.Context(), `SELECT id,kind,name,note,color,created,scan,ai,cutout_kind=kind,describe,photo_description
		FROM garments WHERE account=? AND deleted=0 ORDER BY created DESC,id`, account)
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var g Garment
		if err = rows.Scan(&g.ID, &g.Kind, &g.Name, &g.Note, &g.Color, &g.Created, &g.Scan, &g.AI, &g.HasCutout, &g.Describe, &g.PhotoDescription); err != nil {
			a.h.DBError(w, err)
			return
		}
		items = append(items, g)
	}
	if err := rows.Err(); err != nil {
		a.h.DBError(w, err)
		return
	}
	rows.Close()
	outfit := Outfit{Tone: "warm"}
	err = a.h.DB.QueryRowContext(r.Context(), "SELECT top,bottom,dress,tone FROM outfit WHERE account=?", account).
		Scan(&outfit.Top, &outfit.Bottom, &outfit.Dress, &outfit.Tone)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		a.h.DBError(w, err)
		return
	}
	var photoCutouts bool
	err = a.h.DB.QueryRowContext(r.Context(), "SELECT photo_cutouts FROM preferences WHERE account=?", account).Scan(&photoCutouts)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		a.h.DBError(w, err)
		return
	}
	apphost.JSON(w, 200, map[string]any{
		"photoCutouts": photoCutouts, "garments": items, "kinds": kinds, "outfit": outfit,
		"aiConfigured": a.key(account) != "", "deepseekConfigured": a.descriptionKey(account) != "", "drive": a.guardURL != "",
		"workspace": a.h.Config.WorkspaceURL,
	})
}

func (a *App) putPreferences(w http.ResponseWriter, r *http.Request) {
	var in struct {
		PhotoCutouts *bool `json:"photoCutouts"`
	}
	if !apphost.Decode(w, r, &in) {
		return
	}
	if in.PhotoCutouts == nil {
		apphost.Problem(w, 400, "Choose whether to use photo cutouts")
		return
	}
	account := accountKey(apphost.Current(r).User)
	if _, err := a.h.DB.ExecContext(r.Context(), `INSERT INTO preferences(account,photo_cutouts) VALUES(?,?)
		ON CONFLICT(account) DO UPDATE SET photo_cutouts=excluded.photo_cutouts`, account, *in.PhotoCutouts); err != nil {
		a.h.DBError(w, err)
		return
	}
	apphost.JSON(w, 200, in)
}

func (a *App) edit(w http.ResponseWriter, r *http.Request) {
	var in struct{ Name, Kind, Note, Color string }
	if !apphost.Decode(w, r, &in) {
		return
	}
	kind, ok := kindFor(in.Kind)
	if !ok || !colorPattern.MatchString(in.Color) {
		apphost.Problem(w, 400, "Choose a garment type and colour")
		return
	}
	name, note, ok := description(kind, in.Name, in.Note)
	if !ok {
		apphost.Problem(w, 400, "Use a shorter name or description")
		return
	}
	a.mutate.Lock()
	defer a.mutate.Unlock()
	ctx := r.Context()
	account, id := accountKey(apphost.Current(r).User), r.PathValue("id")
	tx, err := a.h.DB.BeginTx(ctx, nil)
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE garments SET kind=?,name=?,note=?,color=?,scan='ready',
		describe=CASE WHEN kind<>? THEN 'off' ELSE describe END,
		photo_description=CASE WHEN kind<>? THEN '' ELSE photo_description END
		WHERE account=? AND id=? AND deleted=0`, kind.ID, name, note, in.Color, kind.ID, kind.ID, account, id)
	if !a.updated(w, result, err) {
		return
	}
	_, err = tx.ExecContext(ctx, `UPDATE outfit SET
		top=CASE WHEN top=? AND ?!='top' THEN '' ELSE top END,
		bottom=CASE WHEN bottom=? AND ?!='bottom' THEN '' ELSE bottom END,
		dress=CASE WHEN dress=? AND ?!='dress' THEN '' ELSE dress END WHERE account=?`,
		id, kind.Layer, id, kind.Layer, id, kind.Layer, account)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	apphost.JSON(w, 200, map[string]bool{"saved": true})
}

func (a *App) updated(w http.ResponseWriter, result sql.Result, err error) bool {
	if err != nil {
		a.h.DBError(w, err)
		return false
	}
	n, err := result.RowsAffected()
	if err != nil {
		a.h.DBError(w, err)
		return false
	}
	if n == 0 {
		apphost.Problem(w, 404, "That garment is unavailable")
		return false
	}
	return true
}

func (a *App) remove(w http.ResponseWriter, r *http.Request) {
	a.mutate.Lock()
	defer a.mutate.Unlock()
	ctx := r.Context()
	account, id := accountKey(apphost.Current(r).User), r.PathValue("id")
	tx, err := a.h.DB.BeginTx(ctx, nil)
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, "UPDATE garments SET deleted=1,name='',note='' WHERE account=? AND id=?", account, id)
	if !a.updated(w, result, err) {
		return
	}
	_, err = tx.ExecContext(ctx, `UPDATE outfit SET top=CASE WHEN top=? THEN '' ELSE top END,
		bottom=CASE WHEN bottom=? THEN '' ELSE bottom END, dress=CASE WHEN dress=? THEN '' ELSE dress END WHERE account=?`,
		id, id, id, account)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	wake(a.scanWake)
	apphost.JSON(w, 200, map[string]bool{"removed": true})
}

func (a *App) putOutfit(w http.ResponseWriter, r *http.Request) {
	var in Outfit
	if !apphost.Decode(w, r, &in) {
		return
	}
	if (in.Dress != "" && (in.Top != "" || in.Bottom != "")) ||
		(in.Tone != "light" && in.Tone != "warm" && in.Tone != "deep") {
		apphost.Problem(w, 400, "Choose a valid outfit and avatar")
		return
	}
	a.mutate.Lock()
	defer a.mutate.Unlock()
	account := accountKey(apphost.Current(r).User)
	for layer, id := range map[string]string{"top": in.Top, "bottom": in.Bottom, "dress": in.Dress} {
		if id == "" {
			continue
		}
		var name string
		err := a.h.DB.QueryRowContext(r.Context(), "SELECT kind FROM garments WHERE account=? AND id=? AND deleted=0", account, id).Scan(&name)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			a.h.DBError(w, err)
			return
		}
		if kind, ok := kindFor(name); !ok || kind.Layer != layer {
			apphost.Problem(w, 400, "That garment is unavailable for this slot")
			return
		}
	}
	_, err := a.h.DB.ExecContext(r.Context(), `INSERT INTO outfit VALUES(?,?,?,?,?)
		ON CONFLICT(account) DO UPDATE SET top=excluded.top,bottom=excluded.bottom,dress=excluded.dress,tone=excluded.tone`,
		account, in.Top, in.Bottom, in.Dress, in.Tone)
	if err != nil {
		a.h.DBError(w, err)
		return
	}
	apphost.JSON(w, 200, in)
}

func wake(channel chan struct{}) {
	select {
	case channel <- struct{}{}:
	default:
	}
}

func (a *App) Run(ctx context.Context) error {
	var workers sync.WaitGroup
	workers.Go(func() { a.scanLoop(ctx) })
	workers.Go(func() { a.aiLoop(ctx) })
	workers.Wait()
	return nil
}
