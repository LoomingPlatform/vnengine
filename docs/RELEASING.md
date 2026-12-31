# Releasing vnengine

Releases are fully automated via [release-plz](https://github.com/MarcoIeni/release-plz)
and [Conventional Commits](https://www.conventionalcommits.org/).

## How it works

1. **Merge PRs to `main`** using conventional commit titles:
   - `feat: ...` → minor bump (0.1.0 → 0.2.0)
   - `fix: ...` → patch bump (0.1.0 → 0.1.1)
   - `feat!: ...` or `BREAKING CHANGE:` footer → major bump (0.1.0 → 1.0.0)
   - `docs:`, `chore:`, `ci:`, `refactor:`, `perf:` → included in changelog

2. **release-plz opens/updates a Release PR** that:
   - Bumps `version` in all `Cargo.toml` files (workspace-aware)
   - Updates `CHANGELOG.md` with the merged commits
   - Updates internal dependency versions

3. **Merge the Release PR** → release-plz creates a git tag (e.g. `v0.2.0`)
   and a GitHub Release.

4. **The tag triggers `release.yml`** which builds and uploads:
   - Author kits for `windows-x64`, `windows-arm64`, `linux-x64`
   - VS Code extension (`.vsix`)

## Website deployment

The static site in `website/` is automatically deployed to GitHub Pages
on every push to `main` that touches `website/` (see `pages.yml`).

URL: `https://<owner>.github.io/vnengine/`

## Manual release (emergency)

If automation fails, you can still trigger a release manually:

```bash
git tag v0.2.0
git push origin v0.2.0
```

This directly triggers `release.yml` without going through release-plz.
