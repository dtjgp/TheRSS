# Capability: In-app source history browsing

## Capability

The local TheRSS user can open any entry in 设置 → 信息源 and remain inside the application while
inspecting source-provided titles, summaries, kinds, and timestamps. All 22 retained sources are
active. Most sources use a
rolling previous 30-day local window. arXiv instead shows the newest available official daily batch
without applying a Discover plan. Deferred raw-catalog entries are not exposed.

## Constraints

- The 30-day window includes locally indexed records whose publication or update timestamp is inside
  the rolling window. It is not a guarantee that an upstream feed exposes a complete 30-day archive.
- Source detail renders bounded plain text already normalized by TheRSS. It never embeds or executes
  remote HTML.
- Opening a source reads only this computer. A request needs the button 刷新 of that source.
- GitHub query execution belongs to Discover because it requires transient bounded terms; its
  entry therefore shows stored history and has no refresh. The refresh of arXiv queries a bounded official
  `submittedDate` day range and falls back, with spacing, to the most recent non-empty daily batch.
- Source-only browsing writes source history without creating a Discover session or rewriting
  preserved historical Today analytics.
- Failed source-only refreshes preserve and continue to show previously indexed records. The detail
  view presents the bounded adapter error instead of relabeling a failure as an empty source.
- The directory contains exactly the 22 live-verified sources. Deferred catalog entries have no
  Pending surface and cannot be mistaken for readable in-app content.

## Implementation contract

- Renderer calls typed preload methods with a validated active `DiscoverySource` identifier.
- Electron main owns retrieval and persistence; renderer receives no database, filesystem, process,
  token, or arbitrary-network access.
- The repository returns at most 200 records ordered by the newer of publication and update time.
  arXiv returns at most 200 papers from its newest available daily batch and preserves the official
  publication timestamps.
- A source detail response reports its window bounds, last local index time, returned/rejected
  counts, and whether it is cached, fetched, partial, or a verified empty response.
- Every record retains its canonical HTTPS URL so the user can optionally open the primary source in
  the system browser.

## Non-goals

- Full-page scraping, paywall bypass, browser automation, or claiming a complete publisher archive.
- Activating deferred raw-catalog entries through a UI click.
- Treating source-detail refresh results as intent-matched Discover results.

## Handoff

Implemented with typed repository queries, source-only retrieval, IPC/preload, settings page, bounded
error reporting, and package verification. The product-facing allowlist contains exactly 22 sources.
