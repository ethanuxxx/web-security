// 購物車、優惠碼、票券金、訂單、禮券、員工身分（第 4 章 4.1、4.2；規格見 docs/model-site.md「第 4 章新增」）
// 靜態版沒有伺服器：以下函式代表伺服器端的處理，資料存在 localStorage（tix: 前綴）。
// 伺服器端「沒有檢查」的地方照規格保留，前端的檢查只寫在各頁面的表單處理裡。
var CREW_DOMAIN = "@tixcrew.example.com";
var EMAIL_MAX = 255;                 // users.email 欄位只存前 255 個字元
var BULK_MIN = 3000;                 // 滿 NT$3,000 九折（只在加入購物車時判斷）
var GIFT_VALUE = 300;                // 電子禮券面額
var TICKET_NAME = {full: "全票", student: "學生票"};
var CREDIT_START = {alice: 1000};    // users.credit 初始值；其他帳號 0

function priceNum(s) { return parseInt(String(s).replace(/[^\d]/g, ""), 10) || 0; }
function money(n) {
  var s = "NT$ " + Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n < 0 ? "−" + s : s;
}
function qtyText(n) { return n < 0 ? "−" + Math.abs(n) : String(n); }   // 負數用「−」，和金額一致
function isCrew(u) { return emailOf(u).toLowerCase().slice(-CREW_DOMAIN.length) === CREW_DOMAIN; }
// 變體端點（/account/email/direct、/account/email/pending）寫入 email 時，資料庫只存前 255 個字元
function saveEmail(u, v) { store.set("email:" + u, String(v).slice(0, EMAIL_MAX)); }

function creditOf(u) { return store.get("credit:" + u, has(CREDIT_START, u) ? CREDIT_START[u] : 0); }
function setCredit(u, v) { store.set("credit:" + u, v); }

// 購物車：{items: [{itemId, kind: "ticket"|"giftcard", eventId, ticket, quantity}], bulk: 是否已給滿額折扣, coupons: [碼…], last: 上一個套用的碼}
function cartOf(u) {
  var c = store.get("cart:" + u, null) || {};
  return {items: c.items || [], bulk: !!c.bulk, coupons: c.coupons || [], last: c.last || null};
}
function saveCart(u, c) { store.set("cart:" + u, c); }
function unitPrice(it) {
  if (it.kind === "giftcard") return GIFT_VALUE;
  var e = EVENTS[it.eventId];   // 伺服器端依 eventId 查票價
  return e ? priceNum(it.ticket === "student" ? e.student : e.price) : 0;
}
function itemName(it) {
  if (it.kind === "giftcard") return "電子禮券";
  var e = EVENTS[it.eventId];
  return e ? e.title : "活動 " + it.eventId;
}
function itemType(it) { return it.kind === "giftcard" ? "面額 " + money(GIFT_VALUE) : (TICKET_NAME[it.ticket] || it.ticket); }
function subtotalOf(items) { return items.reduce(function (s, it) { return s + unitPrice(it) * it.quantity; }, 0); }
// 依序算出折扣明細：滿額折扣在前，優惠碼依套用順序，每個碼以當下的金額計算
function priceLines(c) {
  var sub = subtotalOf(c.items), run = sub, lines = [];
  if (c.bulk) { var b = run - Math.round(run * 9 / 10); lines.push({label: "滿額折扣（滿 " + money(BULK_MIN) + " 九折）", amount: -b, kind: "bulk"}); run -= b; }
  c.coupons.forEach(function (code) {
    var d = 0;
    if (code === "WELCOME5") d = Math.min(500, Math.max(run, 0));
    else if (code === "NEWS30") d = Math.max(run, 0) - Math.round(Math.max(run, 0) * 7 / 10);   // 當下金額為負時不折（不變成加價）
    else if (code === "SPRING10") d = Math.max(run, 0) - Math.round(Math.max(run, 0) * 9 / 10);
    lines.push({label: "優惠碼 " + code + "（" + COUPONS[code] + "）", amount: -d, kind: "coupon"});
    run -= d;
  });
  return {subtotal: sub, lines: lines, total: run};
}
var COUPONS = {WELCOME5: "折 NT$ 500", NEWS30: "七折", SPRING10: "九折"};   // SPRING10 每個帳號限用一次

// POST /cart：伺服器照收 quantity（不檢查上限與正負）；同一場活動同一票種併成一列
function addToCart(u, eventId, ticket, quantity) {
  var c = cartOf(u), q = parseInt(quantity, 10);
  if (!has(EVENTS, String(eventId)) || !has(TICKET_NAME, ticket) || isNaN(q)) return "參數錯誤";
  var line = null;
  c.items.forEach(function (it) { if (it.kind === "ticket" && String(it.eventId) === String(eventId) && it.ticket === ticket) line = it; });
  if (line) line.quantity += q;
  else c.items.push({itemId: nextItemId(c), kind: "ticket", eventId: Number(eventId), ticket: ticket, quantity: q});
  c.items = c.items.filter(function (it) { return it.quantity !== 0; });
  if (subtotalOf(c.items) >= BULK_MIN) c.bulk = true;   // 只在加入時判斷門檻
  saveCart(u, c);
  return "";
}
function addGiftcard(u) {
  var c = cartOf(u), line = null;
  c.items.forEach(function (it) { if (it.kind === "giftcard") line = it; });
  if (line) line.quantity += 1;
  else c.items.push({itemId: nextItemId(c), kind: "giftcard", quantity: 1});
  if (subtotalOf(c.items) >= BULK_MIN) c.bulk = true;
  saveCart(u, c);
}
function nextItemId(c) { return c.items.reduce(function (m, it) { return Math.max(m, it.itemId); }, 0) + 1; }
// POST /cart/remove：移出後不重新判斷滿額折扣
function removeFromCart(u, itemId) {
  var c = cartOf(u);
  c.items = c.items.filter(function (it) { return String(it.itemId) !== String(itemId); });
  saveCart(u, c);
}
// POST /cart/coupon：WELCOME5、NEWS30 只比對「上一個套用的碼」；SPRING10 每個帳號限用一次，
// 檢查「用過沒有」與記錄「已使用」分開（中間是 race window），done(訊息) 在處理完時呼叫
var RACE_WINDOW_MS = 400;
function applyCoupon(u, code, done) {
  code = String(code || "").trim().toUpperCase();
  if (!has(COUPONS, code)) { done("優惠碼無效"); return; }
  if (!cartOf(u).items.length) { done("購物車是空的"); return; }
  if (code === "SPRING10") {
    if (store.get("used:SPRING10:" + u, false)) { done("優惠碼 SPRING10 每個帳號限用一次，你已經用過了"); return; }
    setTimeout(function () {                       // 檢查通過後才套用折扣、記錄已使用
      var c = cartOf(u); c.coupons.push(code); c.last = code; saveCart(u, c);
      store.set("used:SPRING10:" + u, true);
      done("已套用優惠碼 SPRING10");
    }, RACE_WINDOW_MS);
    return;
  }
  var c = cartOf(u);
  if (c.last === code) { done("優惠碼 " + code + " 已套用"); return; }   // 只擋連續套用同一個碼
  c.coupons.push(code); c.last = code; saveCart(u, c);
  done("已套用優惠碼 " + code);
}

// 訂單：{orderId, items, subtotal, lines, total, charged, paid, via}
function ordersOf(u) { return store.get("orders:" + u, []); }
function nextOrderId() { var n = store.get("orderSeq", 1008); store.set("orderSeq", n + 1); return String(n); }
function findOrder(u, id) { var o = null; ordersOf(u).forEach(function (x) { if (x.orderId === String(id)) o = x; }); return o; }
// 把目前購物車變成訂單（禮券在這時產生兌換碼），清空購物車
function cartToOrder(u, charged, paid, via) {
  var c = cartOf(u), p = priceLines(c), codes = [];
  c.items.forEach(function (it) { if (it.kind === "giftcard") for (var i = 0; i < it.quantity; i++) codes.push(newGiftcode()); });
  var o = {orderId: nextOrderId(), items: c.items, subtotal: p.subtotal, lines: p.lines, total: p.total,
    charged: charged, paid: paid, via: via, giftcodes: codes};
  var list = ordersOf(u); list.push(o); store.set("orders:" + u, list);
  saveCart(u, {items: [], bulk: false, coupons: [], last: null});
  if (codes.length) sendMail(u, "電子禮券兌換碼", "感謝購買電子禮券（面額 " + money(GIFT_VALUE) + "）。兌換碼：" + codes.join("、"), "giftcards.html");
  return o;
}
function newGiftcode() {
  var a = new Uint8Array(4), v = "GC-";
  (window.crypto || window.msCrypto).getRandomValues(a);
  a.forEach(function (x) { v += ("0" + x.toString(16)).slice(-2).toUpperCase(); });
  var g = store.get("giftcodes", {}); g[v] = false; store.set("giftcodes", g);
  return v;
}
// POST /account/giftcard：兌換碼入帳 NT$300，同一個碼只能用一次
function redeemGiftcard(u, code) {
  code = String(code || "").trim().toUpperCase();
  var g = store.get("giftcodes", {});
  if (!has(g, code)) return "兌換碼無效";
  if (g[code]) return "這組兌換碼已經用過了";
  g[code] = true; store.set("giftcodes", g);
  setCredit(u, creditOf(u) + GIFT_VALUE);
  return "已兌換，票券金增加 " + money(GIFT_VALUE) + "，目前餘額 " + money(creditOf(u));
}
// 訂單明細表（確認頁共用）
function orderTable(o) {
  var h = '<table class="tbl cart"><thead><tr><th>項目</th><th>票種</th><th class="n">單價</th><th class="n">數量</th><th class="n">小計</th></tr></thead><tbody>';
  o.items.forEach(function (it) {
    h += "<tr><td>" + esc(itemName(it)) + "</td><td>" + esc(itemType(it)) + '</td><td class="n">' + money(unitPrice(it)) +
      '</td><td class="n">' + qtyText(it.quantity) + '</td><td class="n">' + money(unitPrice(it) * it.quantity) + "</td></tr>";
  });
  return h + "</tbody></table>";
}
function esc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
