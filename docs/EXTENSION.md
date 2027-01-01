# Use the browser extension

The extension shows Blueprint graphs in Gitea, Forgejo and GitLab without any change to the server. Use it when you do not manage the forge, when the forge cannot load a script, or to try Bluediff.

It works in Chrome, Edge and other Chromium browsers from version 126, and in Firefox from version 128. If your forge already has Bluediff, you do not need the extension. With both, only one runs.

## Get it

**Download** `bluediff-extension.zip` from the [latest release](https://github.com/amasson42/bluediff/releases/latest). The same file is for Chrome, Edge and Firefox. The extension is not in the browsers' stores yet.

**Or build it** with Docker, from a copy of this repository:

```sh
docker build --target extension --output dist .
```

This writes `dist/bluediff-extension.zip`, and the same files in the folder `dist/extension/`.

## Add it to Chrome or Edge

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Extract the zip file into a folder that you keep: the browser reads it at each start.
3. Click **Load unpacked** and choose that folder.

**To update it**, replace the content of the folder with the new version, then click the reload arrow of Bluediff in `chrome://extensions`.

## Add it to Firefox

**To try it:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose `bluediff-extension.zip`. Firefox forgets it when it closes.

**To keep it:** Firefox only keeps extensions signed by Mozilla. Until Bluediff is in Mozilla's store, sign your own copy: put your own ID in `browser_specific_settings` in `extension/manifest.json`, build it, send the zip file to [addons.mozilla.org](https://addons.mozilla.org/developers/) with your account, and choose to distribute it yourself. Mozilla gives you a file to install.

## Turn it on for your forge

The extension runs on no site until you choose one.

1. Open a page of your forge.
2. Click the Bluediff icon in the toolbar, then **Turn on for** your site, and accept the browser's question.

Each `.uasset` and `.umap` file of a commit, pull request, merge request or comparison, or on its own page, now has a **Graph** button, and the first one also **All assets**. The same menu lists your sites and turns them off.

## When the forge keeps its files on S3

Some forges send the browser to S3 for LFS files. The first time, the graph does not open and a message names the address. Click the Bluediff icon, then **Allow** that address, and open the graph again. The S3 bucket needs no rule.

## What it can do

| Permission | Why |
| --- | --- |
| The sites you choose | To add the button and download the files, with your login on that site |
| The active tab, when you click the icon | To know which site to offer |
| Scripts, storage | To run on your sites, and to remember them |
| Web requests | To learn which S3 address a forge uses. It only sees the sites you allowed |

Files are read in your browser. The extension sends nothing anywhere, and changes nothing on the forge. More in [Privacy](PRIVACY.md).
