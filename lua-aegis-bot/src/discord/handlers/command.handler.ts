import { Client, Collection, REST, Routes }            from 'discord.js'
import { Command }                                      from '@t/command'
import { readdirSync, existsSync }                      from 'fs'
import { join }                                         from 'path'
import { cfg }                                          from '@startup/config'

// - command handler — loads all *.commands.ts files recursively - \\

type extended_client = Client & {
  commands: Collection<string, Command>
}

function collect_command_files(base_path: string): string[] {

  if (!existsSync(base_path)) return []

  const files: string[] = []
  const items           = readdirSync(base_path, { withFileTypes: true })

  for (const item of items) {

    const item_path = join(base_path, item.name)

    if (item.isDirectory()) {
      files.push(...collect_command_files(item_path))
      continue
    }

    if (
      item.isFile() &&
      (item.name.endsWith('.commands.ts') || item.name.endsWith('.commands.js'))
    ) {
      files.push(item_path)
    }

  }

  return files

}

/**
 * @description load all commands from features/commands recursively
 * @param {extended_client} client
 * @returns {Promise<void>}
 */
export async function load_commands(client: extended_client): Promise<void> {

  client.commands      = new Collection()
  const commands_data  : object[] = []
  const commands_root  = join(__dirname, '../../features/commands')
  const command_files  = collect_command_files(commands_root)

  for (const file_path of command_files) {
    try {
      const mod = await import(file_path)
      if (!mod.command?.data || !mod.command?.execute) continue
      const cmd = mod.command as Command
      client.commands.set(cmd.data.name, cmd)
      commands_data.push(cmd.data.toJSON())
    } catch (err) {
      console.log(`[ - COMMAND HANDLER - ] failed to load ${file_path}: ${(err as Error).message}`)
    }
  }

  console.log(`[ - COMMAND HANDLER - ] loaded ${client.commands.size} commands`)

  // - register to Discord API - \\
  const rest = new REST({ version: '10' }).setToken(cfg.discord_token)

  try {
    if (cfg.guild_id) {
      await rest.put(
        Routes.applicationGuildCommands(cfg.client_id, cfg.guild_id),
        { body: commands_data },
      )
      console.log(`[ - COMMAND HANDLER - ] guild commands registered (${cfg.guild_id})`)
    } else {
      await rest.put(
        Routes.applicationCommands(cfg.client_id),
        { body: commands_data },
      )
      console.log(`[ - COMMAND HANDLER - ] global commands registered`)
    }
  } catch (err) {
    console.log(`[ - COMMAND HANDLER - ] registration failed: ${(err as Error).message}`)
  }

}
