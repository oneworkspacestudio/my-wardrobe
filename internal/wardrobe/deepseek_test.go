package wardrobe

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

func TestDeepSeekDescribesOnlyQueuedGarments(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	if _, err = db.Exec("CREATE TABLE host_migrations(version INTEGER PRIMARY KEY, applied TEXT NOT NULL)"); err != nil {
		t.Fatal(err)
	}
	h := &apphost.Host{DB: db}
	if err = migrate(h); err != nil {
		t.Fatal(err)
	}
	photos, err := openDrive(t.TempDir(), "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { photos.Close() })
	driver := &App{h: h, drive: photos, descriptionKeys: make(map[string]string)}
	var jpg bytes.Buffer
	if err = jpeg.Encode(&jpg, image.NewGray(image.Rect(0, 0, 16, 16)), nil); err != nil {
		t.Fatal(err)
	}
	account := strings.Repeat("a", 64)
	pending := "a0000000-0000-4000-8000-000000000001"
	untouched := "a0000000-0000-4000-8000-000000000002"
	if _, err = h.DB.Exec(`INSERT INTO garments(account,id,kind,name,note,created,describe)
		VALUES(?,?,'tshirt','My name','My notes','1','queued'),(?,?,'jeans','Untouched','','2','off')`,
		account, pending, account, untouched); err != nil {
		t.Fatal(err)
	}
	root, err := driver.accountDrive(account, true)
	if err != nil {
		t.Fatal(err)
	}
	err = writePhoto(root, pending+".jpg", jpg.Bytes())
	root.Close()
	if err != nil {
		t.Fatal(err)
	}
	driver.descriptionKeys[account] = "synthetic-deepseek-key"
	calls := 0
	driver.imageClient = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Method != http.MethodPost || req.URL.String() != "https://api.deepseek.com/chat/completions" ||
			req.Header.Get("Authorization") != "Bearer synthetic-deepseek-key" {
			t.Fatal("unexpected provider request")
		}
		var body struct {
			Model    string
			Messages []struct {
				Content []struct {
					Type, Text string
					ImageURL   struct{ URL string } `json:"image_url"`
				}
			}
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body.Model != "deepseek-flash" || len(body.Messages) != 1 || len(body.Messages[0].Content) != 2 {
			t.Fatal("expected one vision request")
		}
		parts := body.Messages[0].Content
		if !strings.Contains(parts[0].Text, "T-shirt") || strings.Contains(parts[0].Text, "My notes") ||
			parts[1].Type != "image_url" || parts[1].ImageURL.URL != "data:image/jpeg;base64,"+base64.StdEncoding.EncodeToString(jpg.Bytes()) {
			t.Fatal("the request must contain the selected JPEG and garment type only")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(
			`{"choices":[{"finish_reason":"stop","message":{"content":"  Green T-shirt with\n white stripes. "}}]}`))}, nil
	})}
	if !driver.describeOne(t.Context()) || driver.describeOne(t.Context()) || calls != 1 {
		t.Fatalf("expected one queued description, got %d provider calls", calls)
	}
	var status, description, name, note string
	if err = h.DB.QueryRow("SELECT describe,photo_description,name,note FROM garments WHERE account=? AND id=?", account, pending).
		Scan(&status, &description, &name, &note); err != nil {
		t.Fatal(err)
	}
	if status != "ready" || description != "Green T-shirt with white stripes." || name != "My name" || note != "My notes" {
		t.Fatalf("unexpected result: %q %q %q %q", status, description, name, note)
	}
}
