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

const { initDb }    = require('./database/init');
const spotsRouter   = require('./routes/spots');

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
});
