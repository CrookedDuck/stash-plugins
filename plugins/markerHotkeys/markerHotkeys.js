/*
 * Marker Buttons for Stash, v1.4.0
 * Inject a compact, wrapping toolbar of buttons into .scene-player-container.
 * Buttons display the configured identifiers unchanged (e.g. CLOSE_UP).
 * Markers use the canonical human-readable name and primary tag. Missing tags
 * are created using a readable name and the identifier as an alias.
 *
 * Plugin ID intentionally remains markerHotkeys so it upgrades v1.0.0 in place.
 */
(() => {
  "use strict";

  const PLUGIN_ID = "markerHotkeys";
  const LOG = "[Marker Buttons]";
  const SETTINGS_CACHE_MS = 15000;
  const TAG_CACHE_MS = 300000;

  if (window.__stashMarkerButtonsInstalled) return;
  window.__stashMarkerButtonsInstalled = true;

  let settings = null;
  let settingsLoadedAt = 0;
  let settingsRequest = null;
  let toolbar = null;
  let toolbarContainer = null;
  let displayedTagsKey = null;
  let refreshScheduled = false;
  const tagCache = new Map();
  const pendingTagResolutions = new Map();

  function sceneContext() {
    // Works with Stash hosted at the root or at a path prefix, e.g. /stash/scenes/123.
    const match = location.pathname.match(/^(.*?)\/scenes\/(\d+)(?:\/|$)/);
    return match ? { basePath: match[1], sceneId: match[2] } : null;
  }

  async function graphql(context, query, variables = {}) {
    const response = await fetch((context.basePath || "") + "/graphql", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables })
    });
    if (!response.ok) {
      throw new Error(`GraphQL HTTP ${response.status}: ${response.statusText}`);
    }
    const result = await response.json();
    if (result.errors && result.errors.length) {
      throw new Error(result.errors.map((e) => e.message).join("; "));
    }
    if (!result.data) throw new Error("Stash returned an empty GraphQL response");
    return result.data;
  }

  async function loadSettings(context) {
    if (settings && Date.now() - settingsLoadedAt < SETTINGS_CACHE_MS) return settings;
    if (settingsRequest) return settingsRequest;

    settingsRequest = (async () => {
      const data = await graphql(context, "query MarkerButtonsSettings { configuration { plugins } }");
      const all = data.configuration && data.configuration.plugins;
      settings = all && typeof all[PLUGIN_ID] === "object" ? all[PLUGIN_ID] : {};
      settingsLoadedAt = Date.now();
      return settings;
    })();
    try {
      return await settingsRequest;
    } finally {
      settingsRequest = null;
    }
  }

  function parseTags(value) {
    if (typeof value !== "string" || !value.trim()) return [];
    let values;
    const trimmed = value.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) values = parsed;
      } catch (_) {
        // If JSON is malformed, fall back to comma/newline separation.
      }
    }
    if (!values) values = value.split(/[,;\r\n]+/);

    const seen = new Set();
    const names = [];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const name = value.trim();
      const key = name.toLocaleLowerCase();
      if (name && !seen.has(key)) {
        names.push(name);
        seen.add(key);
      }
    }
    return names;
  }

  function currentTime(container) {
    // Prefer the video element inside the exact scene player that owns the buttons.
    const video = container && container.querySelector("video");
    if (video && Number.isFinite(video.currentTime) && video.currentTime >= 0) {
      return video.currentTime;
    }
    // Some versions expose a Video.js player through the Stash plugin API.
    const getPlayer = window.PluginApi && window.PluginApi.utils &&
      window.PluginApi.utils.InteractiveUtils &&
      window.PluginApi.utils.InteractiveUtils.getPlayer;
    if (typeof getPlayer === "function") {
      try {
        const player = getPlayer();
        const seconds = player && typeof player.currentTime === "function"
          ? Number(player.currentTime()) : NaN;
        if (Number.isFinite(seconds) && seconds >= 0) return seconds;
      } catch (error) {
        console.debug(LOG, "Unable to query Stash player API", error);
      }
    }
    return null;
  }

  function formatTime(seconds) {
    const n = Math.floor(seconds);
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    const s = n % 60;
    return h
      ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
      : `${m}:${String(s).padStart(2, "0")}`;
  }

  function notice(message, isError = false) {
    let host = document.querySelector(".marker-hotkeys-notices");
    if (!host) {
      host = document.createElement("div");
      host.className = "marker-hotkeys-notices";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      document.body.appendChild(host);
    }
    const item = document.createElement("div");
    item.className = "marker-hotkeys-notice" + (isError ? " marker-hotkeys-notice--error" : "");
    item.textContent = message;
    host.appendChild(item);
    setTimeout(() => {
      item.remove();
      if (!host.childElementCount) host.remove();
    }, isError ? 6500 : 2500);
  }


  function normalizeTagName(name) {
    return name.trim().toLocaleLowerCase();
  }

  function enumToReadableName(identifier) {
    // Example: CLOSE_UP -> Close Up, POV_SHOT -> POV Shot.
    // Keep the configured identifier verbatim for the UI and alias.
    const acronyms = new Set(["POV", "VR", "ASMR", "BTS", "AI", "HD", "UHD", "DIY", "4K", "8K"]);
    const words = identifier.trim().split(/[_\s-]+/).filter(Boolean);
    const smallWords = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);
    return words.map((word, index) => {
      const upper = word.toLocaleUpperCase();
      if (acronyms.has(upper)) return upper;
      const lower = word.toLocaleLowerCase();
      if (index > 0 && smallWords.has(lower)) return lower;
      return lower.charAt(0).toLocaleUpperCase() + lower.slice(1);
    }).join(" ");
  }

  function cacheTag(tag, requestedName = tag.name) {
    const entry = { tag, when: Date.now() };
    // Cache only the requested spelling: if a different tag's alias is
    // identical to a real tag's name, the exact real name must still win.
    tagCache.set(normalizeTagName(requestedName), entry);
    return tag;
  }

  async function lookupTag(context, name) {
    const key = normalizeTagName(name);

    // First prefer a tag's real name, even if the same text is also an alias
    // for some other tag. Separate queries also avoid a Stash version-specific
    // bug with OR-combined name/alias tag filters.
    const byName = await graphql(context, `
      query MarkerButtonsFindTagByName($name: String!) {
        findTags(
          tag_filter: { name: { value: $name, modifier: EQUALS } }
          filter: { per_page: -1 }
        ) {
          tags { id name aliases }
        }
      }
    `, { name });
    const exactName = (byName.findTags && byName.findTags.tags || []).find(
      (tag) => typeof tag.name === "string" && normalizeTagName(tag.name) === key
    );
    if (exactName) return cacheTag(exactName, name);

    // The requested text may be an alias of an existing canonical tag.
    // Check returned aliases explicitly instead of trusting fuzzy matching.
    const byAlias = await graphql(context, `
      query MarkerButtonsFindTagByAlias($name: String!) {
        findTags(
          tag_filter: { aliases: { value: $name, modifier: EQUALS } }
          filter: { per_page: -1 }
        ) {
          tags { id name aliases }
        }
      }
    `, { name });
    const exactAliases = (byAlias.findTags && byAlias.findTags.tags || []).filter(
      (tag) => Array.isArray(tag.aliases) && tag.aliases.some(
        (alias) => typeof alias === "string" && normalizeTagName(alias) === key
      )
    );
    if (exactAliases.length > 1) {
      const matchedNames = exactAliases.map((tag) => tag.name).join(", ");
      throw new Error(`Alias "${name}" matches multiple tags: ${matchedNames}`);
    }
    if (exactAliases.length === 1) {
      console.debug(LOG, `Resolved alias "${name}" to tag "${exactAliases[0].name}"`);
      return cacheTag(exactAliases[0], name);
    }
    return null;
  }

  async function addAliasToExistingTag(context, tag, enumName) {
    // The readable name may already exist, but not have the ENUM as an alias.
    // Add the identifier without renaming or otherwise changing the tag.
    const aliases = Array.isArray(tag.aliases) ? tag.aliases : [];
    const key = normalizeTagName(enumName);
    if (normalizeTagName(tag.name) === key ||
        aliases.some((alias) => normalizeTagName(alias) === key)) {
      return cacheTag(tag, enumName);
    }
    const data = await graphql(context, `
      mutation MarkerButtonsAddTagAlias($input: TagUpdateInput!) {
        tagUpdate(input: $input) { id name aliases }
      }
    `, { input: { id: tag.id, aliases: [...aliases, enumName] } });
    const updated = data.tagUpdate;
    if (!updated || !updated.id) {
      throw new Error(`Stash did not confirm the alias update for "${tag.name}"`);
    }
    console.info(LOG, `Added alias "${enumName}" to existing tag "${updated.name}"`);
    return cacheTag(updated, enumName);
  }

  async function findOrCreateTag(context, name) {
    name = name.trim();
    if (!name) throw new Error("Cannot create a marker with an empty tag name");
    const key = normalizeTagName(name);
    const cached = tagCache.get(key);
    if (cached && Date.now() - cached.when < TAG_CACHE_MS) return cached.tag;

    // Deduplicate simultaneous requests for the same configured identifier.
    if (pendingTagResolutions.has(key)) return pendingTagResolutions.get(key);

    const resolution = (async () => {
      // 1. Existing ENUM tag name / alias takes priority, even if it maps to
      //    a differently named human-readable tag.
      const existing = await lookupTag(context, name);
      if (existing) return existing;

      const readableName = enumToReadableName(name);
      if (!readableName) throw new Error(`Cannot derive a tag name from "${name}"`);

      // 2. The readable tag may already exist. Reuse it and give it the ENUM
      //    alias, so later lookups always resolve to this tag.
      if (normalizeTagName(readableName) !== key) {
        const readableTag = await lookupTag(context, readableName);
        if (readableTag) return addAliasToExistingTag(context, readableTag, name);
      }

      // 3. Neither identifier nor readable name exists. Create one readable
      //    tag with the original ENUM as an alias (never display it as name).
      const input = { name: readableName };
      if (normalizeTagName(readableName) !== key) input.aliases = [name];
      try {
        const data = await graphql(context, `
          mutation MarkerButtonsCreateTag($input: TagCreateInput!) {
            tagCreate(input: $input) { id name aliases }
          }
        `, { input });
        const created = data.tagCreate;
        if (!created || !created.id || !created.name) {
          throw new Error(`Stash did not return a new tag for "${name}"`);
        }
        console.info(LOG, `Created tag "${created.name}" (alias: "${name}")`);
        return cacheTag(created, name);
      } catch (createError) {
        // A tag can have been created by another client in the meantime.
        // Do not create a duplicate or silently ignore a failed lookup.
        try {
          const concurrentEnum = await lookupTag(context, name);
          if (concurrentEnum) return concurrentEnum;
          if (normalizeTagName(readableName) !== key) {
            const concurrentReadable = await lookupTag(context, readableName);
            if (concurrentReadable) {
              return addAliasToExistingTag(context, concurrentReadable, name);
            }
          }
        } catch (_) {
          // Preserve the original creation error for troubleshooting.
        }
        throw createError;
      }
    })();

    pendingTagResolutions.set(key, resolution);
    try {
      return await resolution;
    } finally {
      pendingTagResolutions.delete(key);
    }
  }

  async function createMarker(button, requestedName, container) {
    // Capture the exact moment of the click, before any network activity.
    const context = sceneContext();
    if (!context || !container.isConnected) return;
    const seconds = currentTime(container);
    if (seconds === null) {
      notice("Scene player is not ready: cannot read the current time.", true);
      return;
    }
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add("marker-hotkeys-button--pending");

    try {
      const tag = await findOrCreateTag(context, requestedName);
      const input = {
        scene_id: context.sceneId,
        seconds,
        title: tag.name,
        primary_tag_id: tag.id
      };
      const data = await graphql(context, `
        mutation MarkerButtonsCreate($input: SceneMarkerCreateInput!) {
          sceneMarkerCreate(input: $input) { id }
        }
      `, { input });
      if (!data.sceneMarkerCreate || !data.sceneMarkerCreate.id) {
        throw new Error("Stash did not return the new marker ID");
      }
      button.classList.add("marker-hotkeys-button--created");
      setTimeout(() => button.classList.remove("marker-hotkeys-button--created"), 900);
      notice(`✓ ${tag.name} @ ${formatTime(seconds)}`);
      console.debug(LOG, "Created marker", data.sceneMarkerCreate.id, input);
    } catch (error) {
      console.error(LOG, "Unable to create marker", error);
      notice(`Marker not saved: ${error.message || String(error)}`, true);
    } finally {
      button.disabled = false;
      button.classList.remove("marker-hotkeys-button--pending");
    }
  }

  function removeToolbar() {
    if (toolbar) toolbar.remove();
    if (toolbarContainer) toolbarContainer.classList.remove("marker-hotkeys-positioned");
    toolbar = null;
    toolbarContainer = null;
    displayedTagsKey = null;
  }

  function buildToolbar(container, names) {
    if (toolbarContainer !== container || !toolbar || !toolbar.isConnected) {
      removeToolbar();
      toolbar = document.createElement("div");
      toolbar.className = "marker-hotkeys-toolbar";
      toolbar.setAttribute("role", "group");
      toolbar.setAttribute("aria-label", "Create scene marker");
      // Avoid seeking/pausing the player when clicking the buttons.
      for (const eventName of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick"]) {
        toolbar.addEventListener(eventName, (event) => event.stopPropagation());
      }
      toolbar.addEventListener("click", (event) => event.stopPropagation());
      toolbarContainer = container;
      if (getComputedStyle(container).position === "static") {
        container.classList.add("marker-hotkeys-positioned");
      }
      container.prepend(toolbar);
    }

    const key = JSON.stringify(names);
    if (displayedTagsKey === key) return;
    displayedTagsKey = key;
    toolbar.replaceChildren();

    if (!names.length) {
      const help = document.createElement("span");
      help.className = "marker-hotkeys-empty";
      help.textContent = "Configure Tags in Settings → Plugins → Marker Buttons";
      toolbar.appendChild(help);
      return;
    }

    for (const name of names) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "marker-hotkeys-button";
      button.textContent = name;
      button.title = `Create marker for ${name} (uses the Stash tag name as title)`;
      button.setAttribute("aria-label", `Create marker with tag ${name}`);
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        void createMarker(button, name, container);
      });
      toolbar.appendChild(button);
    }
  }

  async function refresh() {
    const context = sceneContext();
    const container = context && document.querySelector(".scene-player-container");
    if (!context || !container) {
      if (toolbar) removeToolbar();
      return;
    }
    try {
      const config = await loadSettings(context);
      const latestContext = sceneContext();
      if (!latestContext || latestContext.sceneId !== context.sceneId ||
          latestContext.basePath !== context.basePath || !container.isConnected) return;
      buildToolbar(container, parseTags(config.tags));
    } catch (error) {
      console.error(LOG, "Unable to load plugin settings", error);
      // Let a later refresh retry; avoid popping a toast on every DOM mutation.
    }
  }

  function scheduleRefresh() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    setTimeout(() => {
      refreshScheduled = false;
      void refresh();
    }, 100);
  }

  // Stash is a SPA: react may replace the scene player without a full page load.
  const observer = new MutationObserver(scheduleRefresh);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", scheduleRefresh);
  window.addEventListener("focus", () => {
    settingsLoadedAt = 0;
    scheduleRefresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      settingsLoadedAt = 0;
      scheduleRefresh();
    }
  });
  // Pick up edits saved while the scene tab stays open.
  setInterval(() => {
    if (sceneContext() && !document.hidden) scheduleRefresh();
  }, SETTINGS_CACHE_MS);
  scheduleRefresh();
  console.info(LOG, "loaded v1.4.0 (ENUM buttons; readable tag names; aliases)");
})();
