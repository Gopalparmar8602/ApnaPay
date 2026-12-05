require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const db = require('../config/db');
const { ensureDigiGoldSchema } = require('../controllers/digigoldController');

async function migrateDigiGold() {
  console.log('Running Digital Gold MySQL migration...');
  await ensureDigiGoldSchema();

  // Backfill gold_balance_grams for existing accounts from historical successful BUY/SELL orders when balance is 0
  const [accounts] = await db.execute(
    `SELECT user_id, gold_balance_grams FROM digigold_accounts`
  );
  for (const acc of accounts) {
    if (Number(acc.gold_balance_grams || 0) === 0) {
      const [orders] = await db.execute(
        `SELECT order_type, quantity_grams FROM digigold_orders WHERE user_id = ? AND status = 'success'`,
        [acc.user_id]
      );
      let net = 0;
      for (const o of orders) {
        const g = Number(o.quantity_grams || 0);
        if (o.order_type === 'BUY') net += g;
        else if (o.order_type === 'SELL') net -= g;
      }
      if (net > 0) {
        await db.execute(
          `UPDATE digigold_accounts SET gold_balance_grams = ? WHERE user_id = ?`,
          [Number(net.toFixed(4)), acc.user_id]
        );
      }
    }
  }

  const [tables] = await db.execute(`SHOW TABLES LIKE 'digigold_%'`);
  console.log('Digital Gold MySQL tables ready:', tables.map((r) => Object.values(r)[0]));
  process.exit(0);
}

migrateDigiGold().catch((err) => {
  console.error('Digital Gold migration failed:', err.message);
  process.exit(1);
});
