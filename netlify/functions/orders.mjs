import { getStore } from "@netlify/blobs";

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const clean = (v, max) => String(v ?? "").trim().slice(0, max);

export default async (req) => {
  const store = getStore({ name: "orders", consistency: "strong" });
  const url = new URL(req.url);
  // The owner password is set in Netlify, never in this code.
  const secret = Netlify.env.get("OWNER_PASSWORD") || "";
  const sent = req.headers.get("x-owner-password");
  const owner = secret.length >= 8 && sent === encodeURIComponent(secret);
  const validId = (id) => /^[0-9a-f-]{36}$/.test(id);

  if (req.method === "POST") {
    const body = await req.json().catch(() => null);
    const order = {
      name: clean(body?.name, 80), address: clean(body?.address, 200), phone: clean(body?.phone, 20),
      payment: clean(body?.payment, 40), items: clean(body?.items, 1000), status: "waiting", at: Date.now(),
    };
    if (!order.name || !order.address || !order.phone || !order.payment || !order.items) return json({ error: "missing" }, 400);
    const id = crypto.randomUUID();
    await store.setJSON(id, order);
    return json({ id });
  }

  // A buyer can ask about their own order by its secret id, and gets no personal details back.
  if (req.method === "GET" && url.searchParams.has("ids")) {
    const out = [];
    for (const id of url.searchParams.get("ids").split(",").filter(validId).slice(0, 10)) {
      const o = await store.get(id, { type: "json" });
      if (o) out.push({ items: o.items, status: o.status });
    }
    return json(out);
  }

  if (secret.length < 8) return json({ error: "no-password" }, 503);
  if (!owner) return json({ error: "wrong-password" }, 401);

  if (req.method === "GET") {
    const { blobs } = await store.list();
    const all = await Promise.all(blobs.map(async (b) => ({ id: b.key, ...(await store.get(b.key, { type: "json" })) })));
    return json(all.sort((a, b) => b.at - a.at));
  }
  const id = url.searchParams.get("id") || "";
  if (!validId(id)) return json({ error: "bad-id" }, 400);
  if (req.method === "DELETE") { await store.delete(id); return json({ ok: true }); }
  if (req.method === "PATCH") {
    const { status } = await req.json().catch(() => ({}));
    const o = await store.get(id, { type: "json" });
    if (!o || !["approved", "declined"].includes(status)) return json({ error: "bad-request" }, 400);
    await store.setJSON(id, { ...o, status });
    return json({ ok: true });
  }
  return json({ error: "method" }, 405);
};

export const config = { path: "/api/orders", rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] } };
