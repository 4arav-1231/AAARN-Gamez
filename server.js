const express = require("express");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "manhunt.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    current_game_id INTEGER
  );
  INSERT OR IGNORE INTO app_state (id, current_game_id) VALUES (1, NULL);
`);

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

const now = () => Date.now();
const getPlayers = () => db.prepare("SELECT id, name FROM players ORDER BY name COLLATE NOCASE").all();
const getCurrentGameRow = () => {
  const pointer = db.prepare("SELECT current_game_id FROM app_state WHERE id=1").get();
  if (!pointer?.current_game_id) return null;
  return db.prepare("SELECT * FROM games WHERE id=?").get(pointer.current_game_id) || null;
};
const saveGame = (id, state) => {
  db.prepare("UPDATE games SET state=?, updated_at=? WHERE id=?")
    .run(JSON.stringify(state), now(), id);
};
const parseGame = row => row ? JSON.parse(row.state) : null;

// Simple shared-site login. This is a convenience identity, not password security.
const sessions = new Map();
let editorLease = null;
const LEASE_MS = 15000;
function getSession(req) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const session = sessions.get(token);
  if (!session) return null;
  return { token, ...session };
}
function editorStatus() {
  if (editorLease && editorLease.expiresAt <= now()) editorLease = null;
  return editorLease ? { playerId: editorLease.playerId, playerName: getPlayers().find(p => p.id === editorLease.playerId)?.name || "Player", expiresAt: editorLease.expiresAt } : null;
}
function requireEditor(req, res) {
  const session = getSession(req);
  if (!session) { res.status(401).json({ error: "Log in with your player name first." }); return false; }
  const current = editorStatus();
  if (!current || editorLease.token !== session.token) {
    res.status(423).json({ error: current ? `${current.playerName} currently has control. Everyone else is in view-only mode.` : "Editing control is available. Click Take control to make changes." });
    return false;
  }
  editorLease.expiresAt = now() + LEASE_MS;
  return true;
}

function settleGame(state) {
  if (!state) return state;
  const time = now();

  if (state.paused) return state;
  if (state.phase === "hiding" && time >= state.hideEndsAt) {
    state.phase = "playing";
    state.gameStartedAt = state.hideEndsAt;
    state.gameEndsAt = state.hideEndsAt + 20 * 60 * 1000;
  }

  if (state.phase === "playing" && state.runners.length === 0) {
    state.phase = "finished";
    state.winner = "hunters";
    state.finishedAt = time;
  } else if (state.phase === "playing" && time >= state.gameEndsAt) {
    state.phase = "finished";
    state.winner = state.runners.length > 0 ? "runners" : "hunters";
    state.finishedAt = state.gameEndsAt;
  }
  return state;
}

function currentGame() {
  const row = getCurrentGameRow();
  if (!row) return null;
  const state = parseGame(row);
  const before = JSON.stringify(state);
  settleGame(state);
  if (JSON.stringify(state) !== before) saveGame(row.id, state);
  return { id: row.id, ...state };
}

function createGame(hunterId) {
  const players = getPlayers();
  if (players.length < 2) throw new Error("Add at least two players before starting a game.");
  const hunter = players.find(p => p.id === Number(hunterId));
  if (!hunter) throw new Error("Choose a valid hunter.");

  const state = {
    phase: "setup",
    hunterId: hunter.id,
    hunters: [hunter.id],
    runners: players.filter(p => p.id !== hunter.id).map(p => p.id),
    tags: [],
    createdAt: now(),
    hideEndsAt: null,
    gameStartedAt: null,
    gameEndsAt: null,
    winner: null,
    finishedAt: null,
    paused: false,
    pausedAt: null
  };
  const timestamp = now();
  const result = db.prepare("INSERT INTO games (state, created_at, updated_at) VALUES (?, ?, ?)")
    .run(JSON.stringify(state), timestamp, timestamp);
  db.prepare("UPDATE app_state SET current_game_id=? WHERE id=1").run(result.lastInsertRowid);
  return { id: Number(result.lastInsertRowid), ...state };
}

function publicState() {
  const game = currentGame();
  const players = getPlayers();
  const playerMap = Object.fromEntries(players.map(p => [p.id, p.name]));
  let timers = { hidingSeconds: 0, gameSeconds: 0 };
  const clockNow = game?.paused ? game.pausedAt : now();
  if (game?.phase === "hiding") {
    timers.hidingSeconds = Math.max(0, Math.ceil((game.hideEndsAt - clockNow) / 1000));
  }
  if (game?.phase === "playing") {
    timers.gameSeconds = Math.max(0, Math.ceil((game.gameEndsAt - clockNow) / 1000));
  }
  const allGames = db.prepare("SELECT id, state FROM games ORDER BY id DESC").all()
    .map(row => ({ id: row.id, ...JSON.parse(row.state) }));
  const finishedGames = allGames.filter(g => g.phase === "finished");
  const stats = Object.fromEntries(players.map(p => [p.id, { playerId: p.id, name: p.name, tags: 0, wins: 0 }]));

  for (const g of finishedGames) {
    for (const tag of (g.tags || [])) {
      if (tag.taggedById && stats[tag.taggedById]) stats[tag.taggedById].tags += 1;
    }
    const winners = g.winner === "hunters" ? g.hunters : g.runners;
    for (const id of (winners || [])) {
      if (stats[id]) stats[id].wins += 1;
    }
  }

  const leaderboard = Object.values(stats);
  const mostTags = [...leaderboard].sort((a, b) => b.tags - a.tags || a.name.localeCompare(b.name));
  const mostWins = [...leaderboard].sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name));
  const history = finishedGames.slice(0, 10).map(g => ({
    id: g.id,
    winner: g.winner,
    finishedAt: g.finishedAt,
    hunters: g.hunters.map(id => playerMap[id] || "Removed player"),
    runners: g.runners.map(id => playerMap[id] || "Removed player"),
    tags: (g.tags || []).map(tag => ({
      tagged: playerMap[tag.playerId] || "Removed player",
      taggedBy: tag.taggedById ? (playerMap[tag.taggedById] || "Removed player") : "Not recorded",
      taggedAt: tag.taggedAt
    }))
  }));

  return { players, playerMap, game, timers, history, leaderboard: { mostTags, mostWins } };
}

app.post("/api/login", (req, res) => {
  const playerId = Number(req.body?.playerId);
  const player = getPlayers().find(p => p.id === playerId);
  if (!player) return res.status(400).json({ error: "Choose a player from the roster." });
  const token = require("crypto").randomBytes(32).toString("hex");
  sessions.set(token, { playerId, createdAt: now() });
  res.json({ token, player });
});
app.post("/api/register", (req, res) => {
  const name = String(req.body?.name || "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 24) return res.status(400).json({ error: "Enter a name between 1 and 24 characters." });
  try {
    const result = db.prepare("INSERT INTO players (name, created_at) VALUES (?, ?)").run(name, now());
    const player = { id: Number(result.lastInsertRowid), name };
    const token = require("crypto").randomBytes(32).toString("hex");
    sessions.set(token, { playerId: player.id, createdAt: now() });
    res.status(201).json({ token, player });
  } catch {
    res.status(409).json({ error: "That player name already exists. Try logging in with it instead." });
  }
});

app.get("/api/session", (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: "Please log in again." });
  const player = getPlayers().find(p => p.id === session.playerId);
  if (!player) { sessions.delete(session.token); return res.status(401).json({ error: "That player is no longer on the roster." }); }
  if (editorLease?.token === session.token) editorLease.expiresAt = now() + LEASE_MS;
  const editor = editorStatus();
  res.json({ player, isEditor: !!editor && editorLease.token === session.token, editor });
});
app.post("/api/lock/claim", (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: "Log in first." });
  const current = editorStatus();
  if (current && editorLease.token !== session.token) return res.status(423).json({ error: `${current.playerName} currently has control.` });
  editorLease = { token: session.token, playerId: session.playerId, expiresAt: now() + LEASE_MS };
  res.json({ ok: true });
});
app.post("/api/lock/release", (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: "Log in first." });
  if (editorLease?.token === session.token) editorLease = null;
  res.json({ ok: true });
});
app.post("/api/logout", (req, res) => {
  const session = getSession(req);
  if (session) {
    if (editorLease?.token === session.token) editorLease = null;
    sessions.delete(session.token);
  }
  res.json({ ok: true });
});
app.get("/api/state", (req, res) => {
  const session = getSession(req);
  const editor = editorStatus();
  res.json({ ...publicState(), session: session ? { player: getPlayers().find(p => p.id === session.playerId) || null, isEditor: !!editor && editorLease.token === session.token } : null, editor });
});

app.post("/api/players", (req, res) => {
  if (!requireEditor(req, res)) return;
  const name = String(req.body?.name || "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 24) return res.status(400).json({ error: "Enter a name between 1 and 24 characters." });
  try {
    const result = db.prepare("INSERT INTO players (name, created_at) VALUES (?, ?)").run(name, now());
    res.status(201).json({ id: Number(result.lastInsertRowid), name });
  } catch {
    res.status(409).json({ error: "That player name already exists." });
  }
});

app.delete("/api/players/:id", (req, res) => {
  if (!requireEditor(req, res)) return;
  const id = Number(req.params.id);
  const game = currentGame();
  if (game && ["hiding", "playing"].includes(game.phase) &&
      (game.hunters.includes(id) || game.runners.includes(id))) {
    return res.status(409).json({ error: "You cannot remove a player during an active game." });
  }
  db.prepare("DELETE FROM players WHERE id=?").run(id);
  res.json({ ok: true });
});

app.post("/api/games", (req, res) => {
  if (!requireEditor(req, res)) return;
  try {
    const game = createGame(req.body?.hunterId);
    res.status(201).json(game);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/games/start", (req, res) => {
  if (!requireEditor(req, res)) return;
  const row = getCurrentGameRow();
  if (!row) return res.status(404).json({ error: "Create a game first." });
  const state = parseGame(row);
  if (state.phase !== "setup") return res.status(409).json({ error: "This game has already started." });
  state.phase = "hiding";
  state.hideEndsAt = now() + 60 * 1000;
  saveGame(row.id, state);
  res.json({ id: row.id, ...state });
});

app.post("/api/games/tag", (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: "Log in first to record a tag." });
  const row = getCurrentGameRow();
  if (!row) return res.status(404).json({ error: "No current game." });
  const state = settleGame(parseGame(row));
  if (state.phase !== "playing") {
    saveGame(row.id, state);
    return res.status(409).json({ error: "Tags can only be recorded during the 20-minute game." });
  }
  const playerId = Number(req.body?.playerId);
  const taggedById = session.playerId;
  if (!state.runners.includes(playerId)) return res.status(400).json({ error: "That player is not currently a runner." });
  if (!taggedById || !state.hunters.includes(taggedById)) return res.status(403).json({ error: "You must be logged in as a current hunter to record a tag." });
  state.runners = state.runners.filter(id => id !== playerId);
  state.hunters.push(playerId);
  state.tags.push({ playerId, taggedById, taggedAt: now() });
  settleGame(state);
  saveGame(row.id, state);
  res.json({ id: row.id, ...state });
});

app.post("/api/games/control", (req, res) => {
  if (!requireEditor(req, res)) return;
  const row = getCurrentGameRow();
  if (!row) return res.status(404).json({ error: "No current game." });
  const state = parseGame(row);
  const action = String(req.body?.action || "");
  const amount = Math.max(0, Math.min(30, Number(req.body?.minutes) || 1)) * 60 * 1000;
  if (action === "pause") {
    if (!["hiding", "playing"].includes(state.phase)) return res.status(409).json({ error: "There is no running timer to pause." });
    if (!state.paused) { state.paused = true; state.pausedAt = now(); }
  } else if (action === "resume") {
    if (!state.paused) return res.status(409).json({ error: "The timer is not paused." });
    const shift = now() - state.pausedAt;
    if (state.phase === "hiding") state.hideEndsAt += shift;
    if (state.phase === "playing") state.gameEndsAt += shift;
    state.paused = false; state.pausedAt = null;
  } else if (action === "addTime" || action === "removeTime") {
    if (!["hiding", "playing"].includes(state.phase)) return res.status(409).json({ error: "Time can only be adjusted during a countdown or game." });
    const key = state.phase === "hiding" ? "hideEndsAt" : "gameEndsAt";
    state[key] += action === "addTime" ? amount : -amount;
    if (state[key] < now()) state[key] = now();
  } else if (action === "stop") {
    state.phase = "finished"; state.winner = null; state.finishedAt = now(); state.paused = false; state.pausedAt = null;
  } else if (action === "surrender") {
    const session = getSession(req);
    const surrendering = state.hunters.includes(session.playerId) ? "hunters" : state.runners.includes(session.playerId) ? "runners" : null;
    if (!surrendering) return res.status(403).json({ error: "You must be on a team in the current game to surrender." });
    state.phase = "finished"; state.winner = surrendering === "hunters" ? "runners" : "hunters"; state.finishedAt = now(); state.paused = false; state.pausedAt = null;
  } else return res.status(400).json({ error: "Unknown game control." });
  settleGame(state); saveGame(row.id, state);
  res.json({ id: row.id, ...state });
});

app.post("/api/games/next", (req, res) => {
  if (!requireEditor(req, res)) return;
  const previous = currentGame();
  if (previous && previous.phase !== "finished") {
    return res.status(409).json({ error: "Finish the current game before creating the next one." });
  }
  const players = getPlayers();
  if (players.length < 2) return res.status(400).json({ error: "You need at least two players." });
  let candidates = players;
  if (previous && players.length > 1) {
    candidates = players.filter(p => p.id !== previous.hunterId);
  }
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  try {
    res.status(201).json(createGame(chosen.id));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Manhunt Hub running on port ${PORT}`);
});