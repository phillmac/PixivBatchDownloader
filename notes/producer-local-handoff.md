# Native producers and local custody

This integration remains inactive and undeployed. It exposes no activation API.
The existing native attempt now supplies collision-safe saves for original files,
alternate ugoira formats, thumbnails, metadata TXT/JSON and per-work descriptions.
Each copy carries its exact attempt position/version and intended archive key.
Work metadata retains its deterministic source and existing per-work sharing.
Only the attempt that creates that shared sidecar owns its copy record; all
waiting pages await the same handoff before committing history.

The producer hashes the entire bounded Blob, sends one save command, and waits
for the durable worker acknowledgement of the host seal. Browser completion or
the notification message alone cannot advance native history or the bitmap.
Bounded reads recover a lost notification; a lost save-command reply pauses
without sending another save or GET. Legacy browser completion/error messages
cannot take over a managed task. An uncertain copy retains its journal entry and
Blob URL, and the native attempt stays pending for explicit recovery.

The local handoff budget is 180 seconds and at most 180 polls after the initial
write, with 5-second read deadlines and two retries for known transient message
failures. Ownership, identity, integrity and unknown read failures stop
immediately. This budget does not wait for the archive or impose an archive
settlement deadline. Native readiness includes the whole handoff, including
payload hashing. At most 32 copies belong to one attempt; settled copies are
durable records rather than an in-memory cache of payloads.

Activation still requires the existing host supervisor's seal/ack pump, explicit
document-replacement and per-position recovery, honest queue-level associations
for automatic exports/logs, queue closure and final-cleanup crash tests, archive
claims/version handling and measured disk limits. Empty auxiliary files still
need an agreed host/worker protocol extension; the current protocol rejects them
instead of inventing a saved outcome. Ordinary manual workflows remain unchanged.
No current production pending-file protection is relaxed by this component.
