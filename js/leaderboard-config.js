/* Lazy Lagoon - leaderboard config */
(function (global) {
  const defaults = {
    // Base URL of the shared leaderboard Worker (see "Shared online leaderboard" in README.md),
    // for example 'https://lazy-lagoon-leaderboard.<your-subdomain>.workers.dev'. No trailing slash needed.
    // Leave empty to stay offline: shared seed file + scores saved on this device, as before.
    leaderboardApi: '',
    // Give up on the online board after this many milliseconds and fall back to offline mode.
    leaderboardTimeoutMs: 4000,
  };
  // A value set before this script runs (tests do this) wins over the defaults above.
  global.LAZY_LAGOON_CONFIG = Object.assign(defaults, global.LAZY_LAGOON_CONFIG || {});
})(typeof window !== 'undefined' ? window : globalThis);
