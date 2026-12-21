#!/bin/bash
set -eu
source_dir=$(cd "$(dirname "$0")/.." && pwd -P)
profile=$(mktemp -d "${TMPDIR:-/tmp}/groove-profile.XXXXXXXX")
trap 'rm -rf "$profile"' EXIT
profile=$(cd "$profile" && pwd -P)
mkdir -p "$profile/.pulsar/packages" "$profile/archive"
touch "$profile/.groove-disposable"
echo '"*": {}' > "$profile/.pulsar/config.cson"
cd "$source_dir"
npm pack --offline --no-update-notifier --ignore-scripts --cache "$profile/npm-cache" --pack-destination "$profile/archive"
archive="$profile/archive/pulsar-tidal-groove-0.1.0-alpha.1.tgz"
shasum -a 256 "$archive"
tar -tzf "$archive"
tar -xzf "$archive" -C "$profile/archive"
export GROOVE_PACKAGE="$profile/archive/package"
export HOME="$profile" TMPDIR="$profile/" ATOM_HOME="$profile/.pulsar" PULSAR_HOME="$profile/.pulsar"
pulsar --test "$source_dir/test/offline-spec.js"
