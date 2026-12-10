// 原始 HTTP 报文解析：方法/路径/版本/头/体，以及 cookie 转 Authorization 等
(function (root) {
  "use strict";

  function normalizeNewlines(text) {
    return String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  // 解析原始请求报文 -> { method, target, version, headers:[{name,value}], body }
  function parseRaw(raw) {
    const text = normalizeNewlines(raw);
    const sep = text.indexOf("\n\n");
    const headPart = sep === -1 ? text : text.slice(0, sep);
    const body = sep === -1 ? "" : text.slice(sep + 2);

    const lines = headPart.split("\n");
    let i = 0;
    while (i < lines.length && lines[i].trim() === "") i++;
    const startLine = (lines[i] || "").trim();
    i++;

    const parts = startLine.split(/\s+/);
    let method = "GET", target = "/", version = "HTTP/1.1";
    if (parts.length >= 3) {
      method = parts[0].toUpperCase();
      target = parts[1];
      version = parts[2];
    } else if (parts.length === 2) {
      method = parts[0].toUpperCase();
      target = parts[1];
    } else if (parts.length === 1 && parts[0]) {
      target = parts[0];
    }

    const headers = [];
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const c = line.indexOf(":");
      if (c === -1) continue;
      headers.push({ name: line.slice(0, c).trim(), value: line.slice(c + 1).trim() });
    }
    return { method, target, version, headers, body };
  }

  function getHeader(headers, name) {
    const n = name.toLowerCase();
    const h = headers.find((x) => x.name.toLowerCase() === n);
    return h ? h.value : "";
  }

  // 拼绝对 URL：优先报文里的绝对 URL，否则用 Host 头 + https/http
  function buildUrl(parsed, schemeOverride) {
    const t = parsed.target;
    if (/^https?:\/\//i.test(t)) return t;
    let host = getHeader(parsed.headers, "host");
    if (!host) return null;
    const scheme = schemeOverride || "https";
    const path = t.startsWith("/") ? t : "/" + t;
    return scheme + "://" + host + path;
  }

  // 头列表 -> 对象（合并重复；去掉会被浏览器禁止/自动处理的头）
  function headersToObject(headers) {
    const skip = new Set([
      "host", "content-length", "connection", "accept-encoding",
      "transfer-encoding", "keep-alive", "proxy-connection", "upgrade",
      "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest", "sec-fetch-user"
    ]);
    const obj = {};
    for (const h of headers) {
      const k = h.name.trim();
      if (!k || skip.has(k.toLowerCase())) continue;
      if (/^cookie$/i.test(k)) { obj["Cookie"] = h.value; continue; }
      obj[k] = h.value;
    }
    return obj;
  }

  root.JWParse = { parseRaw, buildUrl, headersToObject, getHeader, normalizeNewlines };
})(typeof window !== "undefined" ? window : globalThis);
