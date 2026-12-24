const $ = selector => document.querySelector(selector);
let latest = null;
let toastTimer;
const API_BASE = location.hostname.endsWith("github.io") ? "https://manhunt-hub.onrender.com" : "";

async function api(url, options = {}) {
  const response = await fetch(`${API_BASE}${url}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2600);
}
function fmt(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function nameOf(id) { return latest?.playerMap?.[id] || "Removed player"; }
function phaseName(phase) {
  return ({ setup: "Setup", hiding: "Hide countdown", playing: "Game in progress", finished: "Finished" })[phase] || "No game";
}
function renderNavigation() {
  const page = location.hash.replace("#", "") || "games";
  const valid = ["games", "players", "manhunt", "leaderboard"].includes(page) ? page : "games";
  document.querySelectorAll(".page").forEach(el => el.classList.toggle("hidden", el.id !== `${valid}-page`));
  document.querySelectorAll("nav a").forEach(el => el.classList.toggle("active", el.dataset.page === valid));
}
window.addEventListener("hashchange", renderNavigation);

function renderPlayers() {
  const players = latest.players;
  $("#player-count").textContent = `${players.length} player${players.length === 1 ? "" : "s"}`;
  $("#roster-total").textContent = players.length;
  $("#player-list").innerHTML = players.length ? players.map(p => `
    <div class="person-row"><span class="person-name">${escapeHtml(p.name)}</span>
    <button class="remove-player" data-remove="${p.id}" aria-label="Remove ${escapeHtml(p.name)}">×</button></div>`).join("") : '<p class="muted">No players yet. Add your first player above.</p>';

  const select = $("#hunter-select");
  const previous = select.value;
  select.innerHTML = players.length ? players.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("") : '<option value="">Add players first</option>';
  if (players.some(p => String(p.id) === previous)) select.value = previous;
  select.disabled = players.length < 2;
  $("#create-game").disabled = players.length < 2;
}
function renderTeam(ids, hunter) {
  if (!ids.length) return '<p class="muted">No players</p>';
  return ids.map(id => `<div class="person-row"><span class="person-name">${escapeHtml(nameOf(id))}</span><span class="role-tag ${hunter ? "hunter" : ""}">${hunter ? "Hunter" : "Runner"}</span></div>`).join("");
}
function renderDashboard() {
  const game = latest.game;
  $("#phase-pill").textContent = phaseName(game?.phase);
  if (!game) {
    $("#current-game").innerHTML = '<div class="empty-state">No game has been created yet. Open Manhunt to set one up.</div>';
  } else {
    const timer = game.phase === "hiding" ? fmt(latest.timers.hidingSeconds) :
      game.phase === "playing" ? fmt(latest.timers.gameSeconds) : game.phase === "finished" ? "Finished" : "Not started";
    $("#current-game").innerHTML = `<div class="stats-grid">
      <div class="stat"><span>STATUS</span><strong>${phaseName(game.phase)}</strong></div>
      <div class="stat"><span>${game.phase === "hiding" ? "HIDE TIMER" : "GAME TIMER"}</span><strong>${timer}</strong></div>
      <div class="stat"><span>HUNTERS</span><strong>${game.hunters.length}</strong></div>
      <div class="stat"><span>RUNNERS</span><strong>${game.runners.length}</strong></div>
    </div>`;
  }
  $("#history").innerHTML = latest.history.length ? latest.history.map(g => `
    <div class="history-row"><div><strong>Game #${g.id}</strong><br><small>${new Date(g.finishedAt).toLocaleString()}</small></div>
    <span class="winner ${g.winner}">${g.winner === "runners" ? "Runners won" : "Hunters won"}</span></div>`).join("") : '<p class="muted">No completed games yet.</p>';
}
function renderManhunt() {
  const game = latest.game;
  $("#match-phase").textContent = phaseName(game?.phase);
  $("#hunters-list").innerHTML = game ? renderTeam(game.hunters, true) : '<p class="muted">—</p>';
  $("#runners-list").innerHTML = game ? renderTeam(game.runners, false) : '<p class="muted">—</p>';
  const tagSelect = $("#tag-select");
  tagSelect.innerHTML = game?.runners.length ? game.runners.map(id => `<option value="${id}">${escapeHtml(nameOf(id))}</option>`).join("") : '<option value="">No runners available</option>';
  const taggerSelect = $("#tagger-select");
  taggerSelect.innerHTML = game?.hunters.length ? game.hunters.map(id => `<option value="${id}">${escapeHtml(nameOf(id))}</option>`).join("") : '<option value="">No hunters available</option>';
  const canTag = game?.phase === "playing" && game.runners.length > 0;
  tagSelect.disabled = !canTag;
  taggerSelect.disabled = !canTag;
  $("#tag-player").disabled = !canTag;

  const startButton = game?.phase === "setup" ? '<button class="button primary" id="start-game">Start 60-second countdown</button>' : "";
  let timerMarkup = "";
  if (game) {
    const hide = game.phase === "hiding" ? latest.timers.hidingSeconds : 0;
    const play = game.phase === "playing" ? latest.timers.gameSeconds : 0;
    timerMarkup = `<div class="timer-grid">
      <div class="timer-card ${game.phase === "hiding" ? "active" : game.phase !== "setup" ? "done" : ""}"><span>HIDE & SEEK HEAD START</span><div class="timer-value">${game.phase === "setup" ? "01:00" : fmt(hide)}</div></div>
      <div class="timer-card ${game.phase === "playing" ? "active" : game.phase === "finished" ? "done" : ""}"><span>GAME TIME REMAINING</span><div class="timer-value">${game.phase === "setup" || game.phase === "hiding" ? "20:00" : fmt(play)}</div></div>
    </div>`;
  }
  let result = "";
  if (game?.phase === "finished") {
    result = `<div class="stat"><span>WINNER</span><strong class="winner ${game.winner}">${game.winner === "runners" ? "Runners win!" : "Hunters win!"}</strong></div>`;
  }
  $("#match-content").innerHTML = game ? `${timerMarkup}<div class="stats-grid">
    <div class="stat"><span>HUNTERS</span><strong>${game.hunters.length}</strong></div>
    <div class="stat"><span>RUNNERS LEFT</span><strong>${game.runners.length}</strong></div>
  </div>${result}<div class="match-actions">${startButton}</div>` : '<div class="empty-state">Create a game to see the teams and controls.</div>';
  $("#next-game-wrap").classList.toggle("hidden", game?.phase !== "finished");
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}
function renderLeaderboard() {
  const renderRows = (rows, key, label) => {
    if (!rows?.length) return '<p class="muted">Add players to start building the leaderboard.</p>';
    const sorted = [...rows].sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
    return sorted.map((p, i) => `<div class="leader-row"><span class="leader-rank">${i + 1}</span><span class="leader-name">${escapeHtml(p.name)}</span><span class="leader-value">${p[key]} ${label}</span></div>`).join("");
  };
  $("#most-tags-list").innerHTML = renderRows(latest.leaderboard?.mostTags, "tags", "tags");
  $("#most-wins-list").innerHTML = renderRows(latest.leaderboard?.mostWins, "wins", "wins");
  $("#recent-summary").innerHTML = latest.history.length ? latest.history.map(g => `
    <div class="summary-card">
      <div class="summary-top"><strong>Game #${g.id}</strong><span class="winner ${g.winner}">${g.winner === "runners" ? "Runners won" : "Hunters won"}</span></div>
      <div class="summary-details"><strong>Finished:</strong> ${new Date(g.finishedAt).toLocaleString()}<br>
      <strong>Hunters:</strong> ${g.hunters.map(escapeHtml).join(", ") || "—"}<br>
      <strong>Runners remaining:</strong> ${g.runners.map(escapeHtml).join(", ") || "None"}</div>
      <div class="summary-tags"><strong>Tags:</strong> ${g.tags.length ? g.tags.map(t => `${escapeHtml(t.tagged)} tagged by ${escapeHtml(t.taggedBy)}`).join(" · ") : "No tags recorded"}</div>
    </div>`).join("") : '<p class="muted">No completed games yet.</p>';
}
function render() {
  if (!latest) return;
  renderPlayers();
  renderDashboard();
  renderManhunt();
  renderLeaderboard();
}
async function refresh() {
  try {
    latest = await api("/api/state");
    render();
  } catch (error) { toast(error.message); }
}
$("#add-player-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("#player-name");
  try {
    await api("/api/players", { method: "POST", body: JSON.stringify({ name: input.value }) });
    input.value = "";
    $("#player-message").textContent = "Player added.";
    await refresh();
  } catch (error) { $("#player-message").textContent = error.message; }
});
$("#player-list").addEventListener("click", async event => {
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  if (!confirm("Remove this player?")) return;
  try { await api(`/api/players/${button.dataset.remove}`, { method: "DELETE" }); await refresh(); toast("Player removed."); }
  catch (error) { toast(error.message); }
});
$("#create-game").addEventListener("click", async () => {
  try {
    await api("/api/games", { method: "POST", body: JSON.stringify({ hunterId: $("#hunter-select").value }) });
    await refresh(); toast("Game created. Ready when you are.");
  } catch (error) { toast(error.message); }
});
$("#match-content").addEventListener("click", async event => {
  if (event.target.id !== "start-game") return;
  try { await api("/api/games/start", { method: "POST", body: "{}" }); await refresh(); toast("60-second hiding countdown started."); }
  catch (error) { toast(error.message); }
});
$("#tag-player").addEventListener("click", async () => {
  try {
    await api("/api/games/tag", { method: "POST", body: JSON.stringify({ playerId: $("#tag-select").value, taggedById: $("#tagger-select").value }) });
    await refresh(); toast("Tag recorded. Player is now a hunter.");
  } catch (error) { toast(error.message); }
});
$("#next-game").addEventListener("click", async () => {
  try { await api("/api/games/next", { method: "POST", body: "{}" }); await refresh(); toast("Next game created with a randomly selected hunter."); }
  catch (error) { toast(error.message); }
});

renderNavigation();
refresh();
setInterval(refresh, 1000);