# 4. Gitea and Forgejo

Turn the local tool into a service: watch the forges, fetch changed files, and post a status link on each pull request that opens the whole-PR view.

**Done when (proposed):** on a test Gitea and a test Forgejo, a pull request that changes a Blueprint stored in LFS gets a commit status within one polling interval, and its link shows the rendered diff without a login.

**Spec:** [Forge adapters](DESIGN.md#forge-adapters) · [Fetching and caching](DESIGN.md#fetching-and-caching) · [Whole-PR view](DESIGN.md#rendering-and-diff) · [Deployment and configuration](DESIGN.md#deployment-and-configuration)

## Decide first

- [ ] **How long does a signed link last, and what does an expired one do?** Open question in the spec. Falling back to forge login only works once milestone 6 exists.
- [ ] **How are previews inside the whole-PR view authorized?** Per-file pages accept a session or a public repository, not a signed link. A private pull request opened from its status link would show the file list but no previews. *Suggestion: the PR page issues short-lived signed links for its own files.*
- [ ] **What does the signature cover?** One section lists forge, repository, commits and expiry; another says every parameter that selects content. *Suggestion: follow the second, which adds the pull request number.*
- [ ] **When is a status posted?** The spec says for each head commit that touches a `.uasset`. Read literally, a later commit that only changes text gets no status, so the pull request's latest commit has no link. *Suggestion: post when the pull request as a whole changes a `.uasset`.*
- [ ] **Can the "not handled" verdict be stored?** Unhandled files are never cached, but the PR page shows a status for each file, so every visit would fetch them again. *Suggestion: store the verdict in PostgreSQL, never the file.*

## Tasks

### Service base

- [ ] HTTP server on `net/http`, structured logs, `/healthz` and `/metrics` (internal only)
- [ ] Service and per-forge settings from the spec's configuration table
- [ ] Secrets read from environment variables or files only
- [ ] PostgreSQL with `pgx`, `sqlc` and `goose`: forges, repositories, last seen commits, posted statuses
- [ ] River job queue for polling, fetching and parsing
- [ ] One JSON error shape with the spec's stable codes

### Forge adapter

- [ ] Small interface: pull request info, changed files, commit status, webhooks, forge version
- [ ] Shared Gitea and Forgejo adapter, with a thin layer for their differences
- [ ] Paginated API calls and back-off when the forge is slow or refuses *(added)*
- [ ] Tests against disposable Gitea and Forgejo containers

### Fetching

- [ ] Fetch changed files at the merge base and at the head, and nothing else
- [ ] `media` endpoint and Git LFS batch API
- [ ] Detect LFS pointers in every response: when the LFS object is not in the repository, Gitea's `media` endpoint returns the pointer with a normal success status *(added)*
- [ ] Check the size limit before downloading *(added)*
- [ ] Added, deleted and renamed files *(added)*
- [ ] Pull requests opened from a fork: Gitea copies their LFS files to the main repository only at merge, so read them from the fork, and show "no preview" when the service account cannot *(added)*

### Cache

- [ ] Content-addressed files on a volume, with metadata and sizes in PostgreSQL
- [ ] Raw file, parse result and reference layers (the enriched layer comes in milestone 5)
- [ ] Separate size budget and eviction for each content layer; short lifetime for references
- [ ] Wiping the volume is safe: everything in it is rebuilt on demand
- [ ] Check access before reading the cache, since repositories share content *(added)*

### Polling and webhooks

- [ ] Discover every repository the service account can read
- [ ] List open pull requests, compare head commits with the last ones seen, process the new ones
- [ ] Configurable interval per forge, with polls spread over time
- [ ] Notice when the merge base changes without a new head commit, for example after a change of target branch *(added)*
- [ ] `POST /hooks/{forge}`: check the signature, ignore unknown repositories, trigger the same poll

### Commit status and signed links

- [ ] Signed links: HMAC with an expiry, and a key that can be rotated
- [ ] Post or update the status, without duplicates after a restart

### Pages

- [ ] Per-file pages at the spec's `/file` and `/diff` URLs; branch names redirect to their commit
- [ ] Whole-PR page listing every changed file, never filtered
- [ ] Pagination, and previews that load as they scroll into view
- [ ] Status per file: rendered, partial, not supported
- [ ] Unsupported files link to the forge's own diff
- [ ] Private repositories need a signed link; anything else is refused until milestone 6
- [ ] Only the service itself can frame its pages until milestone 6 adds the allowlist *(added)*

### Deployment

- [ ] One container image with the binary and the viewer
- [ ] Docker Compose example with PostgreSQL and the cache volume
- [ ] Install guide: service account permissions, subdomain, reverse proxy, backup *(added)*
