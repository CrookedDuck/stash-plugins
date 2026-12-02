# Custom Seek Interval for Stash

A tiny **UI-only** Stash plugin to change the normal Left/Right arrow-key seeking distance on the scene player. No backend container, Python, FFmpeg, external dependencies, or additional port needed.

## Install on Synology

1. Extract the ZIP.
2. Locate the **Stash plugins folder** in File Station (the directory mapped as your Stash container's plugins directory, e.g. `/volume1/docker/stash/config/plugins/`).
3. Copy `seekInterval.yml` and `seekInterval.js` side-by-side into that directory.
4. In **Stash → Settings → Plugins**, select **Reload Plugins**.
5. Open **Custom Seek Interval** in the installed plugins list and set **Arrow-key seek interval (seconds)** to `5` (or `1`, `2`, `10`, etc.). Save.
6. Hard-refresh the Stash browser tab (`Ctrl+Shift+R`).

If your Stash uses a **nested** plugins directory, keep the two files together, e.g. `plugins/seekInterval/seekInterval.yml` and `plugins/seekInterval/seekInterval.js`. The plugin ID stays `seekInterval`.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| Left | Seek backward by the configured number of seconds |
| Right | Seek forward by the configured number of seconds |
| Shift+Left / Shift+Right | Keep Stash's existing behavior |
| Ctrl+Left / Ctrl+Right | Keep Stash's existing behavior |

The plugin works **only while a Stash scene video player is on the page**. It does not hijack arrows while editing text, selecting values, working in modal dialogs or adjusting a slider. It seeks within the video duration, never before 0 or after the end.

The default is **5 seconds** until you save a custom setting. Values from `0.1` to `300` seconds are supported.

For diagnosing which value was loaded, run this in your browser's developer console:

```js
window.__stashCustomSeekInterval.getSeconds()
```

To reread saved Stash plugin settings immediately without a page reload:

```js
window.__stashCustomSeekInterval.refresh()
```

## Troubleshooting

- If the arrows still seek 10 seconds, confirm both plugin files were installed, reload Stash plugins, then hard-refresh the page.
- If a different player/shortcut plugin intercepts arrows earlier, temporarily disable that plugin to isolate the conflict.
- If saved settings are unavailable, the plugin uses the default of 5 seconds and prints a warning in the browser console.
- If viewing Stash through a reverse proxy, the plugin uses Stash's `<base>` URL to access GraphQL.

**Note:** This is a user-interface plugin; no Synology Container Manager build or redeploy is necessary.
