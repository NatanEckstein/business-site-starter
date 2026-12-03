import './lib/load-env';
import { readBootstrapConfig } from './db/bootstrap-config';

try {
  readBootstrapConfig();
  console.info('מסד תוכן: מוגדר\nמסד ניהול: מוגדר\nסביבת bootstrap תקינה.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'תצורת bootstrap אינה תקינה');
  process.exit(1);
}
