const { existsSync, renameSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
function archiveSession(directory) {
  if (!existsSync(directory)) return null;
  let pid;
  try { pid = Number(readFileSync(path.join(directory, 'bot.lock'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (Number.isInteger(pid) && pid > 0) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code !== 'ESRCH') throw error; pid = null; }
    if (pid) throw new Error('Outra instância está usando esta sessão. Encerre o outro bot antes de gerar um novo QR Code.');
  }
  const backup = `${directory}-backup-${Date.now()}-${randomUUID().slice(0, 8)}`;
  renameSync(directory, backup);
  return backup;
}
module.exports = { archiveSession };
