app.post("/mcp", (req, res) => {
  const { id, method, params } = req.body || {};
  console.log("MCP:", method);
  const reply = result => res.json({ jsonrpc: "2.0", id, result });

  if (method === "initialize") return reply({
    protocolVersion: params?.protocolVersion || "2025-03-26",
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: "clearquote-mcp", version: "1.0.0" }
  });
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
