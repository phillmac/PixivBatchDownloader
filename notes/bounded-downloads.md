# Bounded download batches

## What changes on ordinary downloads

* Two HTTP 404 responses for the same file URL end that attempt as a skip. Timeouts, rate limiting and server errors still follow the existing retry policy. The shared request interval, filters and worker settings are unchanged.
* The extension worker records the confirmed miss in a separate IndexedDB database, `PPBDMissingAssets`. An exact match requires the same account scope, file ID, page or animation and timestamped CDN URL. A match skips the network request for 30 days from observation. Reads do not extend expiry. New versions and accounts get new attempts. Explicitly signed-out pages use their own scope. They require both a negative login flag and an empty user ID in the Pixiv page metadata. Signing in or out changes the digest and prevents reuse of misses across the boundary. An unknown account disables batch eligibility and cached skips. Unknown versions, untrusted URLs and unavailable storage fall back to fetching. Old text logs are never imported as authoritative failures.
* A skip advances the native queue. It creates no successful download record. The success store now upserts by key and exposes outstanding or failed transactions to the checkpoint gate.
* The controller releases completed task objects and advances a cursor over the pending suffix. Resumption and save retries rewind the cursor as needed. The browser worker still remembers IDs within a batch to suppress duplicate save requests.
* The UI keeps at most five 200-row log panes. Cached misses refresh one line. The duplicate summary retains its total and latest 200 links. Export history retains up to 2,000 records and 1,048,576 UTF-16 code units of entries and keys, with an omission count. Preserve full operational evidence separately if needed.

## Opt-in restart protocol

Use only in a dedicated browser with automatic start and bookmark-after-download disabled. Ordinary interactive starts keep their existing behavior. Keep the complete native queue and its completion bitmap in place across batches. The limit bounds work per browser lifetime when the paired runner restarts between batches. It does not shrink the imported result array or impose a memory ceiling.

1. From the extension's isolated world, call `__PBD_AUTOMATION_BATCH_CHECKPOINT__()`. A null reply means the page is ineligible. Require a settled controller and exact durable bitmap. The digest covers the account, selected download settings and ordered file versions.
2. Submit `download.batch` through the existing single-use command API with the checkpoint URL and token. Supply `taskId`, `queueIdentity`, `completed` and an integer `limit` from 1 through 5,000 in the batch object. This consumes the ordinary download permission. Never resubmit an ambiguous command.
3. At an intermediate boundary, wait for `PAUSED_RESUMABLE` with reason `batch-checkpoint`. Verify the same task, digest, queue identity and exactly the first N pending positions advanced. Wait for a committed checkpoint and zero active browser downloads. Leave the browser untouched on any discrepancy.
4. Between explicitly requested batches, restart only from a verified boundary. A restored checkpoint must have the same task, digest and entire bitmap, a fresh queue identity and reason `resume`. Use the new token. The final batch follows the normal completion lifecycle and removes the native task.

## Verification

Run `node --test --test-concurrency=2 tests/*.test.cjs`, the TypeScript checks and the normal build and pack steps. Run `python3 tests/browser/test_checkpoint_batches.py` with Playwright and a Chromium build supporting unpacked extensions. Set `PPBD_TEST_CHROME` to select an executable. The fixture uses a temporary profile, blocks external DNS and intercepts page traffic. It exercises sparse prior progress, a cold restart, account and version changes, a real browser save to the temporary directory, history and expiry.

Roll out together with the matching runner after the previous queue finishes. Preserve the old distribution, profile, settings, inputs and completion evidence before activation. Check the installed hashes and verify a small two-batch run before increasing the limit.
