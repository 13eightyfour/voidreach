# Voidreach

**A space-age empire game in a shared, persistent universe.**

- 1000 planets and up to 8 commanders per universe, everything moving in real time.
- Start on the outer rim, colonise, harvest, build fleets and defences, and take worlds from your rivals.

Three.js on GitHub Pages; a Google Cloud Run job settles the universe every minute; Firebase Realtime Database holds the state.

## How it plays

| | |
|---|---|
| **Universe** | 1000 planets in a spiral disc. Worlds get harsher but richer towards the core. There are 8 starting worlds evenly spaced around the rim, and each start has an identical, rotated neighbourhood, so all starts are fair. A newcomer gets a random free start. A full universe opens the next one. |
| **Planets** | 10 types, from Terran to Irradiated core worlds. Each has its own atmosphere, temperature, size, richness and resource mix. Harsh types need *Habitation* research to colonise and Habitat Domes before people can live there. Some worlds hold natives with a militia: defeat it and they join you. |
| **Resources** | Ore, Crystal, Gas and Population. **Every planet keeps its own stockpile**, so you move resources with fleet cargo or trade routes (a Spaceport plus Freighters). Production runs continuously, even while you are away. |
| **Building** | 12 buildings with up to 30 levels each (extraction, living, logistics, industry, science, defence). Only a Manufacturing Hub can build the biggest ships (one per empire, plus one per 15 planets held). |
| **Research** | 10 empire-wide techs: Propulsion, Weapons, Armour, Shields, Habitation, Extraction, Logistics, Construction, Sensors and Command. |
| **Ships** | 10 classes: Scout, Colony Ship, Freighter, Corvette, Frigate, Destroyer, Cruiser, Bomber, Battleship and Dreadnought. Each has its own counters, e.g. Destroyers hunt Corvettes, Corvette swarms torpedo Battleships, and Bombers smash defences. |
| **Defences** | Laser Battery, Missile Silo, Ion Cannon (ignores shields), Plasma Turret, Orbital Fortress, and the Planetary Shield building. |
| **Travel** | Real time. A near neighbour is about an hour away; the far side of the universe is days away. A leg's time grows faster than its length, so several short hops through **your own** planets beat one long jump (each stop is a short refuelling pause). Fuel is Gas from the launch planet. **Fleets can't be recalled.** Ships left behind defend the planet. |
| **Battles** | A fleet arriving at someone else's planet fights its docked ships, defences and planetary shield for up to 6 rounds. If every defender falls, the attacker takes the planet with everything built on it. If not, the survivors fly home. Both sides get a full report. |
| **Protection** | Newcomers can't be attacked for 72 hours, unless they attack a player first. Empires left alone for 14 days go dormant; after 30 days they fall to the natives and their start is freed. |

## Secrecy and fairness

- **The server holds the truth.** The browser can't change any state directly. It can only:
  1. sign in with Google (Firebase Auth);
  2. ask for a starting world;
  3. post orders such as "build", "research", "send fleet" or "open trade route". The database stamps each order with its own clock.
- **The server checks every order** against the real state: resources, ownership, ships docked, research and protection. It decides costs, travel times and battles itself.
- **Fleet destinations stay hidden.** Database rules let each player read only their own private view: planets, fleets with routes and arrival times, trade routes, reports and scout intel. Everyone can read the public view, but it holds only:
  - who owns which planet;
  - leaderboard numbers;
  - fleet blips: position, velocity on the current leg, and a rough size (Patrol, Squadron, Fleet or Armada).
- **What rivals never see:** a fleet's destination, route beyond the current leg, ship list, cargo, arrival time, or anyone's account id.
- **Sensor Arrays** warn you when hostile fleets come within range of your own planets.
- **Exact timing:**
  - Orders, arrivals, finished builds and research all carry exact timestamps.
  - Each server turn replays them in time order. So reinforcements that land at 14:02 fight an attack that lands at 14:05, however the turns fall.
  - Between turns, browsers predict stockpiles, countdowns and fleet positions.

## Setting up the shared universe

Voidreach uses its **own** Realtime Database inside the `genesis-isles` Firebase project. It never touches Genesis Isles' or Firstlight's data or rules. Its data lives under `/vr`.

**1. Create the database** in the Firebase console (project `genesis-isles`):
1. Go to **Build → Realtime Database**, open the database list menu and choose **Create database**.
2. Name it `voidreach-universe`. Use location `europe-west1` and **locked mode**.
3. On that new database's **Rules** tab, paste `firebase-rules.json` and click **Publish**.

**2. Turn on Google sign-in:**
1. Go to **Build → Authentication → Sign-in method → Add new provider → Google → Enable** and save.
2. Under **Authentication → Settings → Authorized domains**, add `13eightyfour.github.io`.

**3. Fill in `js/config.js`:** set `VR_DB_URL` to the new database's URL, e.g. `https://voidreach-universe.europe-west1.firebasedatabase.app`. The web API key is already there (it is the project's public key). Until `VR_DB_URL` is set, the site runs as a solo sandbox.

**4. The server.** A Cloud Run job, `voidreach-tick` (europe-west1), runs every minute under its own identity, so no key is stored anywhere.

Create the job's identity and let it use the database:

```bash
gcloud iam service-accounts create voidreach-server --display-name="Voidreach server"
```

```bash
gcloud projects add-iam-policy-binding genesis-isles --member=serviceAccount:voidreach-server@genesis-isles.iam.gserviceaccount.com --role=roles/firebasedatabase.admin
```

Build the image and create the job:

```bash
gcloud builds submit --region=europe-west1 --tag europe-west1-docker.pkg.dev/genesis-isles/cloud-run-source-deploy/voidreach-tick:latest --service-account=projects/genesis-isles/serviceAccounts/cradle-builder@genesis-isles.iam.gserviceaccount.com --default-buckets-behavior=regional-user-owned-bucket .
```

```bash
gcloud run jobs create voidreach-tick --region=europe-west1 --image=europe-west1-docker.pkg.dev/genesis-isles/cloud-run-source-deploy/voidreach-tick:latest --service-account=voidreach-server@genesis-isles.iam.gserviceaccount.com --task-timeout=50s --max-retries=0 --cpu=1 --memory=512Mi
```

Create the scheduler's identity and let it start the job, every minute:

```bash
gcloud iam service-accounts create voidreach-scheduler --display-name="Voidreach scheduler"
```

```bash
gcloud run jobs add-iam-policy-binding voidreach-tick --region=europe-west1 --member=serviceAccount:voidreach-scheduler@genesis-isles.iam.gserviceaccount.com --role=roles/run.invoker
```

```bash
gcloud scheduler jobs create http voidreach-every-minute --location=europe-west1 --schedule="* * * * *" --http-method=POST --uri=https://run.googleapis.com/v2/projects/genesis-isles/locations/europe-west1/jobs/voidreach-tick:run --oauth-service-account-email=voidreach-scheduler@genesis-isles.iam.gserviceaccount.com
```

**After any change under `js/game/` or `server/`,** rebuild with the `gcloud builds submit` command above, then update the job:

```bash
gcloud run jobs update voidreach-tick --region=europe-west1 --image=europe-west1-docker.pkg.dev/genesis-isles/cloud-run-source-deploy/voidreach-tick:latest
```

Then push the site. Changes to the UI or rendering only need the push. **Deploy the server before the site** whenever both change, so browsers never run newer rules than the server.

## Saves must stay compatible

- Live universes are never restarted.
- Only append new keys to the tables in `js/game/data.js`; never rename or remove one.
- Add new state fields with defaults in `Engine.migrate()` (`js/game/engine.js`).
- Changing `generateGalaxy()` would move every planet in a live universe. Leave it alone, or version it.

## Running locally

```bash
node tools/serve.js 8093
```

Open http://localhost:8093/?solo for a private sandbox that runs the engine inside the browser. Add `&speed=60` to make time run 60× faster.

To try the shared multiplayer flow, start the mock database:

```bash
node tools/mockdb.js 9099
```

Open http://localhost:8093/?db=http://localhost:9099&as=alice (and `&as=bob` in another tab). Then run server turns by hand:

```bash
VR_DB_URL=http://localhost:9099 node server/tick.js
```

## Tests

```bash
node tools/e2e.js
```

```bash
node tools/sim.js 8 10
```

What these do:
- `tools/e2e.js` runs the real server against the mock database. It checks:
  - joining;
  - order validation, including forged orders;
  - colonising after the real travel time;
  - new-player protection;
  - a battle with reports to both sides;
  - overflow into a second universe;
  - that the public view never contains destinations, routes, ship lists or account ids.
- `tools/sim.js` plays 8 bot empires for 10 days and prints how they grow, plus checks for leaks.

## Files

```
index.html, css/        the page
js/main.js              start-up, sign-in, joining, keeping in step with the server
js/config.js            database URL and Firebase web settings (public by design)
js/net/net.js           live (Firebase), mock and solo connections
js/game/                the rules, shared by the server and the browser
  data.js               planet types, buildings, techs, ships, defences
  rules.js              costs, times, production, travel, fuel
  combat.js             battles
  galaxy.js             the universe map
  engine.js             the authoritative engine: orders, arrivals, views
js/render/              Three.js universe view and planet surfaces
js/ui/                  panels and dialogs
server/tick.js          the Cloud Run job
tools/                  local server, mock database, tests, bot simulation
firebase-rules.json     database rules (who may read and write what)
```
