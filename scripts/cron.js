/**
 * scripts/cron.js
 *
 * Refresh hebdomadaire automatique des données OSM France.
 * Tourne en parallèle du serveur Express.
 *
 * Usage :
 *   npm run cron          (process dédié)
 *   node scripts/cron.js
 *
 * Planification : tous les dimanches à 3h00 (Europe/Paris)
 */

'use strict';

const path = require('path');
process.chdir(path.join(__dirname, '..'));

const cron = require('node-cron');

const { initDb, getDb }    = require('./database/init');
const { fetchFranceSpots } = require('./services/overpass');

async function runImport() {
  console.log(`[Cron] ${new Date().toISOString()} — Démarrage refresh France OSM…`);

  const db = getDb();

  const upsert = db.prepare(`
    INSERT INTO spots (osm_id, name, type, lat, lng, equipment, source, status)
    VALUES (@osm_id, @name, @type, @lat, @lng, @equipment, @source, @status)
    ON CONFLICT(osm_id) DO UPDATE SET
      name       = excluded.name,
      equipment  = excluded.equipment,
      updated_at = datetime('now')
  `);

  const spots = await fetchFranceSpots();
  const insertMany = db.transaction(list => list.forEach(s => upsert.run(s)));
  insertMany(spots);

  const total = db.prepare('SELECT COUNT(*) AS n FROM spots').get().n;
  console.log(`[Cron] Refresh terminé : ${spots.length} traités, ${total} en base`);
}

// ── Démarrage ─────────────────────────────────────────────────────────────────

initDb();

// Tous les dimanches à 3h00 (heure de Paris)
cron.schedule('0 3 * * 0', () => {
  runImport().catch(err => console.error('[Cron] Erreur :', err.message));
}, { timezone: 'Europe/Paris' });

console.log('[Cron] Planificateur actif — refresh tous les dimanches à 3h (Europe/Paris)');
console.log('[Cron] Prochain run :', getNextSunday());

function getNextSunday() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  d.setHours(3, 0, 0, 0);
  return d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
}
