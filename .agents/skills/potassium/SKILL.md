---
name: "potassium"
description: "Reference for the Potassium Roblox Lua executor API (UNC standard). Use when the user asks about Potassium, writes Roblox executor scripts, or mentions UNC functions like hookfunction, hookmetamethod, getgenv, getrenv, getsenv, getrawmetatable, newcclosure, decompile, saveinstance, gethwid, identifyexecutor, request/httpget, fireproximityprompt, fireclickdetector, firetouchinterest, firesignal, replicatesignal, getconnections, Drawing.new, DrawingImmediate, WebSocket.connect, raknet.send, oth.hook, isrbxactive, mouse1click/keypress, readfile/writefile, crypt.encrypt, gethiddenproperty, setthreadidentity, run_on_actor, or any *.luau file targeting a Roblox executor environment."
---

# Potassium — Roblox Lua Executor API

Source: <https://docs.potassium.pro> · Index: <https://docs.potassium.pro/llms.txt>

Potassium adalah Lua execution environment untuk **Roblox** (client-side Luau) yang
mengikuti **UNC (Unified Naming Convention)** — nama fungsi sama persis seperti
executor lain (Synapse, Krampus, dll). Skill ini berisi seluruh API.

Setiap halaman dokumen aslinya dapat diakses via:
```
https://docs.potassium.pro/api-reference/<Library>/<function>.md
```

Jika butuh signature lengkap atau contoh kode untuk fungsi tertentu, fetch URL
di atas dengan WebFetch.

---

## Daftar Library (Big Picture)

| Library | Fokus |
|---|---|
| **Actor** | Komunikasi & eksekusi antar Actor (parallel Luau) |
| **Closure** | Wrapping, hooking, klasifikasi fungsi Lua/C |
| **Console** | `rconsole*` — jendela console eksternal |
| **Crypt** | AES, base64, LZ4, hash (MD5/SHA/SHA3), HMAC |
| **Debug** | Stack, constants, upvalues, protos, registry |
| **Drawing** | Primitif 2D (`Drawing.new`) — Circle, Line, Text, Image, Triangle, Quad |
| **DrawingImmediate** | Immediate-mode rendering per render-step (zindex) |
| **Environment** | `getgenv`, `getrenv`, `getsenv`, `gettenv`, `filtergc` |
| **FileSystem** | Operasi file dalam `workspace/` |
| **Input** | Simulasi keyboard & mouse (butuh Roblox in-focus) |
| **Instance** | Fire `ClickDetector`, `ProximityPrompt`, `TouchInterest`; `gethui` |
| **Metatable** | `getrawmetatable`, `hookmetamethod`, read-only state |
| **Miscellaneous** | HTTP, FFlag, HWID, decompile, saveinstance, clipboard |
| **Oth** | **Off-Thread Hook** — stealth hooking C function |
| **PsmSignal** | Sinyal custom (`Connect/Once/Wait/Fire`) |
| **RakNet** | Hook & send raw network packet |
| **Reflection** | Hidden properties, terrain data, network owner |
| **Regex** | True regex engine |
| **Script** | Loaded modules, running scripts, thread identity |
| **Signal** | `RBXScriptSignal` — `firesignal`, `getconnections`, `replicatesignal` |
| **WebSocket** | `WebSocket.connect` (full duplex) |

---

## Actor Library

> Untuk Roblox Parallel Luau (`Actor` instance + `task.desynchronize`).

| Fungsi | Deskripsi |
|---|---|
| `create_comm_channel()` | Mengembalikan `(identifier, BindableEvent)` untuk komunikasi satu arah antar actor. |
| `get_comm_channel(identifier)` | Mengambil `BindableEvent` dari channel yang sudah dibuat. |
| `getactors()` | Tabel actor aktif (tidak termasuk yang dihapus). |
| `getactorthreads()` | Tabel berisi setiap thread yang terhubung ke setiap actor. |
| `getdeletedactors()` | Tabel actor yang sudah dihapus (beberapa game menghapus saat runtime). |
| `is_parallel()` | Boolean — apakah dipanggil dalam konteks paralel. |
| `run_on_actor(actor, src)` | Eksekusi script pada actor tertentu. |
| `run_on_thread(thread, src)` | Eksekusi script pada thread actor tertentu. |

---

## Closure Library

> Inti dari hooking & manipulasi fungsi.

| Fungsi | Deskripsi |
|---|---|
| `getfunctionhash(fn)` | Hash dari fungsi Lua. |
| `hookfunction(target, hook)` | Hook fungsi Lua/C. **Mengembalikan copy original** (panggil ini untuk by-pass hook sendiri). |
| `iscclosure(fn)` | Apakah C closure. |
| `isexecutorclosure(fn)` | Apakah dibuat oleh Potassium. |
| `isfunctionhooked(fn)` | Apakah sudah di-hook. |
| `islclosure(fn)` | Apakah Lua closure. |
| `isnewcclosure(fn)` | Apakah dibuat dengan `newcclosure`. |
| `isourthread(thread)` | Apakah thread milik Potassium. |
| `loadstring(src, chunkname?)` | Compile source jadi chunk (env = global). Return `nil, errmsg` kalau gagal compile. |
| `newcclosure(fn)` | Bungkus jadi C closure. |
| `newlclosure(fn)` | Bungkus jadi Lua closure. |
| `restorefunction(fn)` | Kembalikan fungsi yg di-hook ke implementasi asli. |
| `setstackhidden(fn, hidden)` | Sembunyikan fungsi dari deteksi berbasis call-stack. |

**Pattern umum:**
```lua
local original
original = hookfunction(target_fn, newcclosure(function(...)
    -- intercept
    return original(...)
end))
```

---

## Console Library

Hanya 1 console yang bisa dibuat.

| Fungsi | Deskripsi |
|---|---|
| `rconsoleclear()` | Hapus seluruh teks. |
| `rconsolecreate()` | Buat jendela console (teks lama tetap). |
| `rconsoledestroy()` | Tutup console (teks lama hilang). |
| `rconsoleerror(msg)` | Print merah (auto-create jika belum ada). |
| `rconsoleinfo(msg)` | Print biru gelap. |
| `rconsoleinput()` | **Block** thread sampai user input. |
| `rconsoleprint(msg)` | Print biasa. |
| `rconsolesettitle(title)` | Set title bar. |
| `rconsolewarn(msg)` | Print kuning. |

---

## Crypt Library

| Fungsi | Deskripsi |
|---|---|
| `crypt.base64encode(data)` / `crypt.base64decode(s)` | Base64 encode/decode. |
| `crypt.encrypt(data, key)` | AES encrypt. **Return `(ciphertext, iv)`**. |
| `crypt.decrypt(data, key, iv)` | AES decrypt. |
| `crypt.generatebytes(n)` | Random bytes (base64-encoded). |
| `crypt.generatekey()` | Random key (untuk `encrypt`/`decrypt`). |
| `crypt.hash(data, algo)` | Hash (MD5, SHA-1, SHA-256, SHA-384, SHA-512, SHA3-*). |
| `crypt.hmac(data, key, algo)` | HMAC — message authentication. |
| `crypt.lz4compress(s)` / `crypt.lz4decompress(s)` | LZ4 (de)compress. |
| `crypt.random(n)` | Random bytes (raw, **bukan** base64). |

---

## Debug Library

> Eksposur ke internal Luau VM untuk introspeksi runtime.

| Fungsi | Deskripsi |
|---|---|
| `debug.getcallstack()` | Tabel info seluruh stack: `source, line, what, name, func`. |
| `debug.getconstant(fn, idx)` | Ambil 1 konstanta by index. |
| `debug.getconstants(fn)` | Tabel semua konstanta dari fungsi. |
| `debug.getinfo(fn|level)` | Info: `source, short_src, linedefined, what, name, namewhat, nups, func`. |
| `debug.getproto(fn, idx, active?)` | Cloned proto di dalam `func` (atau tabel proto aktif). |
| `debug.getprotos(fn)` | Daftar semua cloned proto. |
| `debug.getregistry()` | Global registry — strong reference, tidak akan di-GC. |
| `debug.getsafeenv()` | Flag safeenv. |
| `debug.getstack(level, idx?)` | Stack object (table atau singular). |
| `debug.getupvalue(fn, idx)` | 1 upvalue by index. |
| `debug.getupvalues(fn)` | Tabel semua upvalue. |
| `debug.isvalidlevel(level)` | Validasi level. |
| `debug.setconstant(fn, idx, val)` | Set 1 konstanta. |
| `debug.setinfo(fn, ...)` | Set info di sekitar fungsi. |
| `debug.setname(fn, name)` | Ubah nama fungsi. |
| `debug.setsafeenv(obj, flag)` | Mark safeenv. |
| `debug.setstack(level, idx, val)` | Set stack object. |
| `debug.setupvalue(fn, idx, val)` | Set upvalue. |

---

## Drawing Library

> Render 2D klasik. Ada **Drawing** (retained) dan **DrawingImmediate** (immediate-mode).

| Item | Deskripsi |
|---|---|
| `Drawing.Fonts` | Enum daftar font. |
| `Drawing.new(type)` | Buat `DrawingObject` baru: `Circle`, `Line`, `Text`, `Image`, `Triangle`, `Quad`. |
| `DrawingObject` | Class object — properties: `Color`, `Transparency`, `Position`, `Size`, dll. |
| `cleardrawcache()` | Hapus semua object yg dirender. |
| `getrenderproperty(obj, prop)` | Baca property. |
| `isrenderobj(obj)` | Apakah `DrawingObject`. |
| `setrenderproperty(obj, prop, val)` | Set property. |

### DrawingImmediate

| Item | Deskripsi |
|---|---|
| `DrawingImmediate.GetPaint(zindex)` | Event tiap render-step pada `zindex` tertentu (lower fires first). API `DrawingImmediate.*` hanya valid di dalam event ini. |
| `Functions` | Set fungsi paint primitif (lihat doc resmi). |

---

## Environment Library

| Fungsi | Deskripsi |
|---|---|
| `filtergc(criteria, single?)` | Filter dari GC list — table atau objek tunggal. |
| `getgc(includeTables?)` | Tabel object dari GC list. |
| `getgenv()` | **Global env** Potassium — shared across all executor threads. Cocok untuk state antar script. |
| `getreg()` | Global registry table (sama dengan `debug.getregistry`). |
| `getrenv()` | Global env Roblox (diwarisi semua thread game). |
| `getsenv(script)` | Env dari `Script` / `LocalScript` / `ModuleScript`. |
| `gettenv(thread)` | Env dari thread. |

---

## FileSystem Library

> Path **relatif** terhadap folder `workspace/` executor (sandbox).

| Fungsi | Deskripsi |
|---|---|
| `appendfile(path, content)` | Append konten ke file. |
| `delfile(path)` | Hapus file. |
| `delfolder(path)` | Hapus folder. |
| `dofile(path)` | Eksekusi isi file. |
| `isfile(path)` / `isfolder(path)` | Cek tipe path. |
| `listfiles(path)` | Array isi direktori. |
| `loadfile(path)` | `loadstring` isi file → return chunk. |
| `makefolder(path)` | Buat folder. |
| `readfile(path)` / `writefile(path, content)` | Baca / tulis file. |

---

## Input Library

> Semua simulasi **hanya berjalan kalau Roblox sedang in-focus** (cek `isrbxactive`).

| Fungsi | Deskripsi |
|---|---|
| `isrbxactive()` | Apakah Roblox in-focus. |
| `keypress(keycode)` / `keyrelease(keycode)` / `keytap(keycode)` | Press / release / tap key. |
| `mouse1click()` / `mouse1press()` / `mouse1release()` | Klik kiri. |
| `mouse2click()` / `mouse2press()` / `mouse2release()` | Klik kanan. |
| `mousemoveabs(x, y)` | Move mouse — koordinat absolut. |
| `mousemoverel(dx, dy)` | Move mouse — relatif. |
| `mousescroll(amount)` | Scroll. |

---

## Instance Library

| Fungsi | Deskripsi |
|---|---|
| `fireclickdetector(cd, distance?)` | Trigger `ClickDetector`. |
| `fireproximityprompt(prompt)` | Trigger `Triggered` signal. |
| `firetouchinterest(part1, part2, state)` | Fire `Touched` & `TouchEnded`. |
| `getcallbackvalue(inst, prop)` | Ambil callback function dari property callback. |
| `getcustomasset(path)` | Asset ID untuk media custom (texture, sound). |
| `gethui()` | Container UI tersembunyi dari script game. |
| `getinstances()` | Tabel semua instance di game. |
| `getnilinstances()` | Instance yang `Parent == nil`. |
| `getrendersteppedlist()` | Tabel callback dari `BindToRenderStep`. |

---

## Metatable Library

| Fungsi | Deskripsi |
|---|---|
| `getnamecallmethod()` | Ambil `__namecall` thread aktif. |
| `getrawmetatable(t)` | Metatable raw — abaikan `__metatable`. |
| `hookmetamethod(obj, method, fn)` | Hook metamethod (`__index`, `__namecall`, dll). |
| `isreadonly(t)` | Apakah read-only. |
| `makereadonly(t)` / `makewritable(t)` | Toggle status. |
| `setnamecallmethod(name)` | Set `__namecall` thread aktif. |
| `setrawmetatable(t, mt)` | Set metatable — abaikan `__metatable`. |
| `setreadonly(t, bool)` | Set status read-only. |

**Pattern hook `__namecall` (deteksi remote yg dipanggil):**
```lua
local old
old = hookmetamethod(game, "__namecall", newcclosure(function(self, ...)
    local method = getnamecallmethod()
    if method == "FireServer" or method == "InvokeServer" then
        -- inspect / block
    end
    return old(self, ...)
end))
```

---

## Miscellaneous Library

| Fungsi | Deskripsi |
|---|---|
| `clearteleportqueue()` | Bersihkan queue dari `queueonteleport`. |
| `decompile(script)` | Pseudocode dari bytecode `LuaSourceContainer` (Client/Legacy LocalScript / ModuleScript). |
| `getfflag(name)` / `setfflag(name, val)` | Roblox Fast Flag. |
| `getfflagtype(name)` | Tipe FFlag. |
| `getfpscap()` / `setfpscap(n)` | FPS cap client. |
| `gethwid()` | Unique device hash string. |
| `getobjects(asset)` | Setara `game:GetObjects(asset)` — fetch dari Roblox. |
| `httpget(url)` | HTTP GET sederhana. |
| `identifyexecutor()` | Info executor + versi. |
| `messagebox(text, caption, flags)` | Native message box (Win32 flags). |
| `queueonteleport(code)` | Queue script untuk eksekusi setelah teleport selesai. |
| `request(opts)` | HTTP request lengkap (method, headers, body). |
| `saveinstance(inst?, opts?)` | Simpan instance ke `.rbxl` / `.rbxm`. |
| `setclipboard(text)` | Set clipboard OS. |
| `setrbxclipboard(text)` | Set clipboard Roblox Studio. |

**Pattern `request`:**
```lua
local res = request({
    Url     = "https://api.example.com/data",
    Method  = "POST",
    Headers = { ["Content-Type"] = "application/json" },
    Body    = game:GetService("HttpService"):JSONEncode({ key = "value" }),
})
-- res.Success, res.StatusCode, res.Body, res.Headers
```

---

## Oth Library — Off-Thread Hooks

> Stealth hooking untuk **C function**, di mana `hookfunction` biasa terdeteksi.
> Hook code berjalan di thread terisolasi.

| Fungsi | Deskripsi |
|---|---|
| `oth.hook(target, hook)` | Pasang hook off-thread. |
| `oth.unhook(target)` | Lepas hook. |
| `oth.is_hook_thread()` | Apakah thread saat ini hook thread. |
| `oth.get_original_thread()` | Thread asal hook (atau `nil`). |
| `oth.get_root_callback()` | Function untuk panggil original dalam konteks hook thread. |

---

## PsmSignal Library

> Custom signal — analog `RBXScriptSignal`.

| Item | Deskripsi |
|---|---|
| `PsmSignal.new()` | Buat signal baru. |
| `PsmConnection` | Object connection — punya `:Disconnect()`. |

**Method instance `PsmSignal`:** `Connect(fn)`, `Once(fn)`, `Wait()`, `Fire(...)`.

---

## RakNet Library

> Akses level-paket ke RakNet (low-level network Roblox).

| Item | Deskripsi |
|---|---|
| `RakNetPacket` | Class — payload, priority, reliability, channel. |
| `raknet.add_send_hook(fn)` | Callback **sebelum** packet dikirim. |
| `raknet.remove_send_hook(handle)` | Lepas hook. |
| `raknet.send(payload, priority, reliability, channel)` | Kirim packet. |

---

## Reflection Library

> Akses property tersembunyi & data engine internal.

| Fungsi | Deskripsi |
|---|---|
| `getbspval(inst, prop)` | Baca `BinaryString` (mis. `Terrain.SmoothGrid`, `PartOperation.PhysicsData`). |
| `gethiddenproperties(inst)` | Tabel semua property non-scriptable + value. |
| `gethiddenproperty(inst, prop)` | `(value, isHidden)`. |
| `getpcd(meshPart)` | 16-byte hash + binary `PhysicalConfigData`. |
| `getproperties(inst)` | Tabel SEMUA property (termasuk hidden). |
| `getproximitypromptduration(p)` / `setproximitypromptduration(p, dur)` | Override durasi prompt. |
| `getsimulationradius()` / `setsimulationradius(r)` | Radius simulasi LocalPlayer. |
| `isnetworkowner(inst)` | Apakah LocalPlayer pemilik network. |
| `isscriptable(inst, prop)` / `setscriptable(inst, prop, bool)` | Toggle scriptable. |
| `sethiddenproperty(inst, prop, val)` | Set + return `isHidden`. |

---

## Regex Library

| Item | Deskripsi |
|---|---|
| `Regex.new(pattern)` | Buat Regex object. |
| `Regex.Escape(s)` | Escape string untuk literal regex. |

---

## Script Library

| Fungsi | Deskripsi |
|---|---|
| `getloadedmodules()` | Semua `ModuleScript` yang loaded. |
| `getrunningscripts()` | Script yang sedang berjalan. |
| `getscriptbytecode(script)` | Bytecode script. |
| `getscriptclosure(script)` | Main function script. |
| `getscriptfromthread(thread)` | Script asal thread (atau nil). |
| `getscripthash(script)` | Hash script. |
| `getscripts()` | Semua script di game. |
| `getscriptthread(script)` | Thread asal script (atau nil). |
| `getthreadidentity()` / `setthreadidentity(id)` | Identity thread (1–8) — kontrol level akses. |

---

## Signal Library

> Untuk `RBXScriptSignal` (event Roblox bawaan).

| Fungsi | Deskripsi |
|---|---|
| `cansignalreplicate(sig)` | Apakah bisa fire ke server. |
| `firesignal(sig, ...)` | Fire semua koneksi (client-side). |
| `getconnection(sig)` | 1 `Connection` object. |
| `getconnections(sig)` | Semua `Connection`. |
| `getsignalarguments(sig)` | Tipe argumen yang diharapkan. |
| `getsignalargumentsinfo(sig)` | Info argumen lengkap (untuk replicate). |
| `getsignalwhitelist()` | Daftar `SignalWhitelistInfo` (whitelist replikasi Roblox). |
| `replicatesignal(sig, ...)` | Fire ke server (argumen wajib valid). |

**Object `Connection` punya:** `Function`, `State`, `Disconnect()`, `Fire(...)`.

---

## WebSocket Library

| Fungsi | Deskripsi |
|---|---|
| `WebSocket.connect(url)` | Buat koneksi WebSocket full-duplex. |

**Method/Event WebSocket:** `:Send(msg)`, `:Close()`, `OnMessage`, `OnClose`.

---

## Catatan Praktis

1. **Selalu cek `identifyexecutor()`** sebelum pakai fitur eksklusif —
   tidak semua executor mendukung semua fungsi UNC.
2. **State antar script:** simpan di `getgenv()` agar terbagi antar eksekusi.
3. **Persistensi:** gunakan `FileSystem` (`writefile` / `readfile`) untuk data yg
   harus survive restart.
4. **Hooking:**
   - C function yg sensitif → pakai `oth.hook` (lebih stealth).
   - Method engine (mis. `FireServer`) → hook `__namecall` via `hookmetamethod`.
   - **Selalu** pakai `newcclosure` untuk wrap hook function agar tidak ter-detect.
5. **Network:**
   - Outbound HTTP → `request` (atau `httpget` untuk GET cepat).
   - WebSocket → `WebSocket.connect`.
   - RakNet raw → `raknet.send` + `raknet.add_send_hook`.
6. **Drawing**: untuk overlay (ESP, crosshair). Gunakan `DrawingImmediate` jika
   butuh re-render tiap frame, `Drawing.new` untuk object yg sticky.
7. **Decompile**: hanya untuk `Client` LocalScript / ModuleScript (server script
   tidak bisa karena bytecode ada di server).
8. **Thread identity**: pengaturan `setthreadidentity(8)` butuh untuk akses
   property/method yg butuh level tinggi.

---

## Quick Reference URL

```
https://docs.potassium.pro/llms.txt          # index ringkas
https://docs.potassium.pro/llms-full.txt     # full reference
https://docs.potassium.pro/api-reference/<Library>/<function>.md
```

## MANUAL MIGRATION REQUIRED

Review unsupported Claude skill fields manually: `metadata`, `source`, `version`.
