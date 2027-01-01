# Custody recovery boundaries

This component preserves managed native tasks and supplies durable worker
boundaries. It does not activate a supervisor, restart a browser, replay a queue,
or make archive completion an admission condition.

`Resume` resolves custody mode before expiry or bulk cleanup. Managed and unknown
modes preserve tasks, including a completed bitmap before the replacement
document has rebound its outcome queue. An identical managed result can reuse
the existing task; changed membership, version or exact bitmap cannot silently
replace it. The owning host explicitly retires a verified completed task.

The custody database upgrades additively to version 3. It retains previous copy,
queue, position and attempt records and adds boundaries. A seal binds the exact
native bitmap, ordered queue identity, preparation, original document owner and
latest per-position outcome digest. Every completed position needs an outcome;
pending attempts or unaccounted local copies prevent publication. Hashing uses
fixed-size records, including at the 10,000-position bound. Each queue permits at
most 32 boundaries; the supervisor must impose its lower restart/frequency budget.

A restart seal closes the queue. One different actual browser document may adopt
that exact seal and bitmap. Repeated reads or the same committed adoption do not
reassign ownership, and an old seal cannot reopen a later sealed queue. Historic
attempts and copy owners remain unchanged. Retirement seals require a completely
accounted bitmap and cannot be adopted. These messages do not independently prove
native writes have settled, settings are approved, loaded code matches, or the
host owns its lock; the existing supervisor must verify those before issuing a
single-use lifecycle command with a durable host intent.

Released copies can remain pending in the archive across every boundary. A
host-confirmed `retry` copy may also remain: the host has bound closed partial
bytes or verified absence to a durable recovery obligation. The worker rechecks
missing/interrupted browser state before committing that acknowledgement. This
state never satisfies a saved outcome, never authorizes local deletion, and
never reuses the copy id. Its recovery digest remains in the private attempt
record. A new attempt can later save a distinct copy for the same exact position.
Unknown/conflicting receipts, active saves and uncommitted recovery records hold.

The isolated-world `__PBD_AUTOMATION_CUSTODY_CHECKPOINT__(purpose)` reads either
a pending restart checkpoint or a fully completed retirement checkpoint. The
existing batch checkpoint API still requires pending work. Native bitmap writes
must have committed, with no queued write or persistence failure, alongside the
existing history and local handoff barriers.
New result chunks also wait for strict transaction completion. A later abort or
unknown write failure cannot publish task metadata, and an irreducibly oversized
single record fails without an empty-chunk retry loop.

`__PBD_AUTOMATION_CUSTODY_COMMAND__({operation, checkpoint})` consumes the existing
single-use command token. `checkpoint` contains exactly `taskId`, `digest`,
`total`, `completed`, `queueIdentity`, `bits`, `token` and `url` from that read.
Operations are `{command: 'arm'}`, `{command: 'seal', boundary, purpose}` and
`{command: 'adopt', boundary, digest}`. Boundary IDs are fresh 32-digit hex values;
the host must preserve its intent before dispatch. These operations neither
start downloads nor navigate or restart the browser.

Native checkpoint writers and all export producers freeze before dispatch. The
worker proves the actual browser document's queue ownership through a separate
read. A lost acknowledgement automatically enters bounded read-only verification;
it never repeats the write. If that read budget is exhausted, a fresh permit with
`{command: 'reconcile'}` reads the same retained intent. Exact bitmap, membership,
settings, preparation, native/history writes and document changes still hold.
Only verified activation/adoption releases the barriers. A seal remains frozen.
An unrelated failed save or persistence error cannot be cleared by this recovery.

After a retirement seal, `{command: 'retire', boundary, digest}` uses a fresh
checkpoint permit. It independently checks the closed worker queue, completed
position outcomes and frozen producers. One strict native IndexedDB transaction
compares the exact committed bitmap and every ordered result, writes an immutable
`resumeControl` retirement receipt, increments the shared writer generation and
removes only the task's active `taskMeta` index. The receipt retains the original
metadata as JSON; `taskStates` and all `taskData` chunks remain unchanged. It does
not remove payloads, history, receipts, worker outcomes or pending archive copies.
An abort retains the active task and publishes no receipt.

The document stays frozen after retirement. The host verifies the receipt through
`__PBD_AUTOMATION_CUSTODY_RETIREMENT__(taskId, boundary)`, then uses the existing
single-use transition to a fresh verified document for the next wave. That query
also works after document replacement: it rechecks the retained bitmap and the
streamed digest of every retained result without performing a write. The host
must bind it to its original intent and independently retained worker seal. A lost
command reply calls this query; it never resubmits retirement. Missing or changed
data holds recovery. Native retirement data consumes profile disk space and must
be included in capacity measurements; there is no expiry or pruning in this path.

The host lifecycle orchestration, unplanned-startup retry reconciliation, archive
collector and disk controls must still be integrated and tested before deployment.
No pending-file protection is relaxed by this source change.
Do not downgrade a profile containing this database to a version-2-only worker;
the release rollback must preserve new records and use a compatible worker.
