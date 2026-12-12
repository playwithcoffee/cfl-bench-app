# CFL Bench · First Move

[Open the mobile benchmark](https://playwithcoffee.github.io/cfl-bench-app/)

Static browser build. Open in a current browser with service workers enabled. Keep the tab visible and the screen awake. Use Quick for a smoke test or Run Complete Suite for 240 launches and four sustained workloads. Download the JSON on the device when finished. Reports contain device metadata and optional labels. The app has no report upload endpoint. Share reports privately.

The direct profile uses the actual connection to GitHub Pages. The delayed profile adds artificial waiting time to first requests in a dedicated service worker. This is a separate transport from the local server. Cache reuse, hardware, browser state and temperature affect the measurements.

The offline check runs in its own scope. Browser installation and physical airplane mode are separate checks. No local server, package install or build step is required.
