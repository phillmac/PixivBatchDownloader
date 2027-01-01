# Managed local storage budget

This is the extension enforcement component. It does not measure host free space,
install a supervisor, activate automatic intake, or prove the production resource
policy. A host integration must supply a measured grant before using this release
in managed mode. Ordinary unmarked manual downloads retain their existing path.

The existing worker persists one capacity grant in `PPBDLocalCustody` version 4.
The upgrade preserves copies, queues, outcomes, and sealed boundaries. Before a
managed attempt can perform its history lookup or GET, its pending outcome and a
capacity reservation commit in one strict transaction. The reservation covers
all 32 supported copies at the existing 5 GiB per-copy limit. Each copy costs
twice its payload length plus 256 KiB for partial/final overlap and metadata.
Consequently one attempt requires 320 GiB plus 8 MiB of available grant. This is
a conservative reservation, not an estimate based on earlier image sizes.

Actual copy intents transfer their cost from held to spent in the same
transaction that registers the copy. Document exports debit the grant directly.
Finishing an attempt refunds only unused reservation. Acknowledgement, handoff,
retry retention, disappearance from browser history, or worker replacement never
refunds spent bytes: a local copy can still exist after any of those events.
Existing copy IDs never charge twice or issue a second browser save. Each new
copy has its own charge, including identical data and auxiliary files.

The private worker API `__PBD_CUSTODY_CAPACITY__` exposes `read()` and `install()`.
The latter consumes `ppbdCustodyCapacityGrantV1` from private extension storage:
`schema`, random 32-hex `grant`, exact 64-hex `preparation`, `previous` state
digest (null only for an absent grant), integer `bytes`, and integer `copies`.
The host must record a single-use installation intent before the call. If its
acknowledgement is lost, read the persisted state; do not invent another grant.
Replaying the identical grant returns its current usage and cannot reset it.

Renewal requires the exact prior state digest, no outstanding held reservation
or pending attempt, and all copies locally handed off or durably retained for
retry. The worker also rejects an active browser save, startup recovery fence,
or changed preparation. These checks supplement the existing host's exclusive
ownership, verified loaded code and stable idle document. They do not establish
those properties on their own. Only that owner may measure fresh disk headroom
and install a renewal. Measurement must account for all retained payloads,
partial and staging files, browser/profile and evidence growth, non-PPBD writes,
exports, and the next funded work. A fresh grant must not count an archive
acknowledgement as free disk space. Configure backlog and pause/resume thresholds
in that host policy, including export headroom; they are not arbitrary extension
defaults. Response buffering and conversion memory still need the existing
memory policy and host reserve; this grant bounds managed save intents.

A denied attempt is durable but cannot fetch, save, skip or claim success.
The existing native controller stops allocating slots, drains already funded
work, commits `storage-deferred` as unresolved, and leaves the denied position
pending. At zero active slots it pauses with `storage-budget`. A failed deferral
commit holds the slot. Resume requires a verified idle boundary, fresh measured
grant and the existing single-use start on the exact remaining checkpoint.
No navigation, import, download, or archive deletion is part of grant installation.
The host reader must understand the new reason before deployment. The bounded
per-position attempt limit remains in force, including repeated deferrals.

The new regressions use the actual worker entry, IndexedDB transactions, native
producer and controller. Host resource measurement, automatic renewal and live
canary evidence remain separate integration requirements. Production deployment
also requires a current compatible profile backup; reverting this source cannot
justify restoring an old profile over newly committed work.
