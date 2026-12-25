// PROTOTYPE, throwaway. Synthetic content shared by both design directions.
export const product = { id: "payments-platform", name: "Payments Platform", host: "github.acme.internal" };
export const otherProducts = ["Identity Services", "Storefront"];
export const repositories = [
  { name: "payments-api", language: "TypeScript", branch: "main", revision: "3f2a9c1", updated: "12 min ago", about: "Public payments and refunds API" },
  { name: "ledger-service", language: "Java", branch: "main", revision: "a81e07d", updated: "2 hours ago", about: "Double-entry ledger and settlement" },
  { name: "checkout-web", language: "TypeScript", branch: "release/2026.10", revision: "c09b44e", updated: "yesterday", about: "Checkout and support console" },
  { name: "payments-infra", language: "HCL", branch: "main", revision: "5d7713a", updated: "3 days ago", about: "Terraform for the payments stack" },
];
/** Not in the Product yet: the setup step can offer them. */
export const moreRepositories = [
  { name: "fraud-rules", language: "Java", branch: "main", revision: "e44f120", updated: "5 days ago", about: "Fraud scoring rules" },
  { name: "payments-docs", language: "Markdown", branch: "main", revision: "91aa3b0", updated: "2 weeks ago", about: "Integration guides" },
];
export const suggestions = [
  "Which code paths create a refund, and what do they write?",
  "How does a payment move from checkout to the ledger?",
  "Where is retry behaviour configured?",
  "What calls RefundService.create?",
];
export const recent = [
  { id: "t1", question: "Which code paths create a refund, and what do they write?", when: "1 hour ago", outcome: "3 sources" },
  { id: "t2", question: "What payload does the support console send?", when: "yesterday", outcome: "2 sources, partial" },
  { id: "t3", question: "How often does the overnight settlement retry?", when: "2 days ago", outcome: "Not enough evidence" },
];
export const answer = {
  question: suggestions[0],
  steps: ["Searching 4 repositories for refund routes", "Reading refunds.controller.ts", "Following RefundService.create into ledger-service", "Checking every claim against its source"],
  /** [n] marks a citation. */
  paragraphs: [
    "Two callers reach POST /v1/refunds: the checkout refund dialog [1] and the support console, which shares the same API client in checkout-web.",
    "The payments-api handler runs a fraud check, then delegates to RefundService.create [2]. That service posts a reversing entry to the ledger through ledger-service’s RefundPostingService [3]; nothing else in this Product is written.",
  ],
  gap: "The handler calls @acme/fraud-check, which is outside Payments Platform, so Falkon can’t say whether it writes anything.",
  followUps: ["What does the fraud check receive?", "What happens if the ledger write fails?", "Who can open the support console?"],
};
export const evidence = [
  { id: 1, repository: "checkout-web", path: "src/refunds/RefundDialog.tsx", revision: "c09b44e", startLine: 40, highlighted: [42], code: ["const submit = async () => {", "  setPending(true);", '  await api.post("/v1/refunds", { orderId, amount });', "  onClose();", "};"] },
  { id: 2, repository: "payments-api", path: "src/routes/refunds.controller.ts", revision: "3f2a9c1", startLine: 16, highlighted: [21], code: ["// Refunds are created only from a settled order.", "@Controller()", '@Post("/v1/refunds")', "async create(@Body() body: CreateRefundDto) {", "  await this.fraud.check(body.orderId);", "  return this.refunds.create(body);", "}"] },
  { id: 3, repository: "ledger-service", path: "src/refunds/RefundPostingService.java", revision: "a81e07d", startLine: 28, highlighted: [30, 31], code: ["public Entry postRefund(Refund refund) {", "  Entry reversal = Entry.reverse(refund.original());", "  entries.save(reversal);", "  return reversal;", "}"] },
];
export const abstention = {
  question: "How often does the overnight settlement retry?",
  text: "Falkon found the settlement batch job in ledger-service, but its retry schedule is set in a configuration file that isn’t in this Product’s repositories. Rather than guess, Falkon isn’t answering.",
  next: ["Ask what the batch job does on failure, which is in ledger-service.", "If the schedule lives in a deploy repository, add it to Payments Platform."],
  evidence: { id: 1, repository: "ledger-service", path: "src/settlement/SettlementBatchJob.java", revision: "a81e07d", startLine: 28, highlighted: [29], code: ['@Scheduled(cron = "${settlement.cron}")', "public void run() {", "  batches.settlePending(clock.now());", "}"] },
};
export const health = {
  current: { indexed: "6 min ago", repositories: 4 },
  attention: { indexed: "14 min ago", repository: "payments-infra", since: "09:12 today", cause: "github.acme.internal refused the access token" },
  notCovered: [
    { count: 212, title: "Files searchable as text only", detail: "payments-infra: Terraform has no structural index" },
    { count: 37, title: "Calls that leave this Product", detail: "Such as @acme/fraud-check" },
    { count: 4, title: "Files skipped", detail: "Larger than 1 MB" },
  ],
};
export const mcpUrl = "http://127.0.0.1:3001/mcp/payments-platform";
export const clients = [
  { id: "claude", name: "Claude Code", where: "Run in a terminal", snippet: `claude mcp add --transport http falkon-payments-platform ${mcpUrl}`, check: "Run /mcp in Claude Code. falkon-payments-platform should say connected." },
  { id: "codex", name: "Codex", where: "Run in a terminal", snippet: `codex mcp add falkon-payments-platform --url ${mcpUrl}`, check: "Run codex mcp list. falkon-payments-platform should be in the list." },
  { id: "vscode", name: "VS Code Copilot", where: "Add to .vscode/mcp.json", snippet: `{\n  "servers": {\n    "falkon-payments-platform": { "type": "http", "url": "${mcpUrl}" }\n  }\n}`, check: "Open Copilot Chat in agent mode. Falkon’s tools should be in the tools list." },
];
