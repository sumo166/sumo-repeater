// 主逻辑：原始报文 -> 解析 -> 后台发送 -> 解码修乱码 -> 美化 -> 三视图 + 历史/导出
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const rawReq = $("rawReq");
  const statusBar = $("statusBar");
  const charsetSel = $("charset");
  const schemeSel = $("scheme");
  const historyPanel = $("historyPanel");
  const historyList = $("historyList");
  const historyEmpty = $("historyEmpty");

  let lastResp = null;     // 最近一次响应
  let lastReqMeta = null;  // 最近一次请求（method/url/raw）
  let currentView = "pretty";
  let history = [];        // [{id, ts, method, url, raw}]
  const HISTORY_KEY = "jw_history";
  const HISTORY_MAX = 100;

  const SAMPLE = "GET / HTTP/1.1\r\n" +
    "Host: example.com\r\n" +
    "User-Agent: jingwei-repeater/1.0\r\n" +
    "Accept: */*\r\n" +
    "\r\n";
  rawReq.value = SAMPLE;

  // ---------- 工具 ----------
  const escapeHtml = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const formatBytes = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
  const hasHeader = (obj, name) => Object.keys(obj).some((k) => k.toLowerCase() === name.toLowerCase());
  const setStatus = (html) => { statusBar.innerHTML = html; };
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtTime = (ts) => {
    const d = new Date(ts);
    return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  };

  // ---------- 历史记录 ----------
  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      history = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(history)) history = [];
    } catch (e) { history = []; }
    renderHistory();
  }
  function saveHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, HISTORY_MAX))); } catch (e) {}
  }
  function addHistory(entry) {
    // 相同报文不重复插入，提到最前
    history = history.filter((h) => h.raw !== entry.raw);
    history.unshift(entry);
    if (history.length > HISTORY_MAX) history = history.slice(0, HISTORY_MAX);
    saveHistory();
    renderHistory();
  }
  function renderHistory() {
    historyList.innerHTML = "";
    if (!history.length) { historyEmpty.classList.remove("hidden"); return; }
    historyEmpty.classList.add("hidden");
    history.forEach((h) => {
      const li = document.createElement("li");
      li.dataset.id = h.id;
      li.innerHTML =
        '<span class="h-method ' + escapeHtml(h.method) + '">' + escapeHtml(h.method) + "</span>" +
        '<span class="h-url" title="' + escapeHtml(h.url) + '">' + escapeHtml(h.url) + "</span>" +
        '<span class="h-time">' + fmtTime(h.ts) + "</span>" +
        '<button class="h-del" title="删除这条">✕</button>';
      li.addEventListener("click", (e) => {
        if (e.target.classList.contains("h-del")) return;
        rawReq.value = h.raw;
        try { schemeSel.value = new URL(h.url).protocol.replace(":", "") || "https"; } catch (_) {}
      });
      li.querySelector(".h-del").addEventListener("click", (e) => {
        e.stopPropagation();
        history = history.filter((x) => x.id !== h.id);
        saveHistory(); renderHistory();
      });
      historyList.appendChild(li);
    });
  }

  $("btnHistory").addEventListener("click", () => historyPanel.classList.toggle("hidden"));
  $("btnClearHistory").addEventListener("click", () => {
    if (!history.length) return;
    if (!confirm("确定清空全部历史记录吗？")) return;
    history = []; saveHistory(); renderHistory();
  });
  $("btnLoadSample").addEventListener("click", () => { rawReq.value = SAMPLE; });

  // ---------- 视图切换 / 编码 ----------
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      currentView = t.dataset.view;
      applyView();
    });
  });
  charsetSel.addEventListener("change", () => renderResp(true));

  // ---------- 发送 ----------
  $("btnSend").addEventListener("click", doSend);

  async function doSend() {
    const parsed = window.JWParse.parseRaw(rawReq.value);
    const url = window.JWParse.buildUrl(parsed, schemeSel.value);
    if (!url) { setStatus('<span class="bad">缺少 Host</span>，报文里要有 Host 头或绝对 URL'); return; }

    const headers = window.JWParse.headersToObject(parsed.headers);
    let body = parsed.body;
    if (parsed.method !== "GET" && parsed.method !== "HEAD" && body && !hasHeader(headers, "content-type")) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }

    lastReqMeta = { method: parsed.method, url: url, raw: rawReq.value };

    // 写历史（发送即记录）
    addHistory({ id: String(Date.now()) + Math.random().toString(36).slice(2, 7), ts: Date.now(), method: parsed.method, url: url, raw: rawReq.value });

    setStatus("正在发送 " + parsed.method + " " + escapeHtml(url) + " …");
    $("btnSend").disabled = true;

    chrome.runtime.sendMessage(
      { type: "jw-send", payload: { method: parsed.method, url: url, headers: headers, body: body } },
      (resp) => {
        $("btnSend").disabled = false;
        if (chrome.runtime.lastError) {
          setStatus('<span class="bad">发送失败：</span>' + escapeHtml(chrome.runtime.lastError.message));
          return;
        }
        if (!resp || !resp.ok) {
          setStatus('<span class="bad">发送失败：</span>' + escapeHtml(resp && resp.error || "未知错误"));
          return;
        }
        lastResp = resp;
        lastResp.method = parsed.method;
        renderResp(true);
      }
    );
  }

  // ---------- 渲染响应 ----------
  function renderResp(reDecode) {
    if (!lastResp) return;
    const r = lastResp;

    if (!r.bodyText || reDecode) {
      if (r.bodyBase64 != null) {
        const manual = charsetSel.value;
        const ct = manual === "auto" ? r.contentType : (r.contentType || "") + "; charset=" + manual;
        r.bodyText = window.JWEncoding.decodeBody(r.bodyBase64, ct);
      }
    }
    const decoded = r.bodyText || { text: "", encoding: "utf-8" };
    const text = decoded.text || "";
    const statusClass = r.status >= 200 && r.status < 400 ? "ok" : "bad";

    let extra = "";
    if (decoded.encoding) extra += " · 编码 " + decoded.encoding;
    if (decoded.note) extra += " · " + escapeHtml(decoded.note);
    setStatus(
      '<span class="' + statusClass + '">' + r.status + " " + escapeHtml(r.statusText || "") + "</span>" +
      " · " + escapeHtml(r.method || "") + " · " + r.elapsedMs + "ms · " + formatBytes(text.length) + extra
    );

    $("rawView").querySelector("code").textContent = text;
    const fmt = window.JWFormat.detectAndFormat(text);
    $("prettyView").querySelector("code").textContent = fmt.text || "(空响应)";

    const iframe = $("previewView");
    // 注入一个自适应样式：图片/表格不撑爆、长串断行、横向永不出滚动条
    const fitCss = "<style>html,body{max-width:100%;overflow-x:hidden;word-break:break-word;overflow-wrap:anywhere}"
      + "img,video,table,pre{max-width:100%!important;height:auto}"
      + "pre{white-space:pre-wrap!important}</style>";
    let previewHtml;
    if (fmt.kind === "html") {
      // 把自适应样式插到 <head> 里（没有 head 就放最前）
      if (/<head[\s>]/i.test(text)) previewHtml = text.replace(/<head([^>]*)>/i, "<head$1>" + fitCss);
      else previewHtml = fitCss + text;
    } else {
      previewHtml = fitCss + "<pre style='font:12px/1.6 Consolas,monospace;padding:10px;margin:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere'>" + escapeHtml(fmt.text || text) + "</pre>";
    }
    iframe.srcdoc = previewHtml;

    applyView();
  }

  function applyView() {
    ["prettyView", "rawView", "previewView"].forEach((id) => $(id).classList.add("hidden"));
    $(currentView === "pretty" ? "prettyView" : currentView === "raw" ? "rawView" : "previewView").classList.remove("hidden");
  }

  // ---------- 导出 ----------
  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 100);
  }
  function stamp() {
    const d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "-" + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function buildResponseDump() {
    if (!lastResp) return null;
    const r = lastResp;
    const decoded = r.bodyText || { text: "" };
    let head = "HTTP/1.1 " + r.status + " " + (r.statusText || "") + "\r\n";
    Object.keys(r.headers || {}).forEach((k) => { head += k + ": " + r.headers[k] + "\r\n"; });
    head += "\r\n";
    return head + (decoded.text || "");
  }

  // ---------- 统一导出：范围 x 格式 ----------
  const exportRange = $("exportRange");
  const exportFormat = $("exportFormat");

  function currentReqRaw() { return lastReqMeta ? lastReqMeta.raw : rawReq.value; }

  function respSnapshot() {
    if (!lastResp) return null;
    const r = lastResp;
    const decoded = r.bodyText || { text: "" };
    return {
      status: r.status,
      statusText: r.statusText || "",
      headers: r.headers || {},
      body: decoded.text || "",
      encoding: decoded.encoding || "",
      elapsedMs: r.elapsedMs || 0,
      finalUrl: r.finalUrl || "",
      method: r.method || ""
    };
  }

  function escAttr(s) { return escapeHtml(s); }

  function toTxt(range) {
    const parts = [];
    if (range === "req" || range === "both") parts.push("===== REQUEST =====\r\n" + currentReqRaw());
    if (range === "resp" || range === "both") {
      const r = respSnapshot();
      if (!r) return null;
      let head = "HTTP/1.1 " + r.status + " " + r.statusText + "\r\n";
      Object.keys(r.headers).forEach((k) => { head += k + ": " + r.headers[k] + "\r\n"; });
      parts.push("===== RESPONSE =====\r\n" + head + "\r\n" + r.body);
    }
    return parts.join("\r\n\r\n");
  }

  function toJson(range) {
    const obj = { exportedAt: new Date().toISOString() };
    if (range === "req" || range === "both") {
      const p = window.JWParse.parseRaw(currentReqRaw());
      obj.request = { method: p.method, target: p.target, version: p.version,
        headers: p.headers.reduce((a, h) => (a[h.name] = h.value, a), {}), body: p.body, raw: currentReqRaw() };
    }
    if (range === "resp" || range === "both") {
      const r = respSnapshot();
      if (!r) return null;
      obj.response = r;
    }
    return JSON.stringify(obj, null, 2);
  }

  function toHtml(range) {
    const parts = [];
    parts.push("<!doctype html><html><head><meta charset='utf-8'><title>靖位 Repeater 导出</title>");
    parts.push("<style>body{font-family:-apple-system,'Microsoft YaHei',sans-serif;max-width:1000px;margin:20px auto;padding:0 16px;color:#1e2329;line-height:1.6}"
      + "h2{border-left:4px solid #1f6feb;padding-left:8px;margin-top:28px}"
      + "pre{background:#f6f8fa;padding:12px;border-radius:8px;overflow:auto;white-space:pre-wrap;word-break:break-word}"
      + "table{border-collapse:collapse;width:100%;margin:8px 0}"
      + "th,td{border:1px solid #d0d7de;padding:4px 8px;font-size:13px;text-align:left;word-break:break-all}"
      + "th{background:#f2f4f7}"
      + ".badge{display:inline-block;background:#1a7f37;color:#fff;border-radius:6px;padding:1px 8px;font-size:12px}</style></head><body>");
    parts.push("<h1>靖位 Repeater 导出</h1><p style='color:#6a737d'>导出时间：" + new Date().toLocaleString() + "</p>");
    if (range === "req" || range === "both") {
      parts.push("<h2>请求</h2><pre>" + escapeHtml(currentReqRaw()) + "</pre>");
    }
    if (range === "resp" || range === "both") {
      const r = respSnapshot();
      if (!r) return null;
      parts.push("<h2>响应</h2>");
      parts.push("<p><span class='badge'>" + r.status + " " + escapeHtml(r.statusText) + "</span> &nbsp;编码：" + escapeHtml(r.encoding) + " &nbsp;耗时：" + r.elapsedMs + "ms</p>");
      parts.push("<h3 style='font-size:14px;margin:14px 0 6px'>响应头</h3><table><tr><th>名称</th><th>值</th></tr>");
      Object.keys(r.headers).forEach((k) => { parts.push("<tr><td>" + escapeHtml(k) + "</td><td>" + escapeHtml(r.headers[k]) + "</td></tr>"); });
      parts.push("</table>");
      const fmt = window.JWFormat.detectAndFormat(r.body || "");
      if (fmt.kind === "html") {
        parts.push("<h3 style='font-size:14px;margin:14px 0 6px'>响应正文（渲染）</h3>");
        parts.push("<iframe sandbox='allow-same-origin' style='width:100%;height:420px;border:1px solid #d0d7de;border-radius:8px' srcdoc=\"" + escAttr(r.body) + "\"></iframe>");
        parts.push("<h3 style='font-size:14px;margin:14px 0 6px'>响应正文（源码）</h3><pre>" + escapeHtml(r.body) + "</pre>");
      } else {
        parts.push("<h3 style='font-size:14px;margin:14px 0 6px'>响应正文</h3><pre>" + escapeHtml(fmt.text || r.body) + "</pre>");
      }
    }
    parts.push("</body></html>");
    return parts.join("\n");
  }

  $("btnExport").addEventListener("click", () => {
    const range = exportRange.value;
    const format = exportFormat.value;
    if ((range === "resp" || range === "both") && !lastResp) {
      setStatus('<span class="bad">还没有响应可导出</span>，先发送一次'); return;
    }
    const base = (range === "req" ? "request-" : range === "resp" ? "response-" : "exchange-") + stamp();
    if (format === "txt") {
      const c = toTxt(range);
      download(base + ".txt", c, "text/plain;charset=utf-8");
    } else if (format === "json") {
      const c = toJson(range);
      download(base + ".json", c, "application/json;charset=utf-8");
    } else {
      const c = toHtml(range);
      download(base + ".html", c, "text/html;charset=utf-8");
    }
  });

  // ---------- 窗口尺寸/位置记忆（独立窗口模式）----------
  // 后台已监听 onBoundsChanged；这里再补一层：用户拖动缩放结束后主动回存，避免个别系统不触发事件。
  let saveTimer = null;
  function persistWindowBounds() {
    if (!chrome.windows || !chrome.windows.getCurrent) return;
    try {
      chrome.windows.getCurrent((win) => {
        if (chrome.runtime.lastError || !win) return;
        chrome.storage.local.set({ jw_window_state: { left: win.left, top: win.top, width: win.width, height: win.height } });
      });
    } catch (e) {}
  }
  window.addEventListener("resize", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistWindowBounds, 300);
  });

  // 启动
  loadHistory();
})();
