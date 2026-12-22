export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const money = (n) =>
  (Math.round((+n || 0) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const two = (x) => (x < 20 ? ONES[x] : TENS[Math.floor(x / 10)] + (x % 10 ? " " + ONES[x % 10] : ""));
const three = (x) =>
  (x >= 100 ? ONES[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " : "") : "") + (x % 100 ? two(x % 100) : "");

// Indian system: Thousand, Lakh, Crore
export function inWords(n) {
  n = Math.round(+n || 0);
  if (n === 0) return "Rupees Zero Only";
  const out = [];
  const cr = Math.floor(n / 1e7); n %= 1e7;
  const lk = Math.floor(n / 1e5); n %= 1e5;
  const th = Math.floor(n / 1e3); n %= 1e3;
  if (cr) out.push(three(cr) + " Crore");
  if (lk) out.push(three(lk) + " Lakh");
  if (th) out.push(three(th) + " Thousand");
  if (n) out.push(three(n));
  return "Rupees " + out.join(" ") + " Only";
}

// items: [{qty, rate, gst}] -> totals. Rate GST ke bina hota hai. Intra-state: GST ka aadha CGST, aadha SGST.
export function calc(items, discount) {
  let taxable = 0, gst = 0;
  for (const i of items) {
    const t = (+i.qty || 0) * (+i.rate || 0);
    taxable += t;
    gst += (t * (+i.gst || 0)) / 100;
  }
  const before = taxable + gst;
  const disc = Math.min(Math.max(+discount || 0, 0), before);
  const raw = before - disc;
  const grand = Math.round(raw);
  return { taxable, cgst: gst / 2, sgst: gst / 2, gst, discount: disc, round: grand - raw, grand };
}
