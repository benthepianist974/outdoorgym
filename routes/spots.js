/**
 * routes/spots.js
 *
 * GET  /api/spots            → liste les spots (avec sync OSM optionnelle)
 * POST /api/spots            → ajoute un spot manuellement
 * POST /api/spots/:id/report → signale un problème sur un spot
 */

const express = require('express');
const router  = express.Router();

const { getDb }         = require('../database/init');
const { fetchOsmSpots } = require('../services/overpass');

// ─── GET /api/spots ───────────────────────────────────────────────────────────
//
// Query params :
//   lat    (number) – latitude du centre (optionnel)
//   lng    (number) – longitude du centre (optionnel)
//   radius (number) – rayon en km, défaut 5
//   type   (string) – filtre : 'street' | 'ping' | 'parcours' | 'all'
//
// Si lat+lng fournis, on interroge Overpass avant de répondre (upsert).

router.get('/', async (req, res) => {
  try {
    const db = getDb();
    const { lat, lng, type } = req.query;
    const radius = parseFloat(req.query.radius) || 5;

    // ── Sync Overpass si coordonnées fournies ──────────────────────────────
    if (lat && lng) {
      const parsedLat = parseFloat(lat);
      const parsedLng = parseFloat(lng);

      if (isNaN(parsedLat) || isNaN(parsedLng)) {
        return res.status(400).json({ error: 'lat et lng doivent être des nombres valides' });
      }

      const osmSpots = await fetchOsmSpots(parsedLat, parsedLng, radius);

      // Upsert : insert si nouveau, mise à jour du nom/équipements si déjà connu
      const upsert = db.prepare(`
        INSERT INTO spots (osm_id, name, type, lat, lng, equipment, source, status)
        VALUES (@osm_id, @name, @type, @lat, @lng, @equipment, @source, @status)
        ON CONFLICT(osm_id) DO UPDATE SET
          name       = excluded.name,
          equipment  = excluded.equipment,
          updated_at = datetime('now')
      `);

      const insertMany = db.transaction(spots => spots.forEach(s => upsert.run(s)));
      insertMany(osmSpots);

      console.log(`[Overpass] ${osmSpots.length} spots importés / mis à jour`);
    }

    // ── Requête DB ─────────────────────────────────────────────────────────
    const conditions = [];
    const params     = [];

    if (type && type !== 'all') {
      conditions.push('type = ?');
      params.push(type);
    }

    if (lat && lng) {
      const delta = radius / 111;
      conditions.push('lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?');
      params.push(
        parseFloat(lat) - delta, parseFloat(lat) + delta,
        parseFloat(lng) - delta, parseFloat(lng) + delta,
      );
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const spots = db.prepare(`
      SELECT id, osm_id, name, type, lat, lng, equipment,
             source, status, rating, rating_count, created_at
      FROM spots
      ${where}
      ORDER BY name
    `).all(...params);

    const result = spots.map(s => ({
      ...s,
      equipment: JSON.parse(s.equipment || '[]'),
    }));

    res.json({ count: result.length, spots: result });

  } catch (err) {
    console.error('[GET /api/spots]', err.message);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
});

// ─── POST /api/spots ──────────────────────────────────────────────────────────
//
// Body JSON requis : { name, type, lat, lng }
// Body JSON optionnel : { equipment: string[] }
//
// Crée un spot ajouté manuellement par un utilisateur.

router.post('/', (req, res) => {
  try {
    const db = getDb();
    const { name, type, lat, lng, equipment = [] } = req.body;

    // Validation
    if (!name || !type || lat == null || lng == null) {
      return res.status(400).json({ error: 'Champs requis : name, type, lat, lng' });
    }
    if (!['street', 'ping', 'parcours'].includes(type)) {
      return res.status(400).json({
        error: "Type invalide. Valeurs acceptées : 'street', 'ping', 'parcours'",
      });
    }
    if (typeof lat !== 'number' || typeof lng !== 'number') {
      return res.status(400).json({ error: 'lat et lng doivent être des nombres' });
    }
    if (!Array.isArray(equipment)) {
      return res.status(400).json({ error: 'equipment doit être un tableau de chaînes' });
    }

    const result = db.prepare(`
      INSERT INTO spots (name, type, lat, lng, equipment, source, status)
      VALUES (?, ?, ?, ?, ?, 'user', 'unknown')
    `).run(name, type, lat, lng, JSON.stringify(equipment));

    const spot = db.prepare('SELECT * FROM spots WHERE id = ?').get(result.lastInsertRowid);

    res.status(201).json({
      ...spot,
      equipment: JSON.parse(spot.equipment),
    });

  } catch (err) {
    console.error('[POST /api/spots]', err.message);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
});

// ─── POST /api/spots/:id/report ───────────────────────────────────────────────
//
// Body JSON requis  : { type }
// Body JSON optionnel : { description }
//
// Types acceptés : 'broken' | 'missing' | 'wrong_location' | 'dirty' | 'other'
//
// Règle métier : si un spot cumule ≥ 3 signalements "broken", son status
// passe automatiquement à 'degraded'.

router.post('/:id/report', (req, res) => {
  try {
    const db     = getDb();
    const spotId = parseInt(req.params.id, 10);

    if (isNaN(spotId)) {
      return res.status(400).json({ error: 'ID de spot invalide' });
    }

    const { type = 'other', description } = req.body;
    const validTypes = ['broken', 'missing', 'wrong_location', 'dirty', 'other'];

    if (!validTypes.includes(type)) {
      return res.status(400).json({
        error: `Type de signalement invalide. Valeurs : ${validTypes.join(', ')}`,
      });
    }

    // Vérification existence du spot
    const spot = db.prepare('SELECT id FROM spots WHERE id = ?').get(spotId);
    if (!spot) {
      return res.status(404).json({ error: `Spot #${spotId} introuvable` });
    }

    // Insertion du signalement
    const result = db.prepare(`
      INSERT INTO reports (spot_id, type, description)
      VALUES (?, ?, ?)
    `).run(spotId, type, description || null);

    // Règle automatique : ≥ 3 signalements "broken" → status degraded
    if (type === 'broken') {
      const { cnt } = db.prepare(
        "SELECT COUNT(*) AS cnt FROM reports WHERE spot_id = ? AND type = 'broken'"
      ).get(spotId);

      if (cnt >= 3) {
        db.prepare(
          "UPDATE spots SET status = 'degraded', updated_at = datetime('now') WHERE id = ?"
        ).run(spotId);
        console.log(`[Report] Spot #${spotId} marqué 'degraded' (${cnt} signalements broken)`);
      }
    }

    res.status(201).json({
      id:          result.lastInsertRowid,
      spot_id:     spotId,
      type,
      description: description || null,
      created_at:  new Date().toISOString(),
    });

  } catch (err) {
    console.error('[POST /api/spots/:id/report]', err.message);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
});

// ─── POST /api/spots/:id/rate ─────────────────────────────────────────────────
//
// Body JSON requis : { rating: number }  → valeur entre 1 et 5
//
// Calcule une moyenne glissante et met à jour rating + rating_count.

router.post('/:id/rate', (req, res) => {
  try {
    const db     = getDb();
    const spotId = parseInt(req.params.id, 10);

    if (isNaN(spotId)) {
      return res.status(400).json({ error: 'ID de spot invalide' });
    }

    const r = parseFloat(req.body.rating);
    if (isNaN(r) || r < 1 || r > 5) {
      return res.status(400).json({ error: 'La note doit être un nombre entre 1 et 5' });
    }

    const spot = db.prepare('SELECT id, rating, rating_count FROM spots WHERE id = ?').get(spotId);
    if (!spot) {
      return res.status(404).json({ error: `Spot #${spotId} introuvable` });
    }

    const newCount  = spot.rating_count + 1;
    const newRating = (spot.rating * spot.rating_count + r) / newCount;

    db.prepare(`
      UPDATE spots SET rating = ?, rating_count = ?, updated_at = datetime('now') WHERE id = ?
    `).run(newRating, newCount, spotId);

    const updated = db.prepare('SELECT id, rating, rating_count FROM spots WHERE id = ?').get(spotId);
    console.log(`[Rate] Spot #${spotId} → ${updated.rating.toFixed(2)}/5 (${updated.rating_count} votes)`);

    res.json({ id: spotId, rating: updated.rating, rating_count: updated.rating_count });

  } catch (err) {
    console.error('[POST /api/spots/:id/rate]', err.message);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
});

module.exports = router;
