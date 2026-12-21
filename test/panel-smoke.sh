#!/bin/bash
set -eu
source_dir=$(cd "$(dirname "$0")/.." && pwd -P)
profile=$(mktemp -d "${TMPDIR:-/tmp}/groove-panel.XXXXXXXX")
trap 'rm -rf "$profile"' EXIT
profile=$(cd "$profile" && pwd -P)
mkdir -p "$profile/.pulsar/packages"
touch "$profile/.groove-disposable"
echo '"*": {}' > "$profile/.pulsar/config.cson"
export HOME="$profile" TMPDIR="$profile/" ATOM_HOME="$profile/.pulsar" PULSAR_HOME="$profile/.pulsar"
pulsar --test "$source_dir/test/arrangement-panel-spec.js"
