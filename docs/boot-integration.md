# Publisher prerequisites

Live operation requires an explicitly prepared tidalcycles 4.3.0 default interpreter running GHCi 9.6.7 and a compatible composition-owned publisher. Groove observes the renderer's GHCi child or a verified configured supervisor with exactly one immediate interactive child. It never evaluates interpreter input.

The composition owns the stream, its installed-score tracker and publisher lifetime. Capture the stream together with the tracker before registering the publisher, and register it once after the composition definitions. A registration targets that stream for its lifetime. Rebinding the interpreter variable does not change the registered stream. Explicitly stop the old publisher and register the intended new stream to change ownership.

Supported loaded Tidal and tidal-core unit pairs are:

- `tdl-1.10.1-77a62669` and `tdl-cr-1.10.1-51f917de`
- `tdl-1.10.3-8cd927fe` and `tdl-cr-1.10.2-ae81ecd8`

The publisher reports the actual defining unit IDs at registration. Unsupported or mixed units prevent attachment. Link-enabled sessions or unknown Link readback can be inspected with controls unavailable. A live lease updates capability automatically; confirmed Link off restores controls only with a fresh matching arrangement frame.

The publisher reserves a private per-user directory and an exclusive PID entry, with a fresh boot nonce. Groove uses the exact verified process identifier and a fresh challenge. One client at a time holds a renewable lease. Disconnect and expiry withdraw that lease and its samples. Explicit publisher stop removes its own registration. If a stale PID entry remains after process failure, start a fresh interpreter or clean up that exact entry only after proving its owner is dead.

Use **Groove: Connect** to discover an existing prepared session. **Groove: Disconnect** releases the current association. Connection diagnostics identify availability and the verified process without displaying private source or challenge data.
