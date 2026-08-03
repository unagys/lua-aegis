/**
 * @description Check whether a value matches the loader's accepted customer-key shape.
 * @param {string} value - Candidate key.
 * @returns {boolean} Whether the key is valid.
 */
export function is_loader_download_key(value: string): boolean {

  return /^[A-Za-z0-9]{32}$/.test(value)

}

/**
 * @description Build the customer-facing loader entry point with the canonical loader origin.
 * @param {string} loader_origin - Public loader origin.
 * @param {string} script_id - Script UUID.
 * @param {string | undefined} user_key - Optional embedded customer key.
 * @returns {string} Executable Lua entry point.
 */
export function build_loader_download_source(
  loader_origin: string,
  script_id    : string,
  user_key?    : string,
): string {

  const loader_url = new URL(`/scripts/v4/loaders/${script_id}.lua`, loader_origin)
  if (user_key !== undefined && !is_loader_download_key(user_key)) {
    throw new Error('Invalid embedded loader key')
  }

  const loader_argument = user_key === undefined ? '' : JSON.stringify(user_key)
  return `loadstring(game:HttpGet(${JSON.stringify(loader_url.toString())}))(${loader_argument})\n`

}
