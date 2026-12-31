const express = require("express");
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let proposals = [];
let nextId = 1;

function total(p) {
  return p.items.reduce((s, i) => s + i.qty * i.price, 0);
}

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

app.get("/", (req, res) => {
  const rows = proposals.map(p => `<tr><td>${p.id}</td><td>${esc(p.client)}</td><td>${esc(p.title)}</td><td>Rs ${total(p)}</td><td><a href="/p/${p.id}">View</a></td></tr>`).join("");
  res.send(`<!DOCTYPE html><html><head><title>ClearQuote</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:Arial;padding:20px"><h1>ClearQuote MCP</h1><p>Connect to Claude using this MCP URL:</p><code>https://${req.get("host")}/mcp</code><br><br><a href="/new">Create Manual Proposal</a><h2>Proposals</h2><table border="1" cellpadding="8" cellspacing="0"><tr><th>ID</th><th>Client</th><th>Title</th><th>Total</th><th>Link</th></tr>${rows}</table></body></html>`);
});

app.get("/new", (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>New Proposal</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:Arial;padding:20px"><h1>Create Proposal</h1><form method="POST" action="/create"><p>Client<br><input name="client" required></p><p>Title<br><input name="title" required></p><p>Deliverable<br><input name="item" required></p><p>Qty<br><input name="qty" type="number" value="1" required></p><p>Unit Price<br><input name="price" type="number" required></p><button type="submit">Create</button></form></body></html>`);
});

app.post("/create", (req, res) => {
  const p = { id: nextId++, client: req.body.client, title: req.body.title, items: [{ name: req.body.item, qty: Number(req.body.qty), price: Number(req.body.price) }] };
  proposals.push(p);
  res.redirect(`/p/${p.id}`);
});

app.get("/p/:id", (req, res) => {
  const p = proposals.find(x => x.id == req.params.id);
  if (!p) return res.status(404).send("Proposal not found");
  const rows = p.items.map(i => `<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td>Rs ${i.price}</td><td>Rs ${i.qty * i.price}</td></tr>`).join("");
  res.send(`<!DOCTYPE html><html><head><title>${esc(p.title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:Arial;padding:20px"><h1>${esc(p.title)}</h1><p>Client: ${esc(p.client)}</p><table border="1" cellpadding="8" cellspacing="0"><tr><th>Deliverable</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr>${rows}</table><h3>Total: Rs ${total(p)}</h3><a href="/">Back</a></body></html>`);
});

const tools = [
  { name: "create_proposal", description: "Create a proposal", inputSchema: { type: "object", properties: { client: { type: "string" }, title: { type: "string" }, items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty: { type: "number" }, price: { type: "number" } }, required: ["name", "qty", "price"] } } }, required: ["client", "title", "items"] } },
  { name: "list_proposals", description: "List all proposals", inputSchema: { type: "object", properties: {} } },
  { name: "get_proposal", description: "Get proposal by id", inputSchema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } }
];

app.post("/mcp", (req, res) => {
  const { id, method, params } = req.body || {};
  const reply = result => res.json({ jsonrpc: "2.0", id, result });
  if (method === "initialize") return reply({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "clearquote-mcp", version: "1.0.0" } });
  if (method === "notifications/initialized") return res.status(202).end();
  if (method === "tools/list") return reply({ tools });
  if (method === "tools/call") {
    const name = params.name;
    const args = params.arguments || {};
    let text = "";
    if (name === "create_proposal") {
      const p = { id: nextId++, client: args.client, title: args.title, items: args.items };
      proposals.push(p);
      text = `Proposal created: https://${req.get("host")}/p/${p.id} Total Rs ${total(p)}`;
    } else if (name === "list_proposals") {
      text = JSON.stringify(proposals);
    } else if (name === "get_proposal") {
      text = JSON.stringify(proposals.find(p => p.id == args.id) || { error: "Not found" });
    } else {
      text = "Unknown tool";
    }
    return reply({ content: [{ type: "text", text }] });
  }
  return res.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
});

app.get("/mcp", (req, res) => res.json({ name: "clearquote-mcp", status: "ok" }));

app.listen(PORT, () => {
  console.log(`ClearQuote running on port ${PORT}`);
});
