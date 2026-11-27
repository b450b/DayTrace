#!/bin/sh
set -eu

if [ "$#" -ne 0 ]; then
  echo "Usage: $0" >&2
  exit 2
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
node_path=${DAYTRACE_NODE:-$(command -v node || true)}
case "$node_path" in
  /*) ;;
  *) echo "Set DAYTRACE_NODE to the absolute path of Node.js." >&2; exit 1 ;;
esac
if [ ! -f "$node_path" ] || [ ! -x "$node_path" ]; then
  echo "Node.js is missing or not executable: $node_path" >&2
  exit 1
fi
case "$("$node_path" --version 2>/dev/null)" in
  v[0-9]*.[0-9]*.[0-9]*) ;;
  *) echo "The selected interpreter is not Node.js: $node_path" >&2; exit 1 ;;
esac
exec "$node_path" "$script_dir/register.mjs" uninstall
