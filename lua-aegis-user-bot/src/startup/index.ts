import 'dotenv/config'
import {
  Client,
  Collection,
  GatewayIntentBits,
  Partials,
} from 'discord.js'
import { Command }                          from '@type/command'
import { handle_interaction }               from '@discord/router'
import { load_commands, register_commands } from '@discord/load_commands'
import { start_expired_unwhitelist_manager,
         stop_expired_unwhitelist_manager } from '@managers/expired_unwhitelist.manager'
import { init_invite_tracker }              from '@managers/invite_tracker.manager'

// - boot — connect gateway, load commands, register slash defs, wire interactionCreate. - \\

interface bot_client extends Client {
  commands: Collection<string, Command>
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
  ],
  partials: [Partials.Channel],
}) as bot_client

client.commands = new Collection<string, Command>()

client.once('ready', async () => {

  console.log(`[ - READY - ] logged in as ${client.user?.tag} (${client.user?.id})`)

  try {
    const __defs = await load_commands(client)
    if (!client.application?.id) throw new Error('client.application.id missing')
    await register_commands(client.application.id, __defs)
  } catch (err) {
    console.log('[ - READY - ] command registration failed:', err)
  }

  start_expired_unwhitelist_manager(client)

  // - invite rewards: warm the invite-use cache + wire join tracking (fail-closed without Manage Server). - \\
  init_invite_tracker(client)

})

client.on('interactionCreate', interaction => {
  void handle_interaction(client, interaction)
})

const __token = process.env.DISCORD_TOKEN
if (!__token) {
  console.log('[ - BOOT - ] missing DISCORD_TOKEN')
  process.exit(1)
}

client.login(__token).catch(err => {
  console.log('[ - BOOT - ] login failed:', err)
  process.exit(1)
})

// - graceful shutdown - \\
const __shutdown = (sig: string) => {
  console.log(`[ - SHUTDOWN - ] received ${sig}, destroying client`)
  stop_expired_unwhitelist_manager()
  client.destroy().finally(() => process.exit(0))
}
process.on('SIGINT',  () => __shutdown('SIGINT'))
process.on('SIGTERM', () => __shutdown('SIGTERM'))
