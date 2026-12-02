(() => {
  'use strict';
  // Mount the action in the left-hand scene tab list (Details, Edit, etc.).
  // Stash may re-render tabs, so refresh() restores the item when necessary.
  const ROOT_ID = 'smr-widget';
  const SCENE_PATH = /(?:^|\/)scenes\/(\d+)(?:\/|$)/;
  let busy = false;
  let match = null;
  let activeScene = null;
  let lastPath = '';
  let resultSceneId = null;
  let lookupAttemptedScene = null;

  const diagnostic = {
    version: '0.5.0', sceneId: null, mounted: false,
    playerFound: false, location: 'scene-tabs', lastError: null,
  };
  window.StashMusicRecognition = diagnostic;

  function getSceneId() {
    const m = window.location.pathname.match(SCENE_PATH);
    return m ? m[1] : null;
  }

  function getVideo() {
    const list = Array.from(document.querySelectorAll('video'));
    return list.find(v => v.closest('.scene-player, .scene-player-container, .video-js')) || list[0] || null;
  }

  function setStatus(text, error = false) {
    const status = document.getElementById('smr-message');
    if (!status) return;
    status.textContent = text;
    status.classList.toggle('smr-error', error);
  }

  const PLUGIN_ID = 'stashMusicRecognition';
  const DEFAULT_BACKEND = 'http://localhost:8765';

  function graphqlURL() {
    // Honour Stash's <base href>, so reverse-proxy subpaths keep working.
    return new URL('graphql', document.baseURI).toString();
  }

  // Backend URL comes from Settings > Plugins > Stash Music Recognition.
  async function getBase() {
    let configured = '';
    try {
      const response = await fetch(graphqlURL(), {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({query: 'query MusicRecognitionSettings { configuration { plugins } }'}),
      });
      const result = await response.json();
      configured = result?.data?.configuration?.plugins?.[PLUGIN_ID]?.backend_url;
    } catch (error) {
      console.warn('[Stash Music Recognition] Settings unavailable; using default backend.', error);
    }
    return (typeof configured === 'string' && configured.trim() ? configured.trim() : DEFAULT_BACKEND).replace(/\/$/, '');
  }

  async function api(path, body) {
    const response = await fetch(await getBase() + path, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error('Backend HTTP ' + response.status); }
    if (!response.ok) throw new Error(data.detail || ('HTTP ' + response.status));
    return data;
  }

  function updateMatch(data, id) {
    if (getSceneId() !== id) return;
    if (!hasUsableMatch(data)) {
      setStatus('Metadata response has no usable artist and title.', true);
      return;
    }
    match = data;
    resultSceneId = id;
    showResult(data);
    const save = document.getElementById('smr-save');
    const preview = document.getElementById('smr-preview');
    // Metadata-only lookups never overwrite a field with an empty value.
    const hasNewMetadata = Boolean(data.genre || data.mood || data.music_style);
    if (save) save.disabled = Boolean(data.metadata_only && !hasNewMetadata);
    if (preview) preview.textContent =
      `TrackId: ${data.track_id || `${data.artist.trim()} - ${data.title.trim()}`}\n` +
      `Genre: ${data.genre || '(unchanged)'}\nMood: ${data.mood || '(unchanged)'}\nMusicStyle: ${data.music_style || '(unchanged)'}\nSource: ${data.metadata_source || 'none'}`;
    if (data.metadata_only && !hasNewMetadata) {
      setStatus('TrackId found, but no genre, mood or style metadata is available.');
    }
  }

  async function recognize(forceShazam = false) {
    if (busy) return;
    const id = getSceneId();
    if (!id) return;
    busy = true;
    match = null;
    resultSceneId = null;
    const identify = document.getElementById('smr-identify');
    const force = document.getElementById('smr-force-shazam');
    const save = document.getElementById('smr-save');
    if (identify) identify.disabled = true;
    if (force) force.disabled = true;
    if (save) save.disabled = true;
    try {
      if (!forceShazam) {
        setStatus('Checking existing TrackId and looking up metadata…');
        const metadata = await api('/enrich-scene', {scene_id: id});
        if (getSceneId() !== id) return;
        if (metadata.found) {
          updateMatch(metadata, id);
          return;
        }
        if (metadata.reason === 'invalid_track_id') {
          setStatus('TrackId must use Artist - Song Title. Use Shazam to identify again.', true);
          return;
        }
      }
      const video = getVideo();
      if (!video || !Number.isFinite(video.currentTime)) {
        setStatus('No TrackId found. Open and play the scene to recognize music.', true);
        return;
      }
      setStatus('Identifying music near ' + video.currentTime.toFixed(1) + 's…');
      const data = await api('/recognize', {scene_id: id, timestamp: video.currentTime});
      if (getSceneId() !== id) return;
      if (!data.found) { setStatus('No song found. Try another position.'); return; }
      updateMatch(data, id);
    } catch (error) {
      diagnostic.lastError = String(error);
      console.error('[Stash Music Recognition] Lookup failed:', error);
      setStatus('Lookup failed: ' + error.message, true);
    } finally {
      busy = false;
      if (identify) identify.disabled = false;
      if (force) force.disabled = false;
    }
  }

  function showResult(data) {
    const status = document.getElementById('smr-message');
    if (!status) return;
    status.replaceChildren(document.createTextNode(`${data.artist || 'Unknown artist'} — ${data.title || 'Unknown song'}`));
    status.classList.remove('smr-error');
    if (data.genre) status.append(document.createTextNode(` · Genre: ${data.genre}`));
    if (data.music_style) status.append(document.createTextNode(` · Style: ${data.music_style}`));
    if (data.mood) status.append(document.createTextNode(` · Mood: ${data.mood}`));
    if (data.shazam_url && /^https:\/\//i.test(data.shazam_url)) {
      const link = document.createElement('a');
      link.href = data.shazam_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Shazam';
      status.append(' ', link);
    }
  }

  function hasUsableMatch(data) {
    return data && data.found === true &&
      typeof data.artist === 'string' && data.artist.trim().length > 0 &&
      typeof data.title === 'string' && data.title.trim().length > 0;
  }

  // Older backends return artist/title without a save_token. In that case,
  // save using the authenticated Stash GraphQL endpoint on the same origin.
  // The partial custom-fields input leaves every unrelated custom field intact.
  async function saveDirectlyToStash(sceneId, fields) {
    const query = `mutation MusicRecognitionSaveTrack($input: SceneUpdateInput!) {
      sceneUpdate(input: $input) { id custom_fields }
    }`;
    const response = await fetch(graphqlURL(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        variables: {
          input: { id: sceneId, custom_fields: { partial: fields } },
        },
      }),
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error(`Stash GraphQL returned HTTP ${response.status} (non-JSON response)`); }
    if (!response.ok) {
      throw new Error(`Stash GraphQL HTTP ${response.status}: ${result.errors?.[0]?.message || 'request failed'}`);
    }
    if (result.errors?.length) {
      throw new Error('Stash GraphQL: ' + result.errors[0].message);
    }
    const scene = result.data?.sceneUpdate;
    if (!scene || String(scene.id) !== String(sceneId)) {
      throw new Error('Stash did not confirm the scene update.');
    }
    const savedFields = scene.custom_fields || {};
    if (Object.entries(fields).some(([key, value]) => savedFields[key] !== value)) {
      throw new Error('Stash did not confirm the updated custom fields. Verify that TrackId and Genre are configured in Stash.');
    }
    return { scene_id: String(scene.id), fields };
  }

  async function saveTrack() {
    if (busy || !hasUsableMatch(match) || getSceneId() !== resultSceneId) return;
    const sceneId = resultSceneId;
    const currentMatch = match;
    const fields = { TrackId: `${currentMatch.artist.trim()} - ${currentMatch.title.trim()}` };
    if (typeof currentMatch.genre === 'string' && currentMatch.genre.trim()) {
      fields.Genre = currentMatch.genre.trim();
    }
    for (const [key, value] of [['Mood', currentMatch.mood], ['MusicStyle', currentMatch.music_style]]) {
      if (typeof value === 'string' && value.trim()) fields[key] = value.trim();
    }
    const genreLine = fields.Genre
      ? `Genre: ${fields.Genre} (replaces existing Genre)`
      : 'Genre: not available (existing Genre preserved)';
    if (!window.confirm(`Save recognition for this scene?\n\nTrackId: ${fields.TrackId}\n${genreLine}\nMood: ${fields.Mood || '(unchanged)'}\nMusicStyle: ${fields.MusicStyle || '(unchanged)'}\n\n${currentMatch.metadata_only ? 'Existing TrackId will be preserved.' : 'Existing TrackId will be replaced.'}`)) return;
    busy = true;
    const save = document.getElementById('smr-save');
    const identify = document.getElementById('smr-identify');
    const preview = document.getElementById('smr-preview');
    if (save) save.disabled = true;
    if (identify) identify.disabled = true;
    setStatus('Saving track and genre…');
    try {
      const result = currentMatch.save_token
        ? await api('/save-track', { scene_id: sceneId, save_token: currentMatch.save_token })
        : await saveDirectlyToStash(sceneId, fields);
      if (getSceneId() !== sceneId) return;
      const updated = result.fields || { TrackId: result.value };
      setStatus(`Saved TrackId: ${updated.TrackId}` +
        ['Genre', 'Mood', 'MusicStyle'].filter(k => updated[k]).map(k => ` · ${k}: ${updated[k]}`).join(''));
      match = null;
      resultSceneId = null;
      if (preview) preview.textContent = 'Saved custom fields: ' + Object.keys(updated).join(', ');
    } catch (error) {
      diagnostic.lastError = String(error);
      console.error('[Stash Music Recognition] Save failed:', error);
      setStatus('Save failed: ' + error.message, true);
    } finally {
      busy = false;
      if (save) save.disabled = !hasUsableMatch(match) || getSceneId() !== resultSceneId;
      if (identify) identify.disabled = false;
    }
  }

  function closePanel() {
    const panel = document.getElementById('smr-panel');
    const trigger = document.getElementById('smr-trigger');
    if (panel) panel.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  function repositionPanel() {
    const panel = document.getElementById('smr-panel');
    const trigger = document.getElementById('smr-trigger');
    if (!panel || panel.hidden || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(360, Math.max(240, window.innerWidth - 24));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    // Prefer below the action tab, but use the available space on narrow screens.
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - panel.offsetHeight - 12))}px`;
  }

  function createPanel() {
    const panel = document.createElement('section');
    panel.id = 'smr-panel';
    panel.setAttribute('aria-label', 'Music recognition results');
    panel.hidden = true;
    const row = document.createElement('div');
    row.className = 'smr-actions';
    const identify = document.createElement('button');
    identify.id = 'smr-identify';
    identify.type = 'button';
    identify.textContent = '♫ Get metadata / Identify';
    identify.addEventListener('click', () => recognize(false));
    const force = document.createElement('button');
    force.id = 'smr-force-shazam';
    force.type = 'button';
    force.textContent = 'Re-identify with Shazam';
    force.addEventListener('click', () => recognize(true));
    const save = document.createElement('button');
    save.id = 'smr-save';
    save.type = 'button';
    save.textContent = '✓ Save metadata';
    save.disabled = true;
    save.title = 'Save TrackId and the Shazam genre, when available';
    save.addEventListener('click', saveTrack);
    row.append(identify, force, save);
    const message = document.createElement('div');
    message.id = 'smr-message';
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');
    const preview = document.createElement('div');
    preview.id = 'smr-preview';
    preview.textContent = 'If TrackId exists, metadata loads without Shazam. Otherwise, use Identify.';
    panel.append(row, message, preview);
    return panel;
  }

  function createTab() {
    const tab = document.createElement('div');
    tab.id = ROOT_ID;
    tab.className = 'nav-item smr-tab';
    const button = document.createElement('button');
    button.id = 'smr-trigger';
    button.type = 'button';
    button.className = 'nav-link';
    button.textContent = '♫ Music';
    button.setAttribute('aria-controls', 'smr-panel');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const panel = document.getElementById('smr-panel');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      button.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) {
        repositionPanel();
        const sceneId = getSceneId();
        if (sceneId && lookupAttemptedScene !== sceneId) {
          lookupAttemptedScene = sceneId;
          recognize(false);
        }
      }
    });
    tab.appendChild(button);
    return tab;
  }

  function getTabBar() {
    return document.querySelector('.scene-tabs .nav-tabs');
  }

  function findInsertTarget(tabBar) {
    // Stash uses a react-bootstrap Nav.Link with this event key for the Edit tab.
    const links = Array.from(tabBar.querySelectorAll('.nav-link'));
    return links.find(link =>
      link.getAttribute('data-rr-ui-event-key') === 'scene-edit-panel' ||
      link.getAttribute('data-rb-event-key') === 'scene-edit-panel' ||
      link.getAttribute('href') === '#scene-edit-panel' ||
      link.textContent.trim().toLowerCase() === 'edit'
    )?.closest('.nav-item') || null;
  }

  function refresh() {
    const id = getSceneId();
    const tabBar = id ? getTabBar() : null;
    diagnostic.sceneId = id;
    diagnostic.playerFound = Boolean(getVideo());
    let tab = document.getElementById(ROOT_ID);
    let panel = document.getElementById('smr-panel');
    if (!id) {
      if (tab) tab.remove();
      if (panel) panel.remove();
      activeScene = null;
      match = null;
      resultSceneId = null;
      lookupAttemptedScene = null;
      diagnostic.mounted = false;
      return;
    }
    if (id !== activeScene) {
      activeScene = id;
      match = null;
      resultSceneId = null;
      lookupAttemptedScene = null;
      if (tab) tab.remove();
      if (panel) panel.remove();
      tab = null;
      panel = null;
    }
    if (!panel) {
      panel = createPanel();
      document.body.appendChild(panel);
    }
    if (!tabBar) {
      if (tab) tab.remove();
      diagnostic.mounted = false;
      return;
    }
    if (!tab || tab.parentElement !== tabBar) {
      if (tab) tab.remove();
      tab = createTab();
      const editItem = findInsertTarget(tabBar);
      if (editItem) tabBar.insertBefore(tab, editItem);
      else tabBar.appendChild(tab);
    }
    diagnostic.mounted = tab.isConnected;
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => { scheduled = false; refresh(); });
  }
  function start() {
    new MutationObserver(schedule).observe(document.body, {childList: true, subtree: true});
    document.addEventListener('click', () => {
      if (window.location.pathname !== lastPath) { lastPath = window.location.pathname; schedule(); }
    }, true);
    window.addEventListener('popstate', schedule);
    window.addEventListener('hashchange', schedule);
    window.addEventListener('resize', repositionPanel);
    document.addEventListener('scroll', repositionPanel, true);
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closePanel(); });
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('#smr-panel, #smr-widget')) closePanel();
    }, true);
    schedule();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();
})();
