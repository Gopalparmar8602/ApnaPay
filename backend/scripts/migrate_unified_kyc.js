require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const db = require('../config/db');
const { ensureUnifiedKycSchema } = require('../services/kycService');

async function run() {
  console.log('[Migration] Applying Unified KYC MySQL schema...');
  await ensureUnifiedKycSchema();
  const [cols] = await db.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_records'`
  );
  console.log(`[Migration] Verified kyc_records columns (${cols.length} columns total).`);
  process.exit(0);
}

run().catch((err) => {
  console.error('[Migration] Failed:', err.message);
  process.exit(1);
});
