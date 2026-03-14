/**
 * server.js — Point d'entrée de l'application OutdoorGym
 *
 * Lance un serveur Express qui :
 *   1. Initialise la base de données SQLite au démarrage
 *   2. Sert le prototype HTML statique (outdoorgym.html)
 *   3. Expose l'API REST sous /api/spots
 */

const express = require('express');
const path    = require('path');

const { initDb, getDb } = require('./database/init');
const spotsRouter       = require('./routes/spots');
const { fetchFranceSpots } = require('./services/overpass');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// CORS ouvert en développement (à restreindre en production)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ─── Fichiers statiques ───────────────────────────────────────────────────────
// Le prototype outdoorgym.html se trouve à la racine du projet.
// Express le sert automatiquement sur http://localhost:3000/outdoorgym.html
// Ajoutez vos assets (CSS, JS, images) ici quand le projet grandira.

app.use(express.static(path.join(__dirname)));

// ─── Routes API ───────────────────────────────────────────────────────────────

app.use('/api/spots', spotsRouter);

// ─── Fallback → prototype ─────────────────────────────────────────────────────
// Toute URL inconnue renvoie le prototype HTML (utile quand le front
// devient une SPA avec son propre routeur).

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'outdoorgym.html'));
});

// ─── Démarrage ────────────────────────────────────────────────────────────────

initDb();

// ─── Auto-import OSM au démarrage si la DB est vide ──────────────────────────
async function autoImportIfEmpty() {
  try {
    const db    = getDb();
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM spots').get();
    if (n > 0) {
      console.log(`[AutoImport] DB déjà peuplée (${n} spots) — import ignoré`);
      return;
    }
    console.log('[AutoImport] DB vide → lancement import France OSM…');
    const spots = await fetchFranceSpots();
    const upsert = db.prepare(`
      INSERT INTO spots (osm_id, name, type, lat, lng, equipment, source, status)
      VALUES (@osm_id, @name, @type, @lat, @lng, @equipment, @source, @status)
      ON CONFLICT(osm_id) DO UPDATE SET
        name = excluded.name, equipment = excluded.equipment,
        updated_at = datetime('now')
    `);
    db.transaction(list => list.forEach(s => upsert.run(s)))(spots);
    console.log(`[AutoImport] ${spots.length} spots importés`);
  } catch (err) {
    console.error('[AutoImport] Erreur (non bloquante) :', err.message);
  }
}

app.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════╗
  ║   OutdoorGym  →  http://localhost:${PORT}   ║
  ╠══════════════════════════════════════════╣
  ║   GET  /api/spots                        ║
  ║   POST /api/spots                        ║
  ║   POST /api/spots/:id/report             ║
  ╚══════════════════════════════════════════╝
  `);
  autoImportIfEmpty();
});
