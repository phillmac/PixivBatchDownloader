# Custody recovery boundaries

This component preserves managed native tasks and supplies durable worker
boundaries. It does not activate a supervisor, restart a browser, replay a queue,
or make archive completion an admission condition.

`Resume` resolves custody mode before expiry or bulk cleanup. Managed and unknown
modes preserve tasks, including a completed bitmap before the replacement
document has rebound its outcome queue. An identical managed result can reuse
the existing task; changed membership, version or exact bitmap cannot silently
replace it. Explicit verified task retirement is still required for production.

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

The native activation/adoption/retirement orchestration, unplanned-startup retry
reconciliation, archive collector and disk controls must be integrated and tested
before deployment. No pending-file protection is relaxed by this source change.
Do not downgrade a profile containing this database to a version-2-only worker;
the release rollback must preserve new records and use a compatible worker.
