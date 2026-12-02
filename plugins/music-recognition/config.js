// Edit API URL when using Stash from another device or behind a reverse proxy.
window.StashMusicRecognitionConfig = {
  backendUrl: 'http://192.168.178.24:8765',
  // For reverse-proxy deployments, use an HTTPS URL and add its origin to
  // stashMusicRecognition.yml ui.csp.connect-src.
};
