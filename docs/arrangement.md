# Arrangement

The grid displays all written windows and scheduled runs, including those outside the current loop. Select or inspect a phrase independently of the playhead. Follow keeps the live phase in view. Home selects the current phase, arrow keys navigate lanes and phrases, and the zoom and sizing controls adjust the grid. Source is available only through a trusted composition provider.

The live detail panel distinguishes written and performed onsets in the current cycle. These are pattern samples and do not establish that audio was produced. Its controls show the current XY values and anchor, the scheduled and effective anchor, protection, overrides, off tracks and stopped state.

The XY pad or anchor selector submits a control update. Reset returns the controls to their composition-defined defaults. Seek accepts a cycle within the shown bounds. A finite score accepts the endpoint, a repeat accepts zero through length minus one, and an explicit loop accepts its start through the final cycle before its end. Seek within a repeat preserves the current repeat count. Submission, pending result and observed feedback are displayed separately. A busy scheduler or stale command is rejected and an uncertain result is never retried automatically.

## Optional verified metadata

A composition can register a provider before connecting or enabling auto-connect by calling the activated package's `registerArrangement(provider)`. The provider may implement:

- `score(frame)` to return a version-1 score with the same title, lane IDs, length, bands and run boundaries as the validated frame, plus verified phrases, notation, occurrences, revision and finite-only manual cues.
- `sourceLine(ref)` to return verified source text for a file label, one-based line and SHA-256 reference.

The composition owns the provider and verifies authored file identity before returning metadata or source. Groove never interprets a frame path or executes a source reference. Without enrichment, spans retain their verified structure and unknown authored content. Changed or unavailable source clears its display.

## Local publisher protocol

A private boot-owned publisher prepares `~/.pulsar-tidal-groove/<PID>/`. The `boot` file contains four space-separated words `<bootNonce> <tidalUnit> <tidalCoreUnit> link-v1`. Groove checks the existing interpreter process chain and exact loaded unit IDs. The remaining slots reside in the boot-specific directory `~/.pulsar-tidal-groove/<PID>/<bootNonce>/`.

- `claim` contains an exclusive fresh challenge (32 lowercase hexadecimal characters).
- `selection` contains six space-separated words `<bootNonce> <challenge> <sessionToken> <heartbeatCounter> <controls|observe> <capabilityEpoch>`.
- `heartbeat-<challenge>` contains the client's advancing decimal counter. The publisher expires the lease after one second without an advancing heartbeat.
- `release-<challenge>` contains the matching session token and requests release.

The publisher writes `arrangement.json` atomically as a version-1 JSON array limited to 512000 bytes, with twelve fields in this order.

1. Session token.
2. Unix publication time in milliseconds.
3. Absolute transport cycle.
4. MIDI control values (integers 0–127, beginning with X and Y).
5. XY-active boolean.
6. Ordered lane rows `[[number, windows, written, performed, anchor, status], ...]`. Lane numbers start at 1. Windows are `[[start, end, band], ...]`. Written and performed are arrays of onset fractions in [0, 1). The anchor tuple is `[scheduledIndex, effectiveIndex, held]`, where the indices are zero-based, -1 means absent and held is a boolean. Status is `"score"`, `"off"`, `"override"` or `"native"`. A native lane has anchor `[-1,-1,false]` and can play outside its written windows. Native silence retains ownership until the instrument explicitly rejoins.
7. Named MIDI XY anchors `[[name, x, y], ...]`.
8. Lease capability epoch and score generation as a decimal string `"epoch:serial"`.
9. Scheduled runs per lane `[[[start, end, anchorIndex], ...], ...]`, covering each written window with exclusive end boundaries.
10. Descriptor `[title, length, repeating, laneNames, controlLabels]`. The repeat flag is boolean, lane names follow lane row order and control labels start with `"X"`, `"Y"`.
11. Protocol version (1).
12. Optional loop `[origin, width]` or `null`. The exclusive end is origin plus width.

The small [synthetic score example](../examples/score.json) illustrates loop geometry and lane windows. It is not a serialized protocol frame.

Frames older than one second, future timestamps, invalid structure, inconsistent generations and mismatched tokens are withdrawn. The exclusive `arrangement-command` slot holds a textual tuple such as `("session","epoch:serial",[45,90])`. Empty values reset, two MIDI values select XY, and one integer requests a score-aware seek. The publisher claims it as `arrangement-command.read` and writes `command-result` with five space-separated words `<sessionToken> <generation> <deviceId> <inode> <submitted|busy|rejected|uncertain>`. The client correlates the result with the original command file identity. The publisher checks lease, publication and transport bounds before dispatch. Submitted status indicates scheduler or control submission. Live frames are inspected for requested state. Directories are owner-only and protocol slot files must be owner-only regular files.

Hiding Groove suspends its reader and clears transient content while retaining the lease. Disconnect, package deactivation or interpreter loss invalidates it. A withdrawn score clears the panel while retaining its association. A replay publishes a fresh score generation. Link enabled or unavailable native readback makes Groove observe-only. The publisher increments a monotonic capability epoch on observed Link state changes; fresh matching grants and frames restore controls automatically when Link is confirmed off. A mismatched epoch permits observation but no mutations. Queued controls are discarded on capability change; already submitted work is never replayed.
