# CodeAtlas: Extension Roadmap & Design (Mode A)

*Planning document v0.1, December 12, 2026. Scope: Repository Explorer delivered as a Chrome extension. Mode B (Documentation Studio) is out of scope for now.*

## 1. Scope and decisions

**Product in one sentence:** a Chrome (Manifest V3) extension that adds a small round floating button to GitHub repository pages; clicking it opens a semi-transparent overlay with the repository overview, an architecture diagram, and a question box, all assembled from existing tools rather than custom AI code.

**Proposed decisions** (each can be revisited; they are logged here so the later DECISIONS.md can be derived from them):

| ID | Decision | Reason |
| --- | --- | --- |
| D1 | Extension-only MVP, no backend | Both data sources are free remote MCP servers that need no key, so the extension can call them directly. |
| D2 | Two data sources: DeepWiki MCP (overview, wiki, Q&A) and GitDiagram MCP (diagram) | Covers the Mode A features without building analysis ourselves. |
| D3 | Public repositories only in the MVP | DeepWiki's free server is public-only, and GitDiagram's MCP is documented for public repos. |
| D4 | Every source sits behind a provider interface | Third-party services can change, rate-limit, or disappear. |
| D5 | Gitingest, FastAPI, PostgreSQL and Redis are deferred | Nothing in the extension-only Mode A needs them; they return if we add a backend later. |
| D6 | TypeScript, React, Tailwind CSS, Mermaid bundled inside the extension | Matches your stack preferences; MV3 forbids remotely hosted code. |

**Explicitly excluded from the MVP:** README or other documentation generation, committing to GitHub, user accounts, private repositories, explainer videos, non-Chromium browsers, any CodeAtlas-owned server.

## 2. Integration facts

### 2.1 Verified (from official docs or the project README)

| Item | DeepWiki | GitDiagram |
| --- | --- | --- |
| Endpoint | `https://mcp.deepwiki.com/mcp` (streamable HTTP; the `/sse` endpoint is deprecated) | `https://gitdiagram.com/mcp` (streamable HTTP) |
| Authentication | None | None (no key or sign-in) |
| Cost | Free | Free to use as documented |
| Repositories | Public only on this server; private repos need a Devin account and the separate Devin MCP server | Described as public repositories for the MCP server; the website supports private repos with a GitHub token |
| Tools | `read_wiki_structure`, `read_wiki_contents`, `ask_wiki_question` (the old name `ask_question` is still accepted) | `get_repository_diagram`, `find_repository_diagrams`, `get_explainer_video` |
| Output | Wiki topics, wiki page content, answers to questions | Architecture explanation, components, connections and Mermaid source |
| License | Hosted service; terms not reviewed yet | MIT (code); the README credits Gitingest as inspiration |

GitDiagram also publishes a Markdown version of each diagram at `gitdiagram.com/owner/repo.md`.

### 2.2 Unverified (must be answered in Phase 0)

1. Rate limits for both servers.
2. Whether third-party use inside a browser extension is permitted by each service's terms.
3. Whether the GitDiagram MCP can generate a diagram for a repository nobody has diagrammed yet. The tool names (`get_`, `find_`) suggest it only returns stored diagrams.
4. What DeepWiki returns for a repository it has not indexed.
5. The exact input and output schemas of every tool (names have already changed once on DeepWiki's side).
6. Whether an MCP client works from an extension service worker (official TypeScript SDK or a minimal JSON-RPC client), and whether either server blocks browser-origin requests.
7. Whether DeepWiki wiki pages contain machine-readable diagrams or source file references that we can reuse.
8. Maximum response sizes and latency for large repositories.

## 3. Architecture

```
github.com/{owner}/{repo}            Chrome extension (MV3)
+--------------------------+   +----------------------------------------------+
|  GitHub page             |   |  Content script (React, Shadow DOM)          |
|  (we never edit its DOM) |<--|   - round button + overlay + tabs            |
+--------------------------+   |   - Mermaid renderer, Markdown renderer      |
                               |            | typed messages                  |
                               |  Background service worker                   |
                               |   - provider layer (swappable)               |
                               |   - MCP client, normalizers, cache           |
                               +----------+------------------+----------------+
                                          |                  |
                          mcp.deepwiki.com/mcp      gitdiagram.com/mcp
```

### 3.1 Components

- **Content script:** detects a repository page (`github.com/{owner}/{repo}`, ignoring non-repo paths such as settings or marketplace), mounts one root element on the page body, and renders the UI inside a Shadow DOM so GitHub's CSS cannot affect it and ours cannot leak. GitHub navigates without full page reloads, so the script must detect in-page navigation and re-evaluate the repo (to verify: GitHub's navigation events versus a URL observer fallback).
- **Background service worker:** the only place that makes network calls. It receives typed messages from the content script, calls providers, normalizes, caches, and replies.
- **Provider layer:**
  - `WikiProvider` with `DeepWikiMcpProvider` as the first implementation.
  - `DiagramProvider` with `GitDiagramMcpProvider` first; a CodeAtlas-owned generator can be added later without touching the UI.
- **Normalizer:** turns MCP text results into stable internal types: `RepoRef {owner, repo}`, `WikiTopic[]`, `WikiPage {title, markdown}`, `DiagramResult {status, mermaid, components, explanation}`, `Answer {text, sources[]}`. The UI never sees raw MCP output.
- **Cache:** `chrome.storage.local`, keyed by provider, repository, and schema version, with a time-to-live (24 hours as a starting point) and a stale-while-error rule. Storage quota must be checked (to verify).
- **Options page:** overlay opacity, default tab, theme, clear cache.

### 3.2 Request flow when the user opens the overlay

1. Content script parses the URL into a `RepoRef` and sends `OPEN_REPO` to the worker.
2. Worker checks the cache. On a miss, it calls in parallel: DeepWiki `read_wiki_structure` then `read_wiki_contents` for the overview topic, and GitDiagram `get_repository_diagram`.
3. Each provider result is normalized and cached independently, so one failing source never blocks the other.
4. Each tab shows one of four states: loading, ready, not available (with an action), or error (with retry).
5. The Ask tab calls `ask_wiki_question` only when the user submits a question.

### 3.3 Overlay design

- Round floating button, draggable, snapping to the nearest screen edge, with its position remembered.
- Panel opens as a semi-transparent layer. Default opacity around 85 percent with a slider, because a faint diagram is hard to read. Follows GitHub's light or dark mode. Escape closes it.
- Tabs: **Overview** (DeepWiki overview and topic list), **Diagram** (Mermaid with pan, zoom, copy source, and click-through from a component to its file or folder on GitHub), **Ask** (question box with answers and a link to the matching DeepWiki page).
- AI-generated content is labeled as such, with source links wherever the providers supply them.

### 3.4 Security and privacy design

- All provider output is untrusted. Markdown is sanitized before rendering, Mermaid runs in strict security mode, and nothing is evaluated.
- No remote code, no inline script, minimal permissions: the content script on `github.com`, and host permissions only for the two MCP hosts.
- Data shared with third parties: the repository owner and name, plus the user's questions, sent to DeepWiki and GitDiagram. No source code leaves the browser from our side. No analytics.
- A short privacy policy is required for the Chrome Web Store and should say exactly the above.

## 4. Development roadmap

Effort scale: S (a day or two), M (about a week), L (more than a week).

### Phase 0: Integration spikes (S)

- **Objectives:** answer every item in section 2.2 with evidence.
- **Tasks:** write a throwaway script or page that connects to both servers; record `tools/list` output; call each tool on five repositories (very popular, small, obscure, brand new, very large); test an unindexed repository on both; measure latency; deliberately trigger a rate limit if possible; test calling from a browser-extension context; read both services' terms.
- **Dependencies:** none.
- **Deliverables:** findings note, saved real responses as test fixtures, updated feasibility section.
- **Acceptance:** every unverified item is marked verified or confirmed-unavailable, and the MCP client approach is chosen.

### Phase 1: Extension skeleton (M, parallel with Phase 0)

- **Objectives:** a working MV3 extension that shows the button and an empty overlay.
- **Tasks:** Vite-based MV3 build with React, TypeScript and Tailwind; manifest; content script with Shadow DOM; repo-page detection; in-page navigation handling; floating button; overlay shell with tabs; light and dark theme; opacity control.
- **Dependencies:** none.
- **Deliverables:** loadable unpacked extension.
- **Acceptance:** button appears only on repository pages, survives navigating between repos without a reload, leaks no styles in either direction, and works in light and dark mode.

### Phase 2: Provider layer and MCP client (M)

- **Objectives:** reliable data access behind interfaces.
- **Tasks:** MCP client in the service worker; provider interfaces; both concrete providers; normalizers built against Phase 0 fixtures; cache; error taxonomy (not found, rate limited, timeout, unavailable, schema mismatch); timeouts, retry with backoff, and a simple circuit breaker; runtime tool discovery through `tools/list` with name aliases.
- **Dependencies:** Phase 0 results.
- **Deliverables:** provider modules with unit tests.
- **Acceptance:** all normalizers pass on fixtures; simulated failures produce the correct error type and the UI-facing state; a renamed tool is handled by the alias or fails with a clear message.

### Phase 3: Diagram tab (M, after Phases 1 and 2)

- **Objectives:** show the architecture diagram.
- **Tasks:** Mermaid bundled and lazy-loaded; render with pan and zoom; copy Mermaid source; map component links to GitHub paths; "not generated yet" state with an action that opens `gitdiagram.com/{owner}/{repo}` (the website generates diagrams; whether the MCP will then return it is a Phase 0 question).
- **Acceptance:** diagrams render for the test repositories; links open the right paths; a missing diagram shows the fallback instead of an error.

### Phase 4: Overview and wiki (M, after Phases 1 and 2, parallel with Phase 3)

- **Tasks:** structure then content flow; sanitized Markdown renderer; topic navigation; links to the DeepWiki page; handling for unindexed repositories.
- **Acceptance:** overview and at least one other topic render correctly; malicious Markdown fixtures cannot execute script.
- **Deferred layout idea (not implemented yet):** consider moving DeepWiki's `<details><summary>Relevant source files</summary>` block from the top of each page to the bottom so reading starts immediately with the overview prose.

### Phase 5: Ask tab (S to M, after Phase 2)

- **Tasks:** question input; loading and error states; session-only history; a few static starter questions; copy answer; show whatever source references the provider returns.
- **Acceptance:** questions about the test repositories return answers or a clear failure within a defined timeout.

### Phase 6: Hardening and release (M)

- **Tasks:** options page; position and opacity persistence; keyboard and focus handling; performance review (bundle size, lazy loading); privacy policy; permission justifications; Chrome Web Store listing assets; full test matrix.
- **Acceptance:** the test matrix in section 5 passes; manual checks on GitHub light and dark mode and on very large repositories pass.

### Post-MVP candidates (not scheduled)

CodeAtlas-owned diagram generator as a fallback (porting GitDiagram's approach with a user-supplied LLM key, respecting its MIT license); GitHub token support for private repos (DeepWiki's free server will not cover them); per-file and per-folder explanations; explainer video tab; Firefox; optional backend using Gitingest; Mode B.

**Dependency summary:** Phase 0 gates Phase 2. Phase 1 is independent. Phases 3, 4 and 5 can proceed in parallel once Phases 1 and 2 are done. Phase 6 is last.

## 5. Testing strategy

- **Unit:** URL and repository parsing, normalizers, cache logic, error mapping.
- **Contract tests against live services:** run manually or on a schedule, because upstream tools can change (DeepWiki already renamed a tool).
- **Provider integration tests:** against a local mock MCP server for success, timeout, 429, malformed, and empty responses.
- **End-to-end:** Playwright with the extension loaded, on a fixed set of repositories, including a client-side navigation between two repos.
- **Security:** malicious Markdown and Mermaid payloads, verification that no inline script runs, review of requested permissions.
- **Quality:** check on the test repositories that overview and diagram match the real structure; AI output is never treated as ground truth.

## 6. Risks and fallbacks

| Risk | Fallback or mitigation |
| --- | --- |
| GitDiagram MCP only returns stored diagrams | Show a "generate on gitdiagram.com" action; later add our own generator behind `DiagramProvider`. |
| Rate limiting or blocking of the extension | Aggressive caching, backoff, clear message to the user; consider a small proxy later. |
| Terms of service do not allow this use | Read terms in Phase 0; keep providers replaceable; self-hosted alternatives exist (GitDiagram is MIT). |
| Tool names or schemas change upstream | Runtime tool discovery, aliases, contract tests. |
| Repository not indexed on DeepWiki | Show "not available" with a link to the DeepWiki page. |
| GitHub page structure changes | Mount on the document body, avoid depending on GitHub's DOM. |
| Chrome Web Store review problems | Minimal permissions, clear privacy policy. |
| Hosted service outage | Serve stale cache with a notice. |
| AI content is wrong | Label as AI-generated, show source links, add a "verify" notice. |

## 7. Open questions for you

1. Is the extension for personal use, or do you plan to publish it to the Chrome Web Store? Publishing raises the bar on terms of service and privacy.
2. Are you comfortable with a bring-your-own-key LLM fallback later, if GitDiagram cannot generate on demand?
3. Chrome only, or also other Chromium browsers such as Edge and Brave (these should work with little extra effort)?

## 8. Sources

- DeepWiki MCP documentation: https://docs.devin.ai/work-with-devin/deepwiki-mcp
- Devin MCP (private repositories): https://docs.devin.ai/work-with-devin/devin-mcp
- GitDiagram repository and README: https://github.com/ahmedkhaleel2004/gitdiagram
- GitDiagram MCP server: https://gitdiagram.com/mcp
- Gitingest repository: https://github.com/coderamp-labs/gitingest
- Model Context Protocol: https://modelcontextprotocol.io/introduction
