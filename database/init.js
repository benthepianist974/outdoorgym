const Database = require('better-sqlite3');
const path = require('path');

// Sur Railway : DATA_DIR pointe vers le volume persistant (/data)
// En local   : le fichier reste dans database/
const DB_DIR  = process.env.DATA_DIR || __dirname;
const DB_PATH = path.join(DB_DIR, 'outdoorgym.db');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');   // Meilleure perf en lecture/écriture simultanée
    db.pragma('foreign_keys = ON');    // Intégrité référentielle obligatoire
  }
  return db;
}

function initDb() {
  const database = getDb();

  database.exec(`
    -- ─── Table spots ─────────────────────────────────────────────────────────
    -- Recense chaque équipement sportif, qu'il vienne d'OSM ou d'un utilisateur.
    -- osm_id est UNIQUE pour éviter les doublons lors des imports Overpass.
    CREATE TABLE IF NOT EXISTS spots (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      osm_id        TEXT    UNIQUE,          -- ex. "node/123456" ou NULL si ajout manuel
      name          TEXT    NOT NULL,
      type          TEXT    NOT NULL
                    CHECK(type IN ('street','ping','parcours')),
      lat           REAL    NOT NULL,
      lng           REAL    NOT NULL,
      equipment     TEXT    NOT NULL DEFAULT '[]',  -- tableau JSON d'équipements
      source        TEXT    NOT NULL DEFAULT 'user'
                    CHECK(source IN ('osm','user')),
      status        TEXT    NOT NULL DEFAULT 'unknown'
                    CHECK(status IN ('ok','degraded','unknown')),
      rating        REAL    NOT NULL DEFAULT 0,
      rating_count  INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_spots_type   ON spots(type);
    CREATE INDEX IF NOT EXISTS idx_spots_coords ON spots(lat, lng);

    -- ─── Table reports ────────────────────────────────────────────────────────
    -- Signalements utilisateurs liés à un spot.
    -- ON DELETE CASCADE : si le spot est supprimé, ses signalements le sont aussi.
    CREATE TABLE IF NOT EXISTS reports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      spot_id     INTEGER NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
      type        TEXT    NOT NULL DEFAULT 'other'
                  CHECK(type IN ('broken','missing','wrong_location','dirty','other')),
      description TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_reports_spot ON reports(spot_id);
  `);

  console.log('[DB] Tables spots et reports initialisées →', DB_PATH);
  return database;
}

module.exports = { getDb, initDb };
