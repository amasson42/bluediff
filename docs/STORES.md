# Publish the extension in the browsers' stores

For the owner of the repository. To install the extension, see [EXTENSION.md](EXTENSION.md).

Two workflows send the extension of each release to the stores: [firefox.yml](../.github/workflows/firefox.yml) and [chrome.yml](../.github/workflows/chrome.yml). The release starts them. You can also start one by hand: **Actions**, then **Publish to Firefox** or **Publish to Chrome**, then **Run workflow** with a version such as `v1.2.3`.

A workflow **cancels itself when its secrets are not set**, so each store is off until you set it up. Once the secrets are there, every new version tag goes to that store, and is public when the store accepts it.

## Set a secret

On GitHub: **Settings > Secrets and variables > Actions > New repository secret**. Paste the value there and nowhere else. GitHub never shows it again, and hides it in the logs.

| Secret | Store | What it is |
| --- | --- | --- |
| `AMO_API_KEY` | Firefox | "JWT issuer" |
| `AMO_API_SECRET` | Firefox | "JWT secret" |
| `CHROME_SERVICE_ACCOUNT` | Chrome | The whole content of the JSON key file |
| `CHROME_PUBLISHER_ID` | Chrome | The ID of your publisher account |
| `CHROME_ITEM_ID` | Chrome | The 32 letters of the extension's ID |

## Firefox

The workflow can also make the first version.

1. Create an account on [addons.mozilla.org](https://addons.mozilla.org/developers/). Its display name is public.
2. On the page of the [API keys](https://addons.mozilla.org/developers/addon/api/key/), accept the agreement and generate the keys. Set `AMO_API_KEY` and `AMO_API_SECRET`.
3. Publish a version after `v0.6.0`, or run the workflow for one. Older ones have a placeholder in place of the ID, and the workflow refuses them.
4. On the page of the add-on, add the [icon](../extension/icons/128.png) and the [screenshots](../extension/store/screenshots). This is needed once.

The texts come from [description.txt](../extension/store/description.txt) and [firefox.mjs](../extension/store/firefox.mjs), and replace those on the site at each version. The workflow also sends the source code, which Mozilla asks for, and how to build it.

The ID, `bluediff@amasson42.github.io`, must never change: Firefox would see another extension, and nobody would get the updates.

## Chrome

Google only takes the first version by hand.

1. Register on the [developer dashboard](https://chrome.google.com/webstore/devconsole). There is a fee to pay once, and 2-step verification must be on. The store shows your contact address to everybody, and the address of the account cannot change, so use one made for this.
2. **New item**, then upload `bluediff-extension.zip` from the [latest release](https://github.com/amasson42/bluediff/releases/latest).
3. Fill in the pages with the texts below, and submit. The review often takes a few days, and can take weeks.

When the first version is accepted, let the workflow send the next ones:

4. In the [Google Cloud console](https://console.cloud.google.com/), create a project, enable the **Chrome Web Store API**, and create a service account. It needs no role.
5. In the developer dashboard, under **Account**, add the email address of the service account.
6. In the Google Cloud console, create a **JSON key** for the service account. Set the content of the file as `CHROME_SERVICE_ACCOUNT`, then delete the file: it gives access to your extension.
7. Set `CHROME_PUBLISHER_ID`, from **Publisher > Settings** in the dashboard, and `CHROME_ITEM_ID`, from the **Package** tab of the extension.

### Store listing

| Field | Value |
| --- | --- |
| Description | The content of [description.txt](../extension/store/description.txt) |
| Category | Developer Tools |
| Language | English |
| Store icon | [128.png](../extension/icons/128.png) |
| Screenshots | The four of [extension/store/screenshots](../extension/store/screenshots), 1280 × 800 |
| Homepage | `https://github.com/amasson42/bluediff` |
| Support | `https://github.com/amasson42/bluediff/issues` |

### Privacy practices

**Single purpose**

> Shows the changes of Unreal Engine assets as graphs, in the commit and pull request pages of the git forges that the user chooses.

**Why each permission**

| Permission | Text |
| --- | --- |
| `activeTab` | When the user clicks the icon, the popup reads the address of the current tab, to offer to turn the extension on for that site. |
| `scripting` | Adds the button to the pages of the sites that the user turned on. Nothing runs on other sites. |
| `storage` | Remembers the sites that the user turned on, and the addresses where these sites keep their files. |
| `webRequest` | Some git forges redirect a download to another address, such as an S3 bucket. The extension reads the address of that redirection, only for its own downloads on the sites that the user turned on, to tell the user which address to allow. It does not block or change any request. |
| Host permissions | Git forges are often hosted by the user's company, so their addresses cannot be known in advance. All host permissions are optional: the extension has none when installed, and asks for one site when the user turns it on for that site. It is used to add the button and to download the two versions of a changed file. |

**Remote code:** No. All the code, with its WebAssembly file, is in the package.

**Data usage:** tick none of the kinds of data, and the three statements at the end.

**Privacy policy:** `https://github.com/amasson42/bluediff/blob/main/docs/PRIVACY.md`

### Test instructions

> The extension only acts on pages of Gitea, Forgejo and GitLab. To try it, start an empty Gitea: docker run --rm -p 3000:3000 -e GITEA__security__INSTALL_LOCK=true gitea/gitea:28.5.0
> Register at http://localhost:3000, then follow "See a graph" in https://github.com/amasson42/bluediff/blob/main/examples/gitea/README.md: it pushes two versions of a file. Open the commit, click the icon of the extension, "Turn on for localhost", then "Graph" next to the file.
