import { ModalSubmitInteraction, MessageFlags }                from 'discord.js'
import { register_modal }                                      from '@discord/registry'
import { component }                                           from '@utils'

// - pb_script_mobile:<panel_id> — modal-submit ack for the Mobile Copy flow. the modal exists purely - \\
// -  as a long-press copy surface; submitting just confirms the user got what they needed. no API     - \\
// -  call, no DB write — flash an ephemeral confirmation and end.                                      - \\

register_modal('pb_script_mobile:', async (interaction: ModalSubmitInteraction) => {

  const __payload = component.build_message({
    components: [
      component.container({
        accent_color: component.accent.success,
        components  : [component.text('Copied. Paste into your executor and run.')],
      }),
    ],
  })

  // - bitwise OR with Ephemeral (64) so we don't overwrite the V2 flag (32768) build_message sets. -\\
  await interaction.reply({
    ...__payload,
    flags: (__payload.flags ?? 0) | MessageFlags.Ephemeral,
  })

})
