# Presence for Lumiverse

A Lumiverse adaptation of [leandrojofre’s SillyTavern-Presence](https://github.com/leandrojofre/SillyTavern-Presence), with a native, theme-aware interface for desktop and Android.

## Install

In Lumiverse, use **Extensions → Install from Source**:

https://github.com/clovergirl99/lumiverse-presence

Grant the requested chat, chat-mutation, character, panel, and interceptor permissions. Open a group chat and the **Presence** extension tab. Individual chats are unaffected.

Requires Lumiverse 1.3.0+ with `chat-lean-messages-v1` and `chat-conditional-metadata-v1`. Older hosts show a compatibility error instead of pretending to filter messages.

## Using it

### v1.0.1 compatibility fix

Builds that omit the speaker/generation ID from the interceptor context now use the matching native GENERATION_STARTED event. Matching checks the account, chat, generation type and frontend session when available; ambiguous concurrent generations are never guessed. This also carries the message being regenerated into the history boundary on those builds. Update and restart Presence before starting a new reply.

- **Auto** attendance follows the native group mute controls: muted members stop witnessing new messages. **Present** and **Away** override this without changing the native mute state.
- Each message gets small character icons. Tap an icon to toggle that member’s memory, or the eye icon to open all members in a mobile-friendly popup.
- **Tracked memory** includes only messages that character witnessed.
- **All-seeing narrator** sees all eligible history regardless of attendance.
- **Shared scene memory** includes messages witnessed by every currently present member.
- By default, the replying character can see the immediately preceding message. It becomes a saved memory only after a successful reply. This can be switched off.
- **Memory tools** can remember/forget a range (or all messages), copy one message’s presence to another range, transfer/copy memories between members, lock/unlock messages, and set a minimum history message.
- Locks, native hidden messages, and the minimum-history boundary apply even to narrators.
- History from before setup starts remembered by the whole group. Edit past messages if a character should not know them.
- Settings are stored in the chat’s metadata. Presence lists are stored under this extension’s identifier on each message. Host-copied branch messages retain their presence lists. Updates do not reset settings.

This filters chat-history turns before the model request; it does not hide messages in your interface, delete text, or overwrite other extensions’ message metadata. It uses stable character/message IDs, so characters with identical names remain separate.

## Scope and limitations

This implements Presence’s group-memory workflow using Lumiverse’s APIs rather than SillyTavern’s slash-command runtime. Memory tools are available in the panel instead of the original ST commands. ST-specific integrations (such as StatUsMaximus), macros, and universal tracker are not ported.

Filtering does not erase information already repeated in character cards, scenario, world info, summaries, or another extension’s injected prompt. Those remain managed by Lumiverse and their respective tools. Regenerations/swipes use only the history before their target. Memory is attached to the message as a whole, shared across its swipes.

The prompt filter is required: a filtering failure stops that generation rather than sending unrestricted group history. Turning Presence off for the group restores normal prompting. Cancelled/failed generations do not grant the previous-message memory. Multi-message edits report confirmed progress if saving fails partway through.

## Development

```sh
bun install
bun run typecheck
bun test
bun run build
```

For browser checks, run `bun run test:browser`. Set `CHROME_PATH` if Chrome is installed outside the script’s default Windows location. Set `THEME_CSS` to a theme stylesheet to repeat the same checks with that theme.

Commit the built `dist/` files; no build step or ZIP is needed on Android.

Validation includes prompt-filter and persistence integration tests plus mobile/desktop browser fixtures. These simulate the documented Lumiverse APIs; live Android and real model-provider generation require testing in the installed app.

## Attribution and license

Inspired by and adapted from the behavior of **SillyTavern-Presence**, by **leandrojofre and contributors**. This is an independent Lumiverse version, not an official upstream release. Modified/adapted for Lumiverse on **2026-12-10** by clovergirl99.

Source and build scripts are included here. Distributed under **GNU AGPL v3 or later**, without warranty; see [LICENSE](LICENSE). Upstream’s original license is retained.

