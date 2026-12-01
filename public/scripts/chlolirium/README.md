# ChloLirium core chat tools

These features start with ChloLirium, including when third-party extensions are disabled.

| Former add-on | Where to find its replacement |
| --- | --- |
| Quick Replies Drawer | **Quick Replies** in the navigation. The Library and Active sets use the same set files and assignments as before. Set behavior and the advanced editor are available in the drawer. |
| Simple QR Bar Toggle | The chevron by the composer collapses the existing buttons without disabling Quick Replies or their automations. It appears when there are reply buttons to collapse and remembers the choice. |
| Chat Top Bar | **User Settings → Interface → Layout & Background → Top Info Bar** places the same chat controls above the chat, in the app’s top strip, or in a floating widget. The floating widget uses the active chat wallpaper and remembers its position. Drag its grip or focus it and use the arrow keys to move it. |
| All But This Swipe | **Keep only this swipe** in the message deletion dialog. The `/keepswipe` and `/cleanallswipes` commands keep the current swipe and its metadata. |
| WorldInfo Info and its Moonlit positioning fix | **Lorebook activity**, in the top-left navigator slot on desktop or above the composer on mobile. It shows the last completed reply’s scan in the current chat, including a result with zero entries. `/wi-triggered` is available for scripts. |
| LALib | Built-in STScript compatibility commands retain the original command names, with `/lalib?` for help. `/fetch` uses normal browser cross-origin rules, and `/costumes` still requires its separate optional server plugin. |

Old copies of these add-ons are ignored if they are still on disk. Existing Quick Reply and lorebook files are still used in place. WorldInfoSwitch is not bundled.

The chat toolbar contains adapted code from [SillyTavern/Extension-TopInfoBar](https://github.com/SillyTavern/Extension-TopInfoBar) by Cohee1207 and contributors, distributed under the repository’s AGPL-3.0 license. Swipe cleanup follows the workflow in [Avilnetro/all-but-this-swipe](https://github.com/Avilnetro/all-but-this-swipe). The Quick Replies bar toggle is based on the behavior of [IceFog72’s Simple QR Bar Toggle](https://github.com/IceFog72/SillyTavern-SimpleQRBarToggle). The [LALib command reference](https://github.com/LenAnderson/SillyTavern-LALib) informed the compatibility implementation; no LALib source is bundled.
