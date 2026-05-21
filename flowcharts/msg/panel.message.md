# GET SCRIPT:

{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Loader Script\nCopy and paste this script into your executor:\n"
        }
      ]
    },
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "```lua\nscript_key=\"tiImsLYtIgTHkRrkfbrNasDwpBuDlCst\";\n--loader\n```\n-# ! Dont share your key or script with anyone else\n"
        }
      ]
    },
    {
      "type": 17,
      "components": [
        {
          "type": 1,
          "components": [
            {
              "style": 2,
              "type": 2,
              "label": "Mobile Copy",
              "flow": {
                "actions": []
              },
              "custom_id": "p_300700103788728406"
            }
          ]
        }
      ]
    }
  ]
}

Failed:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## Failed to Get Script!\nSepertinya anda belum ter whitelist di project ini. \nJika anda memiliki script_key maka anda bisa reedem key"
            }
          ],
          "accessory": {
            "style": 3,
            "type": 2,
            "label": "Reedem Key",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300701927883149313"
          }
        }
      ]
    }
  ]
}


---

# RESET HWID:
Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## HWID Reset Successfully!\nYour HWID has been reset. You can now use the script on a new device."
            }
          ],
          "accessory": {
            "style": 2,
            "type": 2,
            "label": "Get Stats",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300701392643821570"
          }
        }
      ]
    }
  ]
}

Failed: 
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## Failed to Reset HWID!\nSepertinya anda belum ter whitelist di project ini. \nJika anda memiliki script_key maka anda bisa reedem key"
            }
          ],
          "accessory": {
            "style": 3,
            "type": 2,
            "label": "Reedem Key",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300701927883149313"
          }
        }
      ]
    }
  ]
}

# Get Role:
Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Role Added!\nKamu sekarang sudah memiliki Role <@id>."
        }
      ]
    }
  ]
}

Failed:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## Failed to Add Role!\nSepertinya kamu udah punya Role <@id>.. Apakah kamu ingin mengunquipnya??..."
            }
          ],
          "accessory": {
            "style": 4,
            "type": 2,
            "label": "Unequip Role",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300702722238189569"
          }
        }
      ]
    }
  ]
}

# Get Stats:
Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Your Execution Statistics"
        }
      ]
    },
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "- Total Executions: **123x**\n- HWID Status: **Assigned**\n- Key: || **tiImsLYtIgTHkRrkfbrNasDwpBuDlCst** ||\n- Total HWID Resets: **22**\n- Last Reset: **<t:1778438820:R>**\n- Expires At: **Never**\n- Banned: **Yes - Tampering detected (type 1)**\n- Note: Hi\n- And others (pls claude add your idea)"
            }
          ],
          "accessory": {
            "type": 11,
            "media": {
              "url": "{ discord avatar }"
            }
          }
        }
      ]
    }
  ]
}

# NOTE:
Full bahasa english ( translate jika bahasa indonesia )

dan jika tidak terwhitelist maka send message kaya

Failed: 
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## Failed to Reset HWID!\nSepertinya anda belum ter whitelist di project ini. \nJika anda memiliki script_key maka anda bisa reedem key"
            }
          ],
          "accessory": {
            "style": 3,
            "type": 2,
            "label": "Reedem Key",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300701927883149313"
          }
        }
      ]
    }
  ]
}

---

# Whitelist message:
Note: no ephemeral, no dm to user.

Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## <@id> Kamu telah ter-whitelist!\nKamu bisa akses script via --> <#panel_channel_id>"
        }
      ]
    }
  ]
}

Failed:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 9,
          "components": [
            {
              "type": 10,
              "content": "## Failed to Whitelist!\nUser ini tampaknya udah di whitelist di project ini nih.. kalo kamu mau meng-editnya pencet button \"Edit Users\""
            }
          ],
          "accessory": {
            "style": 2,
            "type": 2,
            "label": "Edit User",
            "flow": {
              "actions": []
            },
            "custom_id": "p_300707842267025409"
          }
        }
      ]
    }
  ]
}

Note: Edit user keluar modal ( Expire Time, Note, Etc)

---

# Unwhitelist

Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## User Unwhitelisted!\n<@target_id> udah ga terdaftar di project {project_name} lagi.. "
        }
      ]
    }
  ]
}

Failed:

{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Failed to Unwhitelist!\n<@target_id> kayaknya belum terdaftar di {project_name} nih.."
        }
      ]
    }
  ]
}

--- 
# Key Reedem:
Success:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Key Redeemed!\nKey udah ter-redeem nihh!! Sekarang kamu bisa Get-Script / Reset HWID di channel --> <#panel_msg_id>"
        }
      ]
    }
  ]
}

Failed:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Failed to Redeem Key\nTampaknya key ini udah dipake sama discord id lain.."
        }
      ]
    }
  ]
}

---
# Panel Create:
Success:

{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Panel Created !\nPanel uda ditambahin di <#channel_id> nih... "
        }
      ]
    },
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "- Channel:\n- Registered Project: Project name\n- Manager Role:\n- Buyer Role:\n- Panel ID: \n\n"
        },
        {
          "type": 14,
          "spacing": 2
        },
        {
          "type": 10,
          "content": "Sekarang jika buyer mau Get Script, Reset HWID, atau segala macam bisa pake panel di channel tersebut. "
        }
      ]
    }
  ]
}

Failed:
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Failed to Create Panel !\nKayaknya anda belum login dehh... Login dulu yuk!"
        }
      ]
    }
  ]
}

---

# Blacklist message:
Success: ( No Ephemeral )
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## <@target_id> telah di blacklist!\nKamu telah di blacklist dari project { project_name }, Jika kamu mau tau alasannya klik 'Get Stats' di --> <#panel_msg_id>"
        }
      ]
    }
  ]
}

Failed: ( Ephemeral )
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Failed to Blacklist user!\nSepertinya <@target_id> udah di blacklist / belum di whitelist di project { project_name } nih..."
        }
      ]
    }
  ]
}

--- 

# Select project to whitelist

{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Whitelist for <@id>\nPilih project untuk menambahkan user ke project"
        }
      ]
    },
    {
      "type": 17,
      "components": [
        {
          "type": 1,
          "components": [
            {
              "type": 3,
              "options": [
                {
                  "label": "Atomic Hub",
                  "value": "dTKMsUrMDX",
                  "description": "Total users: 123, Project id:"
                },
                {
                  "label": "Trash Hub",
                  "value": "nbS99IHiGk",
                  "description": "Total users: 12, Project id:"
                }
              ],
              "placeholder": "Select Project",
              "flows": {},
              "custom_id": "p_300733414833655812",
              "min_values": 1,
              "max_values": 1
            }
          ]
        }
      ]
    }
  ]
}