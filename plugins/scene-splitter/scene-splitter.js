/* Stash UI integration. The iframe loads from Stash's own plugin asset endpoint. */
(() => {
  "use strict";
  // Worker URL comes from Settings > Plugins > Scene Splitter & Exporter.
  // Empty means this Stash host on port 8787.
  const PLUGIN_ID = "scene-splitter";
  const defaultUrl = () => `${location.protocol}//${location.hostname}:8787`;
  const route = "/plugin/scene-splitter";
  if (!window.PluginApi?.register?.route) {
    console.error("Scene Splitter: missing Stash PluginApi.register.route");
    return;
  }
  const React = window.PluginApi.React;
  async function workerUrl() {
    try {
      const r = await fetch(new URL("graphql", document.baseURI), {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "query SceneSplitterSettings { configuration { plugins } }" })
      });
      const v = (await r.json())?.data?.configuration?.plugins?.[PLUGIN_ID]?.backend_url;
      if (typeof v === "string" && v.trim()) return v.trim().replace(/\/$/, "");
    } catch (e) {
      console.warn("Scene Splitter: settings unavailable; using default worker URL.", e);
    }
    return defaultUrl();
  }
  window.PluginApi.register.route(route, function SceneSplitter() {
    const [url, setUrl] = React.useState(null);
    React.useEffect(() => { let live = true; workerUrl().then(u => { if (live) setUrl(u); }); return () => { live = false; }; }, []);
    return React.createElement("div", {style:{height:"calc(100vh - 105px)",minHeight:"570px",width:"100%"}},
      url && React.createElement("iframe", {
        // Frame itself is same-origin; only its API requests go to the worker.
        src:`/plugin/scene-splitter/assets/index.html?backend=${encodeURIComponent(url)}`,
        title:"Stash Scene Splitter",style:{width:"100%",height:"100%",border:"none",background:"#0d1015"}
      }));
  });
  const addLauncher = () => {
    if (document.getElementById("scene-splitter-launcher")) return;
    const a = document.createElement("a");
    a.id = "scene-splitter-launcher";
    a.href = route;
    a.textContent = "Split / Export";
    Object.assign(a.style,{position:"fixed",right:"18px",bottom:"18px",zIndex:"999",
      background:"#274e6d",color:"#f5f8ff",padding:"9px 13px",borderRadius:"5px",
      textDecoration:"none",font:"600 13px system-ui",boxShadow:"0 2px 9px #0009"});
    document.body.appendChild(a);
  };
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",addLauncher);
  else addLauncher();
})();
