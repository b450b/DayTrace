#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 EXTENSION_ID" >&2
  exit 2
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
node_path=${DAYTRACE_NODE:-$(command -v node || true)}
case "$node_path" in
  /*) ;;
  *) echo "Node.js 22+ is required; set DAYTRACE_NODE to its absolute path." >&2; exit 1 ;;
esac
if [ ! -f "$node_path" ] || [ ! -x "$node_path" ]; then
  echo "Node.js is missing or not executable: $node_path" >&2
  exit 1
fi
case "$("$node_path" --version 2>/dev/null)" in
  v[0-9]*.[0-9]*.[0-9]*) ;;
  *) echo "The selected interpreter is not Node.js: $node_path" >&2; exit 1 ;;
esac
exec "$node_path" "$script_dir/register.mjs" install "$1" "$node_path"
