import { Client, Collection, REST, Routes } from 'discord.js'
import { readdirSync }                       from 'node:fs'
import { join }                              from 'node:path'
import { Command }                           from '@type/command'

// - command loader — walks features/commands/<group>/<feature>/, requires every *.commands.ts file, - \\
// - registers their .data with Discord and their .execute on the client.commands collection.        - \\

const __commands_root = join(__dirname, '..', 'features', 'commands')

interface bot_client extends Client {
  commands: Collection<string, Command>
}

/**
 * @description recursively collect all .commands.{ts,js} files under features/commands.
 *   ts in dev (ts-node), js in prod (compiled).
 * @param {string} dir
 * @returns {string[]}
 */
function __collect_command_files(dir: string): string[] {

  const __out: string[] = []

  for (const __entry of readdirSync(dir, { withFileTypes: true })) {
    const __full = join(dir, __entry.name)
    if (__entry.isDirectory()) {
      __out.push(...__collect_command_files(__full))
    } else if (__entry.isFile() && (__entry.name.endsWith('.commands.ts') || __entry.name.endsWith('.commands.js'))) {
      __out.push(__full)
    }
  }

  return __out

}

/**
 * @description require every *.commands file, register each `command` export onto client.commands.
 *   importing the file ALSO triggers any side-effect registration (button/modal/select handlers).
 * @param {bot_client} client
 * @returns {Promise<unknown[]>} JSON array of slash command definitions, ready for REST PUT
 */
export async function load_commands(client: bot_client): Promise<unknown[]> {

  const __files       = __collect_command_files(__commands_root)
  const __definitions: unknown[] = []

  for (const __f of __files) {
    const __mod = require(__f)
    const __cmd = __mod.command as Command | undefined
    if (!__cmd?.data?.name) {
      console.log(`[ - LOAD - ] skip ${__f} — no command export`)
      continue
    }
    client.commands.set(__cmd.data.name, __cmd)
    __definitions.push(__cmd.data.toJSON())
    console.log(`[ - LOAD - ] /${__cmd.data.name}`)
  }

  // - importing handlers folder side-effects: register_button/modal/select calls. - \\
  // - features/commands/<group>/<feature>/{buttons,modals,select-menus}/*.{ts,js} - \\
  __load_side_effects(__commands_root)

  return __definitions

}

/**
 * @description register all slash commands globally with Discord (or per-guild when DISCORD_TEST_GUILD set).
 * @param {string}    application_id
 * @param {unknown[]} command_definitions
 * @returns {Promise<void>}
 */
export async function register_commands(

  application_id      : string,
  command_definitions : unknown[],

): Promise<void> {

  const __token = process.env.DISCORD_TOKEN
  if (!__token) throw new Error('[ - REGISTER - ] missing DISCORD_TOKEN')

  const rest = new REST({ version: '10' }).setToken(__token)

  const __test_guild = process.env.DISCORD_TEST_GUILD
  if (__test_guild) {
    await rest.put(Routes.applicationGuildCommands(application_id, __test_guild), { body: command_definitions })
    console.log(`[ - REGISTER - ] ${command_definitions.length} commands → guild ${__test_guild} (test)`)
  } else {
    await rest.put(Routes.applicationCommands(application_id), { body: command_definitions })
    console.log(`[ - REGISTER - ] ${command_definitions.length} commands → global`)
  }

}

/**
 * @description recursively require all *.button.ts / *.modal.ts / *.select-menu.ts (and .js variants)
 *   under features/commands so their top-level register_* calls execute.
 * @param {string} dir
 * @returns {void}
 */
function __load_side_effects(dir: string): void {

  for (const __entry of readdirSync(dir, { withFileTypes: true })) {
    const __full = join(dir, __entry.name)
    if (__entry.isDirectory()) {
      __load_side_effects(__full)
      continue
    }
    if (!__entry.isFile()) continue
    if (
      __entry.name.endsWith('.button.ts')      ||
      __entry.name.endsWith('.button.js')      ||
      __entry.name.endsWith('.modal.ts')       ||
      __entry.name.endsWith('.modal.js')       ||
      __entry.name.endsWith('.select-menu.ts') ||
      __entry.name.endsWith('.select-menu.js')
    ) {
      require(__full)
    }
  }

}
