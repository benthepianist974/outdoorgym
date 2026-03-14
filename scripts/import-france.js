/**
 * scripts/import-france.js
 *
 * Import batch de tous les équipements sportifs en plein air
 * de France métropolitaine depuis Overpass OSM.
 *
 * Usage :
 *   npm run import-france
 *   node scripts/import-france.js
 *
 * Durée estimée : 30–120 s selon la charge des serveurs Overpass.
 */

'use strict';

const path = require('path');
process.chdir(path.join(__dirname, '..'));

const { initDb, getDb }      = require('../database/init');
const { fetchFranceSpots }   = require('../services/overpass');

async function main() {
  console.log('');
  console.log('╔══════════════════════════════════════════╗');
  console.log('║     OutdoorGym — Import France OSM       ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log('');

  initDb();
  const db = getDb();

  console.log('[1/3] Requête Overpass en cours (France entière, 30–120 s)…');
  const spots = await fetchFranceSpots();
  console.log(`[1/3] ${spots.length} spots récupérés depuis OSM`);

  const upsert = db.prepare(`
    INSERT INTO spots (osm_id, name, type, lat, lng, equipment, source, status)
    VALUES (@osm_id, @name, @type, @lat, @lng, @equipment, @source, @status)
    ON CONFLICT(osm_id) DO UPDATE SET
      name       = excluded.name,
      equipment  = excluded.equipment,
      updated_at = datetime('now')
  `);

  console.log('[2/3] Insertion en base de données…');

  let inserted = 0;
  let updated  = 0;

  const insertMany = db.transaction(list => {
    for (const s of list) {
      const exists = db.prepare('SELECT id FROM spots WHERE osm_id = ?').get(s.osm_id);
      upsert.run(s);
      if (exists) updated++; else inserted++;
    }
  });

  insertMany(spots);

  const total = db.prepare('SELECT COUNT(*) AS n FROM spots').get().n;
  const byType = db.prepare(
    "SELECT type, COUNT(*) AS n FROM spots WHERE source = 'osm' GROUP BY type"
  ).all();

  console.log('[2/3] Import terminé :');
  console.log(`       + ${inserted} nouveaux spots`);
  console.log(`       ~ ${updated} mis à jour`);
  console.log('');
  console.log('[3/3] État de la base :');
  console.log(`       Total : ${total} spots`);
  byType.forEach(r => console.log(`       ${r.type.padEnd(10)} : ${r.n}`));
  console.log('');

  process.exit(0);
}

main().catch(err => {
  console.error('\n[Import France] Erreur :', err.message);
  process.exit(1);
});
