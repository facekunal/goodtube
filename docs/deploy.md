# Deploying GoodTube

One always-on container on a small x86_64 VM (written for Oracle Cloud's 1 GB free-tier micro, running Ubuntu), reached only over [Tailscale](https://tailscale.com/). The image is built on your own machine and copied over SSH. The VM never builds it, and no registry is involved.

The app has no login. Anyone who can reach it can use it, so keep it off public interfaces:

- `compose.yaml` publishes the port on `127.0.0.1` only. Do not change that to a bare `3000:3000`: Docker can bypass the host firewall.
- Do not open any port for it in the Oracle security list.
- Use `tailscale serve`, never `tailscale funnel` (Funnel makes it public).
- Run one instance only. The refresh timer lives inside the server process.

In the commands below, `vm` is your SSH name for the VM (for example `ubuntu@203.0.113.10`). Each block says where it runs.

## 1. Prepare the VM (once)

Check the architecture first:

```bash
# on the VM
uname -m    # expect x86_64; if not, change --platform in step 3
```

Add swap. 1 GB of RAM is tight without it. Skip this if `swapon --show` already lists some.

```bash
# on the VM
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Install Docker Engine and the Compose plugin by following [Docker's Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/) (Engine 25 or later). Then:

```bash
# on the VM
sudo systemctl enable --now docker   # start on boot
sudo usermod -aG docker "$USER"      # use docker without sudo; this group is as powerful as root
exit                                 # log in again for the group to apply
```

## 2. App directory and settings (once)

The container runs as uid 1000 and writes the database to a host directory, so that uid must own it. Your login user may not be uid 1000 (`id -u` shows it), so set the owner explicitly.

```bash
# on the VM
mkdir -p ~/goodtube/data
sudo chown 1000:1000 ~/goodtube/data
touch ~/goodtube/.env
chmod 600 ~/goodtube/.env
```

Edit `~/goodtube/.env`:

```bash
YOUTUBE_API_KEY=your-key
TZ=Europe/London          # your timezone: the daily page changes at midnight here
GOODTUBE_TAG=abc1234      # the image tag from step 3
GOODTUBE_DATA_DIR=./data
```

`TZ` takes an [IANA name](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones). A misspelled name silently means UTC, so check it in step 4. If your shell on the VM exports `TZ`, the shell value wins over this file.

The optional settings in [`.env.example`](../.env.example) (`SCORER_*`, `RSS_REFRESH_MINUTES`, `HN_DISCOVERY`) also go here. `PORT` is ignored under Docker. `GOODTUBE_PORT` changes the port on the VM's loopback address if 3000 is taken.

## 3. Build the image and copy it over

On your own machine, from a clean checkout of the commit you want to run:

```bash
# on your machine
TAG=$(git rev-parse --short HEAD)
docker buildx build --platform linux/amd64 --load -t goodtube:$TAG .
docker image inspect -f '{{.Architecture}}' goodtube:$TAG    # must print amd64
docker save goodtube:$TAG | gzip | ssh vm 'gunzip | docker load'
scp compose.yaml vm:goodtube/
echo $TAG                                                    # put this in GOODTUBE_TAG on the VM
```

This works from an Apple Silicon or other arm64 machine without emulation, because the image holds no native code. The build fails with a list of files if that ever stops being true.

## 4. Start it

If you are moving an existing database, do [that section](#moving-an-existing-database) first.

```bash
# on the VM
cd ~/goodtube
docker compose up -d
docker compose ps                # STATUS becomes "healthy"
docker compose logs -f goodtube  # wait for "pipeline done" (a few minutes on an empty database)
docker compose exec goodtube node -e 'console.log(Intl.DateTimeFormat().resolvedOptions().timeZone, new Date().toString())'
curl -s http://127.0.0.1:3000/api/health
```

The container restarts after a crash or a reboot (`restart: unless-stopped`). A container you stop yourself stays stopped.

## 5. Reach it over Tailscale

1. Install Tailscale on the VM ([Linux instructions](https://tailscale.com/download/linux)), then run `sudo tailscale up`.
2. In the admin console's [DNS page](https://login.tailscale.com/admin/dns), enable MagicDNS and HTTPS certificates. Certificates are listed in public Certificate Transparency logs, including the machine's full name, so rename the machine first if its name is sensitive.
3. Serve the app to your tailnet:

```bash
# on the VM
sudo tailscale serve --bg 3000
tailscale serve status           # shows the https://<machine>.<tailnet>.ts.net address
```

`--bg` keeps this across reboots. `sudo tailscale serve reset` turns it off. Install Tailscale on your phone or laptop and open the address. From a device outside your tailnet, `http://<public-ip>:3000` must not load.

## Updating and rolling back

Back up first (below). Then repeat step 3 for the new commit, and on the VM set `GOODTUBE_TAG` to the new tag and run `docker compose up -d`.

To roll back, set `GOODTUBE_TAG` to the previous tag and run `docker compose up -d` again. If the newer version changed the database and the old one misbehaves, also restore the backup. Keep the previous image on the VM, and remove older ones with `docker image rm goodtube:<tag>` (`docker image ls goodtube` lists them).

## Backup

Don't copy `goodtube.db` by itself while the app runs: recent writes are in `goodtube.db-wal`. This writes a consistent single-file copy, with the app running:

```bash
# on the VM
cd ~/goodtube
BACKUP=backup-$(date +%F-%H%M%S).db
docker compose exec -T goodtube node -e 'const { DatabaseSync } = require("node:sqlite"); new DatabaseSync("/data/goodtube.db", { readOnly: true }).prepare("VACUUM INTO ?").run(process.argv[1])' "/data/$BACKUP"
ls -l data/$BACKUP
```

Then keep a copy off the VM:

```bash
# on your machine
scp vm:goodtube/data/backup-<date>.db .
```

Nothing does this automatically. Old backups stay in `data/` until you delete them with `sudo rm`.

## Restore

Set `RESTORE` to the backup you want. The current database is moved aside, not deleted. Moving the old `-wal` and `-shm` files away matters: SQLite would otherwise apply them to the restored file.

```bash
# on the VM
cd ~/goodtube
RESTORE=data/backup-<date>.db
OLD=data/before-restore-$(date +%F-%H%M%S)
test -s "$RESTORE" &&
  docker compose stop &&
  sudo mkdir "$OLD" &&
  sudo find data -maxdepth 1 -name 'goodtube.db*' -exec mv {} "$OLD"/ \; &&
  sudo cp "$RESTORE" data/goodtube.db &&
  sudo chown 1000:1000 data/goodtube.db &&
  docker compose up -d
```

Check the feed, then remove the `before-restore-*` directory when you no longer need it.

## Moving an existing database

This brings your history, likes and followed channels from a machine that has been running GoodTube. Stop `npm run dev` or `npm start` there first, and don't use that copy again afterwards, or the two will drift apart.

```bash
# on your machine, in the repo (Node 22.13+)
node -e 'const { DatabaseSync } = require("node:sqlite"); new DatabaseSync("data/goodtube.db", { readOnly: true }).prepare("VACUUM INTO ?").run(process.argv[1])' "$HOME/goodtube-move.db"
scp "$HOME/goodtube-move.db" vm:goodtube/
```

If your database is somewhere else (`GOODTUBE_DB`), use that path. Then run the [restore](#restore) block on the VM with `RESTORE=goodtube-move.db`. On a new VM this also starts the app, so do step 5 next.

## Troubleshooting

- **`unable to open database file`, every page returns 500:** the data directory is not owned by uid 1000. Run `sudo chown -R 1000:1000 ~/goodtube/data`, then `docker compose restart`.
- **`bind source path does not exist`:** create the data directory (step 2).
- **`required variable ... is missing`:** add that setting to `~/goodtube/.env`.
- **`No such image`:** `GOODTUBE_TAG` does not match a loaded image (`docker image ls goodtube`).
- **Killed or restarting under load:** `docker inspect -f '{{.State.OOMKilled}}' goodtube-goodtube-1` and `free -h`. The limits are `mem_limit` and `--max-old-space-size` in `compose.yaml`.

`docker compose config` and an unfiltered `docker inspect` print your API keys. Don't paste their output anywhere.
