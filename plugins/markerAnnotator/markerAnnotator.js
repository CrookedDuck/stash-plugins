/* Marker Annotation Workflow v0.1.0 — UI-only Stash plugin.
 * No external services, API keys or ffmpeg required. Uses same-origin GraphQL.
 * Action tags are written as primary scene-marker tags. Participant scene tags
 * and player hair/ethnicity are displayed/derived but not copied to markers.
 */
(function (root) {
  "use strict";

  const Core = {
    normalize(value) {
      return String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase()
        .replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    },
    words(text) {
      return [...new Map(String(text || "").split(/[,;\n]+/).map(s => s.trim())
        .filter(Boolean).slice(0, 250).map(s => [this.normalize(s), s])).values()];
    },
    tagIndex(tags) {
      const byName = new Map();
      for (const tag of tags || []) {
        for (const name of [tag.name, ...(tag.aliases || [])]) {
          const key = this.normalize(name);
          if (!key) continue;
          const existing = byName.get(key) || new Map();
          existing.set(String(tag.id), tag);
          byName.set(key, existing);
        }
      }
      return byName;
    },
    resolve(index, word) {
      const match = index.get(this.normalize(word));
      if (!match || match.size === 0) return { status: "missing", tag: null };
      if (match.size > 1) return { status: "ambiguous", tag: null, choices: [...match.values()] };
      return { status: "found", tag: [...match.values()][0] };
    },
    matchedSceneWords(scene, words, index) {
      const ids = new Set((scene.tags || []).map(t => String(t.id)));
      return words.filter(word => {
        const hit = this.resolve(index, word);
        return hit.status === "found" && ids.has(String(hit.tag.id));
      });
    },
    matchesAttributes(scene, hairWords, ethnicityWords) {
      const perf = scene.performers || [];
      const includes = (field, list) => !list.length || perf.some(p =>
        list.some(v => this.normalize(p[field]) === this.normalize(v)));
      return includes("hair_color", hairWords) && includes("ethnicity", ethnicityWords);
    },
    metadata(scene) {
      return (scene.performers || []).map(p => ({
        name: p.name || `Performer ${p.id}`,
        hair: p.hair_color || "",
        ethnicity: p.ethnicity || "",
      }));
    },
    existingActions(scene, actionWords, index) {
      const matchedIds = new Set(actionWords.map(word => this.resolve(index, word))
        .filter(x => x.status === "found").map(x => String(x.tag.id)));
      return (scene.scene_markers || []).filter(m =>
        m.primary_tag && matchedIds.has(String(m.primary_tag.id)));
    },
    allActionsMarked(scene, words, index) {
      if (!words.length) return false;
      const existing = new Set((scene.scene_markers || []).map(m => String(m.primary_tag?.id)));
      return words.every(word => {
        const hit = this.resolve(index, word);
        return hit.status === "found" && existing.has(String(hit.tag.id));
      });
    },
    time(seconds) {
      const n = Math.max(0, Number(seconds) || 0);
      return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
    },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  if (typeof document === "undefined" || !root.addEventListener) return;
  if (root.__markerAnnotatorLoaded) return;
  root.__markerAnnotatorLoaded = true;

  const STORAGE_KEY = "stash-marker-annotation-v1";
  const DEFAULTS = {
    action: "", participant: "", hair: "", ethnicity: "", text: "",
    performerId: "", performerName: "", requireAttributes: false,
    onlyMissing: false, createMissing: false, panelOpen: false,
    tab: "discover", pageSize: 30,
  };
  function prefs() {
    try { return { ...DEFAULTS, ...JSON.parse(root.localStorage.getItem(STORAGE_KEY) || "{}") }; }
    catch { return { ...DEFAULTS }; }
  }
  const state = {
    ...prefs(), catalog: [], tagIndex: new Map(), catalogLoaded: false,
    candidateScenes: [], searchScanned: 0, searchTotal: 0, scanPage: 1,
    scanComplete: false, scanning: false, searchAbort: 0, selectedScene: null,
    activeSceneId: null, activeTab: null, saving: false, currentPlayer: null,
    searchSignature: "", performerSuggestions: [],
    queue: (() => { try { return JSON.parse(root.sessionStorage.getItem("stash-marker-annotation-queue") || "[]"); }
                    catch { return []; } })(),
  };
  const QUERY_TAGS = `query MA_Tags($filter:FindFilterType){ findTags(filter:$filter){ count tags{id name aliases} } }`;
  const QUERY_SCENES = `query MA_Scenes($filter:FindFilterType,$scene_filter:SceneFilterType){findScenes(filter:$filter,scene_filter:$scene_filter){count scenes{id title tags{id name} performers{id name hair_color ethnicity} scene_markers{primary_tag{id}}}}}`;
  const QUERY_SCENE = `query MA_Scene($id:ID!){findScene(id:$id){id title files{duration} tags{id name} performers{id name hair_color ethnicity} scene_markers{id title seconds primary_tag{id name} tags{id name}}}}`;
  const QUERY_PERFORMERS = `query MA_Performers($filter:FindFilterType){findPerformers(filter:$filter){performers{id name}}}`;
  const MUTATION_MARKER = `mutation MA_CreateMarker($input:SceneMarkerCreateInput!){sceneMarkerCreate(input:$input){id title seconds primary_tag{id name}}}`;
  const MUTATION_DELETE = `mutation MA_DeleteMarker($id:ID!){sceneMarkerDestroy(id:$id)}`;
  const MUTATION_TAG = `mutation MA_CreateTag($name:String!){tagCreate(input:{name:$name}){id name aliases}}`;
  const q = (sel, ctx = document) => ctx.querySelector(sel);
  function element(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  async function gql(query, variables = {}) {
    const res = await fetch("/graphql", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw Error(`Stash GraphQL HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.errors?.length) throw Error(payload.errors.map(e => e.message).join("; "));
    return payload.data;
  }
  function savePrefs() {
    const data = {};
    Object.keys(DEFAULTS).forEach(k => { data[k] = state[k]; });
    try { root.localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { /* private browsing */ }
  }
  function notify(text, error = false) {
    const box = q("#ma-notice");
    box.textContent = text;
    box.className = `ma-notice ${error ? "ma-error" : ""}`;
    if (!error) root.setTimeout(() => { if (box.textContent === text) box.textContent = ""; }, 4500);
  }
  const fields = ["action", "participant", "hair", "ethnicity", "text"];
  function getTerms() {
    return Object.fromEntries(["action", "participant", "hair", "ethnicity"].map(k => [k, Core.words(state[k])]));
  }
  function schemaSignature() {
    return JSON.stringify([state.action, state.participant, state.hair, state.ethnicity,
      state.text, state.performerId, state.requireAttributes, state.onlyMissing]);
  }
  function sceneIdFromURL() {
    const match = root.location.pathname.match(/\/scenes\/(\d+)(?:\/|$)/);
    return match ? match[1] : null;
  }
  function sceneUrl(id) {
    // Preserve a reverse-proxy prefix before Stash's /scenes route if present.
    const path = root.location.pathname;
    const match = path.match(/^(.*?)(?:\/scenes(?:\/.*)?|\/performers(?:\/.*)?|\/tags(?:\/.*)?|\/markers(?:\/.*)?)$/);
    const prefix = match ? match[1] : "";
    return `${prefix}/scenes/${encodeURIComponent(id)}`;
  }
  function getPlayer() {
    const native = q(".scene-player-container video") || q(".scene-player-container .video-js video") || q("video");
    return native && Number.isFinite(native.currentTime) ? native : null;
  }
  function updateTime() {
    const video = getPlayer();
    const label = q("#ma-playback-time");
    if (!label) return;
    label.textContent = video ? `Player: ${Core.time(video.currentTime)} (${video.currentTime.toFixed(1)}s)` : "Player not found. Enter a timestamp manually.";
  }
  function setTab(tab) {
    state.tab = tab; savePrefs();
    for (const name of ["discover", "annotate"]) {
      q(`#ma-${name}`).hidden = name !== tab;
      q(`#ma-tab-${name}`).classList.toggle("ma-active", name === tab);
    }
    if (tab === "annotate") void refreshScene();
  }
  function setOpen(open) {
    state.panelOpen = open;
    savePrefs();
    q("#ma-panel").hidden = !open;
    q("#ma-launch").textContent = open ? "Close annotation" : "Marker annotation";
    if (open) { void ensureCatalog(); void refreshScene(); }
  }
  function buildUI() {
    const launch = element("button", "ma-launch", "Marker annotation");
    launch.id = "ma-launch";
    launch.onclick = () => setOpen(!state.panelOpen);
    document.body.appendChild(launch);
    const panel = element("section", "ma-panel");
    panel.id = "ma-panel";
    panel.hidden = true;
    panel.innerHTML = `
      <div class="ma-header"><div><strong>Marker annotation</strong><small>Scene hints → Action markers → Scene Splitter</small></div><button id="ma-close" type="button" aria-label="Close annotation panel">✕</button></div>
      <div class="ma-tabs"><button id="ma-tab-discover" type="button">1 · Discover scenes</button><button id="ma-tab-annotate" type="button">2 · Place markers</button></div>
      <div class="ma-notice" id="ma-notice" role="status"></div>
      <section id="ma-discover" class="ma-tab">
        <div class="ma-intro">Search scene tags across <b>all three categories</b>. Action tags become marker primary tags; Participant tags and Player attributes remain scene-derived.</div>
        <label for="ma-performer-input">Performer (optional)</label><div class="ma-row"><input id="ma-performer-input" placeholder="Search performer name…" autocomplete="off"/><button type="button" id="ma-clear-performer">Clear</button></div><div id="ma-performer-options" class="ma-autocomplete"></div>
        <label for="ma-text">Scene text search (optional)</label><input id="ma-text" placeholder="Search title, studio etc."/>
        <label for="ma-action">Action tags · marker types</label><textarea id="ma-action" rows="4" placeholder="ACTION_A, ACTION_B…&#10;One or more per line"></textarea>
        <label for="ma-participant">Participant tags · scene-level labels</label><textarea id="ma-participant" rows="3" placeholder="PARTICIPANT_X, PARTICIPANT_Y"></textarea>
        <div class="ma-row ma-two"><div><label for="ma-hair">Player: Hair Color</label><textarea id="ma-hair" rows="2" placeholder="Blonde, Brown"></textarea></div><div><label for="ma-ethnicity">Player: Ethnicity</label><textarea id="ma-ethnicity" rows="2" placeholder="Values in Stash"></textarea></div></div>
        <label class="ma-checkbox"><input id="ma-require-attributes" type="checkbox"/> Require selected Player attributes (checks all scene performers)</label>
        <label class="ma-checkbox"><input id="ma-only-missing" type="checkbox"/> Only scenes missing one or more listed Action marker types</label>
        <div id="ma-tag-summary" class="ma-small"></div><div id="ma-tag-status-list" class="ma-tag-status"></div>
        <div class="ma-row"><button type="button" class="ma-primary" id="ma-scan">Find candidates</button><button type="button" id="ma-stop" disabled>Stop</button><button type="button" id="ma-next-batch" disabled>Scan more</button></div>
        <div class="ma-small" id="ma-scan-status">Search is ready.</div><div id="ma-results" class="ma-results"></div>
      </section>
      <section id="ma-annotate" class="ma-tab" hidden>
        <div id="ma-current-scene" class="ma-current-scene">Open a scene in Stash to begin placing markers.</div>
        <div class="ma-row"><button type="button" id="ma-previous-candidate">◀ Previous candidate</button><span id="ma-queue-position" class="ma-small"></span><button type="button" id="ma-next-candidate">Next candidate ▶</button></div>
        <div id="ma-inherited" class="ma-inherited"></div>
        <div class="ma-row"><strong id="ma-playback-time">Player unavailable</strong><button type="button" id="ma-read-time">Use player time</button></div>
        <label for="ma-manual-time">Marker timestamp in seconds (blank = current player time)</label><input type="number" min="0" step="0.1" id="ma-manual-time" placeholder="Current player time"/>
        <label class="ma-checkbox"><input id="ma-create-missing" type="checkbox"/> Create missing Action tags when clicked (asks confirmation)</label>
        <h3>Action marker buttons</h3><div class="ma-small">The button text follows your list; marker title and primary tag use the canonical Stash tag name. Aliases are resolved before creation.</div>
        <div id="ma-actions" class="ma-actions"></div>
        <div class="ma-row"><input id="ma-oneoff" placeholder="One-off Action tag name"/><button id="ma-oneoff-add" type="button">Create marker</button></div>
        <h3>Existing scene markers <button type="button" id="ma-refresh" class="ma-minibtn">Refresh</button></h3><div id="ma-markers" class="ma-markers"></div>
      </section>
      <div class="ma-footer">Uses your Stash login; no separate service. No automatic marker creation.</div>`;
    document.body.appendChild(panel);
    q("#ma-close").onclick = () => setOpen(false);
    q("#ma-tab-discover").onclick = () => setTab("discover");
    q("#ma-tab-annotate").onclick = () => setTab("annotate");
    fields.forEach(name => {
      const n = q(`#ma-${name}`);
      n.value = state[name];
      n.addEventListener("input", () => { state[name] = n.value; savePrefs(); if (name !== "text") renderTagSummary(); });
    });
    for (const [name, key] of [["require-attributes", "requireAttributes"], ["only-missing", "onlyMissing"], ["create-missing", "createMissing"]]) {
      const el = q(`#ma-${name}`);
      el.checked = !!state[key];
      el.addEventListener("change", () => { state[key] = el.checked; savePrefs(); });
    }
    q("#ma-performer-input").value = state.performerName;
    q("#ma-performer-input").addEventListener("input", () => {
      state.performerId = ""; state.performerName = q("#ma-performer-input").value; savePrefs();
      void findPerformers();
    });
    q("#ma-clear-performer").onclick = () => {
      state.performerId = ""; state.performerName = "";
      q("#ma-performer-input").value = "";
      q("#ma-performer-options").replaceChildren(); savePrefs();
    };
    q("#ma-scan").onclick = () => void scanScenes(true);
    q("#ma-stop").onclick = () => {
      state.searchAbort++; state.scanning = false;
      q("#ma-stop").disabled = true;
      q("#ma-scan").disabled = false;
      q("#ma-next-batch").disabled = state.scanComplete;
      q("#ma-scan-status").textContent = `Stopped · ${state.candidateScenes.length} candidates from ${state.searchScanned}/${state.searchTotal} scenes.`;
    };
    q("#ma-next-batch").onclick = () => void scanScenes(false);
    q("#ma-refresh").onclick = () => void refreshScene(true);
    q("#ma-previous-candidate").onclick = () => navigateCandidate(-1);
    q("#ma-next-candidate").onclick = () => navigateCandidate(1);
    q("#ma-read-time").onclick = () => {
      const v = getPlayer();
      if (v) q("#ma-manual-time").value = v.currentTime.toFixed(2);
      else notify("Open the native Stash video player first.", true);
    };
    q("#ma-oneoff-add").onclick = () => void addMarker(q("#ma-oneoff").value.trim());
    setTab(state.tab);
    setOpen(state.panelOpen);
    renderTagSummary();
    updateTime();
  }
  async function ensureCatalog() {
    if (state.catalogLoaded) return;
    if (state.loadingCatalog) return state.loadingCatalog;
    state.loadingCatalog = (async () => {
      const tags = [];
      let page = 1, count = Infinity;
      while (tags.length < count) {
        const d = (await gql(QUERY_TAGS, { filter: { page, per_page: 200 } })).findTags;
        count = d.count;
        tags.push(...d.tags);
        if (!d.tags.length) break;
        page++;
      }
      state.catalog = tags;
      state.tagIndex = Core.tagIndex(tags);
      state.catalogLoaded = true;
      renderTagSummary();
      renderActionButtons();
    })().catch(e => { notify(`Could not load Stash tags: ${e.message}`, true); throw e; })
      .finally(() => { state.loadingCatalog = null; });
    return state.loadingCatalog;
  }
  function renderTagSummary() {
    const terms = getTerms(), lines = [];
    for (const kind of ["action", "participant", "hair", "ethnicity"]) {
      const values = terms[kind];
      if (!values.length) continue;
      if (!state.catalogLoaded) { lines.push(`${kind}: ${values.length} terms (catalog loading)`); continue; }
      const found = values.filter(v => Core.resolve(state.tagIndex, v).status === "found").length;
      lines.push(`${kind}: ${found}/${values.length} match a Stash tag name/alias`);
    }
    q("#ma-tag-summary").textContent = lines.join(" · ") || "Enter at least one tag name or a performer to discover scenes.";
    const chips = q("#ma-tag-status-list"); chips.replaceChildren();
    if (state.catalogLoaded) {
      for (const kind of ["action", "participant", "hair", "ethnicity"]) {
        for (const word of terms[kind]) {
          const hit = Core.resolve(state.tagIndex, word);
          const chip = element("span", `ma-term-chip ma-${hit.status}`, `${kind}: ${word}`);
          chip.title = hit.status === "found" ? `Stash tag: ${hit.tag.name}` :
            hit.status === "ambiguous" ? "Ambiguous alias in Stash" :
            "No Stash tag matches; performer metadata may still match Player values";
          chips.append(chip);
        }
      }
    }
    renderActionButtons();
  }
  let perfTimer;
  async function findPerformers() {
    clearTimeout(perfTimer);
    const name = q("#ma-performer-input").value.trim();
    if (name.length < 2) { q("#ma-performer-options").replaceChildren(); return; }
    perfTimer = setTimeout(async () => {
      if (q("#ma-performer-input").value.trim() !== name) return;
      try {
        const data = (await gql(QUERY_PERFORMERS, { filter: { page: 1, per_page: 15, q: name } })).findPerformers;
        const wrap = q("#ma-performer-options"); wrap.replaceChildren();
        for (const performer of data.performers) {
          const button = element("button", "", performer.name);
          button.type = "button";
          button.onclick = () => {
            state.performerId = String(performer.id); state.performerName = performer.name;
            q("#ma-performer-input").value = performer.name;
            wrap.replaceChildren(); savePrefs();
          };
          wrap.append(button);
        }
      } catch (e) { notify(`Performer lookup failed: ${e.message}`, true); }
    }, 300);
  }
  function chooseScene(scene) {
    state.queue = state.candidateScenes.map(item => ({ id: String(item.scene.id), title: item.scene.title || "" }));
    try { root.sessionStorage.setItem("stash-marker-annotation-queue", JSON.stringify(state.queue)); } catch { /* no persistence */ }
    state.tab = "annotate"; state.panelOpen = true; savePrefs();
    root.location.assign(sceneUrl(scene.id));
  }
  function updateQueuePosition() {
    const id = sceneIdFromURL();
    const current = state.queue.findIndex(x => String(x.id) === id);
    const label = q("#ma-queue-position"); if (!label) return;
    label.textContent = current >= 0 ? `${current + 1}/${state.queue.length}` : "Not in queue";
    q("#ma-previous-candidate").disabled = current <= 0;
    q("#ma-next-candidate").disabled = current < 0 || current + 1 >= state.queue.length;
  }
  function navigateCandidate(direction) {
    const current = state.queue.findIndex(x => String(x.id) === sceneIdFromURL());
    const next = current + direction;
    if (current < 0 || next < 0 || next >= state.queue.length) return;
    state.tab = "annotate"; state.panelOpen = true; savePrefs();
    root.location.assign(sceneUrl(state.queue[next].id));
  }
  function groupMatches(scene, terms) {
    const attrs = Core.matchesAttributes(scene, terms.hair, terms.ethnicity);
    const sceneWords = {
      action: Core.matchedSceneWords(scene, terms.action, state.tagIndex),
      participant: Core.matchedSceneWords(scene, terms.participant, state.tagIndex),
      player: Core.matchedSceneWords(scene, [...terms.hair, ...terms.ethnicity], state.tagIndex),
    };
    const match = Object.values(sceneWords).some(arr => arr.length);
    return { sceneWords, match, attrs };
  }
  async function scanScenes(reset) {
    if (state.scanning) return;
    if (state.performerName.trim() && !state.performerId) {
      notify("Choose a performer from the suggestions (or clear the Performer field) before searching.", true);
      return;
    }
    const terms = getTerms();
    if (!terms.action.length && !terms.participant.length && !terms.hair.length && !terms.ethnicity.length &&
        !state.performerId && !state.text.trim()) {
      notify("Enter tag words, scene text, or select a performer first.", true); return;
    }
    try { await ensureCatalog(); } catch { return; }
    const signature = schemaSignature();
    if (reset || state.searchSignature !== signature) {
      state.searchSignature = signature;
      state.candidateScenes = [];
      state.scanPage = 1;
      state.scanComplete = false;
      state.searchTotal = 0;
      state.searchScanned = 0;
      q("#ma-results").replaceChildren();
    }
    const sf = state.performerId ? { performers: { value: [state.performerId], modifier: "INCLUDES" } } : {};
    const cursor = ++state.searchAbort;
    state.scanning = true;
    q("#ma-scan").disabled = true;
    q("#ma-stop").disabled = false;
    q("#ma-next-batch").disabled = true;
    try {
      let scanCount = 0;
      while (!state.scanComplete && scanCount < 1000 && cursor === state.searchAbort) {
        const result = (await gql(QUERY_SCENES, {
          filter: { q: state.text.trim(), page: state.scanPage, per_page: 100 },
          scene_filter: sf,
        })).findScenes;
        if (cursor !== state.searchAbort) return;
        state.searchTotal = Number(result.count);
        const rows = result.scenes || [];
        state.scanPage++;
        state.searchScanned += rows.length;
        scanCount += rows.length;
        for (const scene of rows) {
          const result = groupMatches(scene, terms);
          const actionMissing = !Core.allActionsMarked(scene, terms.action, state.tagIndex);
          const onlyPerformerSearch = !terms.action.length && !terms.participant.length && !terms.hair.length && !terms.ethnicity.length;
          const playerMatch = (terms.hair.length || terms.ethnicity.length) && result.attrs;
          if ((result.match || playerMatch || onlyPerformerSearch) &&
              (!state.requireAttributes || result.attrs) &&
              (!state.onlyMissing || actionMissing)) {
            state.candidateScenes.push({ scene, ...result, actionMissing });
          }
        }
        if (!rows.length || rows.length < 100 || state.searchScanned >= state.searchTotal) state.scanComplete = true;
        q("#ma-scan-status").textContent = `${state.candidateScenes.length} candidate scenes · scanned ${state.searchScanned} / ${state.searchTotal}. ${state.scanComplete ? "Complete" : "Searching…"}`;
        renderCandidates();
        // Yield to the browser between batches, allowing Stop to take effect.
        await new Promise(resolve => root.setTimeout(resolve, 0));
      }
    } catch (e) {
      notify(`Scene discovery failed: ${e.message}`, true);
    } finally {
      if (cursor === state.searchAbort) {
        state.scanning = false;
        q("#ma-scan").disabled = false;
        q("#ma-stop").disabled = true;
        q("#ma-next-batch").disabled = state.scanComplete;
        q("#ma-scan-status").textContent = `${state.candidateScenes.length} candidate scenes · checked ${state.searchScanned}/${state.searchTotal} Stash scenes. ${state.scanComplete ? "Complete." : "More scenes remain. Use Scan more."}`;
      }
    }
  }
  function renderCandidates() {
    const container = q("#ma-results");
    container.replaceChildren();
    if (!state.candidateScenes.length) {
      container.append(element("p", "ma-small", "No candidates found yet. Try another tag or performer.")); return;
    }
    // Render latest result batch; limit DOM size for extremely large libraries.
    for (const item of state.candidateScenes.slice(0, 300)) {
      const card = element("article", "ma-candidate");
      const heading = element("div", "ma-candidate-title", item.scene.title || `Scene ${item.scene.id}`);
      card.append(heading);
      card.append(element("div", "ma-small", (item.scene.performers || []).map(p => p.name).join(" · ") || "No performers assigned"));
      const groups = item.sceneWords;
      for (const [category, label] of [["action", "Action"], ["participant", "Participant"], ["player", "Player tag"]]) {
        if (groups[category]?.length) card.append(element("div", `ma-matches ma-${category}`, `${label}: ${groups[category].join(", ")}`));
      }
      if (item.attrs) {
        const m = Core.metadata(item.scene).map(x => [x.hair, x.ethnicity].filter(Boolean).join(" / ")).filter(Boolean).join(" · ");
        if (m) card.append(element("div", "ma-small", `Player attributes: ${m}`));
      }
      const markerCount = (item.scene.scene_markers || []).length;
      card.append(element("span", "ma-small", `${markerCount} existing marker${markerCount === 1 ? "" : "s"}`));
      const button = element("button", "ma-primary", "Open scene & annotate");
      button.type = "button"; button.onclick = () => chooseScene(item.scene);
      card.append(button);
      container.append(card);
    }
    if (state.candidateScenes.length > 300) container.append(element("p", "ma-small", "Showing first 300 results. Narrow your search to review more."));
  }
  let loadingScene = false;
  async function refreshScene(force = false) {
    if (!state.panelOpen) return;
    const sceneId = sceneIdFromURL();
    updateQueuePosition();
    if (!sceneId) {
      state.activeSceneId = null; state.selectedScene = null;
      q("#ma-current-scene").textContent = "Open a scene from Discover (or visit any scene in Stash) to place markers.";
      q("#ma-inherited").replaceChildren(); q("#ma-markers").replaceChildren();
      renderActionButtons(); return;
    }
    if (!force && state.activeSceneId === sceneId && state.selectedScene) return;
    if (loadingScene) return;
    loadingScene = true;
    try {
      await ensureCatalog();
      const scene = (await gql(QUERY_SCENE, { id: sceneId })).findScene;
      if (!scene) throw Error(`Scene ${sceneId} not found`);
      state.selectedScene = scene; state.activeSceneId = sceneId;
      q("#ma-current-scene").textContent = `${scene.title || "Untitled"} (scene ${scene.id})`;
      renderInherited(); renderActionButtons(); renderMarkers(); updateTime();
    } catch (e) { notify(`Could not load scene: ${e.message}`, true); }
    finally { loadingScene = false; }
  }
  function renderInherited() {
    const target = q("#ma-inherited"); target.replaceChildren();
    const scene = state.selectedScene;
    if (!scene) return;
    const terms = getTerms();
    for (const [category, label, values] of [["action", "Scene action hints", terms.action],
      ["participant", "Participant tags", terms.participant],
      ["player", "Player scene tags", [...terms.hair, ...terms.ethnicity]]]) {
      const matched = Core.matchedSceneWords(scene, values, state.tagIndex);
      const row = element("div", `ma-derived ma-${category}`, `${label}: ${matched.join(", ") || "none"}`);
      target.append(row);
    }
    for (const p of Core.metadata(scene)) {
      target.append(element("div", "ma-small", `${p.name} · Hair: ${p.hair || "unknown"} · Ethnicity: ${p.ethnicity || "unknown"}`));
    }
    target.append(element("div", "ma-small", "Participant and Player values are inherited; only Action tags are written to markers."));
  }
  function renderActionButtons() {
    const target = q("#ma-actions"); if (!target) return;
    target.replaceChildren();
    for (const word of getTerms().action) {
      const status = Core.resolve(state.tagIndex, word);
      const button = element("button", `ma-action-btn ma-${status.status}`, word);
      button.type = "button";
      button.title = status.status === "found" ? `Primary tag: ${status.tag.name}` :
        status.status === "ambiguous" ? "Ambiguous tag/alias; resolve manually in Stash" : "Tag not found in Stash";
      button.disabled = status.status === "ambiguous" || state.saving;
      button.onclick = () => void addMarker(word);
      target.append(button);
    }
    if (!getTerms().action.length) target.append(element("span", "ma-small", "Configure Action tags under Discover, or enter a one-off tag below."));
  }
  async function addMarker(word) {
    if (state.saving) return;
    const scene = state.selectedScene;
    if (!scene) { notify("Open a scene in Stash first.", true); return; }
    const video = getPlayer();
    const timeInput = q("#ma-manual-time").value.trim();
    const seconds = timeInput ? Number(timeInput) : (video ? Number(video.currentTime) : NaN);
    const duration = Number(scene.files?.[0]?.duration || video?.duration || 0);
    if (!Number.isFinite(seconds) || seconds < 0 || (duration > 0 && seconds >= duration)) {
      notify("Choose a valid marker timestamp inside the scene.", true); return;
    }
    const token = String(word || "").trim();
    if (!token) { notify("Choose or enter an Action tag.", true); return; }
    try {
      state.saving = true; renderActionButtons();
      await ensureCatalog();
      let match = Core.resolve(state.tagIndex, token);
      if (match.status === "ambiguous") throw Error("This alias belongs to multiple tags. Resolve the ambiguity in Stash first.");
      if (match.status === "missing") {
        if (!state.createMissing) throw Error(`Action tag "${token}" not found. Enable "Create missing Action tags" to add it.`);
        if (!root.confirm(`Create new Stash tag "${token}" and add a marker at ${Core.time(seconds)}?`)) return;
        // Refresh immediately before creating to avoid duplicates from recent changes.
        state.catalogLoaded = false;
        await ensureCatalog();
        match = Core.resolve(state.tagIndex, token);
        if (match.status === "missing") {
          const tag = (await gql(MUTATION_TAG, { name: token })).tagCreate;
          state.catalog.push(tag);
          state.tagIndex = Core.tagIndex(state.catalog);
          match = { status: "found", tag };
        }
        if (match.status !== "found") throw Error("Tag is ambiguous; no marker added.");
      }
      if (scene.scene_markers.some(m => String(m.primary_tag?.id) === String(match.tag.id) && Math.abs(m.seconds - seconds) < 0.35)) {
        throw Error("A marker with this Action tag already exists within 0.35 seconds of that timestamp.");
      }
      await gql(MUTATION_MARKER, { input: {
        scene_id: String(scene.id), title: match.tag.name,
        seconds: Math.round(seconds * 1000) / 1000,
        primary_tag_id: String(match.tag.id), tag_ids: [],
      }});
      q("#ma-manual-time").value = "";
      notify(`Added ${match.tag.name} marker at ${Core.time(seconds)}.`);
      await refreshScene(true);
    } catch (e) { notify(`Marker not saved: ${e.message}`, true); }
    finally { state.saving = false; renderActionButtons(); }
  }
  function renderMarkers() {
    const target = q("#ma-markers"); target.replaceChildren();
    const markers = [...(state.selectedScene?.scene_markers || [])].sort((a, b) => a.seconds - b.seconds);
    if (!markers.length) { target.append(element("p", "ma-small", "No markers yet.")); return; }
    for (const marker of markers) {
      const row = element("div", "ma-marker-row");
      const jump = element("button", "ma-minibtn", `${Core.time(marker.seconds)} · ${marker.title}`);
      jump.type = "button";
      jump.onclick = () => {
        const video = getPlayer();
        if (!video) { notify("Scene player unavailable.", true); return; }
        video.currentTime = marker.seconds;
      };
      const del = element("button", "ma-delete", "Delete");
      del.type = "button";
      del.onclick = () => void deleteMarker(marker);
      row.append(jump, del); target.append(row);
    }
  }
  async function deleteMarker(marker) {
    if (state.saving || !state.selectedScene) return;
    if (!root.confirm(`Delete marker "${marker.title}" at ${Core.time(marker.seconds)}?`)) return;
    state.saving = true;
    try {
      await gql(MUTATION_DELETE, { id: String(marker.id) });
      notify(`Deleted ${marker.title}.`);
      await refreshScene(true);
    } catch (e) { notify(`Deletion failed: ${e.message}`, true); }
    finally { state.saving = false; }
  }
  function start() {
    if (!document.body) return;
    buildUI();
    let lastRoute = root.location.pathname;
    root.setInterval(() => {
      if (!state.panelOpen) return;
      updateTime();
      if (root.location.pathname !== lastRoute) {
        lastRoute = root.location.pathname;
        state.activeSceneId = null;
        if (sceneIdFromURL()) setTab("annotate");
        else if (state.tab === "annotate") void refreshScene();
      }
    }, 850);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(typeof window === "undefined" ? globalThis : window);
