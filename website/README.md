# vnengine website

Static website for the vnengine project. No build step — plain HTML/CSS/JS.

## Pages

| File | Description |
|------|-------------|
| `index.html` | Landing page: hero, showcase, features, quick start |
| `docs.html` | Documentation hub with DSL reference summary + sidebar nav |
| `tutorials.html` | Step-by-step tutorials (quickstart, browser publishing, troubleshooting) |
| `videos.html` | Video tutorials page (placeholders for future content) |

## Local development

Serve the directory with any static file server:

```bash
python -m http.server 8000 --directory website
```

Then open http://localhost:8000/.

## Deployment

The site is automatically deployed to **GitHub Pages** on every push to `main`
that modifies `website/` (see `.github/workflows/pages.yml`).

URL: `https://loomingplatform.github.io/vnengine/`

To deploy elsewhere, upload the contents of `website/` to any static host
(Netlify, Vercel, S3, nginx…). No server-side runtime required.

The `assets/` directory contains screenshots from the `demo/` project.
To update them, copy new images from `demo/images/`.
