// Usage: npm run create:user -- <email> "<Full Name>" <Admin|Manager|Employee> <password>
import { get, run } from '../db/db.js';
import { hashPassword } from '../lib/security.js';

const [email, name, role, password] = process.argv.slice(2);
if (!email || !name || !['Admin', 'Manager', 'Employee'].includes(role) || !password || password.length < 10) {
  console.error('Usage: npm run create:user -- <email> "<Full Name>" <Admin|Manager|Employee> <password (min 10 chars)>');
  process.exit(1);
}
const existing = get('SELECT id FROM employees WHERE email = ?', email);
if (existing) {
  run('UPDATE employees SET name = ?, role = ?, password_hash = ?, active = 1 WHERE email = ?', name, role, hashPassword(password), email);
  console.log(`Updated ${email} (${role}).`);
} else {
  run('INSERT INTO employees (email, name, role, password_hash) VALUES (?,?,?,?)', email, name, role, hashPassword(password));
  console.log(`Created ${email} (${role}).`);
}
