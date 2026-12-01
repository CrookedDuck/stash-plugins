// Prism Glass: applies the "Accent colour" plugin setting as --prism-accent.
(function () {
  const PLUGIN_ID = "prism-glass";
  const SWATCHES = {
    violet: "#a35cf0", blue: "#4f8ff7", teal: "#3fbfae", green: "#4cc46a",
    yellow: "#e8b93a", orange: "#ee8a3c", red: "#e8545a", pink: "#e0569b",
  };
  const KEY = "prism-glass-accent";

  function apply(value) {
    const raw = String(value || "").trim();
    const colour = SWATCHES[raw.toLowerCase()] || raw;
    if (colour && CSS.supports("color", colour)) {
      document.documentElement.style.setProperty("--prism-accent", colour);
      localStorage.setItem(KEY, colour);
    } else {
      document.documentElement.style.removeProperty("--prism-accent");
      localStorage.removeItem(KEY);
    }
  }

  async function load() {
    try {
      const res = await fetch(new URL("graphql", document.baseURI), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ configuration { plugins } }" }),
      });
      const json = await res.json();
      const settings = json?.data?.configuration?.plugins?.[PLUGIN_ID] || {};
      apply(settings.accent);
    } catch (e) {
      console.warn("[prism-glass] could not read settings", e);
    }
  }

  // Use the last accent straight away so the page doesn't flash violet, then refresh it.
  const cached = localStorage.getItem(KEY);
  if (cached) document.documentElement.style.setProperty("--prism-accent", cached);
  load();
  // Pick up a changed setting when leaving the settings page, or on returning to the tab.
  window.PluginApi?.Event?.addEventListener("stash:location", load);
  window.addEventListener("focus", load);
})();
