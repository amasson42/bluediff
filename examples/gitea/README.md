# Example: Gitea with Bluediff

Starts a Gitea on your machine, with the **Graph** button already in its pages. Nothing has to be built: the files come from the published Docker image.

## Start it

From this folder:

```sh
docker compose up -d --wait
```

Open http://localhost:3000 and register. **The first account is the administrator.** If port 3000 is taken, put `GITEA_PORT=3001` in front of the command.

## See a graph

1. In Gitea, create an empty repository called `demo`.
2. Push two versions of a Blueprint. The test files of this project include some. From this folder, with your user name in place of `<user>`:

   ```sh
   assets=$(cd ../../parser/tests/assets && pwd)
   git init -b main /tmp/demo && cd /tmp/demo
   cp "$assets/5.6_WBP_Notification_v1.uasset" WBP_Notification.uasset
   git add . && git commit -m "Add the notification"
   cp "$assets/5.6_WBP_Notification.uasset" WBP_Notification.uasset
   git commit -am "Add a priority"
   git push http://localhost:3000/<user>/demo.git main
   ```

3. In Gitea, open the commit "Add a priority" and click **Graph**.

Pull requests work the same way, and so do files in Git LFS, which is on in this example.

Gitea writes some `chown: … Read-only file system` lines in its log at each start. They are harmless: it cannot change the owner of the Bluediff files, and does not need to.

With another `GITEA_PORT`, use it in the addresses above too.

## Stop it

```sh
docker compose down       # keeps your repositories
docker compose down -v    # deletes them
```

## Update Bluediff

```sh
docker compose pull bluediff
docker compose up -d --force-recreate
```

If the page still runs the old version, reload it without the cache (Ctrl+Shift+R).

To try your own changes, build the image from the root of the repository with `docker build -t bluediff .`, then start the example with `BLUEDIFF_IMAGE=bluediff`.

## Use it for real

This example only answers on your own machine, over HTTP and with SQLite. For a real server, see [Gitea's guide](https://docs.gitea.com/installation/install-with-docker). For a Gitea that you already have, follow the [install guide](../../docs/INSTALL.md).
