import http from 'node:http';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fiscalise } from './fiscal.js';

const PIN = process.env.TILL_PIN;
if (!PIN || PIN.length < 6) { console.error('Set TILL_PIN (6 or more characters) before starting.'); process.exit(1); }
const dir = new URL('.', import.meta.url);
const file = n => new URL(n, dir);
const menu = JSON.parse(readFileSync(file('menu.json')));
const dataFile = file(process.env.DATA_FILE || 'data.json');
const db = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile)) : { orders: [], stamps: {}, coupons: {}, seq: {} };
const save = () => { const t = new URL(dataFile.href + '.tmp'); writeFileSync(t, JSON.stringify(db, null, 1)); renameSync(t, dataFile); };

const phoneKey = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); if (d.startsWith('0')) d = '263' + d.slice(1); return d.length >= 9 && d.length <= 15 ? d : ''; };
const text = (v, n = 200) => String(v ?? '').slice(0, n);
const fail = (msg, code = 400) => { throw Object.assign(new Error(msg), { code }); };

function createOrder(body) {
  const lines = Object.entries(body.items || {}).map(([key, qty]) => {
    const item = Object.hasOwn(menu.items, key) ? menu.items[key] : null;
    if (!item || !Number.isInteger(qty) || qty < 1 || qty > 50) fail('Unknown item or quantity');
    return { key, qty, name: item.name, price: item.price };   // prices come from the server, never the phone
  });
  if (!lines.length) fail('The order is empty');
  const channel = ['Pickup', 'Drive-through', 'In store'].includes(body.channel) ? body.channel : 'Pickup';
  const phone = phoneKey(body.phone);
  if (!phone && channel !== 'In store') fail('A valid phone number is needed');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(5, 10).replace('-', ''); // Harare date
  const year = new Date().getUTCFullYear() % 100;
  const key = year + day;
  db.seq[key] = (db.seq[key] || 0) + 1;
  const order = { number: `W${key}-${String(db.seq[key]).padStart(3, '0')}`, status: 'open', channel, phone, lines,
    name: text(body.name, 60), city: text(body.city, 40), time: text(body.time, 10), pair: text(body.pair), notes: text(body.notes), created: new Date().toISOString() };
  db.orders.push(order); save();
  return order;
}

async function pay(order, body) {
  if (order.status !== 'open') fail('This order is already ' + order.status, 409);
  const method = ['Cash', 'EcoCash', 'Card'].includes(body.method) ? body.method : fail('Choose how they paid');
  const lines = order.lines.map(l => {
    const price = l.price ?? Number(body.prices?.[l.key]);
    if (!(price > 0)) fail('Enter a price for ' + l.name);
    return { ...l, price };
  });
  // optional reward coupon: the dearest matcha drink in this order is free
  const wanted = text(body.coupon, 20).trim().toUpperCase();
  let coupon = null, free = null;
  if (wanted) {
    coupon = Object.hasOwn(db.coupons, wanted) ? db.coupons[wanted] : fail('Coupon not found', 404);
    if (coupon.redeemed) fail('This coupon has already been used or transferred', 409);
    free = lines.filter(l => menu.items[l.key].matcha).sort((a, b) => b.price - a.price)[0] || fail('Add a matcha drink to use this coupon');
    coupon.redeemed = new Date().toISOString(); coupon.used = 'drink'; coupon.order2 = order.number;
  }
  order.status = 'paid'; order.lines = lines;   // set before any await so a double tap cannot pay twice
  const total = lines.reduce((t, l) => t + l.price * l.qty, 0) - (free ? free.price : 0);
  const invoice = { number: order.number, date: new Date().toISOString(), lines, total, currency: 'USD', method, free: free ? { name: free.name, price: free.price, coupon: wanted } : null };
  invoice.fiscal = await fiscalise(invoice);
  order.invoice = invoice;
  // one unused coupon at a time; extra drinks carry over, up to one short of the next coupon
  const coupons = [];
  let paused = false;
  if (order.phone) {
    const holding = () => Object.values(db.coupons).some(c => c.phone === order.phone && !c.redeemed);
    const drinks = lines.reduce((t, l) => t + (menu.items[l.key].matcha ? l.qty : 0), 0) - (free ? 1 : 0);   // a free drink earns no stamp
    let n = (db.stamps[order.phone] || 0) + drinks;
    if (!holding() && n >= menu.stampsPerCoupon) {
      const code = 'WP-' + randomBytes(4).toString('hex').toUpperCase();
      db.coupons[code] = { phone: order.phone, issued: invoice.date, order: order.number, redeemed: null };
      coupons.push(code);
      n -= menu.stampsPerCoupon;
    }
    n = Math.min(n, menu.stampsPerCoupon - 1);
    db.stamps[order.phone] = n;
    paused = holding();
  }
  invoice.coupons = coupons; invoice.paused = paused; invoice.stamps = order.phone ? db.stamps[order.phone] : null;
  save();
  return order;
}

const pages = { '/coupon': 'public/coupon.html', '/': 'public/index.html', '/index.html': 'public/index.html', '/till': 'public/till.html' };
let badPins = 0; setInterval(() => (badPins = 0), 60_000).unref();

http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
  try {
    const path = new URL(req.url, 'http://x').pathname;
    if (req.method === 'GET' && pages[path]) return send(200, readFileSync(file(pages[path])), 'text/html; charset=utf-8');
    if (req.method === 'GET' && path === '/api/menu') return send(200, menu);
    let body = {};
    if (req.method === 'POST') {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 20_000) fail('Too large', 413); }
      try { body = JSON.parse(raw || '{}') || {}; } catch { fail('Bad request'); }
    }
    const staff = () => { if (badPins >= 10) fail('Too many wrong PINs. Wait a minute.', 429); if (req.headers['x-till-pin'] !== PIN) { badPins++; fail('Wrong PIN', 401); } };
    if (req.method === 'POST' && path === '/api/orders') {
      if (body.channel === 'In store') staff();
      return send(201, { number: createOrder(body).number });
    }
    staff();
    if (req.method === 'GET' && path === '/api/orders') return send(200, { orders: db.orders.slice(-100).reverse() });
    let m;
    if (req.method === 'POST' && (m = path.match(/^\/api\/orders\/([\w-]+)\/(pay|cancel)$/))) {
      const order = db.orders.find(o => o.number === m[1]) || fail('No such order', 404);
      if (m[2] === 'pay') return send(200, await pay(order, body));
      if (order.status !== 'open') fail('Only open orders can be cancelled', 409);
      order.status = 'cancelled'; save(); return send(200, order);
    }
    if (req.method === 'POST' && path === '/api/redeem') {
      const code = text(body.code, 20).trim().toUpperCase();
      const c = Object.hasOwn(db.coupons, code) ? db.coupons[code] : fail('Code not found', 404);
      if (c.redeemed) fail((c.transferredTo ? 'Transferred to a friend on ' : 'Already used on ') + c.redeemed.slice(0, 10), 409);
      c.redeemed = new Date().toISOString(); c.used = 'class'; save(); return send(200, { code, ok: true });
    }
    if (req.method === 'POST' && path === '/api/transfer') {
      const code = text(body.code, 20).trim().toUpperCase();
      const c = Object.hasOwn(db.coupons, code) ? db.coupons[code] : fail('Code not found', 404);
      if (c.redeemed) fail('This coupon has already been used or transferred', 409);
      const from = phoneKey(body.from), to = phoneKey(body.to);
      if (c.from) fail('This coupon has already been transferred once', 409);
      if (from !== c.phone) fail('That number does not own this coupon', 403);
      if (!to || to === from) fail("Enter your friend's phone number");
      if (Object.values(db.coupons).some(x => x.phone === to && !x.redeemed)) fail('Your friend already has an unused coupon', 409);
      const next = 'WP-' + randomBytes(4).toString('hex').toUpperCase(), now = new Date().toISOString();
      db.coupons[next] = { phone: to, issued: c.issued, order: c.order, redeemed: null, from: code };
      c.redeemed = now; c.transferredTo = next;   // old code stops working
      save(); return send(200, { code: next, to });
    }
    fail('Not found', 404);
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    send(typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Something went wrong' });
  }
}).listen(process.env.PORT || 3000, () => console.log('Whisk running on http://localhost:' + (process.env.PORT || 3000) + '  (till at /till)'));
