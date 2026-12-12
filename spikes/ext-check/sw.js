// Minimal pure-Web-API JSON-RPC 2.0 + Streamable HTTP SSE client for MV3 service worker check.

function parseSseJsonMessages(rawText) {
  const messages = [];
  const events = rawText.split(/\r?\n\r?\n/);
  for (const block of events) {
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      const joined = dataLines.join("\n");
      if (joined && joined !== "[DONE]") {
        try {
          messages.push(JSON.parse(joined));
        } catch {
          // ignore non-JSON event frames
        }
      }
    }
  }
  return messages;
}

async function postJsonRpc(url, body, sessionId) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;

  const t0 = performance.now();
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const latencyMs = Math.round(performance.now() - t0);
  const resText = await res.text();
  const contentType = res.headers.get("content-type") || "";
  const nextSessionId = res.headers.get("mcp-session-id") || sessionId || null;

  let parsed = null;
  if (resText.trim()) {
    if (contentType.includes("text/event-stream")) {
      parsed = parseSseJsonMessages(resText);
    } else {
      try {
        parsed = JSON.parse(resText);
      } catch {
        parsed = resText;
      }
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    latencyMs,
    contentType,
    sessionId: nextSessionId,
    corsHeader: res.headers.get("access-control-allow-origin"),
    parsed,
  };
}

function extractRpcResult(parsed) {
  if (Array.isArray(parsed)) {
    const msg = parsed.find((m) => m && (m.result !== undefined || m.error !== undefined));
    return msg ?? null;
  }
  return parsed;
}

async function testServer(serviceId, url, toolMatcher, buildArgs) {
  const result = {
    service: serviceId,
    url,
    origin: self.location.origin,
    ok: false,
    steps: {},
    error: null,
  };

  try {
    const init = await postJsonRpc(url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "codeatlas-mv3-check", version: "0.0.1" },
      },
    });
    result.steps.initialize = {
      status: init.status,
      latencyMs: init.latencyMs,
      corsHeader: init.corsHeader,
      serverInfo: extractRpcResult(init.parsed)?.result?.serverInfo ?? null,
    };
    if (!init.ok) throw new Error(`initialize HTTP ${init.status}`);

    const notif = await postJsonRpc(
      url,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      init.sessionId
    );
    result.steps.initialized = { status: notif.status, latencyMs: notif.latencyMs };

    const list = await postJsonRpc(
      url,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      init.sessionId
    );
    const tools = extractRpcResult(list.parsed)?.result?.tools ?? [];
    result.steps.toolsList = {
      status: list.status,
      latencyMs: list.latencyMs,
      toolNames: tools.map((t) => t.name),
    };

    const chosen = tools.find(toolMatcher);
    if (!chosen) throw new Error("No matching tool found in tools/list");

    const args = buildArgs(chosen);
    const call = await postJsonRpc(
      url,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: chosen.name, arguments: args },
      },
      init.sessionId
    );
    const callRpc = extractRpcResult(call.parsed);
    const textPreview = callRpc?.result?.content?.[0]?.text?.slice(0, 240) ?? null;

    result.steps.callTool = {
      tool: chosen.name,
      arguments: args,
      status: call.status,
      latencyMs: call.latencyMs,
      corsHeader: call.corsHeader,
      isError: Boolean(callRpc?.result?.isError || callRpc?.error),
      textPreview,
    };
    result.ok = call.ok && !callRpc?.error;
  } catch (err) {
    result.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }

  return result;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "RUN_MCP_CHECK") return false;

  (async () => {
    const deepwiki = await testServer(
      "deepwiki",
      "https://mcp.deepwiki.com/mcp",
      (t) => (t.description || "").toLowerCase().includes("topics"),
      (tool) => {
        const prop = Object.keys(tool.inputSchema?.properties ?? {})[0] || "repoName";
        return { [prop]: "facebook/react" };
      }
    );

    const gitdiagram = await testServer(
      "gitdiagram",
      "https://gitdiagram.com/mcp",
      (t) => {
        const d = (t.description || "").toLowerCase();
        return d.includes("mermaid") || (d.includes("architecture") && !d.includes("video"));
      },
      (tool) => {
        const prop = Object.keys(tool.inputSchema?.properties ?? {})[0] || "repository";
        return { [prop]: "facebook/react" };
      }
    );

    sendResponse({
      checkedAt: new Date().toISOString(),
      workerOrigin: self.location.origin,
      deepwiki,
      gitdiagram,
    });
  })();

  return true; // keep channel open for async response
});

