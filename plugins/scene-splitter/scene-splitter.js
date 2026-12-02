/* Stash UI integration. The iframe loads from Stash's own plugin asset endpoint. */
(() => {
  "use strict";
  // If using an HTTPS proxy, configure this URL and permit it in ui.csp.connect-src.
  const WORKER_URL = ""; // e.g. "https://media.example.org/splitter" (rewrite API paths)
  const url = WORKER_URL || `${location.protocol}//${location.hostname}:8787`;
  const route = "/plugin/scene-splitter";
  if (!window.PluginApi?.register?.route) {
    console.error("Scene Splitter: missing Stash PluginApi.register.route");
    return;
  }
  const React = window.PluginApi.React;
  window.PluginApi.register.route(route, function SceneSplitter() {
    return React.createElement("div", {style:{height:"calc(100vh - 105px)",minHeight:"570px",width:"100%"}},
      React.createElement("iframe", {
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
