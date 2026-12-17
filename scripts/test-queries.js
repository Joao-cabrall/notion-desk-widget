// Quick check of the two Notion queries. Reads the token from the
// NOTION_TOKEN environment variable (never from a file).
//   $env:NOTION_TOKEN = 'ntn_...'; node scripts/test-queries.js
const { getTasks, getDebts } = require('../src/notion');

(async () => {
  const token = process.env.NOTION_TOKEN;
  if (!token) { console.error('Set NOTION_TOKEN first.'); process.exit(1); }
  let failed = false;
  // Test each database separately so a failure says which one.
  try {
    const tasks = await getTasks(token);
    console.log(`Tasks: OK - ${tasks.length} open`);
    console.log(`  High priority: ${tasks.filter((t) => t.high).length}, no due date: ${tasks.filter((t) => !t.date).length}`);
  } catch (e) { failed = true; console.error(`Tasks: FAILED [${e.code || 'error'}] ${e.message}`); }
  try {
    const debts = await getDebts(token);
    console.log(`Accounts (debts): OK - ${debts.length} open`);
    console.log(`  Owed to me: ${debts.filter((d) => d.type === 'Owed to me').length}, I owe: ${debts.filter((d) => d.type === 'I owe').length}`);
  } catch (e) { failed = true; console.error(`Accounts (debts): FAILED [${e.code || 'error'}] ${e.message}`); }
  if (failed) process.exit(1);
})();
