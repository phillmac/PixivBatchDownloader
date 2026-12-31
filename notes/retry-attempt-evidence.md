# Bounded request-attempt evidence

Source candidate only. This does not deploy a release, change queue ownership,
authorize a retry or qualify a restart. The earlier block-13 repeat HTTP 200
remains genuine and its cause remains unknown.

Each primary media request flow receives a document-scoped attempt identity and
a private association to its native batch and queue position. A second request
records the reason selected by the existing native retry path: failed fetch,
HTTP status, incomplete body, lease loss, unconfirmed lease operation, downstream
error or browser save retry. Classification uses the actual failed operation;
a lease transport error after HTTP 200 is not labelled as a body-read error.
The last case links the replacement Download instance to its predecessor. No
URL, work identifier, filename, credential, content or exception text is added
to these records. Queue membership and release identity still need the external
qualification evidence binding; the diagnostic identity is not an admission key.
Dimension probes and auxiliary image helpers are outside this primary-file
journal. Their traffic still needs independent observation; this journal must
not be advertised as complete coverage of every browser request.

The stages distinguish attempted fetch, response headers, bytes read, stream EOF,
body completion after the final lease check, conversion/filtering, save handoff,
actual browser completion/error and the IndexedDB history transaction outcome.
EOF is recorded before the forced lease check so a complete body followed by a
lost lease can be distinguished from an incomplete body. Only acknowledged lease
renewals count as renewals. A release without acknowledgement remains explicit.
HTTP 200, EOF, browser completion, history commit and final archive reconciliation
are separate observations. Fetch starts do not prove requests reached the server.

The page retains at most 256 task associations, 128 save-retry links, 32 queued
snapshots and one in-flight diagnostic message. The worker has a 32-write budget,
256 save associations, 64 routine records and 128 rare records. Initial HTTP 429
and 503 rate signals enter the rare pool even when no native retry is scheduled.
Routine traffic cannot evict rare records. Fixed field names, bounded identity strings and numeric
values bound each record; overflow and persistence failures are exposed. Late
page snapshots merge phases without erasing native save outcomes. Contradictory
immutable context or response status is counted as an evidence conflict.

Diagnostics run outside native transfer decisions. Failed/rejected persistence
does not trigger another GET, alter retry limits or delay a native save. A hung
diagnostic request occupies only its bounded slot. Delivery is best effort;
missing acknowledgements, unfinished writes, overflow and lost coverage must not
be interpreted as proof that no retry occurred.

The existing background message router accepts `get_asset_attempt_evidence` as a
read-only aggregate request from an extension document. Its `retainedOnly` flag
is always true: the response summarizes the bounded retained evidence, not total
run counts. It exports stage/reason counts and storage coverage counters, without
per-file or per-position rows. Private records live in storage.local under
`ppbdAssetAttemptEvidenceV1` and survive worker/document replacement. A qualification
still needs continuous independent request observation, exact queue/history checks
and receipt/mover reconciliation. This diagnostic change does not replace them.

Regression tests execute the actual Download, DownloadControl, lease, worker and
history logic with offline I/O. They cover incomplete successful responses, lease
loss, replacement instances after save failure, storage rejection, delayed history
commit/abort, normal success, bounded retention, rate-limit retention after routine
traffic and worker reload, conflicts and stale page updates. Build, package, CI
and exact-head review remain deployment gates.

Validation uses an isolated EU worktree with a 768 MiB memory limit and zero
swap, plus the extension CI workflow. The release evidence must bind the exact
reviewed source, full Node results, TypeScript checks, Webpack output and package
parity. A passing source candidate does not change the production release or
authorize browser activity.
