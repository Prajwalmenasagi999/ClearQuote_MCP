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

