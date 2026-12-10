// 后台：代发请求 + 管理独立窗口（可拖动/缩放/记忆位置）

// ---------- 窗口管理 ----------
const WIN_KEY = "jw_window_state";
const WIN_W_DEFAULT = 1100;
const WIN_H_DEFAULT = 760;

async function getWinState() {
  const s = await chrome.storage.local.get(WIN_KEY);
  return s[WIN_KEY] || null;
}
function saveWinState(pos) {
  return chrome.storage.local.set({ [WIN_KEY]: pos });
}

// 兜底：窗口太小或超出屏幕时修正
// 注意：service worker 里没有 screen 对象，屏幕尺寸需从已打开窗口推断或使用兜底常量。
async function getScreenSize() {
  try {
    // 优先用任意已打开窗口能推断出的屏幕范围（窗口坐标 + 尺寸 的边界）
    const wins = await chrome.windows.getAll({ populate: false });
    let maxRight = 0, maxBottom = 0;
    for (const w of wins) {
      if (typeof w.left === "number" && typeof w.width === "number") maxRight = Math.max(maxRight, w.left + w.width);
      if (typeof w.top === "number" && typeof w.height === "number") maxBottom = Math.max(maxBottom, w.top + w.height);
    }
    // 也参考屏幕信息接口（若可用）
    if (chrome.system && chrome.system.display && chrome.system.display.getInfo) {
      const displays = await chrome.system.display.getInfo();
      if (displays && displays.length) {
        const d = displays[0];
        if (d && d.workArea) return { availWidth: d.workArea.width, availHeight: d.workArea.height };
      }
    }
    if (maxRight > 0 && maxBottom > 0) return { availWidth: maxRight, availHeight: maxBottom };
  } catch (e) {}
  return { availWidth: 1920, availHeight: 1080 };
}

function clampToScreen(bounds, scr) {
  const availW = (scr && scr.availWidth) || 1920;
  const availH = (scr && scr.availHeight) || 1080;
  const maxW = availW - 40;
  const maxH = availH - 80;
  const width = Math.min(Math.max(bounds.width || WIN_W_DEFAULT, 640), maxW);
  const height = Math.min(Math.max(bounds.height || WIN_H_DEFAULT, 420), maxH);
  let left = bounds.left, top = bounds.top;
  if (left == null) left = Math.round((availW - width) / 2);
  if (top == null) top = Math.round((availH - height) / 2);
  left = Math.min(Math.max(left, 0), Math.max(0, availW - width));
  top = Math.min(Math.max(top, 0), Math.max(0, availH - height));
  return { left, top, width, height };
}

async function openRepeaterWindow() {
  const url = chrome.runtime.getURL("popup.html");
  // 已打开则聚焦
  const existing = await chrome.windows.getAll({ populate: true, windowTypes: ["normal", "popup"] });
  for (const win of existing) {
    const tab = (win.tabs || []).find((t) => t.url === url);
    if (tab) {
      await chrome.windows.update(win.id, { focused: true, drawAttention: true });
      await chrome.tabs.update(tab.id, { active: true });
      return;
    }
  }
  const saved = (await getWinState()) || {};
  const scr = await getScreenSize();
  const bounds = clampToScreen(saved, scr);
  await chrome.windows.create({
    url,
    type: "popup",
    focused: true,
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height
  });
}

chrome.action.onClicked.addListener(() => { openRepeaterWindow(); });

// 窗口被移动/缩放 -> 记下位置尺寸
chrome.windows.onBoundsChanged.addListener(async (win) => {
  const url = chrome.runtime.getURL("popup.html");
  const tabs = await chrome.tabs.query({ windowId: win.id });
  if (tabs.some((t) => t.url === url)) {
    saveWinState({ left: win.left, top: win.top, width: win.width, height: win.height });
  }
});

// ---------- 代发请求 ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "jw-send") {
    doSend(msg.payload).then(sendResponse).catch((e) =>
      sendResponse({ ok: false, error: String(e && e.message || e) })
    );
    return true;
  }
});

async function doSend(p) {
  const started = Date.now();
  const init = {
    method: p.method,
    headers: p.headers || {},
    redirect: "follow",
    credentials: "omit",
    cache: "no-store"
  };
  if (p.method !== "GET" && p.method !== "HEAD" && p.body) init.body = p.body;

  let res;
  try {
    res = await fetch(p.url, init);
  } catch (e) {
    return { ok: false, error: "请求失败：" + String(e && e.message || e) };
  }

  const buf = await res.arrayBuffer();
  const headers = {};
  res.headers.forEach((v, k) => { headers[k] = v; });

  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  const bodyText = btoa(bin);
  const contentType = headers["content-type"] || "";

  return {
    ok: true,
    status: res.status,
    statusText: res.statusText,
    finalUrl: res.url,
    redirected: res.redirected,
    headers,
    contentType,
    bodyBase64: bodyText,
    elapsedMs: Date.now() - started
  };
}
