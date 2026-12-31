# PC switch

Shows what the gaming PC is running, wakes it, shuts it down, and switches it between Windows and AI mode (Ubuntu, "gpu-ai"). Windows stays the default: every switch to AI mode counts for one start only.

| Folder | Runs where | What it does |
| --- | --- | --- |
| `app.py`, `templates`, `static` | Its own small container, `pc` | The page at https://pc.bmpv.ca, and the commands for programs |
| `server` | The same container | `setup.sh` prepares it. `pc-caller` decides which programs may use it |
| `windows` | The PC, in Windows | The helper, the 60-second countdown and the icon "Restart into AI mode" |
| `ubuntu` | The PC, in Ubuntu | The helper. It also puts Windows first again if an update changes the start order |

## How a switch goes

- **From Windows:** if someone is signed in, they see a 60-second countdown with Cancel and Switch now. Otherwise the PC restarts at once.
- **From AI mode:** a click on the page restarts the PC at once. A program's request waits for the AI to finish, 10 minutes at most.
- **Shutting down** works the same way: a countdown in Windows, at once in AI mode.
- **When the PC is off:** the switch wakes it, which starts Windows, and then switches if AI mode was asked for.

## For programs (jarvis, home automation)

Each has its own key, sent as `X-Key`.

```
GET  /api/state      {"os": "windows" | "ubuntu" | "off", "busy": false, "goal": null, "stage": null, "seconds": null, "problem": ""}
POST /api/switch     {"to": "ubuntu" | "windows" | "on" | "off" | "cancel"}
```

A switch is finished when `goal` is null again. `problem` then says what went wrong, or is empty.

To add a program: `pc-caller add NAME < KEYFILE` in the container. Only the key's fingerprint is kept.

## Keys

`/etc/pc-switch/pc.key` is made by `setup.sh`. Each helper takes the first key it is given after its installation, and the PC's firewall lets only the switch reach it. To replace the key, delete it here and run `setup.sh`, and delete `C:\ProgramData\PC switch\key.txt` and `/etc/pc-helper.key` on the PC, then restart both helpers.

## Tests

`PWSH=/path/to/pwsh pytest pc` also runs the real Windows helper, with stand-ins for the commands that restart a PC. Without PowerShell those tests are skipped.
