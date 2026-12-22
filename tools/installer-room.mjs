// For tools/installer-check.ps1: makes a small real room in this user's Haus folder, or prints what the room holds.
//   node tools/installer-room.mjs make    node tools/installer-room.mjs read
import { Room } from '../dist/store.js';
const room = new Room();
if (process.argv[2] === 'make') {
  for (let i = 1; i <= 12; i++) room.post(i % 3 ? 'Vesper' : 'you', !!(i % 3), `message ${i}`);
  room.addTask('you', false, 'a task that has to survive');
  await new Promise(r => setTimeout(r, 1500));
}
console.log(JSON.stringify([room.messages(0, 1000).map(m => [m.who, m.text]), room.tasks(true).map(t => t.title)]));
process.exit(0);
