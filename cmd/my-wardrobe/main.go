package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/oneworkspacestudio/my-wardrobe/internal/wardrobe"
	"github.com/oneworkspacestudio/my-wardrobe/internal/webui"
	"github.com/oneworkspacestudio/one-workspace/pkg/apphost"
)

var version = "0.1.0-preview.3"

func run() error {
	hasData := false
	for _, arg := range os.Args[1:] {
		hasData = hasData || arg == "--data" || strings.HasPrefix(arg, "--data=")
	}
	if !hasData {
		root, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		os.Args = append(os.Args, "--data", filepath.Join(root, "OneWorkspace", "Wardrobe"))
	}
	return apphost.Main(apphost.Config{
		ID: "wardrobe", Name: "My Wardrobe", Version: version, Listen: "127.0.0.1:9051", MediaCapture: true,
		RestoreFiles: []string{"image-provider.json", "deepseek-provider.json", "photos"},
	}, webui.Files(), func(h *apphost.Host) (apphost.Application, error) {
		root := os.Getenv("MYWARDROBE_DRIVE_ROOT")
		if root == "" {
			if h.Config.Issuer != "" {
				return nil, errors.New("MyAccounts mode needs the Workspace My Drive storage integration")
			}
			root = filepath.Join(h.Config.Data, "photos")
		}
		h.BackupPaths = append(h.BackupPaths, "photos")
		return wardrobe.New(h, root, os.Getenv("MYWARDROBE_DRIVE_GUARD_URL"), os.Getenv("MYWARDROBE_DRIVE_GUARD_TOKEN"))
	})
}

func main() {
	if err := run(); err != nil {
		apphost.Report(err)
		os.Exit(1)
	}
}
