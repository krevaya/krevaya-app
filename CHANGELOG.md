# Changelog

Notable changes to Krevaya, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Webhooks: send finished files and a caption from the Download dialog to your scheduler, an automation
  tool such as n8n, or your own script. Off until you set `WEBHOOKS=true`. See
  [integrations](docs/integrations.md#webhooks).

### Changed

- The API log no longer lists the address of every outgoing request, since those can contain keys.
- Photos added from links are fetched directly, not through `HTTP_PROXY`.

### Fixed

- A photo link whose host can't be reached fails that one copy instead of the whole batch.

### Security

- With `REMOTE_IMAGES=true`, photo links could reach shared address space (100.64.0.0/10, used by some VPNs
  and clouds), and a DNS answer that changed after the check could point the download at a private address.

## [0.2.0] - 2026-12-07

### Added

- Ready-made server and webapp images for amd64 and arm64 on the GitHub Container Registry, published
  with every release. See [install](docs/install.md#ready-made-images).
- Backup files can carry a picture of each page and each visible element, so other programs can rebuild a
  design faithfully. Older servers ignore the extra block, and the format version stays 1. See
  [the file format](docs/file-format.md).
- [Railway guide](docs/railway.md): services, variables, the `/data` volume, the first-run seed, backups
  and costs.

### Fixed

- The webapp container looks the server up while running instead of once at start. It no longer
  crash-loops when the server isn't reachable yet, and it no longer answers 502 after a redeploy moves
  the server. `API_UPSTREAM` must now be an IP address or a name DNS answers.
- The server image no longer declares a `VOLUME`, which some hosts (Railway among them) refuse to build.
  Compose still mounts its own volume at `/data`.

## [0.1.0] - 2026-11-10

First public release.

- Browser design editor with templates, 23 preset sizes and custom sizes, text styles, curved text, shapes,
  icons, emoji, stickers and QR codes
- Photo tools: crop, frames, filters, background removal and enlarging, both running in the browser
- Animations, page transitions, built-in sounds, voiceover recording and a present mode with speaker notes
- Share links to view, comment or edit, live cursors, pinned comments and named versions
- Downloads as PNG, JPG, SVG, PDF (with print bleed and crop marks), MP4, WebM and GIF, plus a documented
  backup format
- Copies from a spreadsheet, a REST API with personal tokens, and an MCP server for AI assistants
- Docker compose and plain-server installs, with fonts, icons and the cut-out model bundled

[Unreleased]: https://github.com/krevaya/krevaya-app/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/krevaya/krevaya-app/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/krevaya/krevaya-app/releases/tag/v0.1.0
