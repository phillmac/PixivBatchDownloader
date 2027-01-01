# Native completion barrier

The native controller previously fired `downloadSuccess` and immediately advanced
the bitmap while history, metadata and description listeners were still writing.
The final item could therefore trigger `downloadComplete` and native task cleanup
before these operations settled.

The controller now owns one asynchronous completion per active slot. It waits for
the existing metadata and description producers and the actual history transaction,
checks the same task, queue, position, bitmap and asset-version fields again, then
emits success and advances. Failed settlement retains the incomplete slot and
pauses intake. A duplicate result cannot restart the failed operation or satisfy a
second position. A replaced task, changed version or stopped queue cannot advance.
Queue and version bindings are captured before the request starts. Late failures
from replaced tasks cannot pause the new run, and sidecar promises are scoped to
their owning run. History also handles the existing Pixivision upload-date format
without changing the stored format for ordinary Pixiv originals.

Before asynchronous submission, the completion routine captures the matching
work-level metadata source. Restored queues without metadata use the first
matching version in their retained order. Both auxiliary producers use that same
snapshot, so a later page finishing first cannot change names, JSON or description
content. Matching includes work, type, upload date and the page-normalised original
path; a different version cannot supply the sidecar. Concurrent pages share a
pending submission for the same work version; a failed submission does not enter
the completed cache. Metadata awaits both selected formats. The existing ordinary
auxiliary sender now propagates message submission failures.
The worker awaits the auxiliary `downloads.download` call, so browser submission
rejection reaches that sender. This acknowledgement still does not prove file
completion or local custody.
When neither sidecar is enabled for the work, completion does not inspect the
queue for a source. Enabled sidecars share one index over the current queue's
existing objects, released when the queue changes or completes. Per-completion
lookup is constant time; the index retains no previous queues or payload copies.

This is a native integration step, not proof of safe local custody. The legacy
worker's auxiliary message reply is not browser completion or a host seal. Native
original and auxiliary producers still need to use the reviewed custody protocol,
with exact per-position saved/skipped/unresolved outcomes, durable retry recovery,
host seals, bounded journal retirement and final checkpoint recovery. The ordinary
overwrite path and current pending-file protections must not be relaxed or deployed
as an unattended policy on the strength of this barrier alone.

Regression tests execute the actual controller, completion routine, auxiliary
producers and history transaction methods with delayed I/O. They cover the final
item, failures at each stage, concurrent duplicate results, same-count queue
replacement, changed versions, stopped tasks and stale bitmap ownership. They use
synthetic data in the separate bounded development environment.
