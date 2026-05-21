import { Client, Collection, GatewayIntentBits } from 'discord.js'
import { cfg }                                   from '@startup/config'
import { load_commands }                         from '@discord/handlers/command.handler'
import { handle_interaction }                    from '@discord/router'
import { Command }                               from '@t/command'

// - lua-aegis management bot startup - \\

const is_dev = cfg.is_dev

if (!is_dev) {
  console.log = () => {}
}

type extended_client = Client & {
  commands: Collection<string, Command>
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
}) as extended_client

client.once('ready', async () => {

  console.log(`[ - READY - ] logged in as ${client.user?.tag}`)

  await load_commands(client)

  client.user?.setActivity('Lua Aegis', { type: 4 /* Custom */ })

  console.log(`[ - READY - ] lua-aegis bot is online`)

})

client.on('interactionCreate', interaction => {

  handle_interaction(interaction, client).catch(err => {
    console.log(`[ - INTERACTION - ] unhandled error: ${(err as Error).message}`)
  })

})

client.on('error', err => {
  console.log(`[ - CLIENT ERROR - ] ${err.message}`)
})

// - process-level error safety - \\
process.on('unhandledRejection', (reason) => {
  console.log(`[ - UNHANDLED REJECTION - ] ${String(reason)}`)
})

process.on('uncaughtException', (err) => {
  console.log(`[ - UNCAUGHT EXCEPTION - ] ${err.message}`)
  process.exit(1)
})

// - graceful shutdown - \\
async function shutdown(signal: string): Promise<void> {

  console.log(`[ - SHUTDOWN - ] received ${signal}, destroying client`)
  client.destroy()
  process.exit(0)

}

process.on('SIGTERM', () => { shutdown('SIGTERM').catch(() => process.exit(1)) })
process.on('SIGINT',  () => { shutdown('SIGINT').catch(() => process.exit(1)) })

client.login(cfg.discord_token).catch(err => {
  console.log(`[ - LOGIN FAILED - ] ${err.message}`)
  process.exit(1)
})
