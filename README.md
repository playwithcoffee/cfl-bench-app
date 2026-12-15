# CFL Bench · First Move

[First Move R8.3](https://playwithcoffee.github.io/cfl-bench-app/r83/) compares JS, streaming Wasm and hybrid replay. Select the private Pwasome.txt supplied separately. Run both orders online, saving each report. Reload offline for a separate recovery check. Keep the tab visible throughout.

[Open R7 on your phone](https://playwithcoffee.github.io/cfl-bench-app/r7/) · [Original R6](https://playwithcoffee.github.io/cfl-bench-app/)

Results stay on your device. Download the JSON before closing the page. Reports contain device metadata and optional labels. Share them privately.

## R7 measurement protocol

Use an HTTPS browser with service workers and Cache Storage enabled. Keep the screen awake, stay in the tab, and avoid competing downloads. Choose the 240-launch complete suite. Quick runs 80 launches with just one observation per delivery setting. For a second full measurement, let the phone cool and select order B. It reverses the network order within each reservation level, the workload and build order within rounds, and the stress sequence. Each pair always measures a fetch before a cache read.

The browser requests each measured asset using a new trial ID and no-store. The delayed profile additionally waits 150 ms plus the equivalent gzip body time at 1.5 Mbps per request. R7 clones the response into a temporary per-pair cache. Repeat trials use only that cache, including the HTML navigation. All measured assets need receipts and SHA-256 checks. A missing response or receipt stops the run. The page loads the audit fixtures once outside the trials. The separate offline check runs in its own scope.

Fetch includes real network and service worker costs. Cache measures explicit Cache Storage delivery. Neither resets connections, JIT state, device temperature or CDN caches. Avoid comparing R7 startup times directly to R6. A PASS verifies completion and consistency, not a speed threshold.

Delivery summaries group by network, reserved memory, build, move count and delivery mode. Each warm replay probe retains seven samples. Each operation compares nine rotating blocks of JS, Wasm with input copying, and Wasm on resident data. The displayed ratio divides JS time by Wasm time including copy within each block, then takes the median. Above 1× favors Wasm. The middle 50% shows the first and third quartiles, not a confidence interval. Six allocation and reuse pairs alternate which goes first.

The JSON retains raw timings, observed clock resolution, quartiles, potential outlier indices and variability warnings. A relative interquartile range above 20% is a review flag. Kernel samples shorter than 2 ms also trigger review. No samples are trimmed. A single quick run cannot establish delivery variability. Treat three observations per full delivery cell as preliminary.

## R6 baseline

The direct profile uses the actual connection to GitHub Pages. The delayed profile adds artificial waiting time to first requests in a dedicated service worker. This is a separate transport from the local server. Cache reuse, hardware, browser state and temperature affect the measurements.

The offline check runs in its own scope. Browser installation and physical airplane mode are separate checks. No local server, package install or build step is required.
