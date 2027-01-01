# Local copy producer protocol

This is an inactive integration component for the owner's
`phillmac/Dotfiles` goal at `5c423108f038f7dc93c6e1b6621801a06e863cda`.
It adds a private worker message route and bounded durable journal. The existing
content download path does not opt in yet. It does not activate a supervisor,
change production download settings, or relax the pending-file protection.

A repeated request or a second saved copy is acceptable. Each new copy receives
a fresh random 128-bit identifier, an exact queue position/work/page/version
association, intended archive key, complete-body length and SHA-256. The producer
hashes a Blob in 1 MiB slices, retaining no additional whole-file buffer. The
canonical intent matches the host `ppbd_custody.py` format in Dotfiles #449.
These records are private operational data and must not enter aggregate exports.

The worker commits the intent and creation state in strict IndexedDB transactions
before its single `downloads.download` call. It uses
`ppbd-custody-v1/<copy>/payload.<extension>` with `uniquify`; a collision can never
overwrite pending bytes. The private root must be provisioned and the mover exclusion deployed before activation.
Chromium rejects hidden path components, so the reserved root is deliberately visible.
The archive key is in the intent, not inferred from a
browser suffix. Both original and auxiliary copies use the same protocol.

Repetition of the same copy message returns its existing state. Changed identity
or ownership fails. A controlled new attempt uses a new copy after the previous
attempt is accounted for or isolated. After worker replacement, the existing
supervisor can inspect a bounded page and reconcile each retained intent against
the exact browser download ID or unique staging directory. Reconciliation never
issues a GET, starts/resumes a download, navigates or removes a file. A lost browser
creation reply remains ambiguous until this reconciliation supplies evidence.

Browser completion is a pending local handoff, not native queue success. The host
must verify closed complete bytes, bind and fsync the intent/payload, and publish
the immutable `ready.json` through #449 before acknowledging its digest. The
worker commits that acknowledgement before sending `ppbd_custody_handoff`. A lost
result delivery can be repeated to the same owning document without a new save.
The receiver must independently match copy, intent, document and current native
position; the acknowledgement alone is not proof of checkpoint/history commit.

The worker retains at most 256 unresolved or acknowledged rows and returns at
most 64 per page; records are limited to 16 KiB and payloads to 5 GiB. Capacity
failure preserves every row and prevents a new browser save. There is deliberately
no eviction, retirement or deletion command in this component. The host needs a
durable per-position outcome/retirement protocol before sustained activation.
The reviewed mover excludes this reserved spool; only the reviewed archive collector
may release payloads after remote verification. Archive settlement does not
authorize or block the local acknowledgement.

Remaining integration before activation:

- Opt in the supported native original and auxiliary producers with exact queue
  identity; preserve skipped/unresolved outcomes separately from saved copies.
- Await sidecar creation and local handoff before native position advancement or
  final task cleanup. Persist uncertain work for bounded recovery before advancing.
- Bind the host seal/acknowledgement path, native history/checkpoint settlement and
  bounded retirement so a late message cannot recreate a retired copy.
- Include custody transfers and obligations in existing readiness and restart
  checks; the legacy in-memory download map cannot represent these copies.
- Integrate the existing archive collector, version protection and disk-pressure
  pause/resume. Test browser/host crashes across checkpoint, claim, upload and ack.
- Complete review, CI, release identity/rollback checks and targeted live evidence
  before any production transition or removal of an old pending-file guard.

Offline tests execute the actual worker entrypoint and journal with fake-indexeddb
and synthetic browser downloads. Transaction-abort tests exercise acknowledgement
ordering, but an in-memory database is not proof of Chrome's disk durability or a
host power-loss test. Node suites, type checking, webpack and package parity run in
a separate bounded environment. No test requires live Pixiv content.
