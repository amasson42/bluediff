# 7. Forge page loader (optional)

A script that a forge admin can install to add preview buttons to the Files changed tab of Gitea and Forgejo pull requests.

**Done when (proposed):** on each supported forge version, the Files changed tab shows a preview button on every supported `.uasset`, and the button opens the diff in the page. With the service down or an unknown forge version, the page works as if the script were not there.

**Spec:** [Optional forge page integration](DESIGN.md#optional-forge-page-integration)

## Needed from the owner

- [ ] The admin guide "Gitea and Forgejo pull request integration". The spec refers to it, but it is not in this repository. If it does not exist yet, it is written here

## Decide first

- [ ] **Which Gitea and Forgejo versions are supported?** One script is built and tested per version, and the spec gives no list.

## Tasks

### Loader

- [ ] `GET /integrations/loader.js`, loaded asynchronously
- [ ] Read the forge version from `/api/v1/version` and load the matching script
- [ ] Do nothing on an unknown version
- [ ] Short timeout on every call to the service; no visible error when it is down

### Files changed tab

- [ ] Run only on the Files changed page of a pull request
- [ ] Find `.uasset` entries, including those the page loads later
- [ ] Read the repository, base, head and path from the page *(added)*
- [ ] Ask the service which files are supported, and add a button to those only
- [ ] Open the per-file view through `embed.js`
- [ ] Few page selectors, kept in one place per forge version

### Tests *(added)*

- [ ] Browser tests on every supported Gitea and Forgejo version
- [ ] Service down, service slow and unknown forge version

### Admin guide

- [ ] The `footer.tmpl` block, where the file goes (including the official Docker image), and the restart
- [ ] How to remove it *(added)*
- [ ] What to expect after a forge upgrade *(added)*
- [ ] Clear warning: the script runs with each user's forge session, so whoever controls the service effectively controls forge accounts
