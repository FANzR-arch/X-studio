# Current-page capture speed design

## Goal

Increase X Ketch current-tab capture throughput without opening new tabs, losing deduplication, or scrolling faster than X can render new posts.

## Architecture

The Edge background worker remains the run coordinator. It will submit post-save work to a bounded queue so DOM discovery and scrolling are not blocked by local media downloads and archive writes. The queue will cap concurrency and backlog to avoid overwhelming the local service.

The content script will continue extracting the same post fields. Timeline expansion will click only `Show more` controls inside visible articles and use one shared settle wait rather than one delay per control. Scrolling will finish as soon as a new status URL appears, with the configured delay retained as a hard timeout.

## Constraints

- Capture only the current signed-in Edge tab.
- Preserve the existing filters, local media download, raw HTML, JSON, SQLite, and Markdown outputs.
- Preserve stop behavior and wait for accepted save work to settle before reporting completion.
- Keep a bounded backlog so slow disks or image downloads apply backpressure.
- Bump manifest, background, and content-script versions together.

## Error handling

Each queued save reports its own saved, skipped, or failed result. A failed post does not stop discovery. Run completion waits for the queue to become idle; stop prevents new discoveries but does not discard already accepted saves.

## Verification

- Unit-test queue concurrency, backpressure, errors, and idle waiting.
- Run the complete Node test suite.
- Run syntax checks for extension scripts.
- Review the final diff for current-page-only behavior and aligned version markers.
