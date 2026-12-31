const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = require("zod");

const app = express();
app.use(cors({ origin: "*", exposedHeaders: ["Mcp-Session-Id"] }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const DATA_FILE = path.join(__dirname, "proposals.json");

function loadProposals() {
  if (!fs.existsSync(DATA_FILE)) {
    const seed = [
      {
        id: "demo-101",
        title: "Q1 Product Analytics & Dashboard Setup",
        clientName: "Acme Corp",
        clientEmail: "ops@acmecorp.com",
        currency: "USD",
        taxPercent: 0,
        timeline: "3 Weeks",
        notes: "Includes SQL funnel modeling, KPI definitions, and 2 stakeholder walkthroughs.",
        status: "Sent",
        approvedBy: "",
        createdAt: new Date().toISOString(),
        items: [
          { description: "Funnel & Cohort Audit", qty: 1, unitPrice: 1200 },
          { description: "Interactive BI Executive Dashboard", qty: 1, unitPrice: 1800 }
        ]
      }
    ];
    fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2));
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function saveProposals(list) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2));
}

function calcTotals(proposal) {
  const subtotal = (proposal.items || []).reduce(
    (sum, it) => sum + Number(it.qty || 0) * Number(it.unitPrice || 0),
    0
  );
  const tax = subtotal * (Number(proposal.taxPercent || 0) / 100);
  return { subtotal, tax, total: subtotal + tax };
}

function getBaseUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  return `${proto}://${req.get("host")}`;
}

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------------- MCP SERVER SETUP (ZERO AI INSIDE) ----------------
function createMcpInstance(baseUrl) {
  const server = new McpServer({
    name: "ClearQuote Proposal Hub",
    version: "1.0.0"
  });

  server.tool(
    "create_proposal",
    "Create a new interactive B2B client proposal/quote in ClearQuote and return a live shareable approval link.",
    {
      title: z.string().describe("Project or proposal title"),
      clientName: z.string().describe("Client company or buyer name"),
      clientEmail: z.string().optional().describe("Client email address"),
      currency: z.string().default("USD").describe("Currency code like USD, INR, EUR, SGD"),
      taxPercent: z.number().default(0).describe("Tax percentage (e.g., 18 for 18% GST, 0 if none)"),
      timeline: z.string().default("2 Weeks").describe("Delivery timeline"),
      notes: z.string().optional().describe("Scope summary, payment terms, or deliverables"),
      items: z
        .array(
          z.object({
            description: z.string(),
            qty: z.number().default(1),
            unitPrice: z.number()
          })
        )
        .describe("Line items with description, quantity, and unit price")
    },
    async (args) => {
      const proposals = loadProposals();
      const id = "cq-" + Math.random().toString(36).substring(2, 7);
      const newProposal = {
        id,
        title: args.title,
        clientName: args.clientName,
        clientEmail: args.clientEmail || "",
        currency: args.currency || "USD",
        taxPercent: args.taxPercent || 0,
        timeline: args.timeline || "2 Weeks",
        notes: args.notes || "",
        status: "Draft",
        approvedBy: "",
        createdAt: new Date().toISOString(),
        items: args.items
      };
      proposals.unshift(newProposal);
      saveProposals(proposals);
      const totals = calcTotals(newProposal);

      return {
        content: [
          {
            type: "text",
            text:
              `Proposal created in ClearQuote!\n` +
              `• ID: ${id}\n` +
              `• Client: ${newProposal.clientName}\n` +
              `• Total: ${newProposal.currency} ${totals.total.toFixed(2)}\n` +
              `• Edit in Dashboard: ${baseUrl}/edit/${id}\n` +
              `• Live Client Sign-Off Link: ${baseUrl}/p/${id}`
          }
        ]
      };
    }
  );

  server.tool(
    "list_proposals",
    "List all proposals currently stored in ClearQuote with their status and live links.",
    {},
    async () => {
      const proposals = loadProposals();
      const summary = proposals.map((p) => {
        const t = calcTotals(p);
        return `• [${p.id}] ${p.title} (${p.clientName}) — ${p.currency} ${t.total.toFixed(2)} | Status: ${p.status} | Link: ${baseUrl}/p/${p.id}`;
      });
      return {
        content: [{ type: "text", text: summary.join("\n") || "No proposals found." }]
      };
    }
  );

  server.tool(
    "update_proposal_status",
    "Update the status (Draft, Sent, Approved, Revision Requested) or notes of an existing proposal.",
    {
      id: z.string().describe("Proposal ID (e.g., cq-xxxxx)"),
      status: z.enum(["Draft", "Sent", "Approved", "Revision Requested"]).optional(),
      notes: z.string().optional()
    },
    async ({ id, status, notes }) => {
      const proposals = loadProposals();
      const idx = proposals.findIndex((p) => p.id === id);
      if (idx === -1) {
        return { content: [{ type: "text", text: `Proposal ${id} not found.` }] };
      }
      if (status) proposals[idx].status = status;
      if (notes !== undefined) proposals[idx].notes = notes;
      saveProposals(proposals);
      return {
        content: [
          {
            type: "text",
            text: `Updated proposal ${id}: Status is now "${proposals[idx].status}". View at ${baseUrl}/p/${id}`
          }
        ]
      };
    }
  );

  return server;
}

// Streamable HTTP MCP Endpoint (Stateless per request for rock-solid cloud hosting)
app.post("/mcp", async (req, res) => {
  try {
    const baseUrl = getBaseUrl(req);
    const server = createMcpInstance(baseUrl);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("MCP POST error:", err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: err.message }, id: null });
    }
  }
});

app.get("/mcp", (req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Use POST /mcp for Streamable HTTP MCP requests." },
    id: null
  });
});

// ---------------- WEB UI ROUTES ----------------
const baseStyles = `
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #f1f5f9; color: #0f172a; }
    .nav { background: #0f172a; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
    .nav a { color: #fff; text-decoration: none; font-weight: 700; font-size: 18px; }
    .container { max-width: 960px; margin: 28px auto; padding: 0 16px; }
    .card { background: #fff; border-radius: 10px; padding: 22px; box-shadow: 0 1px 4px rgba(0,0,0,0.08); margin-bottom: 18px; }
    .mcp-banner { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; }
    code { background: #e2e8f0; padding: 3px 7px; border-radius: 4px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { text-align: left; padding: 11px 10px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
    th { color: #475569; font-size: 12px; text-transform: uppercase; }
    .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; display: inline-block; }
    .Draft { background: #e2e8f0; color: #334155; }
    .Sent { background: #dbeafe; color: #1d4ed8; }
    .Approved { background: #dcfce7; color: #15803d; }
    .Revision { background: #fef3c7; color: #b45309; }
    .btn { display: inline-block; padding: 8px 14px; border-radius: 6px; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer; border: none; }
    .btn-primary { background: #2563eb; color: #fff; }
    .btn-outline { background: #fff; color: #0f172a; border: 1px solid #cbd5e1; }
    .btn-green { background: #16a34a; color: #fff; font-size: 15px; padding: 11px 22px; }
    input, textarea, select { width: 100%; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; margin-top: 4px; margin-bottom: 12px; }
    label { font-size: 13px; font-weight: 600; color: #334155; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  </style>
`;

// Seller Dashboard
app.get("/", (req, res) => {
  const proposals = loadProposals();
  const baseUrl = getBaseUrl(req);
  const rows = proposals
    .map((p) => {
      const totals = calcTotals(p);
      const badgeClass = p.status.split(" ")[0];
      return `
      <tr>
        <td><strong>${esc(p.title)}</strong><br><span style="color:#64748b;font-size:12px;">ID: ${esc(p.id)}</span></td>
        <td>${esc(p.clientName)}</td>
        <td><strong>${esc(p.currency)} ${totals.total.toFixed(2)}</strong></td>
        <td><span class="badge ${badgeClass}">${esc(p.status)}</span></td>
        <td>
          <a class="btn btn-outline" href="/edit/${esc(p.id)}">Edit</a>
          <a class="btn btn-primary" href="/p/${esc(p.id)}" target="_blank">Client View &rarr;</a>
        </td>
      </tr>`;
    })
    .join("");
  res.send(`ClearQuote | Dashboard${baseStyles}

ClearQuote
Zero-AI B2B Proposal & Sign-Off Hub



Connect to Claude via MCP: Add this Remote MCP URL in Claude → Settings → Connectors:

${baseUrl}/mcp



Active Proposals (${proposals.length})
+ New Manual Proposal
${rows}

Proposal	Client	Total	Status	Actions

Step 1: Create Your 2 App Files on GitHub (5 Minutes)Export to Sheets
`);
});
// Create Manual Proposal Form
app.get("/new", (req, res) => {
res.send(`New Proposal${baseStyles}
ClearQuote

Create Proposal
Proposal Title
Client Name
Client Email


Currency
Tax %
Timeline
Scope & Terms
Line Item Description
Quantity
Unit Price

Create Proposal


`);
});
app.post("/new", (req, res) => {
const proposals = loadProposals();
const id = "cq-" + Math.random().toString(36).substring(2, 7);
proposals.unshift({
id,
title: req.body.title,
clientName: req.body.clientName,
clientEmail: req.body.clientEmail || "",
currency: req.body.currency || "USD",
taxPercent: Number(req.body.taxPercent || 0),
timeline: req.body.timeline || "2 Weeks",
notes: req.body.notes || "",
status: "Sent",
approvedBy: "",
createdAt: new Date().toISOString(),
items: [
{
description: req.body.itemDesc || "Service",
qty: Number(req.body.itemQty || 1),
unitPrice: Number(req.body.itemPrice || 0)
}
]
});
saveProposals(proposals);
res.redirect("/");
});
// Edit Proposal (Human-in-the-loop editing)
app.get("/edit/:id", (req, res) => {
const proposals = loadProposals();
const p = proposals.find((x) => x.id === req.params.id);
if (!p) return res.status(404).send("Proposal not found");
const itemsHtml = p.items
.map(
(it, i) =>  <div class="grid-2" style="background:#f8fafc;padding:10px;border-radius:6px;margin-bottom:8px;"> <div><label>Item ${i + 1} Description</label><input name="desc_${i}" value="${esc(it.description)}"></div> <div class="grid-2"> <div><label>Qty</label><input name="qty_${i}" type="number" value="${it.qty}"></div> <div><label>Unit Price</label><input name="price_${i}" type="number" step="0.01" value="${it.unitPrice}"></div> </div> </div>
)
.join("");
res.send(`Edit ${esc(p.title)}${baseStyles}
← Back to DashboardView Public Client Link →

Edit Proposal (${esc(p.id)})
Proposal Title
Client Name
Status

${["Draft", "Sent", "Approved", "Revision Requested"]
.map((s) => <option value="${s}" ${p.status === s ? "selected" : ""}>${s}</option>)
.join("")}




Currency
Tax %
Timeline
Scope & Terms
${esc(p.notes)}
Deliverables & Pricing
${itemsHtml}
Save Changes


`);
});
app.post("/edit/:id", (req, res) => {
const proposals = loadProposals();
const idx = proposals.findIndex((x) => x.id === req.params.id);
if (idx === -1) return res.status(404).send("Not found");
const p = proposals[idx];
p.title = req.body.title;
p.clientName = req.body.clientName;
p.status = req.body.status;
p.currency = req.body.currency;
p.taxPercent = Number(req.body.taxPercent || 0);
p.timeline = req.body.timeline;
p.notes = req.body.notes;
p.items = p.items.map((_, i) => ({
description: req.body[desc_${i}] || "Item",
qty: Number(req.body[qty_${i}] || 1),
unitPrice: Number(req.body[price_${i}] || 0)
}));
saveProposals(proposals);
res.redirect("/");
});
// Public Client Sign-Off Page (Stays live after Claude chat ends)
app.get("/p/:id", (req, res) => {
const proposals = loadProposals();
const p = proposals.find((x) => x.id === req.params.id);
if (!p) return res.status(404).send("Proposal not found");
const totals = calcTotals(p);
const itemRows = p.items
.map(
(it) => `
${esc(it.description)}
${it.qty}\(esc(p.currency)\){Number(it.unitPrice).toFixed(2)}\(esc(p.currency)\){(it.qty * it.unitPrice).toFixed(2)}`
)
.join("");
const approvalSection =
p.status === "Approved"
? <div style="background:#dcfce7;border:1px solid #86efac;padding:16px;border-radius:8px;color:#166534;"> <strong>&#10003; Approved &amp; Signed Off</strong>${p.approvedBy ?  by ${esc(p.approvedBy)} : ""} </div>
: <form method="POST" action="/p/${esc(p.id)}/approve" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;"> <input name="approverName" placeholder="Enter your full name to sign off" required style="max-width:280px;margin:0;"> <button type="submit" class="btn btn-green">Approve &amp; Sign Off Proposal</button> </form>;
res.send(`${esc(p.title)} | Proposal${baseStyles}

ClearQuote
<span class="badge ${p.status.split(" ")[0]}">${esc(p.status)}




Prepared For ${esc(p.clientName)}
${esc(p.title)}


Estimated Timeline
${esc(p.timeline)}

${esc(p.notes || "Standard scope of work and deliverables.")}
${itemRows}

Deliverable	Qty	Unit Price	Amount

Table 2Export to Sheets
Subtotal: ${esc(p.currency)} ${totals.subtotal.toFixed(2)}
Tax (${p.taxPercent}%): ${esc(p.currency)} ${totals.tax.toFixed(2)}
Total: ${esc(p.currency)} ${totals.total.toFixed(2)}


Client Approval
${approvalSection}

`);
});
app.post("/p/:id/approve", (req, res) => {
const proposals = loadProposals();
const idx = proposals.findIndex((x) => x.id === req.params.id);
if (idx !== -1) {
proposals[idx].status = "Approved";
proposals[idx].approvedBy = req.body.approverName || "Client";
saveProposals(proposals);
}
res.redirect(/p/${req.params.id});
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(ClearQuote running on port ${PORT}));

