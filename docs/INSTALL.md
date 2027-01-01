# Install Bluediff in Gitea, Forgejo or GitLab

Bluediff adds a **Graph** button to each `.uasset` and `.umap` file in commit, pull request and compare pages and on its own page, and a **Conflict** button to those that a pull request cannot merge. **All assets**, on the first of them, lists what changed in each. It is a folder of static files that your forge serves itself: no server, database or account to add.

You need access to the forge's files, and one of these:

- Gitea 1.19 or later, or Forgejo 1.21 or later: follow the steps below.
- GitLab 17.1 or later, on your own server: do step 1, then go to [GitLab](#gitlab).

For another version, or without access to the server, use the [browser extension](EXTENSION.md).

> **Only install files that you trust.** The script runs in every page of the forge, with the login of the person who opens it. Whoever can change these files can act as any of your users. Take them from this project's own pages or build them yourself, and give write access to the folder only to the forge's administrators.

## 1. Get the files

Choose one way. Each gives a folder `bluediff` with the same content: `forge`, the files to copy, about 500 KB, and `install`, the lines to add to the forge's settings.

**Download them** from the [latest release](https://github.com/amasson42/bluediff/releases/latest):

```sh
curl -fLO https://github.com/amasson42/bluediff/releases/latest/download/bluediff-forge.tar.gz
curl -fsSL https://github.com/amasson42/bluediff/releases/latest/download/SHA256SUMS | sha256sum -c --ignore-missing
mkdir bluediff && tar -xzf bluediff-forge.tar.gz -C bluediff
```

**Or take them from the Docker image** of Bluediff, which also carries them:

```sh
mkdir bluediff
docker create --name bluediff-files ghcr.io/amasson42/bluediff:main
docker cp bluediff-files:/usr/share/nginx/html/forge bluediff/
docker cp bluediff-files:/usr/share/nginx/html/install bluediff/
docker rm bluediff-files
```

**Or build them** with Docker, from a copy of this repository:

```sh
docker build --target forge --output bluediff .
```

Without Docker, see [the README](../README.md#build-without-docker): `npm run build` writes the same two folders in `dist/`.

Then go into the folder, for the next steps: `cd bluediff`.

## 2. Find the forge's custom folder

It is written in **Site administration → Configuration → Custom File Root Path**. Usual places:

| Install | Custom folder |
| --- | --- |
| Docker image | `/data/gitea` in the container |
| Rootless Docker image | `/var/lib/gitea/custom` in the container |
| Program on the server | The `custom` folder next to the program, or the one in `GITEA_CUSTOM` |

Inside it, the files go in a folder that depends on the version:

| Version | Folder |
| --- | --- |
| Gitea 1.19 and 1.20 | `public/bluediff/` |
| Gitea 1.21 and later, Forgejo | `public/assets/bluediff/` |

The address is `/assets/bluediff/` in both cases.

## 3. Copy the files

**On the server.** Set `custom` to your folder, and use `public/bluediff` for Gitea 1.19 and 1.20:

```sh
custom=/path/to/custom
mkdir -p "$custom/public/assets/bluediff" "$custom/templates/custom"
cp -r forge/. "$custom/public/assets/bluediff/"
cat install/footer.tmpl >> "$custom/templates/custom/footer.tmpl"
```

**With Docker.** Replace `gitea` with the name of your container:

```sh
custom=/data/gitea
docker exec gitea mkdir -p "$custom/public/assets/bluediff" "$custom/templates/custom"
docker cp forge/. "gitea:$custom/public/assets/bluediff/"
docker exec -i gitea sh -c "cat >> $custom/templates/custom/footer.tmpl" < install/footer.tmpl
```

The last command adds one line to `footer.tmpl` and keeps what is already there. Run it only once. The forge must be able to read the files.

## 4. Restart the forge

The forge reads its templates when it starts. Then open a commit that changes a Blueprint: the file has a **Graph** button.

A forge under a sub-path, such as `https://example.com/git/`, needs nothing more.

## GitLab

These steps are for the Linux package and for the Docker image, which keep their settings in `/etc/gitlab/`. That folder survives GitLab's updates.

1. Copy the files. With Docker, replace `gitlab` with the name of your container:

   ```sh
   docker cp forge/. gitlab:/etc/gitlab/bluediff/
   docker exec gitlab chmod -R a+rX /etc/gitlab/bluediff
   ```

   On the server:

   ```sh
   sudo mkdir -p /etc/gitlab/bluediff
   sudo cp -r forge/. /etc/gitlab/bluediff/
   sudo chmod -R a+rX /etc/gitlab/bluediff
   ```

2. Add the lines of `install/gitlab.rb` to `/etc/gitlab/gitlab.rb`. One makes GitLab serve the files, the other adds the script to its pages. If your file already sets one of these two options, add to its value: only the last line counts.
3. Run `gitlab-ctl reconfigure`, then `gitlab-ctl restart` (with Docker, `docker exec gitlab` before each).

**If you turned on GitLab's content security policy** (`gitlab_rails['content_security_policy']`, off by default), it blocks the script. Allow scripts from GitLab itself:

```ruby
gitlab_rails['content_security_policy'] = {
  'enabled' => true,
  'directives' => {
    'script_src' => "'self' 'unsafe-eval' https://www.google.com/recaptcha/ https://www.recaptcha.net/",
  },
}
```

This is less strict than GitLab's own list, which only accepts scripts that GitLab marks itself. If you want to keep that list, use the extension.

**If GitLab is under a sub-path**, such as `https://example.com/gitlab/`, add it in front of `/-/bluediff/` in both lines.

**To update**, replace the files, replace the two lines with those of the new `install/gitlab.rb`, and repeat step 3. The `?v=` in them changes with the script, so that browsers load the new one. **To remove**, delete the two lines and the folder, and repeat step 3.

## LFS and S3

| Where LFS files are | What to do |
| --- | --- |
| On the server's disk | Nothing |
| On S3 | Nothing |
| On S3, with `SERVE_DIRECT = true`, in Gitea | Nothing. If S3 refuses the browser, Bluediff downloads the file through Gitea |
| On S3, with `SERVE_DIRECT = true`, in Forgejo | The bucket must allow your forge's address, as below |
| On S3, in GitLab, with `proxy_download` on | Nothing |
| On S3, in GitLab, with `proxy_download` off (the default) | The bucket must allow your forge's address, as below |

`SERVE_DIRECT` is off by default. In these cases the forge sends the browser to S3, and the browser asks S3 whether your forge's pages may read the file. The rule for the bucket, in the format of Amazon S3:

```json
[
  {
    "AllowedOrigins": ["https://git.example.com"],
    "AllowedMethods": ["GET"],
    "AllowedHeaders": ["*"]
  }
]
```

Write the address of your forge without a path or a final slash. This rule does not make files public: the forge still signs each download. In MinIO, the setting is for the whole server: `MINIO_API_CORS_ALLOW_ORIGIN=https://git.example.com`.

The [browser extension](EXTENSION.md) needs no rule.

## Update

1. Get the new files, as in step 1.
2. Empty the `bluediff` folder and copy the new files into it.
3. In `footer.tmpl`, replace the Bluediff line with the one from the new `install/footer.tmpl`. Its `?v=` changes with the script, so that browsers load the new one instead of the one they kept.
4. Restart the forge.

## Remove

Delete the Bluediff line from `footer.tmpl`, delete the `bluediff` folder, and restart the forge. Bluediff stores nothing else.

## When it does not work

| What you see | Likely cause |
| --- | --- |
| No **Graph** button | The forge was not restarted, or the line is not in `templates/custom/footer.tmpl`. Open the page's source and search for `bluediff` |
| No button, and the browser's console shows a 404 for `bluediff.js` | The files are in the wrong folder for this version: see step 2 |
| No **Conflict** button on a file in conflict | The forge finds conflicts a moment after a push. Open the first tab of the pull request: when it lists the file, reload the list of changed files |
| "The browser could not download this file" | The forge sends the browser to S3 and the bucket has no rule: see [LFS and S3](#lfs-and-s3) |
| "This file is stored in LFS, but this repository does not have it" | The file was never sent to this repository. Its author runs `git lfs push --all <remote>` |
| "This asset is a …, a kind that Bluediff does not show yet." or "There is no asset here any more" | The page keeps the forge's own display. The second one is a file that Unreal leaves behind when an asset moves |

## Limits

- Files over 64 MB are not read.
- Browsers: Chrome or Edge 123, Firefox 121, Safari 17.5, or later. The tests use WebKit, the engine of Safari, and not Safari itself.
