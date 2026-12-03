/**
 * Generates an ADMIN_PASSWORD_HASH for development and preview logins.
 * Password login is refused in production regardless of this value.
 */
import './lib/load-env';
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../src/core/security/crypto';

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const password = await rl.question('סיסמה לפיתוח: ');
  rl.close();

  if (password.length < 12) {
    console.error('הסיסמה חייבת להיות באורך 12 תווים לפחות.');
    process.exit(1);
  }
  console.info('\nהוסף ל-.env.local:\n');
  console.info(`ADMIN_PASSWORD_HASH=${hashPassword(password)}\n`);
}

void main();
