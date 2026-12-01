package main

import (
	"embed"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// The web front end built into the binary (copied to webfs/web by the
// build). Used when there's no web folder on disk, e.g. the Windows exe.
//
//go:embed all:webfs
var embedded embed.FS

// webFiles returns the web folder on disk if it has index.html, otherwise
// the copy built into the binary.
func webFiles(dir string) fs.FS {
	if _, err := os.Stat(filepath.Join(dir, "index.html")); err == nil {
		return os.DirFS(dir)
	}
	if sub, err := fs.Sub(embedded, "webfs/web"); err == nil {
		if _, err := fs.Stat(sub, "index.html"); err == nil {
			return sub
		}
	}
	log.Printf("web files not found in %q and none built in: the page won't load", dir)
	return os.DirFS(dir)
}

// static serves the web page so a browser can never mix code from two
// versions. index.html is always re-checked, and it points at the code
// under a per-version path (/v/<boot>/...), so after an update every file
// is fetched fresh. Versioned files can then be cached forever.
type static struct {
	root    fs.FS
	version string
	files   http.Handler
}

func newStatic(dir string, boot int64) *static {
	root := webFiles(dir)
	return &static{root: root, version: fmt.Sprint(boot), files: http.FileServer(http.FS(root))}
}

func (s *static) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch {
	case p == "/" || p == "/index.html":
		b, err := fs.ReadFile(s.root, "index.html")
		if err != nil {
			http.Error(w, "web files not found", http.StatusInternalServerError)
			return
		}
		prefix := "v/" + s.version + "/"
		html := strings.NewReplacer(
			`src="dist/`, `src="`+prefix+`dist/`,
			`href="styles.css"`, `href="`+prefix+`styles.css"`,
		).Replace(string(b))
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write([]byte(html))
	case strings.HasPrefix(p, "/v/"):
		// /v/<version>/dist/main.js -> /dist/main.js
		rest := strings.TrimPrefix(p, "/v/")
		i := strings.IndexByte(rest, '/')
		if i < 0 {
			http.NotFound(w, r)
			return
		}
		if rest[:i] == s.version {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache") // an old page asking for old code: serve current files, don't cache
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = rest[i:]
		s.files.ServeHTTP(w, r2)
	default:
		w.Header().Set("Cache-Control", "no-cache")
		s.files.ServeHTTP(w, r)
	}
}
