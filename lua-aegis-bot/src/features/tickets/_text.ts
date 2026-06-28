// - small text helpers for user-supplied ticket input - \\

/**
 * @description neutralize pings in untrusted text by inserting a zero-width space (​) into each
 *   mention token, so a ticket description or close reason can't ping @everyone/@here, a role, or a
 *   user. needed because the bot does not set a client allowedMentions default — Discord otherwise
 *   parses every mention in message content.
 * @param {string} value
 * @returns {string}
 */
export function neutralize_mentions(value: string): string {

  return value
    .replace(/@(everyone|here)/gi, '@​$1') // - @everyone / @here              - \\
    .replace(/<@/g, '<@​')                  // - <@id> <@!id> <@&id> user/role  - \\

}
