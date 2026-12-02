# Marker Buttons for Stash — v1.4.0

Click an **ENUM-style button** at the top-left of the scene player to create a marker at the current playback timestamp. Buttons use the configured identifier **unchanged**, while the new marker uses the **canonical, human-readable Stash tag name** as both its title and primary tag.

The toolbar wraps into multiple rows and supports long lists (e.g. 40+ identifiers). No hotkeys or external backend are needed.

## Installation / upgrade

1. Extract the ZIP and copy/replace the `markerHotkeys` folder inside your Stash plugins directory. Do not rename the folder; it preserves the existing plugin ID and settings.
   - Linux native: commonly `~/.stash/plugins/markerHotkeys/`
   - Windows: `%USERPROFILE%\\.stash\\plugins\\markerHotkeys\\`
   - Synology / Docker: under the host folder mounted as Stash's configuration directory, `plugins/markerHotkeys/`
2. In Stash, open **Settings → Plugins → Reload plugins**.
3. Reload the browser tab, and enable **Marker Buttons** if necessary.
4. In **Settings → Plugins → Marker Buttons**, set **Tags (comma-separated list)**.

Existing v1.3.0 `tags` settings carry over automatically.

## Configuration

Example value for `Tags`:

```text
CLOSE_UP, OUTDOOR_SCENE, POV_SHOT, BEHIND_THE_SCENES
```

You can also paste a JSON string array (useful if a label contains a comma):

```json
["CLOSE_UP", "OUTDOOR_SCENE", "POV_SHOT", "BEHIND_THE_SCENES"]
```

Stash's native plugin settings offer a text field here. Buttons retain the exact identifier spelling given in the list, preserving order. Empty entries and case-insensitive duplicates are ignored.

## Tag matching / creation

Clicking `CLOSE_UP` results in the following behavior:

1. **Lookup by ENUM name or alias** (`CLOSE_UP`). If one exists, reuse its tag ID and existing canonical name. For example, a `Close-up` tag with alias `CLOSE_UP` becomes a marker titled `Close-up`. The button itself continues to say `CLOSE_UP`.
2. **Lookup by generated readable name** (`Close Up`). If that already exists (as a tag name or alias), reuse that tag and add `CLOSE_UP` to its aliases without renaming the tag.
3. **Create if neither lookup finds anything.** Create a new Stash tag named `Close Up` with alias `CLOSE_UP`, then create the scene marker with title `Close Up` and that tag as its primary tag.

Examples of generated names:

| Button / alias | Name for a newly created tag |
|---|---|
| `CLOSE_UP` | `Close Up` |
| `OUTDOOR_SCENE` | `Outdoor Scene` |
| `POV_SHOT` | `POV Shot` |
| `BEHIND_THE_SCENES` | `Behind the Scenes` |

For existing tags whose human-readable names differ from the generated name, **add the ENUM to their aliases manually in Stash**. For example, if you want `CLOSE_UP` to resolve to `Close-up Shot`, set that tag's alias to `CLOSE_UP`. The exact alias match is checked first.

No tags are created merely by loading the player; operations happen only on button clicks. Ambiguous aliases cause an error rather than silently choosing the wrong tag. If a lookup fails, the plugin does not create a potentially duplicated tag. Changes to existing aliases preserve their other alias entries.

## Usage

On any scene at `/scenes/<id>` (including Stash installations under a URL prefix), a compact wrapping toolbar is inserted at the top-left inside `.scene-player-container`. Click any button to create a marker at the **moment of the click**. Playback continues uninterrupted.

A success notification reports the canonical title and timestamp. After creating the marker, you might need to reload Stash's existing marker list to see it.

The panel scrolls when its rows exceed its maximum height. Requests use the logged-in Stash browser session and `/graphql`; no API key is necessary.

## Notes

- Tag identities are cached for five minutes. The button list is refreshed from saved plugin settings approximately every 15 seconds while the scene tab is visible.
- Missing tags are created using GraphQL `tagCreate` with `name` and `aliases`. Existing readable-name matches receive the ENUM alias using `tagUpdate`.
- When you have a legacy tag whose **canonical name itself is an ENUM**, the plugin does not rename it; the marker title follows its existing tag name.
- A typo in a configured identifier may create a new tag, so review the list carefully.
- Troubleshooting: use your browser DevTools console and look for `[Marker Buttons]`.
