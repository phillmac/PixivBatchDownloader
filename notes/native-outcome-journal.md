# Native queue outcomes and local custody

This change adds the native controller's durable outcome barrier to the existing
custody database. It does not activate custody, change the deployed extension,
relax pending-file protection, or qualify unattended operation.

An explicitly bound queue uses the native task id, ordered checkpoint digest and
length. Each native attempt captures its exact position, work, page and version
before any history lookup or GET. The worker commits a pending obligation in a
strict transaction. A lost acknowledgement pauses; the page never replays that
write or a save automatically.

Before advancement, the worker commits one immutable outcome. Saved outcomes
require at least one original and every associated copy to have a host handoff
acknowledgement. Repeated original saves are accepted and separately retained.
History-only skips, configured filters, signed-out 404s, cancellation and failed
saves retain distinct meanings. History-only skips and 404s do not establish
archive custody or deletion. Failed saves retain their pending copy references
before the existing controlled retry can proceed. Each position permits at most
eight attempts; a pending prior attempt requires reconciliation before another
attempt can start. Diagnostics are not a success criterion.

Outcome records survive worker replacement and native task deletion. Reads page
at most 64 records. Active copies are capped at 256; acknowledged records remain
available for recovery and idempotent reads without consuming that pending
budget. At most 32 copies can contribute to one attempt. No settled copy or
unresolved attempt is evicted. Queue outcomes stay private and out of aggregate
diagnostics. Browser database records remain durable per-copy evidence, not an
in-memory index of all prior files.

The controller awaits saved, skipped and cancelled outcomes before its bitmap,
and records failure before retiring a failed slot or creating a retry instance.
Managed stop preserves the native task. Pending or failed writes enter readiness
checks. Ordinary unarmed workflows keep their existing behavior.

Remaining activation work: connect all original and auxiliary producers to
collision-safe saves, attach the existing supervisor's host seal/ack pump,
implement explicit document-replacement recovery and queue closure/export,
protect automatic queue-level exports, complete the independent archive collector
and disk-pressure policy, and verify the coherent release with rollback. No
activation API is exposed for this partial integration. There is no claim that
native checkpoint restoration or the final cleanup crash window has yet passed
end-to-end qualification.
