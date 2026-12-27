# 4. Other forges

**Done when:** the extension shows graph diffs on Gitea, Forgejo and GitLab without any change to the server, and a guide explains how to add another forge.

## Adapter

- [ ] Move what depends on the forge into a small adapter: find the files, find both versions, download them, choose where to put the viewer
- [ ] Guide and test page for writing a new adapter

## Browser extension

For forges that cannot load a custom script, and for users who do not manage the server.

- [ ] Chrome and Firefox extension built from the same code
- [ ] The user chooses which sites it runs on
- [ ] Download from S3 without a bucket rule, using the extension's own permission

## GitLab

- [ ] Adapter for merge request and commit pages
- [ ] Check that a logged-in browser can download LFS files; the API has an `lfs=true` option for this
- [ ] Install on the server through [custom HTML header tags](https://docs.gitlab.com/administration/custom_html_header_tags/), available on self-managed GitLab since 17.1. The script's address must also be added to GitLab's security policy
- [ ] Older GitLab versions: use the extension

## Next forges

- [ ] Choose from real demand, for example Bitbucket Data Center, Gogs or OneDev
