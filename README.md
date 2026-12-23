# SaveSurvivor

Check whether returning users can still see their data after a web app upgrade.
SaveSurvivor serves two static builds at the same loopback URL, seeds the old
UI in a disposable Chromium context and checks the new UI after reload.
Local storage changes provide diagnostic evidence. The declared UI checks
decide the outcome.

**Platform** — The portable build is for Windows x64. Testing so far covers
Windows x64 only.

![The broken Pocket Notes upgrade shows three notes before the upgrade and zero afterward, despite retaining the old key.](docs/upgrade.png)

## Try it

**Windows x64 portable** — Extract the whole ZIP to a writable folder.
Open `Start here.html` for the recorded comparison or double-click
`SaveSurvivor.cmd` to repeat it. Drop one trusted scenario JSON onto
`SaveSurvivor.cmd` to run it. Open `reports` to revisit results.
The packaged Node and Chromium runtimes do not need a separate install.

**From source** — Use Node 22 or newer. Tested with Node 24.24.0,
npm 11.21.3, Playwright 1.66.1 and Chromium headless shell 161.0.8219.4
(revision 1260) on Windows x64. From the extracted source directory run

```sh
npm ci
npx playwright install chromium --only-shell
npm run demo
```

Open the printed overview path in a browser. The demo command expects a
failure in the broken case and success in the fixed case. It returns 0
when both behave as expected. Each individual CLI run has its own exit code.

```sh
node src/cli.js run --config examples/notes/broken.json --out reports/broken
node src/cli.js run --config examples/notes/fixed.json --out reports/fixed
```

Use a new output directory on every run, or omit `--out` to get a new
directory under `reports/`. On the original development copy in PowerShell,
use `$env:PLAYWRIGHT_BROWSERS_PATH="$PWD\.local\browsers"` for the
project-local browser before running the CLI or tests. A standard Playwright
install uses its usual browser cache.

**Local npm package** — From a clean Node project with the package in the
current folder, run

```sh
npm install ./savesurvivor-0.1.0.tgz
npx playwright install chromium --only-shell
npx savesurvivor --version
npx savesurvivor run --config node_modules/savesurvivor/examples/notes/fixed.json
```

The npm package is a local installation artifact. Installation downloads
dependencies and the browser unless cached. Scenarios need no cloud service.

## What the examples demonstrate

| Scenario | Visible notes | Storage | Result |
| --- | --- | --- | --- |
| [Missing migration](examples/notes/broken.json) | 3 → 0 | Original bytes remain under `notes` | FAIL, 5/9 checks passed |
| [Migrated notes](examples/notes/fixed.json) | 3 → 3 | Strings become records under `notes-v2` | PASS, 21/21 checks passed |

Both examples type Alpha, Bravo and Charlie into v1. The fixed scenario
refreshes, changes Alpha to Alpha revised, reloads again and checks all three.
Each run starts with a new context. The demo files contain synthetic data.

## Test your own app

Copy [fixed.json](examples/notes/fixed.json) next to two separate, already
built folders. Edit the selectors, version markers, expected values and
storage key allowlist. Use only synthetic content. SaveSurvivor never invokes
your build command. Use a visible version marker whose text actually changes
and an explicit ready element that appears after initialization.

| JSON field | Contract |
| --- | --- |
| `old`, `new` | Required, disjoint subfolders relative to the scenario. Use forward slashes. No links, absolute paths or parent traversal. |
| `name`, `path` | Optional display name and same-page path. Defaults are Upgrade test and `/`. A trailing slash loads index.html. |
| `ready`, `version` | Required objects. Both need a selector. Version also needs distinct old and new text strings. |
| `initial` | Required checks of the initial screen, e.g. a visible count of zero or an empty-state message. |
| `seed` | Required nonempty list of synthetic UI actions. |
| `before`, `after` | Required nonempty lists of visible checks. Each must include text or a positive count. The before checks must not already pass before seeding. |
| `storageKeys` | 1–40 distinct localStorage key names. No wildcard. |
| `refresh` | Optional boolean. Repeat after checks on another reload. |
| `edit`, `persist` | Optional pair. Perform actions after a successful upgrade, check the edited UI, then reload and recheck. Later stages stop at the first failed phase. |
| `timeoutMs` | 100–10,000 per wait, default 3000. Browser launch has a 15 s limit and the scenario has 60 s after launch. |
| `screenshots` | Optional boolean, default false. Enable only for safe synthetic content. |

Example steps, with a maximum of 40 steps per list

```json
[
  {"type":"fill","selector":"#note","value":"Alpha"},
  {"type":"click","selector":"#save"}
]
```

```json
[
  {"type":"count","selector":"#notes li","equals":1},
  {"type":"text","selector":"#title-0","equals":"Alpha"}
]
```

Text checks accept either `equals` or `contains`. They compare trimmed rendered
text of a single visible element, case-sensitive. Counts include visible matches.
Use stable simple CSS selectors, e.g. `#id`, `.class`, `li`, `[data-testid=title]`
and descendants separated by a single space. No arbitrary code, XPath, files
or navigation steps. An edit should target a clickable control rather than a link.
Choose precise assertions. A matching count cannot detect a changed title.

## Read the result

| Exit | Verdict | What to check |
| --- | --- | --- |
| 0 | PASS | All declared checks passed. Only these behaviors were tested. |
| 1 | FAIL | Baseline verified, then a visible assertion failed. Inspect the first failed phase. |
| 2 | INCONCLUSIVE | Check configuration, markers, readiness, browser setup, controls or blocked requests. |

A valid run writes `index.html` and `result.json` in a new directory. Invalid
arguments, unsafe paths and output conflicts stop before report creation.
The HTML is static and uses only adjacent PNGs. Expand stages for evidence.
Keep the folder intact. The hero count uses the first matching count selector
from the before and after phases. Screenshots show a 960 × 540 viewport.

JSON schema 1 includes status, issue, warnings, timing, local URL, browser,
version markers, baseline and swap flags, per-phase checks, screenshot names
and sorted storage rows. Missing values are null. Present values expose
UTF-16 code-unit length and a SHA-256 digest of UTF-16LE bytes. The raw
comparison distinguishes added, removed, changed and unchanged. Safe JSON
comparisons ignore object key order, retain array order and count differences
up to 100. Deep, fractional or unsafe numeric values fall back to raw comparison.
Storage reflects the immediate upgrade, before optional edits. Hashes may
identify predictable values. Reports include selectors, expected synthetic
text, key names and potentially screenshots. Review them before sharing.

## Boundaries

Only trusted, developer-controlled static apps with localStorage are supported.
The app's own JavaScript runs inside sandboxed Chromium. A browser context
alone cannot contain hostile code. Use an isolated network-denied environment
for stronger separation. Never supply a real profile, private builds containing
secrets, production data or credentials.

Each build is read into memory, at most 2,000 entries, 8 MiB per file and
32 MiB total. The scenario limit is 64 KiB and each snapshot is limited to
262,144 code units. Each text report is capped at 1 MiB. The server binds
127.0.0.1 on an ephemeral port and accepts GET/HEAD. It omits dotfiles,
node_modules and unsupported types. Cross-origin traffic, dialogs, popups,
workers, sockets, downloads and uploads are restricted. Policy violations
can make a scenario inconclusive. App console errors are reported as warnings
without copying their contents. DOM visibility checks do not guarantee
unobstructed pixels or screen-reader accessibility.

No live URLs, backend APIs, custom build commands, service worker upgrades,
multi-hop chains, IndexedDB or cookie assertions. Apps that depend on these
need a different test harness.

## Verify and contribute

```sh
npm test
npm run test:e2e
```

Use a disposable fixture to reproduce an issue and include the expected exit
code. Remove private data before sharing evidence. No application license
has been selected. Third-party components retain their own notices.
