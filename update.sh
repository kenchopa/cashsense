#!/usr/bin/env bash
#
# Cashsense updater (macOS / Linux).
#
# What it does, in order:
#   1. Verifies Docker Desktop is installed + running.
#   2. Checks for uncommitted / untracked local changes; if any, asks
#      to confirm they'll be discarded (the script resets to the
#      latest origin/master).
#   3. Pulls the latest code with `git fetch` + `git reset --hard
#      origin/master`.
#   4. Stops the running container gracefully (data persists in the
#      named Docker volume `cashsense_data`).
#   5. Rebuilds + restarts the image and pings the health endpoint.
#
# Safe to run repeatedly. Your data (transactions, settings,
# attachments, API keys) is NEVER touched.

set -euo pipefail

# Friendly colors, but only when stdout is an actual terminal.
if [ -t 1 ]; then
  BOLD=$'\033[1m'
  GREEN=$'\033[0;32m'
  YELLOW=$'\033[0;33m'
  RED=$'\033[0;31m'
  RESET=$'\033[0m'
else
  BOLD=''
  GREEN=''
  YELLOW=''
  RED=''
  RESET=''
fi

pause_then_exit() {
  echo ""
  read -r -p "Press Enter to close..." _ || true
  exit "${1:-0}"
}

cd "$(dirname "$0")"

echo ""
echo "${BOLD}Cashsense — update to the latest version${RESET}"
echo ""

# ---- Sanity checks -------------------------------------------------

if ! command -v git >/dev/null 2>&1; then
  echo "${RED}Git isn't installed.${RESET}"
  echo "Install it from https://git-scm.com/downloads and try again."
  pause_then_exit 1
fi

if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  echo "${RED}This folder isn't a Cashsense checkout.${RESET}"
  echo "Make sure you're running update.sh from the cashsense folder."
  pause_then_exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "${RED}Docker Desktop isn't installed.${RESET}"
  echo "Download it from https://www.docker.com/products/docker-desktop"
  echo "and run this update script again after installing."
  pause_then_exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "${RED}Docker Desktop isn't running.${RESET}"
  echo "Start Docker Desktop, wait for the whale icon to stop animating,"
  echo "then run this script again."
  pause_then_exit 1
fi

# ---- Local-change guard --------------------------------------------

UNTRACKED="$(git ls-files --others --exclude-standard)"
WORKING_DIRTY=0
git diff --quiet || WORKING_DIRTY=1
INDEX_DIRTY=0
git diff --cached --quiet || INDEX_DIRTY=1

if [ "$WORKING_DIRTY" = "1" ] || [ "$INDEX_DIRTY" = "1" ] || [ -n "$UNTRACKED" ]; then
  echo "${YELLOW}You have local changes that don't match the official version.${RESET}"
  echo "These files will be reset to the latest version (changes lost):"
  echo ""
  git status --short
  echo ""
  read -r -p "Reset everything and continue with the update? [y/N] " confirm
  case "$confirm" in
    y|Y|yes|YES) ;;
    *)
      echo ""
      echo "Aborted. Your changes have not been touched."
      pause_then_exit 0
      ;;
  esac
fi

# ---- Pull latest ---------------------------------------------------

echo ""
echo "${BOLD}→ Fetching the latest version from GitHub...${RESET}"
git fetch origin master

echo "${BOLD}→ Switching to the latest version...${RESET}"
git checkout master 2>/dev/null || git checkout -B master origin/master
git reset --hard origin/master
git clean -fd

# ---- Rebuild + restart --------------------------------------------

echo ""
echo "${BOLD}→ Stopping the running app (your data stays safe)...${RESET}"
docker compose down

echo ""
echo "${BOLD}→ Rebuilding and starting Cashsense.${RESET}"
echo "  This can take 5–10 minutes the first time. Subsequent updates are much faster."
echo ""
docker compose up -d --build

# ---- Health check --------------------------------------------------

echo ""
echo "${BOLD}→ Waiting for Cashsense to come online...${RESET}"
for i in $(seq 1 30); do
  if curl -sf http://localhost:1420/api/health >/dev/null 2>&1; then
    echo ""
    echo "${GREEN}✓ Cashsense is up.${RESET}"
    echo ""
    echo "Open ${BOLD}http://localhost:1420${RESET} in your browser."
    pause_then_exit 0
  fi
  sleep 2
done

echo ""
echo "${YELLOW}The app started but isn't responding on http://localhost:1420 yet.${RESET}"
echo "Wait a few more seconds and refresh the browser."
echo "If it still doesn't come up, run:  docker compose logs cashsense"
pause_then_exit 0
