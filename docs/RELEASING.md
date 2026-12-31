# Releasing vnengine

Releases are automated via custom GitHub Actions workflows using
[Conventional Commits](https://www.conventionalcommits.org/).

## How it works

1. **Merge PRs to `main`** using conventional commit titles:
   - `feat: ...` → minor bump (0.1.0 → 0.2.0)
   - `fix: ...` → patch bump (0.1.0 → 0.1.1)
   - `feat!: ...` or `BREAKING CHANGE:` → major bump (0.1.0 → 1.0.0)
   - `docs:`, `chore:`, `ci:`, `refactor:`, `perf:` → included in changelog

2. **`version-bump.yml`** (on push to `main`):
   - Detects conventional commits since the last tag
   - Calculates the new version based on commit types
   - Updates `version` in `Cargo.toml` (workspace + all internal deps)
   - Generates `CHANGELOG.md` entry grouped by commit type
   - Opens a PR labeled `release`

3. **Merge the Release PR** → **`tag-release.yml`** creates a git tag
   (e.g. `v0.2.0`).

4. **The tag triggers `release.yml`** which builds and uploads:
   - Author kits for `windows-x64`, `windows-arm64`, `linux-x64`
   - VS Code extension (`.vsix`)

## Workflow files

| File | Trigger | Purpose |
|------|---------|---------|
| `version-bump.yml` | push to `main` | Detect commits, bump version, create Release PR |
| `tag-release.yml` | PR merged with `release` label | Create git tag |
| `release.yml` | tag push `v*` | Build kits + vsix, create GitHub Release |
| `pages.yml` | push to `main` (website changes) | Deploy site to GitHub Pages |
| `ci.yml` | push / PR | Tests, lint, license check |

## Website deployment

The static site in `website/` is automatically deployed to GitHub Pages
on every push to `main` that touches `website/`.

URL: `https://<owner>.github.io/vnengine/`

## Manual release (emergency)

If automation fails, you can still trigger a release manually:

```bash
# Update version in Cargo.toml, then:
git tag v0.2.0
git push origin v0.2.0
```

This directly triggers `release.yml`.
