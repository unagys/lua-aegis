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
      env              : { NODE_ENV: 'production', PORT: '3001' },
      max_memory_restart: '600M',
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
