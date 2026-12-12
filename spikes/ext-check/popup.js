const runBtn = document.getElementById("run");
const copyBtn = document.getElementById("copy");
const statusEl = document.getElementById("status");
const outEl = document.getElementById("out");

let lastJson = "";

runBtn.addEventListener("click", () => {
  runBtn.disabled = true;
  statusEl.textContent = "Calling DeepWiki and GitDiagram from MV3 service worker...";
  chrome.runtime.sendMessage({ type: "RUN_MCP_CHECK" }, (response) => {
    runBtn.disabled = false;
    if (chrome.runtime.lastError) {
      statusEl.textContent = `Runtime error: ${chrome.runtime.lastError.message}`;
      return;
    }
    lastJson = JSON.stringify(response, null, 2);
    outEl.textContent = lastJson;
    copyBtn.disabled = false;
    statusEl.textContent = `Done: deepwiki=${response?.deepwiki?.ok}, gitdiagram=${response?.gitdiagram?.ok}`;
  });
});

copyBtn.addEventListener("click", async () => {
  if (!lastJson) return;
  await navigator.clipboard.writeText(lastJson);
  statusEl.textContent = "Copied JSON to clipboard.";
});

