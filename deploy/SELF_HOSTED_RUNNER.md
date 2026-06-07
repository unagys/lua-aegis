# Self-hosted GitHub Actions runner (VPS)

The `deploy` workflow (`.github/workflows/deploy.yml`) runs on a **self-hosted runner that lives on the
VPS** with the label `lua-aegis-vps`.

## Why

GitHub-hosted runners connect to the VPS from a different egress IP on every run, and Hostinger's
firewall blocks those IPs on port 22 (only the owner IP is allowed). So `appleboy/ssh-action` always
failed with `dial tcp ***:22: i/o timeout`, and retrying never helped — every GH runner IP is blocked.

A self-hosted runner makes only **outbound** long-poll connections to GitHub, so there is no inbound
SSH for the firewall to drop. The deploy job just runs `deploy.sh` locally on the box.

## One-time setup (run on the VPS over your own SSH)

1. Open the repo on GitHub → **Settings → Actions → Runners → New self-hosted runner → Linux**.
   GitHub shows the current download + `./config.sh` commands with a short-lived registration token.
   Run the **download/extract** block as shown, in a dedicated dir:

   ```bash
   mkdir -p /opt/actions-runner && cd /opt/actions-runner
   # paste GitHub's download + tar xzf lines here (they include the current runner version)
   ```

2. Configure — use GitHub's `./config.sh` line but **add the label, name, and unattended flags**:

   ```bash
   # runner runs as root here (same user that owns pm2 + /srv/lua-aegis); allow it:
   export RUNNER_ALLOW_RUNASROOT=1
   ./config.sh \
     --url https://github.com/bimoraa/lua-aegis \
     --token <REGISTRATION_TOKEN_FROM_GITHUB> \
     --labels lua-aegis-vps \
     --name lua-aegis-vps \
     --unattended --replace
   ```

   (`self-hosted` is added automatically; the workflow targets `[self-hosted, lua-aegis-vps]`.)

3. Install + start as a service so it survives reboots:

   ```bash
   ./svc.sh install
   ./svc.sh start
   ./svc.sh status     # should show "active (running)"
   ```

## Verify

- GitHub → Settings → Actions → Runners: `lua-aegis-vps` shows **Idle** (green).
- Push to `main` (or run the workflow manually via **Actions → deploy → Run workflow**) → the job
  should run on the VPS and stream `deploy.sh` output.

## Notes

- The old `VPS_HOST` / `VPS_USER` / `VPS_SSH_KEY` / `VPS_PORT` secrets are **no longer used** by the
  workflow. Safe to leave or delete.
- The runner runs as the same user that already had working `git pull` on `/srv/lua-aegis`, so it
  inherits the existing git credentials — no extra auth setup needed.
- `deploy.sh` is idempotent (`git reset --hard origin/main` + atomic `.next` swap) and auto-rebuilds
  the loader on the VPS when `loader.template.lua` changed (or `FORCE_LOADER_REBUILD=1`).
- To pause auto-deploy: `./svc.sh stop` (or remove the runner from GitHub).
