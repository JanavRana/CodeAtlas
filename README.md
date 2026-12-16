# CodeAtlas

[![CI](https://github.com/JanavRana/CodeAtlas/actions/workflows/ci.yml/badge.svg)](https://github.com/JanavRana/CodeAtlas/actions/workflows/ci.yml)

Chrome (Manifest V3) extension that overlays a repository explorer on GitHub repository pages.

## Project structure

- `docs/` — Planning and design documents ([CodeAtlas Extension Roadmap & Design (Mode A).md](docs/CodeAtlas%20Extension%20Roadmap%20&%20Design%20(Mode%20A).md))
- `spikes/` — Phase 0 MCP integration spikes, live fixtures, and [FINDINGS.md](spikes/FINDINGS.md)
- `extension/` — Phase 1 / 1b Manifest V3 extension skeleton (Vite + React + TypeScript + Tailwind CSS v3)

## Build & test the extension

```bash
cd extension
npm install
npm test
npm run build
```

- `npm test` runs the Vitest unit tests (`repoParser.test.ts`, `navigation.test.ts`, `windowLayout.test.ts`, `settings.test.ts`, `lifecycle.test.ts`, and Phase 2–5 provider/renderer suites).
- `npm run build` typechecks with `tsc --noEmit`, builds the production Manifest V3 bundle into `extension/dist/`, prints the gzipped size report, and verifies `dist/content.js` stays under the `90,000 B` gzip budget with zero dev-only markers (`codeatlasDebug`, `Dev state`).
- `npm run size-check` prints raw/gzipped sizes for all files in `extension/dist/` and enforces the size & production cleanliness checks.
- `npm run release:zip` runs the production build and creates `extension/codeatlas-<version>.zip` from `extension/dist/` using the `manifest.json` version for GitHub release distribution.
- `npm run build:dev` builds with `import.meta.env.DEV === true`, enabling the `Worker: pong` status subtitle and service-worker debug hooks. Production `npm run build` omits both.

## Load unpacked in Chrome

1. Run `npm run build` inside `extension/`.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select `extension/dist`.
5. Navigate to a public GitHub repository (for example, `https://github.com/facebook/react`) to see the two stacked floating buttons on the right edge (`CA` for Overview & Ask, and the diagram icon for Architecture Diagram). Non-repository pages (such as `/`, `/settings/profile`, `/marketplace`, `/search`, `/orgs/...`) do not activate the extension.

## Phase 1b window & theme behavior

- **Neutral GitHub theme:** Uses CSS variables on the Shadow DOM host (`--ca-surface-rgb`, `--ca-border`, `--ca-text`, `--ca-muted`, `--ca-accent`) matching GitHub's light and dark color modes without blue-tinted surfaces. All Tailwind `rem` values are compiled to fixed `px` via PostCSS so sizing never depends on GitHub's `<html>` font size.
- **Two independent floating buttons & windows:**
  - **Main window** (`CA` button): contains **Overview** and **Ask** tabs; defaults to `420 × 560`.
  - **Architecture Diagram window** (diagram icon button): defaults to `60% × 70%` of the viewport.
  - Both windows can be open simultaneously; clicking or opening a window brings it to the front.
- **Drag, resize, reset & persistence:**
  - Drag each floating button to snap it to the nearest left or right screen edge.
  - Drag a window's title bar to move it, drag the bottom-right corner or right/bottom edges to resize it (minimum `320 × 280`, clamped within the viewport including on browser resize), and **double-click the title bar** to reset its size to default.
  - Each window has its own backdrop-blurred surface opacity slider (`60%`–`100%`, default `92%`) that keeps foreground text crisp over busy GitHub pages.
  - Button positions and per-window position, size, opacity, and open/closed state persist across reloads in `chrome.storage.local` (`codeatlas.v2.buttons` and `codeatlas.v2.windows`, automatically migrating Phase 1 `v1` keys).
- **Keyboard isolation:** Pressing `Escape` first dismisses any open title-bar settings popover, diagram explanation card, or pinned diagram node, and otherwise closes only the focused or topmost open window (stopping propagation only while a window is open). Typing inside panel inputs stops key events from bubbling out of the Shadow DOM to GitHub's single-letter shortcuts, and dragging/resizing uses pointer capture with `user-select: none` so page text is not selected.

## Phase 3b diagram viewer & interaction

- **Full-height diagram canvas:** The Architecture Diagram window hides its floating launch button while open, places the star count badge and settings/opacity popover in a slim title bar, and gives the diagram canvas the full remaining height.
- **Floating overlay controls:**
  - **Bottom-right pill:** Zoom out (`−`), current zoom %, zoom in (`+`), `Fit`, and `Reset` (`100%`).
  - **Top-right icon pill:** Toggle **Show all edge labels** (off by default for compact layouts), toggle **Architecture Explanation** card, **Reload diagram** (bypasses the 24h positive cache to pick up regenerated graphs), **Copy Mermaid**, **Download SVG** (self-contained themed `.svg`), **Open on gitdiagram.com**, and **Maximize / Restore**.
- **Hover & pin path tracing:**
  - **Hovering** a node highlights it alongside its direct incoming/outgoing edges and immediate neighbor nodes, dims unrelated elements, and displays floating labels on the highlighted edges.
  - **Clicking** a node (or pressing `Tab` then `Enter`) pins the full upstream/downstream BFS path and opens a compact node card with its title, repository path, and **Open on GitHub** link. Clicking empty canvas or pressing `Escape` clears the pin.

## Phase 4 overview & DeepWiki reader

- **Slim layout & progressive loading:** Opens directly in a single slim title bar (matching the Diagram window, with no tab or Contents rows above the page). Requests `read_wiki_structure` first to populate the TOC immediately, then fetches one split page at a time via `GET_WIKI_PAGE` (backed by IndexedDB cache) while remembering the last viewed page per repository. Includes `forceRefresh` bypass for the 60s unindexed cache and automatic visibility/focus re-checks (throttled to <= 1 / 10s).
- **Responsive TOC, header & Ask access:** Shows a compact `☰ N/M` Contents drawer toggle in the title bar below `640px` and a persistent left sidebar above `640px`, deduplicates DeepWiki's repeated leading `# Title` heading, moves `Relevant source files` `<details>` blocks to the bottom of pages, includes Copy Markdown / Open on DeepWiki / Maximize actions + AI attribution, and provides a bottom-right floating **Ask** circle that expands into a question bar (placeholder ready for Phase 5).
- **Security & lazy rendering:** `marked` (with raw HTML disabled) + `DOMPurify` (strict tag/attribute allowlist and `http`/`https`-only links; remote `<img>` tags blocked) and `mermaid` run lazily inside the extension iframe (`diagram-frame.html`) rather than bloating `content.js`. Embedded Mermaid blocks render lazily via `IntersectionObserver` (max 2 concurrent) with a pan/zoom **"View larger"** overlay.

## Phase 5 Ask Q&A

- **Ask panel & 24h Q&A cache:** Opening the bottom-right Ask circle expands a full Q&A panel inside the Overview window. Q&A responses are cached locally in `chrome.storage.local` per repository for 24 hours (surviving page reloads; **Clear** deletes the persisted entries immediately), while unsent textarea drafts stay in memory for the active session. Includes starter question chips, smart auto-scroll, growing textarea (`Enter` submits, `Shift+Enter` inserts newline, `2000`-char limit with counter, `1s` submission cooldown, single in-flight lock, and **Cancel** / **Retry**).
- **Gated indexing & verified file links:** Checks indexing via `read_wiki_structure` (disables input when `not_available` with DeepWiki link and `forceRefresh` **Check again**). Backticked repository paths in answers linkify to `https://github.com/{owner}/{repo}/blob/HEAD/{path}` **only** if present in the cached wiki's `sources` set (and appear under **"Files mentioned"** with an expander); unverified paths remain plain code.
- **Sanitized rendering & attribution:** Answers reuse the sandboxed `marked` + `DOMPurify` iframe renderer and lazy Mermaid viewer, with per-answer **Copy Markdown** and validated `https://deepwiki.com/search/...` external links.

## Phase 6A hardening & Options

- **Extension Options (`options_ui`):** Open via Chrome's extension details page (`Extension options`) to adjust default window opacity (`60%`–`100%`), override theme (`Auto`, `Light`, `Dark`), hide/restore the floating launcher buttons, reset all window positions/sizes, or clear local wiki & diagram caches. All changes sync live to open GitHub tabs.
- **Lifecycle & context recovery:** Detects extension reloads/updates (`Extension context invalidated`), cleanly unmounts React, observers, listeners, timers, and the lazy renderer `<iframe>`, and shows a compact refresh banner inside the Shadow DOM.
- **Accessibility & contrast:** Visible `:focus-visible` outlines, keyboard-activatable floating buttons (`Enter`/`Space`), automatic focus management into opened windows and back to launcher buttons on close, `prefers-reduced-motion` support, and verified WCAG AA contrast across light and dark palettes.

## Privacy

- **What is sent externally:**
  - Opening Overview or Ask sends the public GitHub `{owner}/{repo}` name to **DeepWiki MCP** (`https://mcp.deepwiki.com/mcp`, operated by Cognition).
  - Asking a question sends `{owner}/{repo}` and your question text directly to **DeepWiki MCP** (`ask_wiki_question`). Cognition may retain questions sent to DeepWiki per its own policies.
  - Opening the Architecture Diagram sends `{owner}/{repo}` to **GitDiagram MCP** (`https://gitdiagram.com/mcp`).
- **What stays local & what CodeAtlas never collects:**
  - CodeAtlas has no backend server and never sends your questions externally beyond the direct DeepWiki MCP call. No GitHub private tokens, source code files, browsing history on other sites, or analytics leave the browser.
  - Repository diagrams, topic outlines, split wiki pages, and Q&A history are cached locally in your browser (`chrome.storage.local` and `IndexedDB`) with a 24-hour TTL (`Clear` removes Q&A entries immediately; **Clear wiki and diagram caches** in Options removes cached docs/diagrams; uninstalling or clearing browser site data removes all local caches).
  - Unsent textarea drafts live strictly in memory for the current page session and are never logged.

## GitHub SPA navigation notes

GitHub transitions between pages without full document reloads. `src/content/navigation.ts` listens for:

1. `turbo:load` on `document` (GitHub's Turbo navigation event, which crosses the content-script isolated-world boundary)
2. `popstate` on `window` (browser back/forward)
3. `window.navigation` `navigatesuccess` (Navigation API, when available)
4. A `MutationObserver` fallback on `document.documentElement` comparing `window.location.href` (catches client-side React route transitions such as tab switches that do not emit `turbo:load`)

**Tested events:** In automated Vitest verification (`src/content/navigation.test.ts`), simulated `turbo:load`, `popstate`, `navigatesuccess`, and `MutationObserver` URL-change callbacks all fired and deduplicated properly. Live `github.com` network pages were not called during Phase 1 / 1b per phase rules, so live event firing is verified when loaded unpacked in Chrome.
