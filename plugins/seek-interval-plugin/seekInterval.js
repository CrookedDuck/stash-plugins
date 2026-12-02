/*
 * Custom Seek Interval for Stash
 * Replaces unmodified Left/Right arrow-key seeks in the scene player.
 * Plugin configuration key: seekInterval.seek_seconds
 *
 * License: MIT
 */
(() => {
    "use strict";

    const PLUGIN_ID = "seekInterval";
    const SINGLETON_KEY = "__stashCustomSeekInterval";
    const DEFAULT_SEEK_SECONDS = 5;
    const MIN_SEEK_SECONDS = 0.1;
    const MAX_SEEK_SECONDS = 300;
    let seekSeconds = DEFAULT_SEEK_SECONDS;

    // A Stash UI reload may evaluate an injected script more than once.
    // Always remove an earlier listener before registering a new one.
    if (window[SINGLETON_KEY]?.dispose) {
        window[SINGLETON_KEY].dispose();
    }

    function validSeconds(value) {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed < MIN_SEEK_SECONDS || parsed > MAX_SEEK_SECONDS) {
            return null;
        }
        return parsed;
    }

    function graphqlURL() {
        // Honor the <base href="..."> used by Stash reverse-proxy subpaths.
        const baseElement = document.querySelector("base[href]");
        const base = baseElement ? baseElement.getAttribute("href") : "/";
        const normalized = base.endsWith("/") ? base : `${base}/`;
        return new URL("graphql", new URL(normalized, window.location.href)).toString();
    }

    async function refreshSettings() {
        try {
            const response = await fetch(graphqlURL(), {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    query: "query SeekIntervalConfig { configuration { plugins } }"
                })
            });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const result = await response.json();
            if (result.errors?.length) {
                throw new Error(result.errors[0].message || "GraphQL configuration error");
            }
            const configured = result.data?.configuration?.plugins?.[PLUGIN_ID]?.seek_seconds;
            const valid = validSeconds(configured);
            seekSeconds = valid ?? DEFAULT_SEEK_SECONDS;
        } catch (error) {
            // Don't break the scene player if the config request fails.
            console.warn("[Custom Seek Interval] Settings unavailable; using current/default interval.", error);
        }
        return seekSeconds;
    }

    function isEditing(target) {
        if (!(target instanceof Element)) {
            return false;
        }
        return Boolean(target.closest(
            "input, textarea, select, [contenteditable]:not([contenteditable='false']), " +
            "[role='textbox'], [role='combobox'], [role='slider']"
        ));
    }

    function isModalOpen() {
        // Stash uses React/Bootstrap modals; avoid intercepting their keyboard navigation.
        return Boolean(document.querySelector(
            ".modal.show, .modal[aria-modal='true'], " +
            "[role='dialog'][aria-modal='true'], .ReactModal__Overlay--after-open"
        ));
    }

    function getSceneVideo() {
        // Only the actual Stash scene player, never a gallery preview or editor input.
        const root = document.querySelector(".scene-player-container");
        if (!root) {
            return null;
        }
        const video = root.querySelector("video.vjs-tech, .video-js video, video");
        if (!video || !Number.isFinite(video.currentTime)) {
            return null;
        }
        return video;
    }

    function onKeyDown(event) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
            return;
        }
        // Preserve Shift+arrows (Stash's smaller seek), Ctrl+arrows, etc.
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) {
            return;
        }
        if (event.defaultPrevented || isEditing(event.target) || isEditing(document.activeElement) || isModalOpen()) {
            return;
        }
        const video = getSceneVideo();
        if (!video) {
            return;
        }

        const delta = event.key === "ArrowRight" ? seekSeconds : -seekSeconds;
        const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
        const next = Math.max(0, Math.min(duration, video.currentTime + delta));

        try {
            video.currentTime = next;
        } catch (error) {
            console.warn("[Custom Seek Interval] Could not seek video.", error);
            return;
        }
        // Capturing at window prevents Stash / Video.js's usual 10-second seek.
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    // Capture before handlers on document and the player; no shortcut patches needed.
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("focus", refreshSettings);
    const onVisible = () => {
        if (document.visibilityState === "visible") {
            refreshSettings();
        }
    };
    document.addEventListener("visibilitychange", onVisible);

    window[SINGLETON_KEY] = {
        refresh: refreshSettings,
        getSeconds: () => seekSeconds,
        dispose() {
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("focus", refreshSettings);
            document.removeEventListener("visibilitychange", onVisible);
        }
    };

    refreshSettings();
    console.info("[Custom Seek Interval] Loaded; default arrow-key seek is 5 seconds.");
})();
