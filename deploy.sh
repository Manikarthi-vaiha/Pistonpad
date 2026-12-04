#!/usr/bin/env bash
set -e

VPS="root@187.126.120.115"
REMOTE="/opt/pistonpad"

echo "→ Syncing files to VPS..."
rsync -avz \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='.next' \
  --exclude='.env*' \
  --exclude='docker-compose.override.yml' \
  --exclude='.claude' \
  ./ "$VPS:$REMOTE/"

echo "→ Building and restarting app on VPS..."
ssh "$VPS" "cd $REMOTE && docker compose build --no-cache app && docker compose up -d --force-recreate app"

echo "✓ Deploy complete."
