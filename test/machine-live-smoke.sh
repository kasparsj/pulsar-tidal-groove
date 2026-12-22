#!/bin/bash
set -eu
source_dir=$(cd "$(dirname "$0")/.." && pwd -P)
export TIDAL_WORKSPACE_ROOT=$(cd "$source_dir/.." && pwd -P)
profile=$(mktemp -d "${TMPDIR:-/tmp}/groove-machine.XXXXXXXX")
trap 'rm -rf "$profile"' EXIT
profile=$(cd "$profile" && pwd -P)
mkdir -p "$profile/.pulsar/packages"
touch "$profile/.groove-disposable"
echo '"*": {}' > "$profile/.pulsar/config.cson"
# Follow source symlinks into a private copy. Refuse an alias before modifying metadata.
cp -RL "$HOME/.pulsar/packages/tidalcycles" "$profile/.pulsar/packages/"
package_manifest="$profile/.pulsar/packages/tidalcycles/package.json"
test -f "$package_manifest" && test ! -L "$package_manifest"
test "$(realpath "$package_manifest")" = "$package_manifest"
# Test mode has no deferred-activation events until a test dispatches them.
# Load the copied package eagerly, preserving the installed implementation.
node -e 'const fs=require("fs"),file=process.argv[1],data=JSON.parse(fs.readFileSync(file));delete data.activationCommands;fs.writeFileSync(file,JSON.stringify(data))' "$profile/.pulsar/packages/tidalcycles/package.json"
export GHC_ENVIRONMENT="$HOME/.ghc/aarch64-darwin-9.6.7/environments/default"
export GROOVE_GHCI="$(command -v ghci)"
export HOME="$profile" TMPDIR="$profile/" ATOM_HOME="$profile/.pulsar" PULSAR_HOME="$profile/.pulsar"
pulsar --test "$source_dir/test/machine-live-spec.js"
