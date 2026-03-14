/**
 * services/overpass.js
 *
 * Interroge l'API Overpass (OSM) pour récupérer les équipements sportifs
 * en plein air autour d'un point géographique.
 *
 * Tags OSM interrogés :
 *   - leisure=fitness_station  → stations de street workout / parcours santé
 *   - amenity=table_tennis     → tables de ping-pong
 */

const fetch = require('node-fetch');

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

// ─── Mapping OSM tag → type applicatif ───────────────────────────────────────

function osmTagToType(tags) {
  if (tags.amenity === 'table_tennis') return 'ping';

  if (tags.leisure === 'fitness_station') {
    // Si le nom mentionne "parcours" ou "santé", on classe en parcours santé
    const name = (tags.name || tags['name:fr'] || '').toLowerCase();
    if (name.includes('parcours') || name.includes('santé') || name.includes('sante')) {
      return 'parcours';
    }
    return 'street';
  }

  return 'street'; // fallback
}

// ─── Extraction des équipements depuis les tags OSM ───────────────────────────

function extractEquipment(tags) {
  const equip = [];

  // Agrès de street workout
  if (tags['fitness:horizontal_bar'])    equip.push('Barre de traction');
  if (tags['fitness:parallel_bars'])     equip.push('Barres parallèles');
  if (tags['fitness:rings'])             equip.push('Anneaux');
  if (tags['fitness:push-up_bars'])      equip.push('Push-up bars');
  if (tags['fitness:dip_bars'])          equip.push('Dips');
  if (tags['fitness:rope_climbing'])     equip.push('Corde à grimper');
  if (tags['fitness:balance_beam'])      equip.push('Poutre d\'équilibre');
  if (tags['fitness:exercise_bike'])     equip.push('Vélo statique');
  if (tags['fitness:sit-up_bench'])      equip.push('Banc abdominaux');
  if (tags['fitness:stepping_machine'])  equip.push('Stepper');
  if (tags['fitness:climbing_frame'])    equip.push('Mur d\'escalade');

  // Ping-pong
  if (tags.amenity === 'table_tennis') {
    equip.push('Table ping-pong');
    if (tags.covered === 'yes')                     equip.push('Couverte');
    if (!tags.access || tags.access === 'yes')      equip.push('Accès libre');
  }

  return equip;
}

// ─── Construction de la requête Overpass QL ───────────────────────────────────

function buildOverpassQuery(south, west, north, east) {
  const bbox = `${south},${west},${north},${east}`;

  return `
[out:json][timeout:25];
(
  node[leisure=fitness_station](${bbox});
  way[leisure=fitness_station](${bbox});
  node[amenity=table_tennis](${bbox});
  way[amenity=table_tennis](${bbox});
);
out center tags;
  `.trim();
}

// ─── Calcul de la bounding box à partir d'un centre + rayon ──────────────────

function getBoundingBox(lat, lng, radiusKm) {
  const deltaLat = radiusKm / 111;
  const deltaLng = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  return {
    south: lat - deltaLat,
    north: lat + deltaLat,
    west:  lng - deltaLng,
    east:  lng + deltaLng,
  };
}

// ─── Export principal ─────────────────────────────────────────────────────────

/**
 * Récupère les spots sportifs depuis Overpass autour d'un point.
 *
 * @param {number} lat      Latitude du centre
 * @param {number} lng      Longitude du centre
 * @param {number} radiusKm Rayon de recherche en kilomètres (défaut : 5)
 * @returns {Promise<Array>} Liste de spots formatés pour l'insertion en DB
 */
async function fetchOsmSpots(lat, lng, radiusKm = 5) {
  const { south, west, north, east } = getBoundingBox(lat, lng, radiusKm);
  const query = buildOverpassQuery(south, west, north, east);

  const response = await fetch(OVERPASS_URL, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    `data=${encodeURIComponent(query)}`,
    timeout: 30000,
  });

  if (!response.ok) {
    throw new Error(`Overpass API ${response.status}: ${response.statusText}`);
  }

  const data = await response.json();

  return data.elements
    .map(el => {
      // Les ways ont un champ "center" ; les nodes ont lat/lon directement
      const elLat = el.lat ?? el.center?.lat;
      const elLng = el.lon  ?? el.center?.lon;
      const tags  = el.tags || {};

      if (!elLat || !elLng) return null;

      return {
        osm_id:    `${el.type}/${el.id}`,
        name:      tags.name || tags['name:fr'] || 'Équipement sportif',
        type:      osmTagToType(tags),
        lat:       elLat,
        lng:       elLng,
        equipment: JSON.stringify(extractEquipment(tags)),
        source:    'osm',
        status:    'unknown',
      };
    })
    .filter(Boolean);
}

// ─── Import batch France entière ──────────────────────────────────────────────
//
// Bounding box France métropolitaine + Corse.
// Timeout 120 s, maxsize 1 Go pour absorber le volume de données.

async function fetchFranceSpots() {
  const query = `
[out:json][timeout:120][maxsize:1073741824];
(
  node[leisure=fitness_station](41.33,-5.14,51.12,9.56);
  way[leisure=fitness_station](41.33,-5.14,51.12,9.56);
  node[amenity=table_tennis](41.33,-5.14,51.12,9.56);
  way[amenity=table_tennis](41.33,-5.14,51.12,9.56);
);
out center tags;
  `.trim();

  const response = await fetch(OVERPASS_URL, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    `data=${encodeURIComponent(query)}`,
    timeout: 130000,
  });

  if (!response.ok) {
    throw new Error(`Overpass API ${response.status}: ${response.statusText}`);
  }

  const data = await response.json();

  return data.elements
    .map(el => {
      const elLat = el.lat ?? el.center?.lat;
      const elLng = el.lon  ?? el.center?.lon;
      const tags  = el.tags || {};
      if (!elLat || !elLng) return null;
      return {
        osm_id:    `${el.type}/${el.id}`,
        name:      tags.name || tags['name:fr'] || 'Équipement sportif',
        type:      osmTagToType(tags),
        lat:       elLat,
        lng:       elLng,
        equipment: JSON.stringify(extractEquipment(tags)),
        source:    'osm',
        status:    'unknown',
      };
    })
    .filter(Boolean);
}

module.exports = { fetchOsmSpots, fetchFranceSpots };
