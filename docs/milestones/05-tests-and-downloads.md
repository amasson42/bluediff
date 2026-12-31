# 5. Tests and ready-made downloads

**Done when:** a change that breaks a test publishes nothing, and each version has its Docker image, plus the forge files and the browser extension to download.

The standard delivery is the Docker image of the Bluediff service. The other files are built by the same workflow, inside Docker, so that nothing but Docker is needed to build them.

## Tests before publishing

- [x] Run the parser tests, the unit tests and the page tests in Chromium, Firefox and WebKit on GitHub, for each pull request and push. [One script](../../tests/run.sh) runs them all in Docker, the same on GitHub and on your machine
- [x] Publish only when all of them pass
- [x] Run the forge tests on the newest Gitea and Forgejo before a version is published. The full list of versions and GitLab take too long for each push

## Docker image

- [x] Published by a workflow for Intel/AMD and ARM, on each push to `main` and for each version tag
- [x] The image also carries the forge files, which the [Gitea example](../../examples/gitea/README.md) uses. The install guide says so, and a test compares them with the build

## Files to download

- [x] For each version tag, the workflow builds the forge files and the extension with `docker build --target release --output release .`
- [x] It publishes them on the GitHub release of that version: one archive for the forge, one zip file for Chrome and Firefox, and their checksums
- [x] Use these downloads in the install guide and in the extension guide, with the build from source as the other way
- [x] Publish the first version with downloads, and check on GitHub what no test covers: the release and its three files. Done with `v0.1.1`

## Extension

- [x] Take the version number of the extension from the version tag
- [x] Check the built extension with Mozilla's own checker, `web-ext lint`
- [x] Decide how Firefox users keep it installed: Firefox only keeps extensions signed by Mozilla. It will be in Mozilla's store, with the ID `bluediff@amasson42.github.io`
- [x] Texts, screenshots, privacy page and [guide](../STORES.md) for the two stores
- [x] A workflow for each store, that sends the extension after a release and cancels itself when its secrets are not set. Tested against pretend stores
- [ ] First version in the Firefox store: needs an account
- [ ] First version in the Chrome store: needs an account, and is sent by hand

## Example

- [x] [Example](../../examples/gitea/README.md) that starts Gitea with Bluediff already in its pages, from the published image
