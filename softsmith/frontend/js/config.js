// Set window.SOFTSMITH_API_URL before loading this script to override in any environment.
(function () {
  const isLocal =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.protocol === 'file:';
  window.SOFTSMITH_API_URL =
    window.SOFTSMITH_API_URL ||
    (isLocal ? 'http://localhost:3000' : 'https://softsmith-api.onrender.com');
})();
