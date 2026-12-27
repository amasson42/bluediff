# 4. Other forges

**Done when:** the extension shows graph diffs on Gitea, Forgejo and GitLab without any change to the server, and a guide explains how to add another forge.

## Adapter

- [x] Move what depends on the forge into a small adapter: find the files, find both versions, download them, choose where to put the viewer
- [x] [Guide](../ADAPTERS.md) and test page for writing a new adapter

## Browser extension

For forges that cannot load a custom script, and for users who do not manage the server.

- [x] Chrome and Firefox extension built from the same code
- [x] The user chooses which sites it runs on
- [x] Download from S3 without a bucket rule, using the extension's own permission

## GitLab

- [x] Adapter for merge request and commit pages
- [x] Check that a logged-in browser can download LFS files. It can, from the normal raw file address
- [x] Install on the server through [custom HTML header tags](https://docs.gitlab.com/administration/custom_html_header_tags/), available on self-managed GitLab since 17.1. If GitLab's security policy is turned on, it must also allow the script
- [x] Older GitLab versions: use the extension

## Next forges

- [x] Choose from real demand: none needed for now (December 2026). The [guide](../ADAPTERS.md) explains how to add one later
