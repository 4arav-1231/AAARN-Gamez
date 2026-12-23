# Manhunt Hub

A responsive game dashboard with a shared server-side player roster and Manhunt match state.

## Run in GitHub Codespaces

1. Open this repository in Codespaces.
2. In the terminal, run:

   ```bash
   npm install
   npm start
   ```

3. Open port **3000** when Codespaces offers the forwarded-port link. If it does not, open the **Ports** tab and make port 3000 visible.
4. Share the forwarded website URL with the other players.

## Features

- Games dashboard with current match and recent results.
- Player roster stored in SQLite.
- Manhunt setup: one selected hunter; all other saved players become runners.
- Server-authoritative 60-second hiding countdown followed by a 20-minute game.
- Record a tag to move a runner to the hunter team.
- Hunters win immediately if all runners are tagged; otherwise runners win when the 20-minute timer expires.
- Create the next game with a random hunter, avoiding the previous starting hunter when possible.
- Pages poll the server every second, so multiple devices see shared updates.

## Data persistence

The SQLite database is created at `data/manhunt.sqlite`. It survives server restarts as long as the Codespace's workspace files are retained. Do not delete the `data` folder if you want to keep the saved roster and game history.

For a long-running public website, deploy the app with a persistent disk/volume or use a managed database. A temporary Codespaces environment is not a guaranteed permanent production host.

## Notes

- Add at least two players before creating a game.
- Player names must be unique and 1–24 characters.
- Players cannot be removed while a match is actively hiding or playing.
- This starter app has no login or access control. Anyone who can access the forwarded URL can manage the roster and match. Use a private Codespace URL and only share it with trusted players.
- The interface is designed to be responsive on small screens. Apple Watch web browsing support and available screen space vary by watchOS version; use the phone-sized layout as the baseline.
