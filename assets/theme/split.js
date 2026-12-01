/* 節頁的對照模式：按 L，左邊正文、右邊該堂授課頁（投影片），再按 L 或 Esc 離開。
 * 只在屬於某一堂課的節頁載入（資料在 #sm-split-data：授課頁網址、節 id、每張投影片在正文裡的錨點元素 id 與頁碼）。
 * 右邊是 <iframe src="present/<堂>/?embed=1#sec-<節>">；授課頁在內嵌模式下把離開的動作用 postMessage 交回這裡。
 * 沒有這支程式時，節頁照常運作。 */
(function () {
  "use strict";
  var d = document, body = d.body;
  var dataEl = d.getElementById("sm-split-data");
  var shell = d.querySelector(".sm-shell");
  var article = d.querySelector(".sm-article");
  if (!dataEl || !shell || !article) return;
  var data;
  try { data = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var anchors = data.anchors || [];   // [[錨點元素 id, 頁碼], ...]，依錨點在正文裡的位置排序；id 為 "" 是正文開頭
  var DW = 1280, DH = 800;          // 授課頁的設計視窗；iframe 固定這個大小，再等比縮放進右半邊
  var FOLLOW = 0.35;                // 左邊視窗上方 35% 的位置，算「目前錨點」
  var on = false, pane = null, frame = null, ready = false, pending = 0, lastKey = -2, savedY = 0, tick = 0;
  var origin = location.origin === "null" ? "*" : location.origin;

  function setUrl(flag) {
    try {
      var u = new URL(location.href);
      if (flag) u.searchParams.set("l", "1"); else u.searchParams.delete("l");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (e) { /* ignore */ }
  }

  function fitFrame() {
    if (!pane || !frame) return;
    var r = shell.getBoundingClientRect();      // 右邊與左邊上下對齊
    pane.style.top = r.top + "px";
    pane.style.height = r.height + "px";
    var w = pane.clientWidth, h = pane.clientHeight;
    var s = Math.min(w / DW, h / DH);
    frame.style.transform = "scale(" + s + ")";
    frame.style.left = Math.max(0, (w - DW * s) / 2) + "px";
    frame.style.top = Math.max(0, (h - DH * s) / 2) + "px";
  }

  function send(n) {
    if (!ready) { pending = n; return; }
    try { frame.contentWindow.postMessage({ type: "lecture-embed", action: "goto", sec: data.sec, n: n }, origin); } catch (e) { /* ignore */ }
  }

  /* 目前錨點：左邊視窗上方 FOLLOW 處之上最後一個錨點（每張投影片在正文裡對應的元素：有 show 是第一個 show，否則是 heading）的索引；
   * 第一個錨點之前是 -1（封面）；捲到底時，視窗裡看得到的錨點都算已過 */
  function currentKey() {
    var r = shell.getBoundingClientRect();
    var bottom = shell.scrollTop + shell.clientHeight >= shell.scrollHeight - 2;
    var line = bottom ? r.bottom : r.top + r.height * FOLLOW;
    var key = -1;
    anchors.forEach(function (a, i) {
      if (!a[0]) { if (shell.scrollTop > 0) key = i; return; }   // 正文開頭的錨點：離開頁首就算捲過（頁首是封面）
      var el = d.getElementById(a[0]);
      if (el && el.getClientRects().length && el.getBoundingClientRect().top <= line) key = i;
    });
    return key;
  }

  /* 目前錨點沒變就不動（右邊手動翻頁不會被拉回）；往回捲也照錨點往回跳 */
  function sync() {
    tick = 0;
    if (!on) return;
    var key = currentKey();
    if (key === lastKey) return;
    lastKey = key;
    send(key < 0 ? 1 : anchors[key][1]);
  }

  function onScroll() { if (!tick) tick = requestAnimationFrame(sync); }

  function enter() {
    if (on) return;
    on = true; ready = false; pending = 0;
    var topH = (d.querySelector(".sm-top") || { offsetHeight: 0 }).offsetHeight;
    savedY = window.scrollY;
    var anchor = null, delta = 0;     // 進入前視窗頂端的那段正文，進入後在左邊也留在視窗頂端
    if (savedY > 0) {
      [].slice.call(article.children).some(function (c) {
        var r = c.getBoundingClientRect();
        if (r.bottom > topH + 4) { anchor = c; delta = r.top - topH; return true; }
        return false;
      });
    }
    body.classList.add("sm-lec");
    pane = d.createElement("div");
    pane.className = "sm-lec-pane";
    frame = d.createElement("iframe");
    frame.className = "sm-lec-frame";
    frame.setAttribute("title", "授課投影片");
    frame.setAttribute("allow", "fullscreen");
    frame.width = DW; frame.height = DH;
    frame.addEventListener("load", function () { ready = true; if (pending) { var n = pending; pending = 0; send(n); } });
    frame.src = data.present + "?embed=1#sec-" + data.sec;
    pane.appendChild(frame);
    body.appendChild(pane);
    fitFrame();
    shell.setAttribute("tabindex", "-1");
    shell.scrollTop = anchor ? shell.scrollTop + anchor.getBoundingClientRect().top - shell.getBoundingClientRect().top - delta : 0;
    shell.addEventListener("scroll", onScroll);
    setUrl(true);
    shell.focus({ preventScroll: true });
    if (!shell.scrollTop) lastKey = -1;          // 在頁首：右邊開在封面，開始捲動後才跳到目前錨點（第一張不會被跳過）
    else { lastKey = -2; sync(); }               // 從頁面中段進來（含 ?l=1 重新整理）：右邊直接開在目前錨點的那一頁
  }

  function leave() {
    if (!on) return;
    on = false;
    shell.removeEventListener("scroll", onScroll);
    shell.removeAttribute("tabindex");
    if (pane) pane.remove();
    pane = frame = null;
    body.classList.remove("sm-lec");
    window.scrollTo(0, savedY);
    setUrl(false);
  }

  d.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
    if (e.key === "l" || e.key === "L") { if (on) leave(); else enter(); e.preventDefault(); }
    else if (e.key === "Escape" && on) { leave(); e.preventDefault(); }
  });

  window.addEventListener("message", function (e) {
    var m = e.data;
    if (!on || !frame || e.source !== frame.contentWindow || !m || m.type !== "lecture-embed") return;
    if (m.action === "exit") leave();
  });
  window.addEventListener("resize", fitFrame);

  if (/(^|[?&])l=1(&|$)/.test(location.search)) enter();
})();
