# Notion Desk Widget

A small desktop widget for Windows 11 that shows your open Notion tasks and debts.

## Install

1. Run `dist\Notion Desk Widget Setup 1.0.0.exe`.
2. The installer isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.
3. Choose a folder (or keep the default) and finish.
4. On first start a **Connect to Notion** window asks for your secret. Paste your Notion connection's *Internal Integration Secret* and click **Save**.

The widget appears at the top-right of the screen. It has no taskbar button: use its tick-box icon in the system tray (Show / Refresh / Quit). If you don't see the icon, click the **^** arrow next to the clock; you can drag the icon onto the taskbar to keep it visible.

## Getting it back

- **On the desktop** (⤓ in the header): it sits on the wallpaper, behind your apps. Minimise your apps or swipe down with three fingers (Win+D) and it's there.
- **Over your apps:** click the tray icon (or tray icon → **Show**). It stays on top of every app until you press ⤓.
- **Ctrl+Alt+N** switches between the two: over your apps ↔ on the desktop. It also brings the widget back after **Minimize**. To use other keys (e.g. Alt+N): **⋯ → Keyboard shortcut…**, press the keys, then **Save**.
- **Minimize** (⋯ menu or tray menu) hides it until you click the tray icon. **Quit** closes it.
- **After Quit:** open **Start**, type **Notion Desk Widget** and press Enter. With **⋯ → Start with Windows** on, it also starts by itself when you sign in.

Your Notion connection must have access to the **Tasks** and **Accounts** databases, with *Read content* and *Update content* turned on, and to **Projects** (read only is enough) for the Project list in New task.

## Using it

- **All · Tasks · Debts** switch the list. The widget remembers the last one.
- **Both · Work · Personal** (on the **Tasks** tab) filter the tasks by their Notion **Context**. Tasks without a Context only show under **Both**. The **All** tab always shows every task.
- **＋** opens a **New task** window with your Tasks database's properties: name, **Context** (starts on the Work / Personal filter you have on in the Tasks tab), **Done** (Not started), **Due** (**Today**, **Tomorrow** or pick a date, plus an optional time), **Priority**, **Project** (your projects that aren't Done, for the chosen context), **Status** (Inbox) and **Notes**. **Add** creates it in Notion and it shows in the widget straight away.
- Click a task to edit it in the same window (**Edit task**, **Save**); **Open in Notion** at the top opens the page instead. Debts still open in Notion.
- Click the round button next to a task to mark it done. You have 7 seconds to click **Undo**.
- Click a name to open it in Notion (in the app if it's installed, otherwise in the browser).
- **↻** refreshes now. The widget also refreshes every 5 minutes and when the PC wakes up.
- Drag the widget by its header. Resize it from its edges.
- **⋯ → Transparency** sets the look on the desktop. It has four presets: **Low** and **Medium** blur what's behind; **High** and **Transparent** don't blur, so you can see through them (without blur and below 50 %, letters get a soft glow so they stay readable). **Custom…** opens a slider (0–100 % opacity) and a **Blur background** switch. Over your apps the widget is always blurred (like **Low**), so it stays readable over busy windows; the transparency you pick is for the desktop and comes back when the widget returns there. (Picking one while it's over apps shows it until then.)
- **⋯** also has: snap to a corner, start with Windows, change token, refresh and quit.

## Change the Notion token

Click **⋯ → Change Notion token…**, paste the new secret and click **Save**. The secret is stored encrypted for your Windows user only (Windows DPAPI). It is never saved as plain text.

## Uninstall

1. Optional: first untick **⋯ → Start with Windows**.
2. Open **Settings → Apps → Installed apps**, find **Notion Desk Widget**, then **⋯ → Uninstall**.
3. To also remove your saved settings and encrypted token, delete this folder:
   `%APPDATA%\Notion Desk Widget`

## For developers

```powershell
npm install
npm start            # run the widget
npm run dist         # build the installer into dist\
```

If `npm run dist` fails with `!include: could not open file`, the project folder's path is too long for the NSIS compiler (over 260 characters). Copy the project to a short folder such as `C:\dev\widget` and build there.

`scripts\test-queries.ps1` checks the two Notion queries and prints the counts. It asks for the token and doesn't save it.

### Checks before a release

Two scripts check the problems found so far. They look and never add, tick or change tasks.

```powershell
npx electron . --remote-debugging-port=9334
node scripts\ui-check.js
powershell -File scripts\hotkey-check.ps1 -Title 'Notion Desk Widget' -Key N
```

- `ui-check.js` checks that tasks and debts load, the text is crisp, and the tabs and filters work. It checks the New/Edit task window (projects, pt-PT dates, visible hairlines, nothing cut off, Open in Notion in view), and the blur over apps and your own look back on the desktop. Pass a folder to save screenshots.
  - While the installed widget is running, start the dev copy with its own `--user-data-dir=<folder>` and give the same option to `ui-check.js`.
- `hotkey-check.ps1` presses the shortcut in quick bursts and checks that exactly one widget is on screen, in the right place. Run it with the PC unlocked.
