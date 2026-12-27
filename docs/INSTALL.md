# Install Bluediff in Gitea or Forgejo

Bluediff adds a **Graph** button to each `.uasset` file in commit and pull request pages. It is a folder of static files that your forge serves itself: no server, database or account to add.

You need Gitea 1.19 or later, or Forgejo 1.21 or later, and access to the forge's files.

> **Only install files that you trust.** The script runs in every page of the forge, with the login of the person who opens it. Whoever can change these files can act as any of your users. Build them yourself, and give write access to the folder only to the forge's administrators.

## 1. Build the files

With Docker, from a copy of this repository:

```sh
docker build --target forge --output dist/forge .
```

This writes four files to `dist/forge/`, about 500 KB. Without Docker, see [the README](../README.md#build-without-docker): `npm run build` writes the same folder.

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
cp -r dist/forge/. "$custom/public/assets/bluediff/"
cat install/footer.tmpl >> "$custom/templates/custom/footer.tmpl"
```

**With Docker.** Replace `gitea` with the name of your container:

```sh
custom=/data/gitea
docker exec gitea mkdir -p "$custom/public/assets/bluediff" "$custom/templates/custom"
docker cp dist/forge/. "gitea:$custom/public/assets/bluediff/"
docker exec -i gitea sh -c "cat >> $custom/templates/custom/footer.tmpl" < install/footer.tmpl
```

The last command adds one line to `footer.tmpl` and keeps what is already there. Run it only once. The forge must be able to read the files.

## 4. Restart the forge

The forge reads its templates when it starts. Then open a commit that changes a Blueprint: the file has a **Graph** button.

A forge under a sub-path, such as `https://example.com/git/`, needs nothing more.

## LFS and S3

| Where LFS files are | What to do |
| --- | --- |
| On the server's disk | Nothing |
| On S3 | Nothing |
| On S3, with `SERVE_DIRECT = true`, in Gitea | Nothing. If S3 refuses the browser, Bluediff downloads the file through Gitea |
| On S3, with `SERVE_DIRECT = true`, in Forgejo | The bucket must allow your forge's address, as below |

`SERVE_DIRECT` is off by default. When it is on, the forge sends the browser to S3, and the browser asks S3 whether your forge's pages may read the file. The rule for the bucket, in the format of Amazon S3:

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

## Update

1. Build the new files.
2. Empty the `bluediff` folder and copy the new files into it.
3. In `footer.tmpl`, replace the Bluediff line with the one from the new `install/footer.tmpl`. Its `?v=` number makes browsers load the new script instead of the one they kept.
4. Restart the forge.

## Remove

Delete the Bluediff line from `footer.tmpl`, delete the `bluediff` folder, and restart the forge. Bluediff stores nothing else.

## When it does not work

| What you see | Likely cause |
| --- | --- |
| No **Graph** button | The forge was not restarted, or the line is not in `templates/custom/footer.tmpl`. Open the page's source and search for `bluediff` |
| No button, and the browser's console shows a 404 for `bluediff.js` | The files are in the wrong folder for this version: see step 2 |
| "The browser could not download this file" | `SERVE_DIRECT` is on and the bucket has no rule: see [LFS and S3](#lfs-and-s3) |
| "This file is stored in LFS, but this repository does not have it" | The file was never sent to this repository. Its author runs `git lfs push --all <remote>` |
| "This asset is a …, not a Blueprint" | Bluediff only draws Blueprints. The page keeps the forge's own display |

## Limits

- One view of Forgejo and Gitea has no button: an address that ends with `/files/{commit}`, which Forgejo opens when you select the first commits of a pull request. Single commits and other ranges work.
- Files over 64 MB are not read.
- Browsers: Chrome or Edge 123, Firefox 121, Safari 17.5, or later. The tests use WebKit, the engine of Safari, and not Safari itself.
