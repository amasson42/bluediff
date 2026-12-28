# 5. Tests and ready-made downloads

**Done when:** a change that breaks a test publishes nothing, and each version has its Docker image, plus the forge files and the browser extension to download.

The standard delivery is the Docker image of the Bluediff service. The other files are built by the same workflow, inside Docker, so that nothing but Docker is needed to build them.

## Tests before publishing

- [ ] Run the parser tests, the unit tests and the page tests in Chromium, Firefox and WebKit on GitHub, for each pull request and push
- [ ] Publish only when all of them pass
- [ ] Run the forge tests on the newest Gitea and Forgejo before a version is published. The full list of versions and GitLab take too long for each push

## Docker image

- [x] Published by a workflow for Intel/AMD and ARM, on each push to `main` and for each version tag
- [ ] The image also carries the forge files, which the [Gitea example](../../examples/gitea/README.md) uses. Say so in the install guide, and test it

## Files to download

- [ ] For each version tag, the workflow builds the forge files and the extension with `docker build --target … --output …`
- [ ] It publishes them on the GitHub release of that version: one archive for the forge, one zip file for Chrome and Firefox, and their checksums
- [ ] Use these downloads in the install guide and in the extension guide, with the build from source as the other way

## Extension

- [ ] Take the version number of the extension from the version tag
- [ ] Check the built extension with Mozilla's own checker, `web-ext lint`
- [ ] Decide how Firefox users keep it installed: Firefox only keeps extensions signed by Mozilla, which needs an account

## Example

- [x] [Example](../../examples/gitea/README.md) that starts Gitea with Bluediff already in its pages, from the published image
