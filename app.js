import { firebaseConfig } from "./firebase-config.js";
import { esc, money, inWords, calc } from "./utils.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (s) => document.querySelector(s);
const GST_RATES = [0, 5, 12, 18, 28];
const gstOpts = (sel) => GST_RATES.map((g) => `<option value="${g}" ${+sel === g ? "selected" : ""}>${g}%</option>`).join("");

/* ---------- Firebase ---------- */
const configured = firebaseConfig && firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith("PASTE");
let auth, db;
if (configured) {
  const fbApp = initializeApp(firebaseConfig);
  auth = getAuth(fbApp);
  db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
}

/* ---------- State ---------- */
let user = null;
let settings = {};
let parts = [];
let bills = [];
let items = [];
let editingId = null;
let billNo = 1;
let editingPartId = null;
let currentBill = null;
let unsubs = [];
let settingsFilled = false;
const GST_KEY = "bikebill_gst";
let gstPref = true;
try { gstPref = localStorage.getItem(GST_KEY) !== "0"; } catch (e) { /* ignore */ }
let gstOn = gstPref;
// GST band ho to saare items ka GST 0 maano
const calcT = (list, disc) => calc(gstOn ? list : list.map((i) => ({ ...i, gst: 0 })), disc);

const col = (n) => collection(db, "users", user.uid, n);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtDate = (d) => {
  if (!d) return "";
  const [y, m, dd] = d.split("-");
  return `${dd}-${m}-${y}`;
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2400);
}

/* ---------- Auth ---------- */
const AUTH_ERR = {
  "auth/invalid-credential": "Email ya password galat hai",
  "auth/wrong-password": "Password galat hai",
  "auth/user-not-found": "Ye email registered nahi hai. 'Naya account banao' dabao",
  "auth/email-already-in-use": "Ye email pehle se registered hai. Login karo",
  "auth/weak-password": "Password kam se kam 6 akshar ka rakho",
  "auth/invalid-email": "Email sahi se likho",
  "auth/network-request-failed": "Internet check karo",
  "auth/too-many-requests": "Bahut try ho gaye, thodi der baad try karo"
};
const authMsg = (e) => ($("#authMsg").textContent = AUTH_ERR[e.code] || e.message);

if (!configured) {
  $("#authScreen").classList.remove("hidden");
  $("#cfgWarn").classList.remove("hidden");
} else {
  onAuthStateChanged(auth, (u) => {
    user = u;
    if (u) startApp();
    else stopApp();
  });
}

$("#btnLogin").onclick = async () => {
  $("#authMsg").textContent = "";
  if (!configured) return;
  try { await signInWithEmailAndPassword(auth, $("#authEmail").value.trim(), $("#authPass").value); } catch (e) { authMsg(e); }
};
$("#btnSignup").onclick = async () => {
  $("#authMsg").textContent = "";
  if (!configured) return;
  try { await createUserWithEmailAndPassword(auth, $("#authEmail").value.trim(), $("#authPass").value); } catch (e) { authMsg(e); }
};
$("#btnReset").onclick = async () => {
  const email = $("#authEmail").value.trim();
  if (!email) return ($("#authMsg").textContent = "Pehle email likho");
  try { await sendPasswordResetEmail(auth, email); $("#authMsg").textContent = ""; toast("Password reset ka link email pe bheja"); } catch (e) { authMsg(e); }
};
$("#btnLogout").onclick = () => signOut(auth);

function stopApp() {
  unsubs.forEach((u) => u());
  unsubs = [];
  settings = {}; parts = []; bills = []; settingsFilled = false;
  $("#app").classList.add("hidden");
  $("#authScreen").classList.remove("hidden");
}

function startApp() {
  $("#authScreen").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#whoami").textContent = "Login: " + user.email;
  $("#partGst").innerHTML = gstOpts(18);
  $("#setDefGst").innerHTML = gstOpts(18);
  $("#setLabGst").innerHTML = gstOpts(18);

  const err = (e) => console.error(e);
  unsubs.push(onSnapshot(doc(db, "users", user.uid, "settings", "shop"), (s) => {
    settings = s.data() || {};
    onSettings();
  }, err));
  unsubs.push(onSnapshot(col("parts"), (s) => {
    parts = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    renderParts();
    renderDatalist();
  }, err));
  unsubs.push(onSnapshot(col("bills"), (s) => {
    bills = s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.no || 0) - (a.no || 0));
    renderBills();
  }, err));
}

function onSettings() {
  $("#shopLabel").textContent = settings.shopName || "";
  if (!settingsFilled) {
    settingsFilled = true;
    $("#setShop").value = settings.shopName || "";
    $("#setAddr").value = settings.address || "";
    $("#setPhone").value = settings.phone || "";
    $("#setGstin").value = settings.gstin || "";
    $("#setUpi").value = settings.upi || "";
    $("#setNote").value = settings.note || "";
    $("#setLabName").value = settings.labName || "";
    $("#setLabAmt").value = settings.labAmt || "";
    $("#setDefGst").innerHTML = gstOpts(settings.defGst ?? 18);
    $("#setLabGst").innerHTML = gstOpts(settings.labGst ?? 18);
    if (!settings.shopName) {
      showTab("settings");
      toast("Pehle dukan ki details bharo");
    }
    resetForm();
  }
  if (!editingId) {
    billNo = (settings.lastBillNo || 0) + 1;
    $("#billNoLabel").textContent = billNo;
  }
}

$("#btnSaveSettings").onclick = () => {
  const data = {
    shopName: $("#setShop").value.trim(),
    address: $("#setAddr").value.trim(),
    phone: $("#setPhone").value.trim(),
    gstin: $("#setGstin").value.trim().toUpperCase(),
    upi: $("#setUpi").value.trim().replace(/\s+/g, ""),
    note: $("#setNote").value.trim(),
    defGst: +$("#setDefGst").value,
    labGst: +$("#setLabGst").value,
    labName: $("#setLabName").value.trim(),
    labAmt: +$("#setLabAmt").value || 0
  };
  if (!data.shopName) return toast("Dukan ka naam daalo");
  setDoc(doc(db, "users", user.uid, "settings", "shop"), data, { merge: true }).catch((e) => toast(e.message));
  toast("Save ho gaya");
};

/* ---------- Tabs ---------- */
const TITLES = { new: "Naya Bill", bills: "Purane Bills", parts: "Parts Catalog", settings: "Settings" };
function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("hidden", t.id !== "tab-" + name));
  document.querySelectorAll(".bottom button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $("#topTitle").textContent = editingId && name === "new" ? "Bill Edit" : TITLES[name];
  window.scrollTo(0, 0);
}
document.querySelectorAll(".bottom button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));

/* ---------- New bill form ---------- */
const blankPart = () => ({ kind: "part", name: "", qty: 1, rate: "", gst: settings.defGst ?? 18 });
const blankLabour = () => ({ kind: "labour", name: settings.labName || "Labour / Service charge", qty: 1, rate: settings.labAmt > 0 ? settings.labAmt : "", gst: settings.labGst ?? 18 });

function resetForm() {
  editingId = null;
  gstOn = gstPref;
  applyGst();
  items = [blankPart()];
  if (+settings.labAmt > 0) items.push(blankLabour());
  billNo = (settings.lastBillNo || 0) + 1;
  $("#billNoLabel").textContent = billNo;
  $("#billDate").value = today();
  ["custName", "custPhone", "bikeNo", "bikeModel", "discount"].forEach((id) => ($("#" + id).value = ""));
  $("#payMode").value = "Cash";
  $("#btnSaveBill").textContent = "Bill Save karo";
  renderItems();
}

function rowHTML(it, i) {
  if (it.kind === "part") {
    return `<div class="row" data-i="${i}">
      <input class="full" data-f="name" placeholder="Part ka naam type karo" value="${esc(it.name)}" autocomplete="off">
      <div class="grid4">
        <label>Qty<input data-f="qty" type="number" inputmode="decimal" min="0" value="${esc(it.qty)}"></label>
        <label>Rate ₹<input data-f="rate" type="number" inputmode="decimal" min="0" value="${esc(it.rate)}"></label>
        <label class="gst-f">GST<select data-f="gst">${gstOpts(it.gst)}</select></label>
        <div class="amt">Amount<b data-amt>0.00</b></div>
      </div>
      <button class="x" data-del title="Hatao">✕</button>
    </div>`;
  }
  return `<div class="row lab" data-i="${i}">
    <input class="full" data-f="name" placeholder="Kaam ka naam" value="${esc(it.name)}">
    <div class="grid3">
      <label>Amount ₹<input data-f="rate" type="number" inputmode="decimal" min="0" value="${esc(it.rate)}"></label>
      <label class="gst-f">GST<select data-f="gst">${gstOpts(it.gst)}</select></label>
      <div class="amt">Amount<b data-amt>0.00</b></div>
    </div>
    <button class="x" data-del title="Hatao">✕</button>
  </div>`;
}

function renderItems() {
  $("#partRows").innerHTML = items.map((it, i) => (it.kind === "part" ? rowHTML(it, i) : "")).join("");
  $("#labourRows").innerHTML = items.map((it, i) => (it.kind === "labour" ? rowHTML(it, i) : "")).join("");
  updateTotals();
}

function updateTotals() {
  document.querySelectorAll(".row").forEach((row) => {
    const it = items[+row.dataset.i];
    if (it) row.querySelector("[data-amt]").textContent = money((+it.qty || 0) * (+it.rate || 0));
  });
  const t = calcT(items, $("#discount").value);
  $("#totalsBox").innerHTML = `
    <div class="t"><span>Subtotal</span><span>₹ ${money(t.taxable)}</span></div>
    ${gstOn ? `<div class="t"><span>CGST</span><span>₹ ${money(t.cgst)}</span></div>` : ""}
    ${gstOn ? `<div class="t"><span>SGST</span><span>₹ ${money(t.sgst)}</span></div>` : ""}
    ${t.discount ? `<div class="t"><span>Discount</span><span>- ₹ ${money(t.discount)}</span></div>` : ""}
    ${Math.abs(t.round) > 0.004 ? `<div class="t"><span>Round off</span><span>${t.round > 0 ? "+" : "-"} ₹ ${money(Math.abs(t.round))}</span></div>` : ""}
    <div class="t grand"><span>Total</span><span>₹ ${money(t.grand)}</span></div>
    <div class="words">${inWords(t.grand)}</div>`;
}

function renderDatalist() {
  hideSugg();
}

function onItemInput(e) {
  const row = e.target.closest(".row");
  const f = e.target.dataset.f;
  if (!row || !f) return;
  const it = items[+row.dataset.i];
  it[f] = e.target.value;
  if (f === "name" && it.kind === "part") {
    const p = parts.find((p) => p.name.toLowerCase() === e.target.value.trim().toLowerCase());
    if (p) {
      it.rate = p.rate;
      it.gst = p.gst;
      row.querySelector('[data-f="rate"]').value = p.rate;
      row.querySelector('[data-f="gst"]').value = p.gst;
    }
  }
  if (f === "name" && it.kind === "part") showSugg(e.target);
  updateTotals();
}
function onItemClick(e) {
  const b = e.target.closest("[data-del]");
  if (!b) return;
  items.splice(+b.closest(".row").dataset.i, 1);
  if (!items.some((i) => i.kind === "part")) items.unshift(blankPart());
  renderItems();
}
["#partRows", "#labourRows"].forEach((s) => {
  $(s).addEventListener("input", onItemInput);
  $(s).addEventListener("click", onItemClick);
});
$("#discount").addEventListener("input", updateTotals);
$("#addPart").onclick = () => {
  const lastLab = items.findIndex((i) => i.kind === "labour");
  items.splice(lastLab === -1 ? items.length : lastLab, 0, blankPart());
  renderItems();
  const rows = document.querySelectorAll("#partRows .row");
  rows[rows.length - 1].querySelector("input").focus();
};
$("#addLabour").onclick = () => {
  items.push(blankLabour());
  renderItems();
  const rows = document.querySelectorAll("#labourRows .row");
  rows[rows.length - 1].querySelector('[data-f="rate"]').focus();
};
$("#btnClearBill").onclick = () => {
  if (confirm("Ye bill saaf kar du?")) { resetForm(); showTab("new"); }
};

/* ---------- Part suggestions + PC mode ---------- */
const PC_KEY = "bikebill_pcmode";
let pcMode = false;
try { pcMode = localStorage.getItem(PC_KEY) === "1"; } catch (e) { /* ignore */ }
const sugg = $("#sugg");
let suggIdx = -1;
let suggInput = null;
let suggList = [];

function applyPcMode() {
  $("#pcMode").checked = pcMode;
  $("#pcHint").classList.toggle("hidden", !pcMode);
}

function focusItem(i, f) {
  const el = document.querySelector(`.row[data-i="${i}"] [data-f="${f}"]`);
  if (el) { el.focus(); if (el.select) el.select(); }
}

function matchParts(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const starts = [], inc = [];
  for (const p of parts) {
    const n = p.name.toLowerCase();
    if (n === q) starts.unshift(p);
    else if (n.startsWith(q)) starts.push(p);
    else if (n.includes(q)) inc.push(p);
  }
  return [...starts, ...inc].slice(0, 6);
}

function hideSugg() {
  sugg.classList.add("hidden");
  suggIdx = -1;
  suggInput = null;
  suggList = [];
}

function showSugg(input) {
  const q = input.value.trim().toLowerCase();
  const list = matchParts(input.value);
  if (!list.length || (list.length === 1 && list[0].name.toLowerCase() === q)) { hideSugg(); return; }
  suggInput = input;
  suggList = list;
  suggIdx = pcMode ? 0 : -1;
  sugg.innerHTML = list.map((p, i) =>
    `<div class="sg ${i === suggIdx ? "on" : ""}" data-k="${i}"><span>${esc(p.name)}</span><b>₹${money(p.rate)}</b></div>`).join("");
  const r = input.getBoundingClientRect();
  sugg.style.left = r.left + "px";
  sugg.style.top = r.bottom + 4 + "px";
  sugg.style.width = r.width + "px";
  sugg.classList.remove("hidden");
}

function moveSugg(d) {
  const n = suggList.length;
  if (!n) return;
  suggIdx = suggIdx < 0 ? (d > 0 ? 0 : n - 1) : (suggIdx + d + n) % n;
  [...sugg.children].forEach((el, i) => el.classList.toggle("on", i === suggIdx));
}

function pickSugg(k) {
  const p = suggList[k];
  if (!p || !suggInput) return;
  const row = suggInput.closest(".row");
  const it = items[+row.dataset.i];
  it.name = p.name;
  it.rate = p.rate;
  it.gst = p.gst;
  suggInput.value = p.name;
  row.querySelector('[data-f="rate"]').value = p.rate;
  row.querySelector('[data-f="gst"]').value = p.gst;
  hideSugg();
  updateTotals();
}

function addPartRow(idx) {
  hideSugg();
  items.splice(idx + 1, 0, blankPart());
  renderItems();
  focusItem(idx + 1, "name");
}

// Khali part pe Enter: wo khali row hata do aur parts band karke aage badho
function finishParts(idx) {
  hideSugg();
  if (items.filter((i) => i.kind === "part").length > 1) {
    items.splice(idx, 1);
    renderItems();
  }
  const lab = items.findIndex((i) => i.kind === "labour");
  if (lab >= 0) focusItem(lab, "rate");
  else $("#addLabour").focus();
}

sugg.addEventListener("mousedown", (e) => {
  e.preventDefault();
  const el = e.target.closest(".sg");
  if (el && suggInput) pickSugg(+el.dataset.k);
});
$("#partRows").addEventListener("focusout", (e) => {
  if (e.target.dataset && e.target.dataset.f === "name") hideSugg();
});
window.addEventListener("scroll", hideSugg, true);

$("#partRows").addEventListener("keydown", (e) => {
  const f = e.target.dataset && e.target.dataset.f;
  const row = e.target.closest(".row");
  if (!f || !row) return;
  const idx = +row.dataset.i;

  if (f === "name" && !sugg.classList.contains("hidden")) {
    if (e.key === "ArrowDown") { e.preventDefault(); moveSugg(1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); moveSugg(-1); return; }
    if (e.key === "Escape") { e.preventDefault(); hideSugg(); return; }
    if ((e.key === "Enter" || e.key === "Tab") && suggIdx >= 0) {
      if (e.key === "Enter") e.preventDefault();
      pickSugg(suggIdx);
      if (e.key === "Enter" && pcMode) addPartRow(idx);
      return;
    }
  }

  if (e.key !== "Enter" || !pcMode) return;
  const it = items[idx];
  if (f === "name") {
    e.preventDefault();
    if (!String(it.name).trim()) return finishParts(idx);
    if (!(+it.rate > 0)) return focusItem(idx, "rate");
    return addPartRow(idx);
  }
  if (f === "qty" || f === "rate") {
    e.preventDefault();
    if (!(+it.rate > 0)) return focusItem(idx, "rate");
    return addPartRow(idx);
  }
});

$("#labourRows").addEventListener("keydown", (e) => {
  if (!pcMode || e.key !== "Enter") return;
  const f = e.target.dataset && e.target.dataset.f;
  const row = e.target.closest(".row");
  if (!f || !row) return;
  e.preventDefault();
  if (f === "name") focusItem(+row.dataset.i, "rate");
  else $("#discount").focus();
});
$("#discount").addEventListener("keydown", (e) => {
  if (pcMode && e.key === "Enter") { e.preventDefault(); $("#btnSaveBill").focus(); }
});

$("#pcMode").addEventListener("change", (e) => {
  pcMode = e.target.checked;
  try { localStorage.setItem(PC_KEY, pcMode ? "1" : "0"); } catch (err) { /* ignore */ }
  applyPcMode();
  if (pcMode) {
    const last = items.map((i, k) => (i.kind === "part" ? k : -1)).filter((k) => k >= 0).pop();
    if (last !== undefined) focusItem(last, "name");
  }
});
applyPcMode();

function applyGst() {
  $("#gstOn").checked = gstOn;
  $("#tab-new").classList.toggle("no-gst", !gstOn);
}
$("#gstOn").addEventListener("change", (e) => {
  gstOn = e.target.checked;
  gstPref = gstOn;
  try { localStorage.setItem(GST_KEY, gstOn ? "1" : "0"); } catch (err) { /* ignore */ }
  applyGst();
  updateTotals();
});
applyGst();

function saveBill() {
  if (!settings.shopName) { toast("Pehle Settings me dukan ka naam daalo"); showTab("settings"); return; }
  const valid = items.filter((i) => String(i.name).trim() && +i.rate > 0);
  if (!valid.length) return toast("Kam se kam ek item ka naam aur rate daalo");

  const clean = valid.map((i) => ({
    kind: i.kind, name: String(i.name).trim(), qty: i.kind === "labour" ? 1 : +i.qty || 1, rate: +i.rate || 0, gst: gstOn ? +i.gst || 0 : 0
  }));
  const t = calcT(clean, $("#discount").value);
  const data = {
    no: billNo,
    gstOn,
    date: $("#billDate").value || today(),
    shop: { name: settings.shopName, address: settings.address || "", phone: settings.phone || "", gstin: settings.gstin || "", upi: settings.upi || "", note: settings.note || "" },
    customer: { name: $("#custName").value.trim(), phone: $("#custPhone").value.trim(), bikeNo: $("#bikeNo").value.trim().toUpperCase(), bikeModel: $("#bikeModel").value.trim() },
    items: clean,
    discount: t.discount,
    payMode: $("#payMode").value,
    totals: t
  };

  const ref = editingId ? doc(db, "users", user.uid, "bills", editingId) : doc(col("bills"));
  const wasEditing = !!editingId;
  const fail = (e) => toast("Save nahi hua: " + e.message);
  setDoc(ref, { ...data, [wasEditing ? "updatedAt" : "createdAt"]: Date.now() }, { merge: true }).catch(fail);
  if (!wasEditing) {
    setDoc(doc(db, "users", user.uid, "settings", "shop"), { lastBillNo: billNo }, { merge: true }).catch(fail);
  }

  if ($("#saveParts").checked) {
    const known = new Set(parts.map((p) => p.name.toLowerCase()));
    clean.filter((i) => i.kind === "part" && !known.has(i.name.toLowerCase())).forEach((i) => {
      known.add(i.name.toLowerCase());
      const o = items.find((x) => String(x.name).trim().toLowerCase() === i.name.toLowerCase());
      setDoc(doc(col("parts")), { name: i.name, rate: i.rate, gst: o ? +o.gst || 0 : settings.defGst ?? 18 }).catch(fail);
    });
  }

  const saved = { id: ref.id, ...data };
  resetForm();
  openBill(saved);
  toast(wasEditing ? "Bill update ho gaya" : "Bill save ho gaya");
}
$("#btnSaveBill").onclick = saveBill;

/* ---------- Invoice ---------- */
function invoiceHTML(b) {
  const t = b.totals, c = b.customer || {}, s = b.shop || {};
  const upi = String(s.upi ?? settings.upi ?? "").trim();
  const gOn = b.gstOn !== false;
  const rows = b.items.map((i, n) => `<tr>
      <td>${n + 1}</td><td>${esc(i.name)}${i.kind === "labour" ? " (Labour)" : ""}</td>
      <td class="num">${i.kind === "labour" ? "-" : esc(i.qty)}</td><td class="num">${money(i.rate)}</td>
      ${gOn ? `<td class="num">${i.gst}%</td>` : ""}<td class="num">${money(i.qty * i.rate)}</td></tr>`).join("");
  return `<div class="inv">
    <div class="hd"><h3>${esc(s.name)}</h3>
      ${s.address ? `<div>${esc(s.address)}</div>` : ""}
      ${s.phone ? `<div>Phone: ${esc(s.phone)}</div>` : ""}
      ${gOn && s.gstin ? `<div>GSTIN: ${esc(s.gstin)}</div>` : ""}</div>
    <div class="ttl">${gOn && s.gstin ? "TAX INVOICE" : "BILL"}</div>
    <div class="meta">
      <div><b>Bill No:</b> ${esc(b.no)}<br><b>Date:</b> ${fmtDate(b.date)}<br><b>Payment:</b> ${esc(b.payMode)}</div>
      <div style="text-align:right"><b>${esc(c.name) || "Customer"}</b><br>${c.phone ? esc(c.phone) + "<br>" : ""}${c.bikeNo ? "Bike: " + esc(c.bikeNo) : ""}${c.bikeModel ? " (" + esc(c.bikeModel) + ")" : ""}</div>
    </div>
    <table><thead><tr><th>#</th><th>Detail</th><th class="num">Qty</th><th class="num">Rate</th>${gOn ? `<th class="num">GST</th>` : ""}<th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody></table>
    <table class="tt"><tbody>
      <tr><td>Subtotal</td><td class="num">₹ ${money(t.taxable)}</td></tr>
      ${gOn ? `<tr><td>CGST</td><td class="num">₹ ${money(t.cgst)}</td></tr>` : ""}
      ${gOn ? `<tr><td>SGST</td><td class="num">₹ ${money(t.sgst)}</td></tr>` : ""}
      ${t.discount ? `<tr><td>Discount</td><td class="num">- ₹ ${money(t.discount)}</td></tr>` : ""}
      ${Math.abs(t.round) > 0.004 ? `<tr><td>Round off</td><td class="num">${t.round > 0 ? "+" : "-"} ₹ ${money(Math.abs(t.round))}</td></tr>` : ""}
      <tr class="gt"><td>Total</td><td class="num">₹ ${money(t.grand)}</td></tr></tbody></table>
    <div class="words"><b>${inWords(t.grand)}</b></div>
    ${upi ? `<div class="pay"><div id="qrBox"></div><div>Scan karke <b>₹ ${money(t.grand)}</b> pay karo<br>UPI: ${esc(upi)}</div></div>` : ""}
    ${s.note ? `<div class="words">${esc(s.note)}</div>` : ""}
    <div class="foot"><span>Customer ke sign</span><span>${esc(s.name)}</span></div>
  </div>`;
}

function openBill(b) {
  currentBill = b;
  if (typeof resetPdfBtn === "function") resetPdfBtn();
  $("#invoice").innerHTML = invoiceHTML(b);
  drawQR(b);
  $("#modal").classList.remove("hidden");
  $("#modal").scrollTop = 0;
}
function drawQR(b, root = document) {
  const box = root.querySelector("#qrBox");
  if (!box || typeof QRCode === "undefined") return;
  const s = b.shop || {};
  const upi = String(s.upi ?? settings.upi ?? "").trim();
  const link = `upi://pay?pa=${upi}&pn=${encodeURIComponent(s.name || "")}&am=${(+b.totals.grand).toFixed(2)}&cu=INR&tn=${encodeURIComponent("Bill " + b.no)}`;
  new QRCode(box, { text: link, width: 120, height: 120, correctLevel: QRCode.CorrectLevel.M });
}
const closeModal = () => { $("#modal").classList.add("hidden"); resetPdfBtn(); };
$("#mClose").onclick = closeModal;
$("#mPrint").onclick = async () => {
  const b = currentBill;
  if (!b) return;
  document.getElementById("printArea")?.remove();
  const pa = document.createElement("div");
  pa.id = "printArea";
  pa.innerHTML = invoiceHTML(b);
  document.body.appendChild(pa);
  drawQR(b, pa);
  await new Promise((r) => setTimeout(r, 400));
  const done = () => { pa.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(() => { if (pa.isConnected && !document.hasFocus()) return; }, 0);
};

const loadScript = (src) => new Promise((res, rej) => {
  const s = document.createElement("script");
  s.src = src;
  s.onload = res;
  s.onerror = () => rej(new Error("load"));
  document.head.appendChild(s);
});

// PDF banao aur share karo (phone me share sheet: WhatsApp, Drive, Gmail...). Share na chale to download.
let pdfReady = null; // { file, blob, name, billId }
const resetPdfBtn = () => { pdfReady = null; const x = $("#mPDF"); x.disabled = false; x.textContent = "📄 PDF"; };
const downloadBlob = (blob, name) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

$("#mPDF").onclick = async () => {
  const b = currentBill;
  if (!b) return;
  const btn = $("#mPDF");
  // Step 2: PDF tayyar hai, ab seedha click par share (iPhone ko yahi chahiye)
  if (pdfReady) {
    const r = pdfReady;
    try {
      await navigator.share({ files: [r.file], title: r.name });
      resetPdfBtn();
    } catch (e) {
      if (e.name === "AbortError") return;
      downloadBlob(r.blob, r.name);
      toast("Share nahi chala, PDF download ho gayi");
      resetPdfBtn();
    }
    return;
  }
  btn.disabled = true;
  btn.textContent = "PDF ban raha hai...";
  let wrap;
  try {
    if (typeof html2pdf === "undefined") {
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js");
    }
    wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;left:0;top:0;z-index:-1;width:720px;box-sizing:border-box;background:#fff;padding:16px";
    wrap.innerHTML = invoiceHTML(b);
    document.body.appendChild(wrap);
    drawQR(b, wrap);
    await new Promise((r) => setTimeout(r, 600));
    const cust = b.customer?.name ? "-" + b.customer.name.replace(/[^\w\u0900-\u097F]+/g, "_") : "";
    const name = `Bill-${b.no}${cust}.pdf`;
    const blob = await html2pdf().set({
      margin: 8,
      filename: name,
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: {
        scale: 2, backgroundColor: "#ffffff", useCORS: true,
        scrollX: 0, scrollY: 0, x: 0, y: 0,
        windowWidth: 720, width: 720, height: wrap.scrollHeight, windowHeight: wrap.scrollHeight
      },
      pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".pay", ".foot", ".tt"] },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
    }).from(wrap).outputPdf("blob");
    const file = new File([blob], name, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      pdfReady = { file, blob, name };
      btn.disabled = false;
      btn.textContent = "📤 PDF Share karo";
      toast("PDF tayyar hai. Ab Share dabao");
      return;
    }
    downloadBlob(blob, name);
    toast("PDF download ho gaya");
  } catch (e) {
    toast("PDF nahi bana: " + (e.message === "load" ? "internet check karo" : e.message));
  } finally {
    if (wrap) wrap.remove();
    if (!pdfReady) { btn.disabled = false; btn.textContent = "📄 PDF"; }
  }
};
$("#mWA").onclick = () => {
  const b = currentBill, t = b.totals, c = b.customer || {};
  const upi = String(b.shop?.upi ?? settings.upi ?? "").trim();
  const lines = b.items.map((i) => `- ${i.name}${i.kind === "part" ? " x" + i.qty : ""}: ₹${money(i.qty * i.rate)}`);
  const text = [
    `*${b.shop.name}*`,
    `Bill No: ${b.no} | Date: ${fmtDate(b.date)}`,
    c.name ? `Customer: ${c.name}` : "",
    c.bikeNo ? `Bike: ${c.bikeNo}${c.bikeModel ? " (" + c.bikeModel + ")" : ""}` : "",
    "", ...lines, "",
    b.gstOn !== false ? `GST: ₹${money(t.gst ?? t.cgst + t.sgst)}` : "",
    t.discount ? `Discount: ₹${money(t.discount)}` : "",
    `*Total: ₹${money(t.grand)}*`,
    upi ? `Pay (UPI): ${upi}` : "",
    "", b.shop.note || "Dhanyavaad!"
  ].filter((l, i, a) => l !== "" || (a[i - 1] !== "" && i)).join("\n");
  let ph = (c.phone || "").replace(/\D/g, "");
  if (ph.length === 10) ph = "91" + ph;
  window.open(`https://wa.me/${ph}?text=${encodeURIComponent(text)}`, "_blank");
};
$("#mEdit").onclick = () => {
  const b = currentBill;
  if (!b || !b.id) return;
  editingId = b.id;
  gstOn = b.gstOn !== false;
  applyGst();
  billNo = b.no;
  items = b.items.map((i) => ({ ...i }));
  if (!items.some((i) => i.kind === "part")) items.unshift(blankPart());
  $("#billNoLabel").textContent = b.no;
  $("#billDate").value = b.date;
  $("#custName").value = b.customer?.name || "";
  $("#custPhone").value = b.customer?.phone || "";
  $("#bikeNo").value = b.customer?.bikeNo || "";
  $("#bikeModel").value = b.customer?.bikeModel || "";
  $("#discount").value = b.discount || "";
  $("#payMode").value = b.payMode || "Cash";
  $("#btnSaveBill").textContent = "Bill Update karo";
  renderItems();
  closeModal();
  showTab("new");
};
$("#mDel").onclick = () => {
  const b = currentBill;
  if (!b || !b.id) return;
  if (!confirm(`Bill #${b.no} hamesha ke liye hata du?`)) return;
  deleteDoc(doc(db, "users", user.uid, "bills", b.id)).catch((e) => toast(e.message));
  closeModal();
  toast("Bill hata diya");
};

/* ---------- Bills list ---------- */
function renderBills() {
  const q = $("#billSearch").value.trim().toLowerCase();
  const list = bills.filter((b) => !q || [b.customer?.name, b.customer?.bikeNo, b.customer?.phone, b.no].join(" ").toLowerCase().includes(q));
  const td = today();
  const sum = (f) => bills.filter(f).reduce((a, b) => a + (b.totals?.grand || 0), 0);
  $("#billSummary").innerHTML = `
    <div><small>Aaj ka (${bills.filter((b) => b.date === td).length} bill)</small><b>₹ ${money(sum((b) => b.date === td))}</b></div>
    <div><small>Is mahine ka</small><b>₹ ${money(sum((b) => (b.date || "").slice(0, 7) === td.slice(0, 7)))}</b></div>`;
  $("#billList").innerHTML = list.length
    ? list.map((b) => `<div class="item" data-id="${b.id}">
        <div class="l"><div class="n">#${b.no} · ${esc(b.customer?.name) || "Customer"}</div>
        <div class="s">${fmtDate(b.date)}${b.customer?.bikeNo ? " · " + esc(b.customer.bikeNo) : ""}</div></div>
        <div class="r">₹ ${money(b.totals?.grand)}</div></div>`).join("")
    : `<div class="empty">${bills.length ? "Kuch nahi mila" : "Abhi koi bill nahi hai"}</div>`;
}
$("#billSearch").addEventListener("input", renderBills);
$("#billList").addEventListener("click", (e) => {
  const it = e.target.closest(".item");
  if (it) openBill(bills.find((b) => b.id === it.dataset.id));
});

/* ---------- Parts catalog ---------- */
function clearPartForm() {
  editingPartId = null;
  $("#partName").value = "";
  $("#partRate").value = "";
  $("#partGst").value = settings.defGst ?? 18;
  $("#partFormTitle").textContent = "Naya part jodo";
  $("#btnDelPart").classList.add("hidden");
  $("#btnCancelPart").classList.add("hidden");
}
function renderParts() {
  const q = $("#partSearch").value.trim().toLowerCase();
  const list = parts.filter((p) => !q || p.name.toLowerCase().includes(q));
  $("#partList").innerHTML = list.length
    ? list.map((p) => `<div class="item" data-id="${p.id}"><div class="l"><div class="n">${esc(p.name)}</div><div class="s">GST ${p.gst}%</div></div><div class="r">₹ ${money(p.rate)}</div></div>`).join("")
    : `<div class="empty">${parts.length ? "Kuch nahi mila" : "Koi part nahi hai"}</div>`;
  $("#seedBox").classList.toggle("hidden", parts.length > 0);
}
$("#partSearch").addEventListener("input", renderParts);
$("#partList").addEventListener("click", (e) => {
  const it = e.target.closest(".item");
  if (!it) return;
  const p = parts.find((x) => x.id === it.dataset.id);
  editingPartId = p.id;
  $("#partName").value = p.name;
  $("#partRate").value = p.rate;
  $("#partGst").value = p.gst;
  $("#partFormTitle").textContent = "Part badlo";
  $("#btnDelPart").classList.remove("hidden");
  $("#btnCancelPart").classList.remove("hidden");
  window.scrollTo(0, 0);
});
$("#btnSavePart").onclick = () => {
  const name = $("#partName").value.trim();
  const rate = +$("#partRate").value;
  if (!name || !(rate >= 0) || $("#partRate").value === "") return toast("Naam aur rate daalo");
  const dup = parts.find((p) => p.name.toLowerCase() === name.toLowerCase() && p.id !== editingPartId);
  if (dup) return toast("Ye part pehle se hai");
  const ref = editingPartId ? doc(db, "users", user.uid, "parts", editingPartId) : doc(col("parts"));
  setDoc(ref, { name, rate, gst: +$("#partGst").value }).catch((e) => toast(e.message));
  clearPartForm();
  toast("Part save ho gaya");
};
$("#btnDelPart").onclick = () => {
  if (!editingPartId || !confirm("Ye part catalog se hata du?")) return;
  deleteDoc(doc(db, "users", user.uid, "parts", editingPartId)).catch((e) => toast(e.message));
  clearPartForm();
};
$("#btnCancelPart").onclick = clearPartForm;

const SEED = [
  ["Engine Oil 1L", 450], ["Oil Filter", 150], ["Air Filter", 250], ["Spark Plug", 180],
  ["Chain Sprocket Kit", 1800], ["Brake Pad Front", 350], ["Brake Shoe Rear", 300], ["Clutch Plate Set", 650],
  ["Clutch Cable", 150], ["Accelerator Cable", 130], ["Brake Cable", 120], ["Headlight Bulb", 120],
  ["Indicator", 180], ["Battery", 1500], ["Tyre Front", 1500], ["Tyre Rear", 1700], ["Tube", 350],
  ["Chain Lube Spray", 200], ["Brake Oil", 120], ["Fork Oil", 250], ["Horn", 250], ["Mirror (Pair)", 300]
];
$("#btnSeed").onclick = async () => {
  const batch = writeBatch(db);
  SEED.forEach(([name, rate]) => batch.set(doc(col("parts")), { name, rate, gst: settings.defGst ?? 18 }));
  batch.commit().catch((e) => toast(e.message));
  toast("Parts jud gaye. Rate apne hisaab se badal lena");
};

/* ---------- Boot ---------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
