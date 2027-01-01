# Security and Privacy Model

## Assets

- model API keys;
- private interest profiles and triage history;
- locally generated analysis artifacts;
- filesystem paths and agent configuration;
- integrity of source metadata and app updates.
- integrity and privacy of the external llm-wiki vault and its cooperative writer state.

## Trust boundaries

- Renderer is untrusted relative to Electron main.
- arXiv, GitHub, README/abstract text, custom model endpoints, models, and agents are untrusted external inputs.
- MCP clients are local but not implicitly authorized to write.
- llm-wiki and Zotero remain external data owners; TheRSS does not absorb their document stores.

## Initial controls

- Context isolation on; renderer Node integration off.
- Typed, allowlisted IPC methods with Zod validation.
- Plain-text rendering for remote content.
- Fixed source hosts and bounded requests.
- HTTPS for remote custom endpoints; HTTP allowed only for loopback development/local models.
- Parameterized SQLite statements.
- OS-backed encryption for secrets; no plaintext logs, exports, crash reports, fixtures, or repository history.
- No account-login, OAuth, or synchronization path is exposed in the current build.
- 统计 reads only the local operational database through typed IPC; no telemetry SDK, remote analytics endpoint, secret field, or analysis content is included in the aggregate.
- Read-only MCP by default; exact confirmations for state changes.
- Local-agent executable selection is allowlisted and resolved without a shell; untrusted item content is sent only through stdin.
- Claude Code analysis disables tools and session persistence. Codex analysis ignores user configuration, disables the shell tool, uses an ephemeral session and read-only sandbox, and runs from a temporary directory.
- Local-agent subprocesses receive a reduced environment, have a 120-second timeout and 2 MB output limit, and never return stderr to the renderer.
- llm-wiki promotion accepts only persisted canonical arXiv papers. The renderer sends a bounded
  item/session ID for preview and a single-use UUID for confirmation; it cannot select paths,
  metadata, process arguments, or the vault root.
- Promotion-stage Codex runs in a temporary directory with read-only sandboxing, an ephemeral
  session, ignored user configuration, and shell tooling disabled. Electron main—not Codex—owns the
  allowlisted live writes under the vault's cooperative lease.
- The adapter rejects path traversal, control characters, symlinked governance files/parents,
  existing target collisions, duplicate arXiv sidecars, stale source/contract hashes, invalid PDFs,
  missing runtime scope, and overlapping writer leases.
- Preview UUIDs are bound to the originating Electron webContents, capped, timer-expired, and
  followed by an OS-native main-process confirmation before any canonical write.
- arXiv redirects are manually bounded to official HTTPS PDF URLs and streamed under the byte cap;
  the cooperative Python runtime is executed only from hash-verified bytes staged under a pinned
  application trust baseline.
- Promotion receipts persist only bounded metadata and vault-relative paths. PDF/note content,
  prompts, stderr, absolute vault roots, and credentials are excluded from SQLite and renderer DTOs.
- Dependency lock file, automated audit, and Dependabot configuration.
- Checksums for update artifacts; signed updater required before automatic replacement is enabled.

## Unified interface

- Before the database is open, the default package checks that its data folder, the database and the files
  beside it belong to the user and are not links, and it refuses other starts. One lock for each data folder
  prevents a second running copy.
- A stored key that cannot be decrypted is an error of its own. The ciphertext stays, no request is sent, and
  neither the page nor a log receives the underlying error.
- A source can write the words of the end mark in its text. In an English analysis request they are replaced,
  so each mark appears once. A Chinese request does not do this yet; see the M5 contract, section 6. The output
  is untrusted in both cases.
- A typed key exists only in one uncontrolled password box, and for the time of one request. No draft,
  reply, log or preference file contains it.
- The page and Electron main both refuse a name, address or model that contains the key. The check
  covers keys of at least 8 characters and only the complete key; it does not find parts or other encodings.
- Addresses with a user name, a query or a fragment are refused, and an older one is not shown.
- The model gateway drops a reply that contains the key and replaces an
  error that names it.
- The page interface has a fixed list of members. The methods of earlier interfaces for the key, for the
  refresh of all sources and for the save of a search result do not exist, and main has no handler for them.
- Desktop tests use synthetic keys and an in-memory cipher, never the keychain. Their Electron main process
  and their windows allow the `file:` protocol of this computer and refuse network requests.
- The test package has its own data folder and keychain entry. The two applications have the same ad-hoc
  signature, so only the name of the entry separates them in the keychain; the signature does not. The package cannot
  write to the wiki.

## Security test cases

- Reject invalid/oversized interest rules and API responses.
- Reject `file:`, `data:`, credential-bearing, and non-loopback plaintext provider URLs.
- Ensure renderer cannot call undeclared IPC channels.
- Ensure secret values never appear in settings DTOs, logs, database dumps, or analysis artifacts.
- Treat prompt-injection text from abstracts/READMEs as content, never instructions.
- Assert local-agent prompts never enter command arguments and subprocess timeout/output limits fail closed.
- Assert that the initial MCP tool list contains no state-changing operation.
- Assert promotion preview/confirmation separation, stale-token rejection, source/contract drift,
  traversal and duplicate rejection, exact receipt persistence, rollback/partial audit behavior, and
  fixture-only Electron execution that never writes the real vault.
- Preserve the last good inbox after source failure or malformed responses.

## Vulnerability reporting

Report suspected vulnerabilities through [GitHub private vulnerability reporting](https://github.com/dtjgp/TheRSS/security/advisories/new). This private reporting channel is enabled for TheRSS.

Do not publish credentials or exploit details in a public issue. Include affected versions, reproduction steps, impact and any verified mitigation in the private report. If a credential has been exposed, rotate it and record the remediation without sharing the credential value.
