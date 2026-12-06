package wardrobe

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestEnhancementSendsOnlySelectedPhotoAndRequiresTransparentResult(t *testing.T) {
	var original bytes.Buffer
	photo := image.NewRGBA(image.Rect(0, 0, 20, 20))
	photo.Set(10, 10, color.RGBA{70, 90, 130, 255})
	if err := jpeg.Encode(&original, photo, nil); err != nil {
		t.Fatal(err)
	}
	transparent, err := encodePNG(photo)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name      string
		data      []byte
		wantError bool
	}{
		{"transparent", transparent, false},
		{"opaque", original.Bytes(), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := &App{imageClient: &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				if r.URL.String() != "https://api.openai.com/v1/images/edits" || r.Header.Get("Authorization") != "Bearer synthetic-test-key" {
					t.Fatalf("Unexpected provider destination or missing key")
				}
				if err := r.ParseMultipartForm(1 << 20); err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(r.FormValue("prompt"), "T-shirt") || r.FormValue("background") != "transparent" {
					t.Fatal("Wrong garment type or background")
				}
				part, _, err := r.FormFile("image")
				if err != nil {
					t.Fatal(err)
				}
				defer part.Close()
				body, err := io.ReadAll(part)
				if err != nil || !bytes.Equal(body, original.Bytes()) {
					t.Fatal("Incorrect input photo")
				}
				data, err := json.Marshal(map[string]any{"data": []any{map[string]any{"b64_json": tc.data}}})
				if err != nil {
					t.Fatal(err)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data))}, nil
			})}}
			result, err := a.enhance(t.Context(), job{kind: "tshirt"}, "synthetic-test-key", original.Bytes())
			if (err != nil) != tc.wantError || (!tc.wantError && len(result) == 0) {
				t.Fatalf("Enhancement produced %d bytes, error: %v", len(result), err)
			}
		})
	}
}

func TestWardrobeRejectsUnscopedMyAccountsStorage(t *testing.T) {
	for _, candidate := range []string{"", "https://example.test/_integration/wardrobe/storage", "http://127.0.0.1:12345/_integration/clips/storage"} {
		if root, err := openDrive(t.TempDir(), "https://accounts.example.test", candidate, "test-token"); err == nil {
			root.Close()
			t.Fatalf("Accepted invalid storage guard: %s", candidate)
		}
	}
}
