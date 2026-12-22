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
    $("#setNote").value = settings.note || "";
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
    note: $("#setNote").value.trim(),
    defGst: +$("#setDefGst").value,
    labGst: +$("#setLabGst").value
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
const blankLabour = () => ({ kind: "labour", name: "Labour / Service charge", qty: 1, rate: "", gst: settings.labGst ?? 18 });

function resetForm() {
  editingId = null;
  items = [blankPart()];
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
      <input class="full" data-f="name" list="partsList" placeholder="Part ka naam type karo" value="${esc(it.name)}" autocomplete="off">
      <div class="grid4">
        <label>Qty<input data-f="qty" type="number" inputmode="decimal" min="0" value="${esc(it.qty)}"></label>
        <label>Rate ₹<input data-f="rate" type="number" inputmode="decimal" min="0" value="${esc(it.rate)}"></label>
        <label>GST<select data-f="gst">${gstOpts(it.gst)}</select></label>
        <div class="amt">Amount<b data-amt>0.00</b></div>
      </div>
      <button class="x" data-del title="Hatao">✕</button>
    </div>`;
  }
  return `<div class="row" data-i="${i}">
    <input class="full" data-f="name" placeholder="Kaam ka naam" value="${esc(it.name)}">
    <div class="grid3">
      <label>Amount ₹<input data-f="rate" type="number" inputmode="decimal" min="0" value="${esc(it.rate)}"></label>
      <label>GST<select data-f="gst">${gstOpts(it.gst)}</select></label>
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
  const t = calc(items, $("#discount").value);
  $("#totalsBox").innerHTML = `
    <div class="t"><span>Subtotal</span><span>₹ ${money(t.taxable)}</span></div>
    <div class="t"><span>CGST</span><span>₹ ${money(t.cgst)}</span></div>
    <div class="t"><span>SGST</span><span>₹ ${money(t.sgst)}</span></div>
    ${t.discount ? `<div class="t"><span>Discount</span><span>- ₹ ${money(t.discount)}</span></div>` : ""}
    ${Math.abs(t.round) > 0.004 ? `<div class="t"><span>Round off</span><span>${t.round > 0 ? "+" : "-"} ₹ ${money(Math.abs(t.round))}</span></div>` : ""}
    <div class="t grand"><span>Total</span><span>₹ ${money(t.grand)}</span></div>
    <div class="words">${inWords(t.grand)}</div>`;
}

function renderDatalist() {
  $("#partsList").innerHTML = parts.map((p) => `<option value="${esc(p.name)}">₹${p.rate}</option>`).join("");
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

function saveBill() {
  if (!settings.shopName) { toast("Pehle Settings me dukan ka naam daalo"); showTab("settings"); return; }
  const valid = items.filter((i) => String(i.name).trim() && +i.rate > 0);
  if (!valid.length) return toast("Kam se kam ek item ka naam aur rate daalo");

  const clean = valid.map((i) => ({
    kind: i.kind, name: String(i.name).trim(), qty: i.kind === "labour" ? 1 : +i.qty || 1, rate: +i.rate || 0, gst: +i.gst || 0
  }));
  const t = calc(clean, $("#discount").value);
  const data = {
    no: billNo,
    date: $("#billDate").value || today(),
    shop: { name: settings.shopName, address: settings.address || "", phone: settings.phone || "", gstin: settings.gstin || "", note: settings.note || "" },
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
      setDoc(doc(col("parts")), { name: i.name, rate: i.rate, gst: i.gst }).catch(fail);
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
  const rows = b.items.map((i, n) => `<tr>
      <td>${n + 1}</td><td>${esc(i.name)}${i.kind === "labour" ? " (Labour)" : ""}</td>
      <td class="num">${i.kind === "labour" ? "-" : esc(i.qty)}</td><td class="num">${money(i.rate)}</td>
      <td class="num">${i.gst}%</td><td class="num">${money(i.qty * i.rate)}</td></tr>`).join("");
  return `<div class="inv">
    <div class="hd"><h3>${esc(s.name)}</h3>
      ${s.address ? `<div>${esc(s.address)}</div>` : ""}
      ${s.phone ? `<div>Phone: ${esc(s.phone)}</div>` : ""}
      ${s.gstin ? `<div>GSTIN: ${esc(s.gstin)}</div>` : ""}</div>
    <div class="ttl">${s.gstin ? "TAX INVOICE" : "BILL"}</div>
    <div class="meta">
      <div><b>Bill No:</b> ${esc(b.no)}<br><b>Date:</b> ${fmtDate(b.date)}<br><b>Payment:</b> ${esc(b.payMode)}</div>
      <div style="text-align:right"><b>${esc(c.name) || "Customer"}</b><br>${c.phone ? esc(c.phone) + "<br>" : ""}${c.bikeNo ? "Bike: " + esc(c.bikeNo) : ""}${c.bikeModel ? " (" + esc(c.bikeModel) + ")" : ""}</div>
    </div>
    <table><thead><tr><th>#</th><th>Detail</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody></table>
    <table class="tt"><tbody>
      <tr><td>Subtotal</td><td class="num">₹ ${money(t.taxable)}</td></tr>
      <tr><td>CGST</td><td class="num">₹ ${money(t.cgst)}</td></tr>
      <tr><td>SGST</td><td class="num">₹ ${money(t.sgst)}</td></tr>
      ${t.discount ? `<tr><td>Discount</td><td class="num">- ₹ ${money(t.discount)}</td></tr>` : ""}
      ${Math.abs(t.round) > 0.004 ? `<tr><td>Round off</td><td class="num">${t.round > 0 ? "+" : "-"} ₹ ${money(Math.abs(t.round))}</td></tr>` : ""}
      <tr class="gt"><td>Total</td><td class="num">₹ ${money(t.grand)}</td></tr></tbody></table>
    <div class="words"><b>${inWords(t.grand)}</b></div>
    ${s.note ? `<div class="words">${esc(s.note)}</div>` : ""}
    <div class="foot"><span>Customer ke sign</span><span>${esc(s.name)}</span></div>
  </div>`;
}

function openBill(b) {
  currentBill = b;
  $("#invoice").innerHTML = invoiceHTML(b);
  $("#modal").classList.remove("hidden");
  $("#modal").scrollTop = 0;
}
const closeModal = () => $("#modal").classList.add("hidden");
$("#mClose").onclick = closeModal;
$("#mPrint").onclick = () => window.print();
$("#mWA").onclick = () => {
  const b = currentBill, t = b.totals, c = b.customer || {};
  const lines = b.items.map((i) => `- ${i.name}${i.kind === "part" ? " x" + i.qty : ""}: ₹${money(i.qty * i.rate)}`);
  const text = [
    `*${b.shop.name}*`,
    `Bill No: ${b.no} | Date: ${fmtDate(b.date)}`,
    c.name ? `Customer: ${c.name}` : "",
    c.bikeNo ? `Bike: ${c.bikeNo}${c.bikeModel ? " (" + c.bikeModel + ")" : ""}` : "",
    "", ...lines, "",
    `GST: ₹${money(t.gst ?? t.cgst + t.sgst)}`,
    t.discount ? `Discount: ₹${money(t.discount)}` : "",
    `*Total: ₹${money(t.grand)}*`,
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
