## /set_panel:
Kegunaan:
- Register project ke server ( with permission ) 
- Panel buyer untuk get script/resethwid/dll

Command:
/set_panel channel: ( send panel ) , manager_role ( yang bisa whitelist, kill session, etc ), buyer_role, loader file ( untuk di tampilin saat get_script )

terus keluar 
```
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## Setup Project\nBind a Project for this project ( Whitelist, Get Script, Reset HWID, Etc ) \n\nPanel will get data from selected projects."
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
                  "value": "yshOcGx9LG",
                  "description": "Total users: 0, Project Id: "
                }
              ],
              "placeholder": "Select project ",
              "flows": {},
              "custom_id": "p_300692421501521923",
              "min_values": 1,
              "max_values": 1
            }
          ]
        }
      ]
    }
  ]
}
```
( Required, semua data untuk whitelist, get script, reset hwid bind ke selected project )

---

Panel message ( send ke selected channel ) 
```
{
  "flags": 32768,
  "components": [
    {
      "type": 17,
      "components": [
        {
          "type": 10,
          "content": "## { project name }  Control Panel\nManage your script access for {project_name project.\n\nAlready a buyer? Use the buttons below to redeem your key, get the script, or grab your role."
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
              "style": 3,
              "type": 2,
              "flow": {
                "actions": []
              },
              "custom_id": "p_300691793886842893",
              "label": "Reedem Key"
            },
            {
              "style": 1,
              "type": 2,
              "label": "Get Script",
              "flow": {
                "actions": []
              },
              "custom_id": "p_300691840263262222"
            },
            {
              "style": 2,
              "type": 2,
              "label": "Get Role",
              "flow": {
                "actions": []
              },
              "custom_id": "p_300691879538724879"
            },
            {
              "style": 2,
              "type": 2,
              "label": "Reset HWID",
              "flow": {
                "actions": []
              },
              "custom_id": "p_300691928687579152"
            },
            {
              "style": 2,
              "type": 2,
              "label": "Get Stats",
              "flow": {
                "actions": []
              },
              "custom_id": "p_300691986078240785"
            }
          ]
        }
      ]
    }
  ]
}
```

( Title dan desc bisa di custom, pas set panel keluar modal untuk customize panel. ) 

---

Dan register project yang di bind ke database guild ( keluar juga di command projectnya ) jika tidak di bind ke panel maka project tidak ada di user management command ( like view-session, force-resethwid, etc ) 

---

SUPER PLAN MODE, KASIH TAU JIKA TIDAK ADA YANG ANDA NGERTI 