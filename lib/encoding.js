// 编码修复：把错误解码产生的乱码按正确编码重新解读（重点：GBK/GB18030 <-> UTF-8）
(function (root) {
  "use strict";

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
    return bytes;
  }

  function decodeWith(bytes, label, fatal) {
    try {
      const dec = new TextDecoder(label, { fatal: !!fatal });
      return dec.decode(bytes);
    } catch (e) {
      return null;
    }
  }

  function hasCJK(s) { return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(s); }

  // 典型 Latin-1 乱码：出现大量 0x80-0xFF 区间的“Ã Â æ µ”类字符。
  // 若把字节按 utf-8 或 gb18030 严格解码能得到更合理文本，则纠正。
  function latinMojibakeScore(s) {
    let hi = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0x80 && c <= 0xff) hi++;
    }
    return hi;
  }
  function maybeFixLatinMojibake(bytes, declaredText) {
    const base = latinMojibakeScore(declaredText);
    if (base === 0) return null; // 纯 ASCII，无需纠正
    const cands = [];
    const u8 = decodeWith(bytes, "utf-8", true);
    if (u8 != null) cands.push({ text: u8, encoding: "utf-8" });
    const gb = decodeWith(bytes, "gb18030", true);
    if (gb != null && hasCJK(gb)) cands.push({ text: gb, encoding: "gb18030" });
    for (const c of cands) {
      const hi = latinMojibakeScore(c.text);
      const cjk = hasCJK(c.text);
      // 纠正条件：乱码字符大幅减少，或明确出现中文
      if (hi < base * 0.5 || (cjk && hi < base)) {
        return { text: c.text, encoding: c.encoding, note: "响应头声明与实际编码不符，已自动识别并修复乱码" };
      }
    }
    return null;
  }
  function hasReplacement(s) { return s.indexOf("\uFFFD") !== -1; }

  function charsetFromContentType(ct) {
    if (!ct) return null;
    const m = /charset\s*=\s*["']?([\w-]+)/i.exec(ct);
    return m ? m[1].toLowerCase() : null;
  }

  // 关键判定策略（按可信度从高到低）：
  // 1) 声明了 charset：先按声明严格解码，成功即采用（最可信）。
  // 2) 未声明或声明失败：UTF-8 严格解码（fatal）成功且无替换符 -> 就是 UTF-8。
  // 3) 否则尝试 GB18030 严格解码 -> 成功则是中文站点。
  // 4) 再退回宽松 UTF-8 / gb18030 里替换符最少的。
  function decodeBody(base64, contentType) {
    const bytes = base64ToBytes(base64);
    if (bytes.length === 0) return { text: "", encoding: "utf-8", note: "" };
    const declared = charsetFromContentType(contentType);

    // 1) 声明编码严格解；若声明解出的是典型 Latin-1 乱码而 GB18030 更干净，则纠正
    if (declared) {
      const s = decodeWith(bytes, declared, true);
      if (s != null) {
        const fixed = maybeFixLatinMojibake(bytes, s);
        if (fixed) return fixed;
        return { text: s, encoding: declared, note: "" };
      }
      const loose = decodeWith(bytes, declared, false);
      if (loose != null && !hasReplacement(loose)) return { text: loose, encoding: declared, note: "" };
    }

    // 2) UTF-8 严格
    const utf8Strict = decodeWith(bytes, "utf-8", true);
    if (utf8Strict != null) return { text: utf8Strict, encoding: "utf-8", note: "" };

    // 3) GB18030 严格（中文常见）
    const gbkStrict = decodeWith(bytes, "gb18030", true);
    if (gbkStrict != null && hasCJK(gbkStrict)) {
      return { text: gbkStrict, encoding: "gb18030", note: "内容疑似 GBK/GB18030 编码，已自动修复为中文" };
    }

    // 4) 兜底：宽松解码，挑替换符最少的
    const candidates = ["utf-8", "gb18030", "big5", "shift_jis"];
    let best = null;
    for (const label of candidates) {
      const s = decodeWith(bytes, label, false);
      if (s == null) continue;
      let bad = 0;
      for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0xfffd) bad++;
      if (!best || bad < best.bad) best = { text: s, encoding: label, bad };
    }
    if (!best) return { text: "", encoding: "utf-8", note: "无法解码" };
    return { text: best.text, encoding: best.encoding, note: "" };
  }

  // 手动：把已是字符串的“乱码”（UTF-8 被当 Latin-1 解）救回中文
  function repairMojibake(s) {
    if (!s) return s;
    try {
      const bytes = new Uint8Array(s.length);
      let ok = true;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c > 0xff) { ok = false; break; }
        bytes[i] = c;
      }
      if (ok) {
        const t = decodeWith(bytes, "utf-8", true);
        if (t && hasCJK(t)) return t;
      }
    } catch (e) {}
    return s;
  }

  root.JWEncoding = { decodeBody, charsetFromContentType, repairMojibake, hasCJK, decodeWith, base64ToBytes };
})(typeof window !== "undefined" ? window : globalThis);
