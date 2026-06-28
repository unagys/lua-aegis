import { readFileSync } from 'fs'
import { join }         from 'path'

// - tiny .cfg loader (JSON). resolves <feature>.cfg next to this file, so the build must copy        - \\
// - src/shared/config/*.cfg into dist/shared/config (see package.json build). dev runs from src.      - \\

/**
 * @description read and parse a feature's `.cfg` (JSON) file from this config directory
 * @param {string} feature_name - file base name without the `.cfg` extension
 * @returns {T}
 */
export function load_config<T>(feature_name: string): T {

  const config_path = join(__dirname, `${feature_name}.cfg`)
  return JSON.parse(readFileSync(config_path, 'utf-8')) as T

}
