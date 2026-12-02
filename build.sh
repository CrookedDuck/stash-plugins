#!/usr/bin/env bash
# Rebuilds dist/: one zip per plugin folder plus index.yml, the manifest Stash reads.
# Add https://raw.githubusercontent.com/CrookedDuck/stash-plugins/main/dist/index.yml
# in Stash under Settings > Plugins > Available Plugins > Add Source.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir dist
: > dist/index.yml
for dir in plugins/*/; do
  # Stash takes the plugin ID from the manifest's file name, not the folder name.
  ymls=("$dir"*.yml)
  [ -f "${ymls[0]}" ] || continue
  if [ "${#ymls[@]}" -ne 1 ]; then echo "skipping $dir: expected one .yml, found ${#ymls[@]}" >&2; continue; fi
  yml="${ymls[0]}"; id=$(basename "$yml" .yml)
  name=$(sed -n 's/^name: *//p' "$yml")
  desc=$(sed -n 's/^description: *//p' "$yml")
  ver=$(sed -n 's/^version: *//p' "$yml")
  (cd "$dir" && TZ=UTC zip -qrX "../../dist/$id.zip" . )
  sha=$(sha256sum "dist/$id.zip" | cut -d' ' -f1)
  date=$(git log -1 --format=%cd --date=format:'%Y-%m-%d %H:%M:%S' -- "$dir" 2>/dev/null || date -u '+%Y-%m-%d %H:%M:%S')
  cat >> dist/index.yml <<YML
- id: $id
  name: $name
  metadata:
    description: $desc
  version: $ver
  date: "$date"
  path: $id.zip
  sha256: $sha
YML
done
cat dist/index.yml
