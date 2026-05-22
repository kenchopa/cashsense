# Cashsense — getting started

A lightweight, local-first finance app. Runs in Docker so it works the
same on macOS, Windows, and Linux. Nothing leaves your machine unless
you explicitly turn on AI features and paste a key.

## One-time setup

1. Install **Docker Desktop** if you don't have it already:
   - macOS / Windows: <https://www.docker.com/products/docker-desktop>
   - Linux: install `docker` + `docker compose` from your distro's packages.

2. Open Docker Desktop and wait for the whale icon in the menu bar /
   system tray to stop animating — that means Docker is ready.

## Starting Cashsense

From this folder, open a terminal and run:

```bash
docker compose up -d
```

The first run takes 5–10 minutes (it builds the image). After that
it's instant. When it finishes, open your browser to:

> <http://localhost:1420>

That's it. Cashsense will be there every time you turn your computer
on, until you run `docker compose down`.

## Stopping it

```bash
docker compose stop      # pause; keeps your data
docker compose down      # stop + remove the container; keeps your data
docker compose down -v   # stop AND ERASE all data (be careful)
```

Your transactions, settings, and attachments live in a Docker volume
called `cashsense_data` — they survive `down` but not `down -v`.

## Updating to the latest version

There's a script that does the whole thing for you — pulls the latest
code, rebuilds, restarts. Your data is never touched.

**macOS**: double-click `update.command` in this folder. (Terminal will
open, run the update, and stay open until you press Enter.)

**Windows**: double-click `update.bat`.

**Linux** (or anyone who'd rather use a terminal): run `./update.sh`
from this folder.

If you have local edits to any files in this folder, the script will
warn you before discarding them — say `n` to bail out and back the
changes up first.

If for any reason the scripts don't work, the manual equivalent is:

```bash
git fetch origin master
git reset --hard origin/master
docker compose down
docker compose up -d --build
```

## Optional: AI feedback + receipt scanning

These features need an API key from either Anthropic or OpenAI:

1. Open Cashsense, go to **Settings → AI provider**.
2. Pick **Anthropic API** or **OpenAI API** from the dropdown.
3. Paste your API key and hit **Save key**.
4. Flip on **AI feedback** and/or **Scanning** in the sections below.

> The third provider option, **Claude Code (local)**, is *not* supported
> inside Docker — it requires the `claude` CLI which can't be
> authenticated inside a container. Pick one of the API options instead.

## What's stored where

- **SQLite database** + attachments: in the `cashsense_data` Docker volume.
  Inspect with: `docker run --rm -v cashsense_data:/data alpine ls /data`
- **API keys**: in `/data/secrets/ai.json` inside the volume,
  chmod 0600. Never returned to the browser.

## Backups

Copy the volume to your machine:

```bash
docker run --rm -v cashsense_data:/data -v "$PWD":/backup alpine \
  tar czf /backup/cashsense-backup-$(date +%Y%m%d).tar.gz -C /data .
```

Restore:

```bash
docker run --rm -v cashsense_data:/data -v "$PWD":/backup alpine \
  sh -c 'cd /data && tar xzf /backup/cashsense-backup-*.tar.gz'
```

## Troubleshooting

- **"Port 1420 already in use"**: edit `docker-compose.yml`, change
  `"1420:1420"` to `"8080:1420"` (or any free port), then open
  http://localhost:8080.
- **Page won't load**: `docker compose logs -f cashsense`. The most
  common cause is the first-run schema setup taking a few extra seconds.
- **Scanner / AI feedback says "not configured"**: re-check Settings →
  AI provider. Make sure the dropdown is set to Anthropic or OpenAI and
  you saved a key (the field clears after save — that's expected).
