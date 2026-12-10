// 响应正文格式识别与美化：JSON / XML / HTML（含简易美化）/ 纯文本
(function (root) {
  "use strict";

  function looksLikeJson(s) {
    const t = s.trim();
    if (!t) return false;
    const c = t[0];
    if (c !== "{" && c !== "[") return false;
    try { JSON.parse(t); return true; } catch (e) { return false; }
  }

  function looksLikeXml(s) {
    const t = s.trim();
    return /^<\?xml[\s>]/i.test(t) || /^<[a-zA-Z][\s\S]*>/.test(t) && !looksLikeHtml(s);
  }

  function looksLikeHtml(s) {
    const t = s.trim();
    return /^<!doctype html/i.test(t) || /<html[\s>]/i.test(t) || /<head[\s>]/i.test(t) || /<body[\s>]/i.test(t);
  }

  function prettyJson(s) {
    try { return JSON.stringify(JSON.parse(s), null, 2); }
    catch (e) { return s; }
  }

  // 轻量 XML/HTML 缩进美化：只在标签之间换行缩进，文本内容保持原样
  function prettyMarkup(s, keepVoid) {
    const voidTags = new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]);
    // 规范化：标签之间的空白压缩；保留 <pre>,<textarea>,<script>,<style> 内容
    const tokens = [];
    const re = /<!--[\s\S]*?-->|<![^>]*>|<[^>]+>|[^<]+/g;
    let m;
    while ((m = re.exec(s)) !== null) tokens.push(m[0]);
    let depth = 0;
    const pad = (n) => "  ".repeat(Math.max(0, n));
    const out = [];
    const rawUntil = [];
    for (let raw of tokens) {
      if (rawUntil.length) {
        out.push(raw);
        const close = "</" + rawUntil[rawUntil.length - 1] + ">";
        if (raw.toLowerCase().indexOf(close) !== -1) rawUntil.pop();
        continue;
      }
      if (!raw.trim()) continue;
      if (raw[0] !== "<") {
        // 文本节点
        out.push(pad(depth) + raw.trim());
        continue;
      }
      if (/^<!--/.test(raw) || /^<!/.test(raw)) {
        out.push(pad(depth) + raw);
        continue;
      }
      const isClose = /^<\//.test(raw);
      const isSelf = /\/>\s*$/.test(raw);
      const nameMatch = raw.match(/^<\/?([a-zA-Z0-9:-]+)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : "";
      if (isClose) {
        depth = Math.max(0, depth - 1);
        out.push(pad(depth) + raw);
      } else {
        out.push(pad(depth) + raw);
        if (!isSelf && !(keepVoid && voidTags.has(name))) {
          depth++;
          if (["pre","textarea","script","style"].indexOf(name) !== -1) rawUntil.push(name);
        }
      }
    }
    return out.join("\n");
  }

  // 检测格式并返回 { kind, text }
  function detectAndFormat(text) {
    if (looksLikeJson(text)) return { kind: "json", text: prettyJson(text) };
    if (looksLikeHtml(text)) return { kind: "html", text: prettyMarkup(text, false) };
    if (looksLikeXml(text)) return { kind: "xml", text: prettyMarkup(text, true) };
    return { kind: "text", text: text };
  }

  root.JWFormat = { detectAndFormat, looksLikeJson, looksLikeHtml, looksLikeXml, prettyJson, prettyMarkup };
})(typeof window !== "undefined" ? window : globalThis);
