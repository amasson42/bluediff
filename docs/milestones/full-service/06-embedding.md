# 6. Embedding

Let other pages embed Bluediff previews through a small script, and let forge users see private repositories by logging in with their forge account.

**Done when (proposed):** a test page on the forge's parent domain embeds a diff from a private repository. The user connects with one click, once. A user who cannot read the repository sees nothing from it.

**Spec:** [Embedding and access control](DESIGN.md#embedding-and-access-control) · [HTTP API and URL contract](DESIGN.md#http-api-and-url-contract)

## Decide first

- [ ] **Are the URL paths final?** The spec calls them a proposal, but integrations will depend on them once they are published.
- [ ] **How are users' forge tokens protected?** Checking a user's access through the forge API needs their token. [Forgejo has no OAuth scopes](https://forgejo.org/docs/latest/user/oauth2-provider/), so each token can do anything the user can. [Gitea has scopes](https://docs.gitea.com/development/oauth2-provider), but gives full API access when none is requested. A leak of the database would expose forge accounts. *Suggestion: never store refresh tokens, keep access tokens encrypted and short-lived, and warn Forgejo admins in the install guide.*

## Tasks

### `embed.js`

- [ ] `Bluediff.mount(element, { forge, repo, base, head, path })` creates the iframe
- [ ] Resize the iframe to its content
- [ ] Open the connect popup when needed
- [ ] Report events to the host page
- [ ] Tiny, with no dependencies

### Messages and framing

- [ ] Versioned `postMessage` protocol: `resize`, `loaded`, `unsupported`, `needs-auth`, `node-clicked`
- [ ] Check the origin of messages on both sides *(added)*
- [ ] `frame-ancestors` allowlist on every embeddable page, built from the forges and the extra origins

### Forge login

- [ ] OAuth in the forge adapter, for Gitea and Forgejo
- [ ] On Gitea, request read-only scopes, and check that the token really is limited: one unknown scope gives full access *(added)*
- [ ] `/auth/{forge}/login`, `/auth/{forge}/callback` and `POST /auth/logout`
- [ ] Protect the login flow against forged requests (`state` and PKCE) *(added)*
- [ ] "Connect" button in the iframe, opening a popup that closes when login is done
- [ ] Long-lived session cookie that works inside the iframe on the same parent domain
- [ ] Check the user's read access to each repository, cached for a few minutes
- [ ] Apply the choice made in milestone 4 for expired signed links

### JSON API

- [ ] `/model`, `/diff` and `/pulls/{n}`, with a version field
- [ ] Same access rules as the pages, with `needs_auth` and `forbidden` errors
- [ ] Guide for people writing integrations: URLs, `embed.js`, messages, API *(added)*

### Tests *(added)*

- [ ] Each access case: public repository, signed link, expired link, altered link, session with access, session without access, access removed
- [ ] Login and embedding in current Chrome, Firefox and Safari, which treat cookies in frames differently
