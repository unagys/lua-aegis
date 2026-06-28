import { Client, Collection, GatewayIntentBits } from 'discord.js'
import { cfg }                                   from '@startup/config'
import { load_commands }                         from '@discord/handlers/command.handler'
import { handle_interaction }                    from '@discord/router'
import { rebuild_from_discord }                  from '@bot/features/tickets/state'
import { ticket_settings }                       from '@bot/features/tickets/ticket.config'
import { logger }                                from '@utils'
import { Command }                               from '@type/command'

// - lua-aegis management bot startup - \\

type extended_client = Client & {
  commands: Collection<string, Command>
}

// - intents: Guilds covers slash-command + button/select/modal interactionCreate. MessageContent is  - \\
// - privileged and only added when TICKET_TRANSCRIPTS=1 — required to read message text for ticket    - \\
// - transcripts. enabling it WITHOUT the matching Developer-Portal toggle makes the login fail, so it - \\
// - stays opt-in.                                                                                      - \\
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    ...(ticket_settings.transcripts ? [GatewayIntentBits.MessageContent] : []),
  ],
}) as extended_client

client.once('ready', async () => {

  logger.info('READY', `logged in as ${client.user?.tag}`)

  await load_commands(client)

  // - restore open tickets from discord (stateless: threads are the source of truth) - \\
  await rebuild_from_discord(client).catch(err => {
    logger.error('TICKETS', `rebuild failed: ${(err as Error).message}`)
  })

  client.user?.setActivity('Lua Aegis', { type: 4 /* Custom */ })

  logger.info('READY', 'lua-aegis bot is online')

})

client.on('interactionCreate', interaction => {

  handle_interaction(interaction, client).catch(err => {
    logger.error('INTERACTION', `unhandled error: ${(err as Error).message}`)
  })

})

client.on('error', err => {
  logger.error('CLIENT ERROR', err.message)
})

// - process-level error safety - \\
process.on('unhandledRejection', (reason) => {
  logger.error('UNHANDLED REJECTION', String(reason))
})

process.on('uncaughtException', (err) => {
  logger.error('UNCAUGHT EXCEPTION', err.message)
  process.exit(1)
})

// - graceful shutdown - \\
async function shutdown(signal: string): Promise<void> {

  logger.info('SHUTDOWN', `received ${signal}, destroying client`)
  await client.destroy()
  process.exit(0)

}

process.on('SIGTERM', () => { shutdown('SIGTERM').catch(() => process.exit(1)) })
process.on('SIGINT',  () => { shutdown('SIGINT').catch(() => process.exit(1)) })

client.login(cfg.discord_token).catch(err => {
  logger.error('LOGIN FAILED', err.message)
  process.exit(1)
})
