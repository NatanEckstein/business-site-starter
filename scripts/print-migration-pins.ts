/**
 * `npm run db:pins` — every upgrade in `src/core/db/upgrades.ts` is pinned by
 * checksum in `scripts/db/migrations.ts` before it ships. This prints the
 * values to pin; a pin that does not match fails `validateMigrations` before
 * anything touches a database.
 */
import { ADMIN_UPGRADES, migrationChecksum } from '../src/core/db/upgrades';

if (ADMIN_UPGRADES.length === 0) console.info('אין שדרוגים מעבר לנקודת הבסיס (0001_initial).');
for (const upgrade of ADMIN_UPGRADES) console.info(`'${upgrade.id}': '${migrationChecksum(upgrade.statements)}',`);
