// Generates 100,000 contact rows as CSV and XLSX, with deliberately bad rows mixed in.
// Usage: node tools/gen-import-data.mjs [rows]
import fs from 'node:fs';
import ExcelJS from 'exceljs';

const N = Number(process.argv[2] ?? 100000);
const first = ['Chidi', 'Amaka', 'Ngozi', 'Emeka', 'Fatima', 'Musa', 'Aisha', 'Tunde', 'Bola', 'Kemi', 'Ibrahim', 'Zainab', 'Obinna', 'Yetunde', 'Segun', 'Hauwa', 'Uche', 'Folake', 'Danjuma', 'Blessing'];
const last = ['Okafor', 'Adeyemi', 'Bello', 'Eze', 'Abdullahi', 'Balogun', 'Nwosu', 'Ibrahim', 'Oladipo', 'Umar', 'Okeke', 'Lawal', 'Chukwu', 'Sani', 'Afolabi', 'Yusuf', 'Obi', 'Olawale', 'Garba', 'Ojo'];
const cities = ['Lagos', 'Abuja', 'Kano', 'Port Harcourt', 'Ibadan', 'Enugu', 'Kaduna', 'Benin City', 'Jos', 'Owerri'];
const jobs = ['Manager', 'Accountant', 'Engineer', 'Trader', 'Teacher', 'Driver', 'Nurse', 'Developer', 'Director', 'Clerk'];
const pick = (a, i, k) => a[(i * k + (i >> 3)) % a.length];

// What goes wrong, and where. Every Nth row gets one defect so the counts are exact.
const BAD = [
  [251, 'invalid email', (r) => { r[2] = 'not-an-email'; }],
  [337, 'email with spaces', (r) => { r[2] = 'chidi okafor@mail'; }],
  [503, 'letters in phone', (r) => { r[3] = '08O12ab4567'; }],
  [701, 'phone too short', (r) => { r[3] = '123'; }],
  [1009, 'no name at all', (r) => { r[0] = ''; r[1] = ''; }],
  [1511, 'all blank row', (r) => { r.fill(''); }],
  [2003, 'date nonsense', (r) => { r[6] = '31/31/2099'; }],
  [3001, 'very long name', (r) => { r[0] = 'X'.repeat(400); }],
  [4001, 'quote and comma inside a field', (r) => { r[5] = 'Okafor, "Sons" & Co\nLagos'; }],
  [5003, 'duplicate of an earlier row', (r, i) => { r[2] = `user${i - 5002}@example.ng`; }],
];
const header = ['First name', 'Last name', 'Email', 'Phone', 'City', 'Company', 'Created on', 'Job title'];
const stats = Object.fromEntries(BAD.map(([, name]) => [name, 0]));
const rows = [];
for (let i = 1; i <= N; i++) {
  const r = [pick(first, i, 7), pick(last, i, 11), `user${i}@example.ng`, `+23480${String(10000000 + ((i * 7919) % 90000000))}`, pick(cities, i, 3), `${pick(last, i, 5)} Trading ${i % 997}`, `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`, pick(jobs, i, 13)];
  for (const [every, name, fn] of BAD) if (i % every === 0) { fn(r, i); stats[name]++; break; }
  rows.push(r);
}
const esc = (v) => (/[",\r\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
fs.writeFileSync('fixtures/contacts-100k.csv', '﻿' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n');

const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: 'fixtures/contacts-100k.xlsx', useStyles: false });
const ws = wb.addWorksheet('Contacts');
ws.addRow(header).commit();
for (const r of rows) ws.addRow(r).commit();
await wb.commit();
const bad = Object.values(stats).reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ rows: N, deliberatelyBad: bad, expectedGood: N - bad, stats }, null, 1));
