# Use the browser extension

The extension shows Blueprint graphs in Gitea, Forgejo and GitLab without any change to the server. Use it when you do not manage the forge, when the forge cannot load a script, or to try Bluediff.

It works in Chrome, Edge and other Chromium browsers from version 126, and in Firefox from version 128. If your forge already has Bluediff, you do not need the extension. With both, only one runs.

## Build it

From a copy of this repository, with Docker:

```sh
docker build --target extension --output dist .
```

This writes the folder `dist/extension/` and the same files as `dist/bluediff-extension.zip`. The extension is not in the browsers' stores yet.

## Add it to Chrome or Edge

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the folder `dist/extension/`. Keep the folder: the browser reads it at each start.

## Add it to Firefox

**To try it:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose `dist/bluediff-extension.zip`. Firefox forgets it when it closes.

**To keep it:** Firefox only keeps extensions signed by Mozilla. Send the zip file to [addons.mozilla.org](https://addons.mozilla.org/developers/) with your own account and choose to distribute it yourself. Mozilla signs it and gives you a file to install. Before you do, put your own ID in `browser_specific_settings` in `extension/manifest.json`.

## Turn it on for your forge

The extension runs on no site until you choose one.

1. Open a page of your forge.
2. Click the Bluediff icon in the toolbar, then **Turn on for** your site, and accept the browser's question.

Each `.uasset` file of a commit, pull request or merge request now has a **Graph** button. The same menu lists your sites and turns them off.

## When the forge keeps its files on S3

Some forges send the browser to S3 for LFS files. The first time, the graph does not open and a message names the address. Click the Bluediff icon, then **Allow** that address, and open the graph again. The S3 bucket needs no rule.

## What it can do

| Permission | Why |
| --- | --- |
| The sites you choose | To add the button and download the files, with your login on that site |
| The active tab, when you click the icon | To know which site to offer |
| Scripts, storage | To run on your sites, and to remember them |
| Web requests | To learn which S3 address a forge uses. It only sees the sites you allowed |

Files are read in your browser. The extension sends nothing anywhere, and changes nothing on the forge.
