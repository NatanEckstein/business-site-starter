import { ADMIN_DDL, PUBLIC_DDL } from '../../src/core/db/ddl';
import { ADMIN_UPGRADES } from '../../src/core/db/upgrades';

export type DatabaseKind = 'public' | 'admin';

export interface Migration {
  /** Never rename an ID or change the SQL after it has been deployed. */
  id: string;
  statements: readonly string[];
  /** Pin released SQL so even a fresh database rejects an accidental edit. */
  expectedChecksum?: string;
}

/**
 * The checksum each released upgrade in `src/core/db/upgrades.ts` was shipped
 * with. An upgrade missing from here, or edited after release, fails
 * `validateMigrations` before anything touches a database.
 */
const RELEASED_ADMIN_UPGRADES: Record<string, string> = {
  '0002_media_decorative': 'a7dac1a3a15973c35f0a22a50104b5f8265acef3e26a535dd6e3aa813f1bd41d',
};

// Frozen baseline: these are the exact structures created by the former
// db:setup. New schema changes belong in a new, numbered upgrade in
// src/core/db/upgrades.ts (pinned above), not in ddl.ts or in a previously
// released migration.
export const MIGRATIONS: Record<DatabaseKind, readonly Migration[]> = {
  public: [{ id: '0001_initial', statements: PUBLIC_DDL, expectedChecksum: '897dc5b4e71ae2ea6ca9632af764b442a95df776fa0a9d423cf4e86eb465d480' }],
  admin: [
    { id: '0001_initial', statements: ADMIN_DDL, expectedChecksum: 'cc0e30fcd73ef762c5ec6596c3e16eddd08e90f641a92b695c5599b5a4cfd920' },
    ...ADMIN_UPGRADES.map((upgrade) => ({ ...upgrade, expectedChecksum: RELEASED_ADMIN_UPGRADES[upgrade.id] ?? 'unreleased' })),
  ],
};
