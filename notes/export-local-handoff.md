# Automatic exports and local custody

This source is inactive until the existing supervisor deploys both compatible
host and extension releases at a verified idle boundary. It does not navigate,
start a queue, activate a policy or relax an existing admission guard.

Before navigating a dedicated managed document, the supervisor must prepare and
fsync the private host spool and a durable preparation/ownership record. At the
strict blank-tab boundary it stores `ppbdCustodyPreparationV1` in extension local
storage as `{schema: 1, preparation: <SHA-256 of that record>}`, then reads it
back. This is operational metadata, separate from approved user settings. A
missing marker is the ordinary manual profile; a failed, malformed or changed
read never authorizes a legacy save. Enabling or clearing the marker in an
existing document is unsupported. Rollback must retain the marker and all
uncollected custody copies until the compatible host has reconciled them.

Settings can export before a queue exists. Such files carry a document scope,
the preparation digest and the actual document token, without fake work/page or
position IDs. After explicit native queue binding, later exports carry that
queue's digest too. Original and work-sidecar associations keep their existing
exact position and asset version. The host pump independently checks both kinds
against its preparation/document/queue evidence. Document-scoped exports can
finish across a queue revision in the same actual browser document. Queue-bound
exports require the exact queue revision. Binding or rebinding still requires
all outstanding exports to settle; it cannot adopt them into a different queue.

Native readiness resolves the stored custody mode even when every automatic
export is disabled. Until that bounded read succeeds, no native start can reset
the bitmap or create a request. Only a positively known manual mode can use the
unbound legacy path; a managed queue requires explicit native outcome binding.

Settings, JSON/CSV results, logs and description summaries register their entire
asynchronous generation in the native readiness barrier. Anchor-based exports
and `SendDownload.noReply` use the same protected save when managed. They pass
their existing Blob rather than fetching its URL again. Source-only URLs cannot
bypass custody in a managed document. Empty auxiliary files have a real
zero-length SHA-256; empty originals remain invalid. Every successful export
waits for the host seal acknowledged durably by the worker, not archive upload.

The export barrier permits 32 concurrent operations and 512 MiB of active export
payloads. It retains no completed-file cache. Operations have a 200-second local
budget; preparation reads have 5-second deadlines and at most two retries for
known transient failures. Writes are single-use with a 20-second reply budget.
The existing producer uses its 180-second local handoff budget. Unknown outcomes
retain bytes/intent, request pause, and require explicit reconciliation.

Managed `downloadComplete` retains the native task, metadata and exact final
bitmap instead of deleting them while final logs may still be saving. The
existing one-second writer persists the fully completed bitmap. Native restart
readiness still requires the committed bitmap and zero pending writes. Explicit
supervisor retirement, queue/document adoption and retry recovery remain required
before live activation; this change does not pretend to provide them.

The offline suites exercise actual producer/worker/journal and host filesystem
logic with synthetic peers. They do not replace the integrated browser/runner
restart and archive-claim tests required for deployment.
