# CodeAtlas

CodeAtlas is a Chrome extension that adds a floating panel to public GitHub repository pages. It shows the project's documentation, an interactive architecture diagram, and a Q&A box, so you can understand an unfamiliar codebase without leaving GitHub.

![CodeAtlas Overview and Architecture Diagram overlays on GitHub](./docs/image.png)

> **Disclaimer:** CodeAtlas summarizes repositories using AI-generated documentation from DeepWiki and GitDiagram. Their output can be incomplete or wrong. Always verify against the source code.
---

# Features

- Repository documentation reader with table of contents and page navigation
- Safe Markdown rendering with strict sanitization and no remote image loading
- Interactive architecture diagrams with pan, zoom, and fit
- Hover to trace connections, click to pin a node's full upstream and downstream path
- SVG export and Mermaid source copy
- Codebase Q&A with answers linked to the source files they mention
- 24-hour local Q&A history, with a Clear button
- Draggable, resizable floating windows that remember their position
- GitHub light and dark theme support
- Keyboard navigation and `Escape` dismissal

---

# System Architecture

```
GitHub repository page
        │
        ▼
Content Script (React, Shadow DOM)
        │
        ├──────────────┐
        ▼              ▼
Extension Iframe   Background Service Worker
(Mermaid, Markdown,        │
 DOMPurify)          ┌─────┴──────┐
                     ▼            ▼
              DeepWiki MCP   GitDiagram MCP
```

---

# Technologies Used

- TypeScript
- React
- Tailwind CSS
- Vite
- Mermaid
- marked and DOMPurify
- Vitest and happy-dom
- GitHub Actions

---

# Folder Structure

```
CodeAtlas/
│
├── extension/
│   ├── src/
│   │   ├── background/    # service worker, MCP client, providers, caches
│   │   ├── content/       # floating windows, Overview, Diagram, Ask
│   │   ├── options/       # options page
│   │   └── shared/        # storage, layout, messages, types
│   ├── scripts/           # build, size check, release zip, contract tests
│   ├── public/
│   │   └── manifest.json
│   └── package.json
│
├── docs/
│   ├── CodeAtlas Extension Roadmap & Design (Mode A).md
│   └── FINDINGS.md
│
├── .github/workflows/ci.yml
├── LICENSE
└── README.md
```

---

# Installation

Download the latest `codeatlas-<version>.zip` from the Releases page and unzip it.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the unzipped folder.
3. Open any public repository, for example `github.com/facebook/react`.

To build from source:

```bash
cd extension
npm install
npm run build
```

Then load `extension/dist` with **Load unpacked**.

---

# How It Works

### 1. Opening a Repository

When you open a public repository, two floating buttons appear on the right edge: one for documentation and Q&A, and one for the architecture diagram. Other GitHub pages are left untouched.

### 2. Fetching Documentation

The background service worker calls DeepWiki and GitDiagram over their public MCP endpoints. Results are cached locally, and the worker splits the documentation into pages so the panel only loads what you read.

### 3. Rendering Safely

Markdown and Mermaid run in a sandboxed extension iframe. Every rendered page and answer passes through a strict sanitizer, and remote images are never loaded.

### 4. Asking Questions

Questions go directly to DeepWiki. Answers mention files in backticks, and CodeAtlas links only the paths that appear in the repository's known file list. Q&A history stays in your browser for 24 hours.

---

# Development

```bash
cd extension
npm test              # unit and security tests
npm run typecheck     # strict TypeScript check
npm run build         # production build with size budget
npm run contract      # live check against DeepWiki and GitDiagram
```

Project docs: [roadmap and design](docs/CodeAtlas%20Extension%20Roadmap%20&%20Design%20(Mode%20A).md) and [integration findings](docs/FINDINGS.md).

---

# Limitations

- Public repositories only. Private repositories are not supported.
- Requires the repository to be indexed by DeepWiki and diagrammed by GitDiagram. Otherwise the panel shows a link to generate them.
- Documentation, diagrams, and answers are AI-generated and can be wrong.
- Depends on two third-party services. If either changes its API, parts of the extension may stop working.
- Not affiliated with GitHub, Cognition, or GitDiagram.

---

# Future Improvements

- Private repository support with a GitHub token
- Local digest download, similar to Gitingest
- Fallback diagrams from DeepWiki when GitDiagram has none
- "Explain this file" on GitHub file pages
- Firefox and other Chromium browser support

---

# License

CodeAtlas is released under the [MIT License](LICENSE).

You are free to use, copy, modify, and distribute this project, including in commercial work, as long as the copyright notice and license text are included. The software is provided "as is", without warranty of any kind.

Third-party components (Mermaid, marked, DOMPurify, React, and others) are licensed under their own terms. See their respective repositories for details.

---

# Acknowledgements

- [DeepWiki](https://deepwiki.com) and [GitDiagram](https://gitdiagram.com) for the documentation and diagram services
- [Mermaid](https://mermaid.js.org), [marked](https://marked.js.org), and [DOMPurify](https://github.com/cure53/DOMPurify)
- [React](https://react.dev) and [Vite](https://vitejs.dev)
