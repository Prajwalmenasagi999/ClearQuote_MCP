const express = require("express");
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let proposals = [];
let nextId = 1;
const total = p => p.items.reduce((s, i) => s + i.qty * i.price, 0);
const esc = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = (title, body) => `<!DOCTYPE html><html><head><title>${esc(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial;background:#f6f7fb;margin:0;padding:24px;color:#111}.card{max-width:900px;margin:auto;background:#fff;padding:24px;border-radius:14px;box-shadow:0 4px 20px #0001}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:10px;text-align:left}th{background:#111;color:#fff}input,textarea,select{width:100%;padding:10px;margin:6px 0 14px;border:1px solid #ccc;border-radius:8px;box-sizing:border-box}button,.btn{background:#111;color:#fff;border:0;padding:11px 18px;border-radius:8px;cursor:pointer;text-decoration:none;display:inline-block}.green{background:#16803c}.badge{background:#e8f5e9;padding:4px 10px;border-radius:20px}</style></head><body><div class="card">${body}</div></body></html>`;

app.get("/", (req, res) => {
    const rows = proposals.map(p => `<tr><td>${p.id}</td><td>${esc(p.client)}</td><td>${esc(p.title)}</td><td><span class="badge">${esc(p.status)}</span></td><td>Rs ${total(p)}</td><td><a href="/p/${p.id}">Preview Client Page</a> | <a href="/p/${p.id}/edit">Edit</a> | <a href="/p/${p.id}/reopen">Reopen</a></td></tr>`).join("");
  res.send(page("ClearQuote", `<h1>ClearQuote MCP</h1><p>Connect to Claude using this MCP URL:</p><code>https://${req.get("host")}/mcp</code><br><br><a class="btn" href="/new">Create Manual Proposal</a><h2>Proposals</h2><table><tr><th>ID</th><th>Client</th><th>Title</th><th>Status</th><th>Total</th><th>Action</th></tr>${rows}</table>`));
});

app.get("/new", (req, res) => {
  res.send(page("New Proposal", `<h1>Create Proposal</h1><form method="POST" action="/create"><label>Client</label><input name="client" required><label>Title</label><input name="title" required><label>Items, one per line: Name | Qty | Price</label><textarea name="items" rows="5" required>Website Design | 1 | 50000</textarea><button>Create</button></form>`));
});

function parseItems(text) {
  return String(text).split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const [name, qty, price] = l.split("|").map(x => x.trim());
        return { name, qty: Number(qty) || 1, price: Number(price) || 0 };
  });
}

app.post("/create", (req, res) => {
  const p = { id: nextId++, client: req.body.client, title: req.body.title, status: "Draft", items: parseItems(req.body.items) };
  proposals.push(p);
  res.redirect(`/p/${p.id}`);
});

app.get("/p/:id", (req, res) => {
  const p = proposals.find(x => x.id == req.params.id);
  if (!p) return res.status(404).send("Proposal not found");
  const rows = p.items.map(i => `<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td>Rs ${i.price}</td><td>Rs ${i.qty * i.price}</td></tr>`).join("");
     res.send(page(p.title, `<h1>${esc(p.title)}</h1><p>Client: <b>${esc(p.client)}</b> Status: <span class="badge">${esc(p.status)}</span></p><table><tr><th>Deliverable</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr>${rows}</table><h3>Total: Rs ${total(p)}</h3><form method="POST" action="/p/${p.id}/approve" style="display:inline" onsubmit="return confirm('Approve this proposal?')"><button class="green">Approve Proposal</button></form> <form method="POST" action="/p/${p.id}/reject" style="display:inline" onsubmit="return confirm('Reject this proposal?')"><button style="background:#dc2626;color:white">Reject Proposal</button></form>`));
});

app.get("/p/:id/reopen", (req, res) => { const p = proposals.find(x => x.id == req.params.id); if (p) p.status = "Draft"; res.redirect("/"); });
app.get("/p/:id/edit", (req, res) => {
  const p = proposals.find(x => x.id == req.params.id);
  if (!p) return res.status(404).send("Proposal not found");
  const items = p.items.map(i => `${i.name} | ${i.qty} | ${i.price}`).join("\n");
  res.send(page("Edit Proposal", `<h1>Edit Proposal</h1><form method="POST" action="/p/${p.id}/edit"><label>Client</label><input name="client" value="${esc(p.client)}" required><label>Title</label><input name="title" value="${esc(p.title)}" required><label>Status</label><select name="status"><option ${p.status === "Draft" ? "selected" : ""}>Draft</option><option ${p.status === "Sent" ? "selected" : ""}>Sent</option><option ${p.status === "Approved" ? "selected" : ""}>Approved</option></select><label>Items, one per line: Name | Qty | Price</label><textarea name="items" rows="6" required>${esc(items)}</textarea><button>Save Changes</button></form>`));
});

app.post("/p/:id/edit", (req, res) => {
  const p = proposals.find(x => x.id == req.params.id);
  if (!p) return res.status(404).send("Proposal not found");
  p.client = req.body.client; p.title = req.body.title; p.status = req.body.status; p.items = parseItems(req.body.items);
  res.redirect(`/p/${p.id}`);
});
  app.post("/p/:id/reject", (req, res) => { const p = proposals.find(x => x.id == req.params.id); if (p) p.status = "Rejected"; res.redirect("/p/" + req.params.id); });

app.post("/p/:id/approve", (req, res) => {
  const p = proposals.find(x => x.id == req.params.id);
  if (!p) return res.status(404).send("Proposal not found");
  p.status = "Approved"; res.redirect(`/p/${p.id}`);
});

const tools = [
  { name: "create_proposal", description: "Create a proposal", inputSchema: { type: "object", properties: { client: { type: "string" }, title: { type: "string" }, items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty: { type: "number" }, price: { type: "number" } }, required: ["name", "qty", "price"] } } }, required: ["client", "title", "items"] } },
  { name: "list_proposals", description: "List all proposals", inputSchema: { type: "object", properties: {} } },
  { name: "get_proposal", description: "Get proposal by id", inputSchema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } },
  { name: "update_proposal", description: "Update proposal client, title, status or items", inputSchema: { type: "object", properties: { id: { type: "number" }, client: { type: "string" }, title: { type: "string" }, status: { type: "string" }, items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty: { type: "number" }, price: { type: "number" } }, required: ["name", "qty", "price"] } } }, required: ["id"] } }
];

app.post("/mcp", (req, res) => {
  const { id, method, params } = req.body || {};
  console.log("MCP:", method);
  const reply = result => res.json({ jsonrpc: "2.0", id, result });
  if (method === "initialize") return reply({ protocolVersion: (params && params.protocolVersion) || "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "clearquote-mcp", version: "1.0.0" } });
  if (method && method.startsWith("notifications/")) return res.status(202).end();
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools });
  if (method === "resources/list") return reply({ resources: [] });
  if (method === "prompts/list") return reply({ prompts: [] });
  if (method === "tools/call") {
    const name = params.name, args = params.arguments || {};
    let text = "";
    if (name === "create_proposal") {
      const p = { id: nextId++, client: args.client, title: args.title, status: "Draft", items: args.items };
      proposals.push(p);
      text = `Proposal created: https://${req.get("host")}/p/${p.id} Total Rs ${total(p)}`;
    } else if (name === "list_proposals") text = JSON.stringify(proposals);
    else if (name === "get_proposal") text = JSON.stringify(proposals.find(p => p.id == args.id) || { error: "Not found" });
    else if (name === "update_proposal") {
      const p = proposals.find(x => x.id == args.id);
      if (!p) text = "Not found";
      else { Object.assign(p, { client: args.client || p.client, title: args.title || p.title, status: args.status || p.status, items: args.items || p.items }); text = `Updated: https://${req.get("host")}/p/${p.id}`; }
    } else text = "Unknown tool";
    return reply({ content: [{ type: "text", text }] });
  }
  return res.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
});

app.get("/mcp", (req, res) => res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }));
app.delete("/mcp", (req, res) => res.status(405).end());

app.listen(PORT, () => console.log(`ClearQuote running on port ${PORT}`));
