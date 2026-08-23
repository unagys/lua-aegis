// - PM2 process map for the lua-aegis stack (website + admin bot + user bot).                       - \\
// - each app reads its OWN .env from its package dir (Next.js auto-loads; bots load via their        - \\
// - startup). run on the VPS with:  pm2 start ecosystem.config.js  then  pm2 save                   - \\
// - reload (zero-downtime) is what the deploy script + GitHub Action call after a build.             - \\

module.exports = {
  apps: [
    {
      // - Next.js website. start:ws runs the custom server.ts so /ws/* upgrades work (plain          - \\
      // - `next start` does NOT accept WebSocket upgrades). listens on PORT (default 3001).           - \\
      name             : 'lua-aegis-web',
      cwd              : './lua-aegis',
      script           : 'npm',
      args             : 'run start:ws',
      // - NODE_OPTIONS max-old-space-size=1280 = cap V8 heap di 1280MB. pm2 ceiling 1500MB ngasih    - \\
      // - 220MB buat off-heap (Buffers, native handles, jemalloc frag) sebelum SIGKILL. tanpa flag    - \\
      // - V8 auto-sense bisa lewatin pm2 limit duluan = restart loop kayak insiden 2026-05-28.        - \\
      env              : { NODE_ENV: 'production', PORT: '3001', NODE_OPTIONS: '--max-old-space-size=1280' },
      max_memory_restart: '1500M',
      time             : true,
    },
    {
      // - admin / management bot (invites, keys, panel setup). - \\
      name             : 'lua-aegis-bot',
      cwd              : './lua-aegis-bot',
      script           : 'npm',
      args             : 'run start',
      env              : { NODE_ENV: 'production' },
      max_memory_restart: '300M',
      time             : true,
    },
    {
      // - isolated A7MC origin. secrets stay in root-owned files; PM2 only carries their paths. - \\
      name             : 'lua-aegis-ext',
      cwd              : '/var/www/lua-aegis-ext/current/lua-aegis',
      uid              : 'lua-aegis-ext',
      gid              : 'lua-aegis-ext',
      script           : 'npm',
      args             : 'run start:a7mc',
      env              : {
        NODE_ENV                            : 'production',
        PORT                                : '3002',
        NODE_OPTIONS                        : '--max-old-space-size=768',
        A7MC_EXTERNAL_AUTH_ENABLED          : '1',
        A7MC_SCRIPT_ALLOWLIST               : process.env.A7MC_SCRIPT_ALLOWLIST,
        A7MC_ROOT_KEK_FILE                  : '/etc/lua-aegis/secrets/a7mc_root_kek.b64',
        A7MC_SIGNING_ACTIVE_PRIVATE_KEY_FILE: '/etc/lua-aegis/secrets/a7mc_ed25519_active.pk8.b64',
      },
      max_memory_restart: '900M',
      time             : true,
    },
    {
      // - customer-facing user bot (/whitelist, panel buttons, sessions). - \\
      name             : 'lua-aegis-user-bot',
      cwd              : './lua-aegis-user-bot',
      script           : 'npm',
      args             : 'run start',
      env              : { NODE_ENV: 'production' },
      max_memory_restart: '300M',
      time             : true,
    },
  ],
}
