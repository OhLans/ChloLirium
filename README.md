# ChloLirium

RP frontend.

On Windows, double-click **Start.bat** to play, **UpdateAndStart.bat** to update from `main` and play, or **Open Extensions.cmd** to open the folder for your installed add-ons. If accounts are enabled and you have several profiles, the shortcut asks which one to open. On macOS/Linux, use `./start.sh` and `npm run extensions:folder`. [Updating an existing installation](docs/updating.txt).

| What you’re looking for | Where it lives |
| --- | --- |
| Your characters, chats, saved Quick Replies and settings | `data/<profile>/` by default. Keep using your existing profile. |
| Add-ons you install for yourself | **Open Extensions.cmd** → your profile’s `extensions/` folder. You can also install from the Extensions drawer. |
| Shared design: layout, colors, icons and typography | `public/design/`. CSS used by only one feature stays with that feature. |
| Built-in features and commands | `public/scripts/`: macro evaluation in `macros/`, native drawers in `chlolirium/`, including the Quick Replies engine and editor in `quick-replies/`. |
| Server code and storage | `src/`. Server plugins you install go in `plugins/`. |
| Optional tools, tests and guides | `tools/` for maintenance scripts and the Colab notebook, `tests/` for verification, `docs/` for guides. |

For shared add-ons, custom data locations, and where to put new code, see the [folder map](docs/architecture.md). Contributors should also read the [repository rules](AGENTS.md). [Built-in features](src/chlolirium/BUILTIN-FEATURES.md) · [Stabilization results](docs/stabilization.md).

Distributed under [AGPL-3.0](LICENSE). See [upstream and third-party credits](.github/upstream.md#license-and-credits).
