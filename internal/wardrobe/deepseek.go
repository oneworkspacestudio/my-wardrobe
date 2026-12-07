package wardrobe

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

func (a *App) queueDescription(w http.ResponseWriter, r *http.Request) {
	a.mutate.Lock()
	defer a.mutate.Unlock()
	account, id := accountKey(apphost.Current(r).User), r.PathValue("id")
	if a.descriptionKey(account) == "" {
		apphost.Problem(w, 409, "Add your DeepSeek API key in Settings")
		return
	}
	result, err := a.h.DB.ExecContext(r.Context(), `UPDATE garments SET describe='queued'
		WHERE account=? AND id=? AND deleted=0 AND describe IN ('off','failed','interrupted','disabled')`, account, id)
	if a.updated(w, result, err) {
		wake(a.aiWake)
		apphost.JSON(w, 202, map[string]bool{"queued": true})
	}
}

func (a *App) claimDescription(ctx context.Context) (job, string, bool) {
	a.h.Freeze.RLock()
	defer a.h.Freeze.RUnlock()
	a.mutate.Lock()
	defer a.mutate.Unlock()
	var j job
	err := a.h.DB.QueryRowContext(ctx, `UPDATE garments SET describe='working'
		WHERE (account,id) = (SELECT account,id FROM garments WHERE deleted=0 AND describe='queued' ORDER BY created LIMIT 1)
		RETURNING account,id,kind`).Scan(&j.account, &j.id, &j.kind)
	return j, a.descriptionKey(j.account), err == nil
}

func (a *App) describeOne(ctx context.Context) bool {
	j, key, ok := a.claimDescription(ctx)
	if !ok {
		return false
	}
	status, result := "disabled", ""
	if key != "" {
		status = "failed"
		if original, err := a.readOriginal(j); err == nil {
			result, err = a.describePhoto(ctx, j, key, original)
			if err == nil {
				status = "ready"
			}
		}
	}
	if ctx.Err() != nil {
		return false
	}
	a.h.Freeze.RLock()
	defer a.h.Freeze.RUnlock()
	a.mutate.Lock()
	defer a.mutate.Unlock()
	_, err := a.h.DB.ExecContext(ctx, `UPDATE garments SET describe=?,photo_description=?
		WHERE account=? AND id=? AND kind=? AND deleted=0 AND describe='working'`, status, result, j.account, j.id, j.kind)
	return err == nil
}

func (a *App) describePhoto(ctx context.Context, j job, key string, original []byte) (string, error) {
	kind, ok := kindFor(j.kind)
	if !ok || len(original) == 0 || len(original) > maxPhoto {
		return "", errors.New("garment photo unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	body, err := json.Marshal(map[string]any{
		"model": "deepseek-flash", "max_tokens": 120, "thinking": map[string]string{"type": "disabled"},
		"messages": []any{map[string]any{"role": "user", "content": []any{
			map[string]string{"type": "text", "text": "Write one brief wardrobe description of the " + kind.Label +
				" in the photo. Mention visible colour, pattern and distinguishing details. Describe only the garment. Avoid guesses about its brand, material or size. Return one sentence of plain text, without headings or quotation marks."},
			map[string]any{"type": "image_url", "image_url": map[string]string{
				"url": "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(original),
			}},
		}}},
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.deepseek.com/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	res, err := a.imageClient.Do(req)
	if err != nil {
		return "", errors.New("DeepSeek connection failed or timed out")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", errors.New("DeepSeek rejected the photo description request")
	}
	var response struct {
		Choices []struct {
			Finish  string `json:"finish_reason"`
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&response); err != nil ||
		len(response.Choices) != 1 || response.Choices[0].Finish != "stop" {
		return "", errors.New("DeepSeek returned no complete description")
	}
	clean := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, response.Choices[0].Message.Content)
	description := strings.Join(strings.Fields(clean), " ")
	if length := []rune(description); len(length) > 320 {
		description = string(length[:319]) + "…"
	}
	if description == "" {
		return "", errors.New("DeepSeek returned an empty description")
	}
	return description, nil
}
