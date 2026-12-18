#!/usr/bin/env bash
set -euo pipefail

src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
dest="${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/skill-switch"
cli="$HOME/.local/bin/skill-switch"

node --check "$src/index.js"
node --check "$src/cli.js"
node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "$src/package.json"

if [[ -e "$cli" && ! -L "$cli" ]]; then
  echo "已有同名文件，停止安装 $cli" >&2
  exit 1
fi

if [[ ! -L "$dest" && -e "$dest" ]]; then
  if [[ ! -d "$dest" || "$src/" == "$(realpath "$dest")/"* ]]; then
    echo "安装目录冲突，停止安装 $dest" >&2
    exit 1
  fi
fi

# Build a clean copy outside plugin discovery, then swap it into place.
root=$(dirname "$(dirname "$dest")")
mkdir -p "$root/plugins" "$(dirname "$cli")"
stage=$(mktemp -d "$root/.skill-switch.XXXXXXXX")
trap 'rm -r -- "$stage"' EXIT
install -m 644 "$src/package.json" "$src/package-lock.json" "$src/index.js" "$src/project.js" "$stage/"
npm ci --prefix "$stage" --omit=dev --ignore-scripts --no-audit --no-fund
install -m 755 "$src/cli.js" "$stage/cli.js"
chmod 755 "$stage"
if [[ -e "$dest" || -L "$dest" ]]; then
  # The old directory or symlink is now at $stage. Never follow the link.
  mv --exchange --no-copy -T "$stage" "$dest"
else
  mv -T "$stage" "$dest"
  trap - EXIT
fi
ln -sfnT "$dest/cli.js" "$cli"
printf '已安装 skill-switch 到 %s\n' "$dest"
