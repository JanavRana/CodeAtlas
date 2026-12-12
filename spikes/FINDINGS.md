# Phase 0 Integration Spikes — Findings

*Captured December 12, 2026. All claims below are marked **VERIFIED** (with direct fixture or official page evidence) or **UNVERIFIED** (with the exact gap noted).*

---

## 1. Exact tools, descriptions, and input/output schemas

**Status: VERIFIED**  
**Evidence:** [deepwiki/tools_list.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/tools_list.json), [gitdiagram/tools_list.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/tools_list.json)

Both servers implement stateless MCP Streamable HTTP (`sessionId: null`, HTTP `POST` returning `text/event-stream`, HTTP `GET` returning `405 Method Not Allowed`).

### DeepWiki (`https://mcp.deepwiki.com/mcp`, server `DeepWiki` v4.0.2, FastMCP)

| Tool name | Title / Description | `inputSchema` (required) | `outputSchema` / extra |
| --- | --- | --- | --- |
| `read_wiki_structure` | *Read Wiki Structure* — "Get a list of documentation topics for a GitHub repository." | `repoName`: `string` (required, `"owner/repo"`), `additionalProperties: false` | `{ result: string }`, `x-fastmcp-wrap-result: true` |
| `read_wiki_contents` | *Read Wiki Contents* — "View documentation about a GitHub repository." | `repoName`: `string` (required, `"owner/repo"`), `additionalProperties: false` (**no topic/page parameter**) | `{ result: string }`, `x-fastmcp-wrap-result: true` |
| `ask_wiki_question` | *Ask Wiki Question* — "Ask any question about a GitHub repository's codebase and get an AI-powered answer grounded in its DeepWiki." | `repoName`: `string \| string[]` (max 10, required), `question`: `string` (required), `additionalProperties: false` | `{ result: string }`, `x-fastmcp-wrap-result: true` |

> [!IMPORTANT]
> `read_wiki_contents` accepts **only** `repoName`. It cannot fetch a single topic; it returns every wiki page concatenated with `# Page: <title>` headers.

### GitDiagram (`https://gitdiagram.com/mcp`, server `gitdiagram` v1.0.0)

| Tool name | Title / Description | `inputSchema` (required) | Output & `_meta` |
| --- | --- | --- | --- |
| `get_repository_diagram` | *Get a GitHub repository's architecture diagram* — Read-only; returns stored explanation, components, connections, Mermaid flowchart, and interactive link, or a browser link to generate one. | `repository`: `string` (`minLength: 1`, `maxLength: 500`, `"owner/repo"` or GitHub URL) (required) | Markdown `content[0].text` + `_meta["com.gitdiagram/diagram"]` (`status`, `repository`, `diagramUrl`, `githubUrl`, `stars`, `mermaid`); also declares MCP App UI `ui://gitdiagram/diagram-view-v1.html` |
| `find_repository_diagrams` | *Search GitDiagram's architecture diagrams* — Searches stored public diagrams by part of `"owner/repo"` (max 10, sorted by stars). | `query`: `string` (`1..100`, required), `limit?`: `integer` (`1..10`) | Plain Markdown list in `content[0].text` |
| `get_explainer_video` | *Get a GitHub repository's explainer video* — Read-only; returns video link and transcript if one exists. | `repository`: `string` (`1..500`, required) | Not probed (explainer videos excluded from MVP) |

All three GitDiagram tools declare `annotations.readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`.

---

## 2. GitDiagram behavior for never-diagrammed repos & generation via MCP

**Status: VERIFIED**  
**Evidence:** [get_repository_diagram__JanavRana__CodeAtlas.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/get_repository_diagram__JanavRana__CodeAtlas.json), [get_repository_diagram__JanavRana__CodeAtlas__post-generation.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/get_repository_diagram__JanavRana__CodeAtlas__post-generation.json), [find_repository_diagrams__JanavRana__CodeAtlas__post-generation.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/find_repository_diagrams__JanavRana__CodeAtlas__post-generation.json), [get_repository_diagram__sindresorhus__is-odd.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/get_repository_diagram__sindresorhus__is-odd.json), [get_repository_diagram__Deadlock-too__howlongtobeat-ts.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/gitdiagram/get_repository_diagram__Deadlock-too__howlongtobeat-ts.json)

- **Cannot trigger generation via MCP:** All tools are strictly read-only (`readOnlyHint: true`), and `get_repository_diagram` explicitly states: *"This tool never starts a generation itself."*
- **Never-diagrammed response (`JanavRana/CodeAtlas`, `sindresorhus/is-odd`, `Deadlock-too/howlongtobeat-ts`):** Returns HTTP `200`, `isError: false`, structured `_meta["com.gitdiagram/diagram"]` with:
  - `status: "missing"`
  - `diagramUrl: "https://gitdiagram.com/<lowercase-owner>/<lowercase-repo>"`
  - `githubUrl`, `stars: null`, `mermaid: null`
  - Human-readable text instructing the user to open `diagramUrl` in a browser (takes ~1 minute for public repos), plus up to 5 similarly named repos that already have diagrams.
- **`find_repository_diagrams` on missing repos:** Returns `isError: false` with `"No stored GitDiagram diagrams match \"<query>\"."`
- **Post-generation verification:** After the user generated the diagram on `gitdiagram.com/janavrana/codeatlas`, calling `get_repository_diagram` again (19.6 s after user confirmed ready) returned `status: "found"`, `stars: 0`, and valid Mermaid source in `767 ms`; `find_repository_diagrams` also immediately listed `janavrana/codeatlas`.

---

## 3. DeepWiki behavior for unindexed repositories

**Status: VERIFIED**  
**Evidence:** [read_wiki_structure__JanavRana__CodeAtlas.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_structure__JanavRana__CodeAtlas.json), [read_wiki_contents__JanavRana__CodeAtlas.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_contents__JanavRana__CodeAtlas.json), [ask_wiki_question__JanavRana__CodeAtlas.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/ask_wiki_question__JanavRana__CodeAtlas.json), [read_wiki_structure__sindresorhus__is-odd.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_structure__sindresorhus__is-odd.json), [ask_wiki_question__sindresorhus__is-odd.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/ask_wiki_question__sindresorhus__is-odd.json), and `JanavRana__CodeAtlas__post-generation.json` fixtures.

- **Unindexed repo (`JanavRana/CodeAtlas` first call):** All three tools returned HTTP `200` with MCP `isError: true`:
  - `read_wiki_structure` & `read_wiki_contents`: `"Error fetching wiki for JanavRana/CodeAtlas: Repository not found. Visit https://deepwiki.com/JanavRana/CodeAtlas to index it."`
  - `ask_wiki_question`: `"Error processing question: Repository not found. Visit https://deepwiki.com to index it. Requested repos: JanavRana/CodeAtlas"`
- **Partially indexed / empty-context edge case (`sindresorhus/is-odd`):** `read_wiki_structure` and `read_wiki_contents` returned `isError: true` ("Repository not found"), **but** `ask_wiki_question` returned `isError: false` in `8925 ms` with a polite refusal stating no repository files/snippets were in context and a `https://deepwiki.com/search/<uuid>` link. CodeAtlas must therefore treat `read_wiki_structure` as the authoritative indexing check rather than inferring indexed status from `ask_wiki_question`.
- **Post-indexing verification:** After the user requested indexing on `deepwiki.com/JanavRana/CodeAtlas` and confirmed it ready, `read_wiki_structure` (34.0 s after confirmation), `read_wiki_contents` (36.0 s), and `ask_wiki_question` (38.9 s) all returned `isError: false` with full wiki content and grounded answers.

---

## 4. Typical latency and response size per tool (including `torvalds/linux`)

**Status: VERIFIED**  
**Evidence:** [probe_summary.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/probe_summary.json) and `__post-generation.json` fixtures.

| Service | Repo (`label`) | Tool | HTTP | Latency | Payload size | `isError` | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepWiki | `JanavRana/CodeAtlas` (unindexed) | `read_wiki_structure` | 200 | 393 ms | 180 B | `true` | Not found |
| DeepWiki | `JanavRana/CodeAtlas` (post-index) | `read_wiki_structure` | 200 | 464 ms | 848 B | `false` | 10 topics/subtopics |
| DeepWiki | `JanavRana/CodeAtlas` (post-index) | `read_wiki_contents` | 200 | 1427 ms | 78,402 B | `false` | 8 pages (`# Page:`) |
| DeepWiki | `JanavRana/CodeAtlas` (post-index) | `ask_wiki_question` | 200 | 9933 ms | 1,240 B | `false` | Grounded answer |
| DeepWiki | `sindresorhus/is-odd` (small) | `read_wiki_structure` | 200 | 395 ms | 180 B | `true` | Not indexed |
| DeepWiki | `sindresorhus/is-odd` (small) | `ask_wiki_question` | 200 | 8925 ms | 1,104 B | `false` | Empty-context refusal |
| DeepWiki | `Deadlock-too/howlongtobeat-ts` (obscure) | `read_wiki_structure` | 200 | 464 ms | 1,598 B | `false` | 20 topics |
| DeepWiki | `Deadlock-too/howlongtobeat-ts` (obscure) | `read_wiki_contents` | 200 | 1981 ms | 613,334 B | `false` | 294,830 chars x2 |
| DeepWiki | `Deadlock-too/howlongtobeat-ts` (obscure) | `ask_wiki_question` | 200 | 8816 ms | 3,324 B | `false` | Grounded answer |
| DeepWiki | `facebook/react` (popular) | `read_wiki_structure` | 200 | 472 ms | 3,008 B | `false` | 35 topics |
| DeepWiki | `facebook/react` (popular) | `read_wiki_contents` | 200 | 2745 ms | **1,460,910 B** | `false` | 718,054 chars x2 |
| DeepWiki | `facebook/react` (popular) | `ask_wiki_question` | 200 | 9136 ms | 3,134 B | `false` | Grounded answer |
| DeepWiki | `torvalds/linux` (very large) | `read_wiki_structure` | 200 | 505 ms | 9,608 B | `false` | 83 topics |
| DeepWiki | `torvalds/linux` (very large) | `read_wiki_contents` | 200 | 3209 ms | **2,948,494 B** | `false` | 1,444,513 chars x2 |
| DeepWiki | `torvalds/linux` (very large) | `ask_wiki_question` | 200 | 8839 ms | 3,570 B | `false` | Grounded answer |
| GitDiagram | `JanavRana/CodeAtlas` (missing) | `get_repository_diagram` | 200 | 10,826 ms | 1,198 B | `false` | Cold miss (`status: missing`) |
| GitDiagram | `JanavRana/CodeAtlas` (post-gen) | `get_repository_diagram` | 200 | 767 ms | 2,764 B | `false` | `status: found` |
| GitDiagram | `sindresorhus/is-odd` (small) | `get_repository_diagram` | 200 | 572 ms | 818 B | `false` | `status: missing` |
| GitDiagram | `Deadlock-too/howlongtobeat-ts` (obscure) | `get_repository_diagram` | 200 | 561 ms | 726 B | `false` | `status: missing` |
| GitDiagram | `facebook/react` (popular) | `get_repository_diagram` | 200 | 1102 ms | 14,326 B | `false` | `status: found` |
| GitDiagram | `torvalds/linux` (very large) | `get_repository_diagram` | 200 | 1283 ms | 20,154 B | `false` | `status: found` |
| GitDiagram | All 5 repos | `find_repository_diagrams` | 200 | 310–2439 ms | 277–374 B | `false` | Compact search results |

**Key sizing observation:** Because DeepWiki FastMCP sets `x-fastmcp-wrap-result: true`, `read_wiki_contents` returns the full markdown **twice** inside each MCP response (`content[0].text` and `structuredContent.result`), doubling wire size to ~2.95 MB for `torvalds/linux` (~1.44 MB deduplicated text). Normalizing into split pages and deduplicating before `chrome.storage.local` caching is essential to stay inside Chrome's 10 MB default local storage quota.

---

## 5. Behavior under repeated calls, rate-limit headers, 429s, or blocking

**Status: VERIFIED for observed traffic; exact rate-limit thresholds UNVERIFIED**  
**Evidence:** [ratelimit_check.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/ratelimit_check.json)

- Across 39 total HTTP requests to `https://mcp.deepwiki.com/mcp` and 33 total HTTP requests to `https://gitdiagram.com/mcp` (including 4 sequential calls per service spaced 350 ms apart in Step 4), **zero** `429`, `403`, or challenge responses occurred on either MCP endpoint.
- **No rate-limit headers exposed:** Neither server returned `X-RateLimit-*`, `RateLimit-*`, or `Retry-After` headers on `200` responses.
- **Exact numeric threshold UNVERIFIED:** We intentionally stayed within ~40 requests per service and did not probe until exhaustion.
- **Related limits observed elsewhere:**
  - GitDiagram's Privacy Policy states it tracks IP-based rate-limit counters that expire within an hour ([gitdiagram.com/privacy](https://gitdiagram.com/privacy)).
  - Requests to the **website** `https://deepwiki.com/` (not `mcp.deepwiki.com/mcp`) from Node `fetch`/PowerShell returned **HTTP 429** with a *Vercel Security Checkpoint* ("We're verifying your browser"). The extension should never scrape `deepwiki.com` HTML pages; only open `deepwiki.com/<owner>/<repo>` in a user tab when indexing is needed.

---

## 6. Browser extension service worker compatibility & CORS / Origin checks

**Status: VERIFIED**  
**Evidence:** [mv3_ext_check.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/mv3_ext_check.json), [ratelimit_check.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/ratelimit_check.json), [client/index.js](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js), [ajv-provider.js](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/node_modules/@modelcontextprotocol/sdk/dist/esm/validation/ajv-provider.js), [cfworker-provider.js](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/node_modules/@modelcontextprotocol/sdk/dist/esm/validation/cfworker-provider.js), [spikes/ext-check/sw.js](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/ext-check/sw.js)

- **Live Chrome MV3 Service Worker execution (VERIFIED):** Loaded [spikes/ext-check](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/ext-check/manifest.json) unpacked in Chrome (`workerOrigin: "chrome-extension://dfndkjdidkkjfpfjpcglkccinjbhffkd"`). Using pure Web APIs (`fetch` + SSE parsing, zero Node APIs, zero `eval`/`new Function`), the service worker succeeded against both servers with `corsHeader: "*"` and no Origin/CORS rejection:
  - **DeepWiki:** `initialize` (`200`, `388 ms`) -> `notifications/initialized` (`202`, `319 ms`) -> `tools/list` (`200`, `337 ms`, 3 tools) -> `read_wiki_structure(facebook/react)` (`200`, `922 ms`, `isError: false`).
  - **GitDiagram:** `initialize` (`200`, `300 ms`) -> `notifications/initialized` (`202`, `350 ms`) -> `tools/list` (`200`, `226 ms`, 3 tools) -> `get_repository_diagram(facebook/react)` (`200`, `764 ms`, `isError: false`).
- **CORS `OPTIONS` preflight (VERIFIED via Node):** Sending `OPTIONS` with `Origin: chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` succeeded on both endpoints:
  - DeepWiki: `HTTP 200`, `access-control-allow-origin: *`, `access-control-allow-methods: DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT, QUERY`, `access-control-allow-headers: content-type, accept, mcp-session-id`, `access-control-max-age: 600`.
  - GitDiagram: `HTTP 204`, `access-control-allow-origin: *`, `access-control-allow-methods: GET, POST, DELETE, OPTIONS`, `access-control-allow-headers: *, Authorization`, `access-control-expose-headers: *`.
- **Official `@modelcontextprotocol/sdk` CSP trap (VERIFIED by source inspection):**
  - `StreamableHTTPClientTransport` uses standard Web APIs (`fetch`, `ReadableStream`, `eventsource-parser/stream`) with no Node built-ins.
  - **However**, `Client` in `@modelcontextprotocol/sdk/client` defaults to `AjvJsonSchemaValidator`, which calls `ajv.compile(schema)` using dynamic code generation (`new Function`). Because all 3 DeepWiki tools declare `outputSchema`, default SDK output validation will violate MV3's default `script-src 'self'` CSP unless `CfWorkerJsonSchemaValidator` (`@cfworker/json-schema`) is explicitly configured and `ajv` is kept out of the bundle.

---

## 7. Mermaid diagrams and source file references in DeepWiki outputs

**Status: VERIFIED**  
**Evidence:** [read_wiki_contents__Deadlock-too__howlongtobeat-ts.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_contents__Deadlock-too__howlongtobeat-ts.json), [read_wiki_contents__facebook__react.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_contents__facebook__react.json), [read_wiki_contents__torvalds__linux.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/read_wiki_contents__torvalds__linux.json), [ask_wiki_question__facebook__react.json](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/fixtures/deepwiki/ask_wiki_question__facebook__react.json)

- **`read_wiki_contents` contains rich reusable Mermaid diagrams and source file references:**
  - Mermaid fenced blocks (` ```mermaid `): **100** in `howlongtobeat-ts` (20 pages), **146** in `facebook/react` (35 pages), **262** in `torvalds/linux` (83 pages), and multiple even in the minimal `CodeAtlas` wiki.
  - Per-page `<details><summary>Relevant source files</summary>` blocks listing repo-relative Markdown links like `- [src/index.ts](src/index.ts)`.
  - Inline and section-end `Sources:` citations such as `Sources: [README.md:1-8](), [package.json:123-140]()`. Note that the Markdown link destination is empty `()`, so CodeAtlas's normalizer must parse the `[path:start-end]` label and rewrite it to `https://github.com/{owner}/{repo}/blob/{branch}/{path}#L{start}-L{end}`.
- **`ask_wiki_question` answers:** Reference repo paths inline in backticks (e.g., `` `packages/react/index.js` ``) and end with a `View this search on DeepWiki: https://deepwiki.com/search/<uuid>` link, but contained **no** Mermaid blocks and **no** `Sources:` footers in our 4 answered probes.

---

## 8. Terms of service and privacy policies (automated / third-party use)

**Status: VERIFIED for GitDiagram and Cognition's published policies; UNVERIFIED whether `deepwiki.com` hosts separate DeepWiki-specific terms**  
*(Non-legal summary from fetched official pages.)*

### GitDiagram
- **Sources:** [gitdiagram.com/terms](https://gitdiagram.com/terms) (updated September 29, 2026), [gitdiagram.com/privacy](https://gitdiagram.com/privacy) (updated December 11, 2026).
- **Automated / third-party use:** Explicitly documents and supports third-party AI assistants and apps calling `https://gitdiagram.com/mcp` with no account or sign-in; even tracks aggregate daily calls per assistant app. Prohibits circumventing rate/daily limits, overloading the service, breaking security, or accessing unauthorized repos. Requires treating AI diagrams as potentially incomplete/inaccurate.
- **Privacy & data sent:** MCP calls receive only the repo name/link/search term and return stored public diagrams; IP addresses are used for hourly rate limits and ephemeral live-dashboard notices.

### DeepWiki / Cognition
- **Sources:** [docs.devin.ai/work-with-devin/deepwiki-mcp](https://docs.devin.ai/work-with-devin/deepwiki-mcp), [cognition.com/legal/website-terms-of-use](https://cognition.com/legal/website-terms-of-use) (May 13, 2024), [cognition.com/legal/platform-terms-of-service](https://cognition.com/legal/platform-terms-of-service) (November 16, 2026), [cognition.com/legal/acceptable-use-policy](https://cognition.com/legal/acceptable-use-policy) (June 30, 2026), [cognition.com/legal/privacy-policy](https://cognition.com/legal/privacy-policy) (October 26, 2026). `https://deepwiki.com/terms` and `https://deepwiki.com/privacy` returned HTTP 429 (Vercel Security Checkpoint), so whether `deepwiki.com` posts separate terms is **UNVERIFIED**.
- **Automated / third-party use:** DeepWiki MCP documentation explicitly invites connecting *"any MCP client"* to `mcp.deepwiki.com/mcp` for public repos. However, Cognition's **Platform Terms** restrict access to a Customer's *"internal business purposes only"* and prohibit making Services available to non-Authorized Users; the **Website Terms** limit Site content to *"personal use only"* without commercial redistribution; and the **AUP** prohibits *"crawling, scraping or harvesting data"* and duplicating/reselling Services.
- **Privacy & data sent:** Free-tier inputs/outputs may be used to train and improve models (zero-data-retention opt-out is only on paid tiers); IP/device/usage data is collected per the Privacy Policy.
- **Takeaway:** Personal extension use as an MCP client aligns with the DeepWiki MCP docs, **but** publishing a public Chrome Web Store extension—or caching/redistributing DeepWiki outputs broadly—carries terms ambiguity under Cognition's general Terms/AUP unless clarified with Cognition or kept strictly user-initiated without redistribution.

---

## MCP Client Recommendation

**Use a minimal, zero-dependency Streamable HTTP JSON-RPC 2.0 + SSE `fetch()` client inside the MV3 service worker** (modeled on [spikes/ext-check/sw.js](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/spikes/ext-check/sw.js)), rather than bundling `@modelcontextprotocol/sdk`.

1. Both endpoints are stateless (`sessionId: null`) and work with three simple `POST` requests (`initialize` -> `notifications/initialized` -> `tools/list` / `tools/call`) plus standard `text/event-stream` `data:` line parsing.
2. Avoiding `@modelcontextprotocol/sdk`'s default `AjvJsonSchemaValidator` eliminates MV3 CSP (`new Function`) failures and saves hundreds of kilobytes of `ajv`/`zod`/transport bundle weight.
3. Runtime `tools/list` discovery + schema-driven argument mapping + lightweight response validation in TypeScript gives full resilience against upstream renames (like `ask_question` -> `ask_wiki_question`).

---

## Decisions this changes in `docs/ROADMAP.md`

Referencing [CodeAtlas Extension Roadmap & Design (Mode A).md](file:///c:/Users/Admin/Desktop/Projects/CodeAtlas/docs/CodeAtlas%20Extension%20Roadmap%20&%20Design%20(Mode%20A).md):

1. **Section 3.2 (Overview loading flow — no single-topic fetch on DeepWiki):**
   - The roadmap assumes *"calls `read_wiki_structure` then `read_wiki_contents` for the overview topic."*
   - **Change:** `read_wiki_contents` has no topic parameter and returns the entire wiki (up to 2.95 MB on `torvalds/linux`). Load `read_wiki_structure` first for instant topic outline (~450 ms), and either fetch/split `read_wiki_contents` lazily when the user opens the Overview/Wiki tab (or stream/parse once and store only split pages, discarding the duplicate `structuredContent.result`).
2. **Section 3.1 & 3.2 (Storage quota & cache eviction):**
   - Caching full unnormalized `read_wiki_contents` payloads for just 2–3 large repos would exhaust `chrome.storage.local`'s 10 MB quota.
   - **Change:** Deduplicate `content[0].text` vs `structuredContent.result`, split by `# Page:`, optionally cap or LRU-evict large wiki caches (with explicit byte-budget tracking), and keep `GitDiagram` entries small (~1–20 KB).
3. **Section 3.3 & Phase 3/4 (Diagram fallback & DeepWiki embedded Mermaid):**
   - `GitDiagram` MCP is confirmed read-only (`status: "missing"`), so the "Generate on gitdiagram.com" browser action in Phase 3 is mandatory.
   - **Bonus fallback:** Because DeepWiki `read_wiki_contents` embeds dozens to hundreds of Mermaid diagrams (even when GitDiagram has `status: "missing"`), the Diagram tab can optionally offer DeepWiki's overview Mermaid diagram as a secondary fallback when GitDiagram is missing.
4. **Section 3.1 (Normalizer for GitDiagram `_meta` & DeepWiki citations):**
   - GitDiagram already provides structured `_meta["com.gitdiagram/diagram"]` (`status`, `mermaid`, `diagramUrl`, `stars`), so the normalizer should prefer `_meta` over regex-scraping the Markdown text, falling back to Markdown only if `_meta` is absent.
   - DeepWiki's `Sources: [path:lines]()` links have empty `()` targets and relative `<details>` paths; the normalizer/renderer must rewrite them to `https://github.com/{owner}/{repo}/blob/{defaultBranch}/{path}#L...` (and linkify inline backtick paths in `ask_wiki_question` answers when they match repo paths).
5. **Section 3.2 & Phase 5 (`ask_wiki_question` vs `read_wiki_structure` error handling):**
   - `ask_wiki_question` can return `isError: false` with a "no context" message even when `read_wiki_structure` says `"Repository not found"` (observed on `sindresorhus/is-odd`).
   - **Change:** Gate the Ask tab's "indexed" indicator on `read_wiki_structure`, and handle empty-context answers cleanly in the UI.
6. **Section 2.2 / Phase 2 (MCP client choice & timeouts):**
   - Choose the custom minimal JSON-RPC + SSE `fetch()` client over `@modelcontextprotocol/sdk` (avoids `ajv` MV3 CSP issues), and set per-tool timeouts >= 15–20 s (`ask_wiki_question` averages ~9 s; cold GitDiagram `get_repository_diagram` took ~10.8 s).
7. **Section 6 & 7 (Terms of service before Chrome Web Store release):**
   - **Change:** Before publishing publicly on the Chrome Web Store, confirm Cognition's terms for third-party browser extensions (or verify `deepwiki.com/terms` in a real browser past Vercel's bot check), add a user-facing notice that repo owner/name and questions are sent to DeepWiki (free tier may be used for training) and GitDiagram, and keep `WikiProvider` swappable in case DeepWiki restricts public extension traffic.

