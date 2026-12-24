const $ = selector => document.querySelector(selector);
let latest = null;
let toastTimer;
let authToken = localStorage.getItem("manhuntHubToken") || "";
let currentSession = null;
let sessionReady = false;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}), ...(options.headers || {}) }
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
    ${canEdit() ? `<button class="remove-player" data-remove="${p.id}" aria-label="Remove ${escapeHtml(p.name)}">×</button>` : ""}</div>`).join("") : '<p class="muted">No players yet. Add your first player above.</p>';

  const select = $("#hunter-select");
  const previous = select.value;
  select.innerHTML = players.length ? players.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("") : '<option value="">Add players first</option>';
  if (players.some(p => String(p.id) === previous)) select.value = previous;
  select.disabled = players.length < 2;
  $("#create-game").disabled = players.length < 2 || !canEdit();
  $("#add-player-form").querySelector("button").disabled = !canEdit();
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
  const canTag = game?.phase === "playing" && game.runners.length > 0 && canEdit() && game.hunters.includes(currentSession?.player?.id);
  tagSelect.disabled = !canTag;
  $("#tag-player").disabled = !canTag;

  const startButton = game?.phase === "setup" && canEdit() ? '<button class="button primary" id="start-game">Start 60-second countdown</button>' : "";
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
  $("#next-game").disabled = !canEdit();
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}
function render() {
  if (!latest) return;
  renderPlayers();
  renderDashboard();
  renderManhunt();
}
function canEdit() { return !!currentSession?.isEditor; }
function updateControlBar() {
  const loggedIn = !!currentSession?.player;
  $("#login-screen").classList.toggle("hidden", loggedIn);
  $("#identity-status").textContent = loggedIn ? `Logged in as ${currentSession.player.name}` : "Not logged in";
  const editor = latest?.editor;
  $("#editor-status").textContent = canEdit() ? "You have editing control" : editor ? `${editor.playerName} is editing · View only` : "Editing control is available";
  $("#claim-control").classList.toggle("hidden", !loggedIn || canEdit());
  $("#claim-control").disabled = !!editor;
  $("#logout-button").classList.toggle("hidden", !loggedIn);
  document.querySelectorAll("#add-player-form input, #hunter-select, #create-game, #tag-select, #tag-player, #next-game").forEach(el => {
    if (el.id === "tag-select" || el.id === "tag-player") return;
    if (!canEdit()) el.disabled = true;
  });
}
async function loadLoginChoices() {
  try {
    const state = await api("/api/state");
    const select = $("#login-player");
    select.innerHTML = state.players.length ? state.players.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("") : '<option value="">No players yet — ask the editor to add players</option>';
    $("#login-button").disabled = !state.players.length;
  } catch (error) { $("#login-message").textContent = error.message; }
}
async function refresh() {
  try {
    latest = await api("/api/state");
    currentSession = latest.session;
    render();
    updateControlBar();
  } catch (error) { toast(error.message); }
}
$("#add-player-form").addEventListener("submit", async event => {
  if (!canEdit()) return toast("Only the current editor can make changes.");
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
  if (!canEdit()) return toast("Only the current editor can make changes.");
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  if (!confirm("Remove this player?")) return;
  try { await api(`/api/players/${button.dataset.remove}`, { method: "DELETE" }); await refresh(); toast("Player removed."); }
  catch (error) { toast(error.message); }
});
$("#create-game").addEventListener("click", async () => {
  if (!canEdit()) return toast("Only the current editor can make changes.");
  try {
    await api("/api/games", { method: "POST", body: JSON.stringify({ hunterId: $("#hunter-select").value }) });
    await refresh(); toast("Game created. Ready when you are.");
  } catch (error) { toast(error.message); }
});
$("#match-content").addEventListener("click", async event => {
  if (event.target.id !== "start-game") return;
  if (!canEdit()) return toast("Only the current editor can make changes.");
  try { await api("/api/games/start", { method: "POST", body: "{}" }); await refresh(); toast("60-second hiding countdown started."); }
  catch (error) { toast(error.message); }
});
$("#tag-player").addEventListener("click", async () => {
  if (!canEdit()) return toast("Only the current editor can make changes.");
  if (!latest?.game?.hunters?.includes(currentSession?.player?.id)) return toast("You must be logged in as a current hunter to record a tag.");
  try {
    await api("/api/games/tag", { method: "POST", body: JSON.stringify({ playerId: $("#tag-select").value }) });
    await refresh(); toast("Tag recorded. Player is now a hunter.");
  } catch (error) { toast(error.message); }
});
$("#next-game").addEventListener("click", async () => {
  if (!canEdit()) return toast("Only the current editor can make changes.");
  try { await api("/api/games/next", { method: "POST", body: "{}" }); await refresh(); toast("Next game created with a randomly selected hunter."); }
  catch (error) { toast(error.message); }
});

$("#login-button").addEventListener("click", async () => {
  try {
    const result = await api("/api/login", { method: "POST", body: JSON.stringify({ playerId: $("#login-player").value }) });
    authToken = result.token;
    localStorage.setItem("manhuntHubToken", authToken);
    await refresh();
    toast("Logged in as " + result.player.name + ".");
  } catch (error) { $("#login-message").textContent = error.message; }
});
$("#claim-control").addEventListener("click", async () => {
  try { await api("/api/lock/claim", { method: "POST", body: "{}" }); await refresh(); toast("You now have editing control."); }
  catch (error) { toast(error.message); }
});
$("#logout-button").addEventListener("click", async () => {
  try { await api("/api/lock/release", { method: "POST", body: "{}" }); } catch {}
  authToken = ""; currentSession = null; localStorage.removeItem("manhuntHubToken");
  await refresh(); await loadLoginChoices();
});
renderNavigation();
loadLoginChoices();
refresh();
setInterval(async () => {
  if (authToken) {
    try { await api("/api/session"); }
    catch { authToken = ""; currentSession = null; localStorage.removeItem("manhuntHubToken"); await loadLoginChoices(); }
  }
  await refresh();
}, 5000);