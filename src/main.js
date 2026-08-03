import * as THREE from 'three';

import { createEngine } from './core/engine.js';
import { createPhysics } from './core/physics.js';
import { createInput } from './core/input.js';
import { createAudio } from './core/audio.js';
import { createKeybinds } from './core/keybinds.js';
import { clamp, angleDelta } from './core/math.js';

import { createTextures } from './world/textures.js';
import { createSky } from './world/sky.js';
import { createWeather } from './world/weather.js';
import { buildCity } from './world/city.js';
import { createProps } from './world/props.js';
import { createMarkers, INTERACT_RADIUS } from './world/markers.js';
import { createTraffic } from './world/traffic.js';
import { createCrowd } from './world/crowd.js';
import { createSkyTraffic } from './world/sky-traffic.js';
import { createIslands } from './world/islands.js';
import { createTrain } from './world/train.js';
import {
  createAirfield, PLANE_SPAWN, HELI_SPAWN, BOAT_SPAWN, HELIPADS,
} from './world/airfield.js';
import { fetchRepos, createRepoShards, reposDossierSection } from './world/repos.js';

import { createPlayer } from './actors/player.js';
import { createVehicle } from './actors/vehicle.js';
import { createFlyer } from './actors/flyer.js';
import { createBoat } from './actors/boat.js';
import { createCameraRig } from './actors/camera-rig.js';

import { createHUD } from './ui/hud.js';
import { createRadar } from './ui/radar.js';
import { createDossier } from './ui/dossier.js';
import { createPhone } from './ui/phone.js';
import { createSkillWheel } from './ui/wheel.js';
import { createMap } from './ui/map.js';
import { createBackpack } from './ui/backpack.js';
import { createTouchControls, isTouchDevice } from './ui/touch.js';
import { isOrientationBlocked, onOrientationChange } from './ui/orientation.js';
import { createKeybindUI, renderCheatSheet } from './ui/keybind-ui.js';

import {
  districts, districtById, PICKUP_TOTALS, SPAWN, CAR_SPAWN,
  CELL, BLOCK, ROAD, GRID, HALF, WORLD_EDGE,
} from './data/districts.js';
import { SCORE, profile } from './data/profile.js';

const SETTINGS_KEY = 'aa3d.settings.v2';
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export async function start({ RAPIER, loader }) {
  /* ── construction ─────────────────────────────────────────────────────── */

  const engine = createEngine();
  const physics = createPhysics(RAPIER);
  const audio = createAudio();
  const keybinds = createKeybinds();
  const input = createInput(engine.canvas, keybinds);

  const settings = loadSettings();
  engine.applyQuality(settings.quality);
  input.state.sensitivity = settings.sensitivity;
  input.state.invertY = settings.invertY;

  const bake = loader.stage('Baking textures', 0.58, 0.66);
  await nextFrame();
  const textures = createTextures(engine.renderer);
  bake(1);

  const sky = createSky(engine);
  sky.setCycleSeconds(settings.cycleSeconds);
  sky.setTime(settings.timeOfDay);
  sky.setMode(settings.todMode);

  const weather = createWeather(engine, sky, textures, audio, engine.quality);
  weather.setCycleSeconds(settings.weatherCycleSeconds);
  weather.setMode(settings.weatherMode === 'manual' ? 'off' : settings.weatherMode);
  if (settings.weatherMode === 'manual') weather.setKind(settings.weatherKind);

  // Kick the GitHub request off now so it overlaps the city build.
  const repoRequest = fetchRepos();

  const cityReport = loader.stage('Building the city', 0.66, 0.86);
  const city = await buildCity(engine, physics, textures, cityReport, nextFrame);

  loader.set(0.86, 'Populating streets');
  await nextFrame();
  const props = createProps(engine, physics, textures, engine.quality);
  const markers = createMarkers(engine, textures);
  const traffic = createTraffic(engine, physics, engine.quality);
  const crowd = createCrowd(engine, physics, engine.quality);
  const skyTraffic = createSkyTraffic(engine, engine.quality);
  const islands = createIslands(engine, physics);
  const train = createTrain(engine, physics, engine.quality);
  const airfield = createAirfield(engine, physics, textures, districtById);

  loader.set(0.90, 'Spawning actors');
  await nextFrame();
  const player = createPlayer(engine, physics, audio, SPAWN);
  const vehicle = createVehicle(engine, physics, audio, textures, CAR_SPAWN);
  const plane = createFlyer(engine, physics, audio, 'plane', PLANE_SPAWN);
  const heli = createFlyer(engine, physics, audio, 'heli', HELI_SPAWN);
  const boat = createBoat(engine, physics, audio, BOAT_SPAWN);
  /**
   * Everything you can get into, in the order `nearestRide` prefers on a tie.
   * The car keeps its own entry points because the summon autopilot and the
   * radar blip are specific to it; the rest are interchangeable.
   */
  const rides = [vehicle, plane, heli, boat];
  // Reach is measured from the body centre, so it has to cover the machine
  // itself: the plane is 11 m across the wings, so 8 m put the boarding point
  // inside its own wing and out of range at the same time.
  const RIDE_REACH = { car: 4.6, plane: 13.0, heli: 10.0, boat: 9.0 };
  const RIDE_LABEL = { car: 'the car', plane: 'the plane', heli: 'the helicopter', boat: 'the boat' };
  const camera = createCameraRig(engine, physics, player.collider);
  camera.snapBehind(SPAWN.yaw);

  // Resolve Rapier's steering sign empirically — see vehicle.calibrateSteering.
  const steerCal = vehicle.calibrateSteering(() => physics.world.step());
  vehicle.respawn(CAR_SPAWN.x, CAR_SPAWN.z, CAR_SPAWN.yaw);

  loader.set(0.93, 'Reading GitHub');
  const repoResult = await repoRequest;
  const shards = createRepoShards(engine, textures, repoResult.repos);

  /* ── game state ───────────────────────────────────────────────────────── */

  const TOTAL_DISTRICTS = districts.length;
  const TOTAL_PICKUPS = PICKUP_TOTALS.cert + PICKUP_TOTALS.pub + PICKUP_TOTALS.proj;
  const TOTAL_SHARDS = shards.total;

  const game = {
    mode: 'foot',
    overlay: null,
    photo: false,
    xp: 0,
    visited: new Set(),
    counts: { cert: 0, pub: 0, proj: 0 },
    takenTotal: 0,
    shardsTaken: 0,
    celebrated: false,
    started: false,
    summonState: 'idle',      // idle | driving | arrived
    taken: [],                // { icon, title, sub, kind } — for the backpack screen
    skin: settings.skin,      // character palette index
    waypoint: null,           // { x, z, name, color } set from the map, or null
    ride: null,               // the vehicle/aircraft/boat being piloted, or null
  };
  if (settings.skin) player.character.setPalette(settings.skin);

  /* ── UI ───────────────────────────────────────────────────────────────── */

  const hud = createHUD();
  const radar = createRadar();
  const dossier = createDossier(() => closeOverlay());
  const phone = createPhone(audio, {
    onToggle: (open) => { if (!open) closeOverlay(); },
    onCallCar: () => callCar(),
  });
  const wheel = createSkillWheel(audio);
  const map = createMap({ onTeleport: fastTravel, onWaypoint: setWaypoint }, () => closeOverlay());
  const backpack = createBackpack(() => closeOverlay(), onSkinChange);
  const touch = isTouchDevice() ? createTouchControls(input) : null;
  const keysUI = createKeybindUI(keybinds, input, audio, onBindsChanged, () => closeOverlay());

  function onSkinChange(i) {
    game.skin = i;
    player.character.setPalette(i);
    settings.skin = i;
    saveSettings();
    audio.ui();
  }

  function onBindsChanged() {
    renderCheatSheet(keybinds);
    phone.setCloseKey(keybinds.label('phone'));
  }
  onBindsChanged();

  const pauseEl = document.getElementById('pause');
  pauseEl.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (e.target === pauseEl) { closeOverlay(); return; }
    if (!act) return;
    audio.ui();
    if (act === 'resume') closeOverlay();
    else if (act === 'controls') { closeOverlay(true); openOverlay('keybinds'); }
    else if (act === 'map') { closeOverlay(true); openOverlay('map'); }
    else if (act === 'backpack') { closeOverlay(true); openOverlay('backpack'); }
    else if (act === 'phone') { closeOverlay(true); openOverlay('phone'); }
    else if (act === 'callcar') { closeOverlay(); callCar(); }
    else if (act === 'flipcar') {
      closeOverlay();
      if (game.mode === 'car' && vehicle.rightIfStuck()) hud.toast({ icon: '↻', title: 'Car righted' });
      else if (game.mode !== 'car') hud.toast({ icon: '↻', title: 'Get in the car first', tone: 'pink' });
    }
    else if (act === 'respawn') { closeOverlay(); respawnAtPlaza(); }
  });

  wireSettings();

  /* ── overlays ─────────────────────────────────────────────────────────── */

  const OVERLAY_KEEPS_LOCK = new Set(['wheel']);
  let expectUnlock = false;

  function openOverlay(name) {
    if (game.overlay === name) return;
    if (game.overlay) closeOverlay(true);
    game.overlay = name;
    input.state.enabled = name === 'wheel';
    if (name !== 'wheel') input.clearHeld();
    audio.duck(true);
    hud.hidePrompt();

    if (name === 'map') map.show(activePosition(), markers.items);
    if (name === 'backpack') backpack.show(game);
    if (name === 'phone') phone.open();
    if (name === 'wheel') wheel.open();
    if (name === 'pause') pauseEl.hidden = false;
    if (name === 'keybinds') keysUI.show();

    if (!OVERLAY_KEEPS_LOCK.has(name)) {
      expectUnlock = true;
      input.exitLock();
      document.body.classList.add('cursor-free', 'ui-open');
    }
  }

  function closeOverlay(silent = false) {
    const was = game.overlay;
    if (!was) return;
    game.overlay = null;
    if (was === 'dossier') dossier.close();
    if (was === 'map') map.hide();
    if (was === 'backpack') backpack.hide();
    if (was === 'phone') phone.close();
    if (was === 'wheel') wheel.close();
    if (was === 'pause') pauseEl.hidden = true;
    if (was === 'keybinds') keysUI.hide();

    input.state.enabled = true;
    audio.duck(false);
    if (!silent) {
      document.body.classList.remove('ui-open');
      if (!touch) {
        document.body.classList.remove('cursor-free');
        input.requestLock();
      }
    }
  }

  input.onUnlock(() => {
    if (expectUnlock) { expectUnlock = false; return; }
    if (!game.started || game.overlay || game.photo || touch) return;
    openOverlay('pause');
  });

  // Chrome refuses a re-lock for about a second after Esc, so give the player
  // an obvious way back: click the world.
  engine.canvas.addEventListener('click', () => {
    if (game.started && !game.overlay && !input.state.locked && !touch) input.requestLock();
  });

  // frame() already stops the simulation outright while portrait-blocked;
  // this just keeps the ambience bed from droning on behind the rotate card.
  onOrientationChange((blocked) => audio.duck(blocked));

  /* ── scoring ──────────────────────────────────────────────────────────── */

  function addXp(n) {
    game.xp += n;
    hud.setXp(game.xp);
  }

  function discover(marker) {
    const d = marker.district;
    if (game.visited.has(d.id)) return;
    game.visited.add(d.id);
    markers.markVisited(marker);
    addXp(SCORE.district);
    audio.discover();
    hud.banner('District discovered', d.name);
    hud.toast({
      icon: d.icon, title: d.name, tone: 'accent',
      sub: `+${SCORE.district} XP · press ${keybinds.label('interact')} at the marker to read the file`,
    });
    hud.setCounter('dist', game.visited.size, TOTAL_DISTRICTS);
    refreshObjective();
    checkComplete();
  }

  function collect(item) {
    markers.take(item);
    game.counts[item.data.kind]++;
    game.takenTotal++;
    addXp(SCORE.pickup);
    audio.pickup();
    const label = { cert: 'Certificate', pub: 'Publication', proj: 'Project' }[item.data.kind];
    game.taken.push({ icon: item.data.icon, title: item.data.title, sub: `${label} · ${item.data.sub}`, kind: item.data.kind });
    hud.toast({
      icon: item.data.icon, title: item.data.title, tone: 'green',
      sub: `${label} · ${item.data.sub} · +${SCORE.pickup} XP`,
    });
    hud.setCounter(item.data.kind, game.counts[item.data.kind], PICKUP_TOTALS[item.data.kind]);
    refreshObjective();
    checkComplete();
  }

  function collectShard(item) {
    shards.take(item);
    game.shardsTaken++;
    addXp(SCORE.shard);
    audio.pickup();
    const r = item.repo;
    const bits = [r.language, r.stars ? `★ ${r.stars}` : '', r.archived ? 'archived' : '']
      .filter(Boolean).join(' · ');
    game.taken.push({ icon: '⑂', title: r.name, sub: bits || 'GitHub repo', kind: 'repo' });
    hud.toast({
      icon: '⑂', tone: 'pink',
      title: r.name,
      sub: `${r.description || 'Live from GitHub'}${bits ? ` — ${bits}` : ''} · +${SCORE.shard} XP`,
    });
    hud.setCounter('repo', game.shardsTaken, TOTAL_SHARDS);
    refreshObjective();
    checkComplete();
  }

  function checkComplete() {
    if (game.celebrated) return;
    if (game.visited.size < TOTAL_DISTRICTS) return;
    if (game.takenTotal < TOTAL_PICKUPS) return;
    if (game.shardsTaken < TOTAL_SHARDS) return;
    game.celebrated = true;
    addXp(SCORE.completionBonus);
    audio.complete();
    hud.banner('City complete', '100%');
    hud.toast({
      icon: '★', tone: 'pink',
      title: 'Every district visited, everything collected',
      sub: `Press ${keybinds.label('phone')} to reach ${profile.name.split(' ')[0]} directly.`,
    });
  }

  function refreshObjective() {
    const d = game.visited.size;
    const p = game.takenTotal;
    const s = game.shardsTaken;
    const total = TOTAL_DISTRICTS + TOTAL_PICKUPS + TOTAL_SHARDS;
    const progress = (d + p + s) / total;
    if (d < TOTAL_DISTRICTS) {
      hud.setObjective(`Find the ${TOTAL_DISTRICTS} districts — ${d}/${TOTAL_DISTRICTS}`, progress);
    } else if (p < TOTAL_PICKUPS) {
      hud.setObjective(`Collect the rest of the record — ${p}/${TOTAL_PICKUPS}`, progress);
    } else if (s < TOTAL_SHARDS) {
      hud.setObjective(`Sweep up the GitHub shards — ${s}/${TOTAL_SHARDS}`, progress);
    } else {
      hud.setObjective(`City complete — press ${keybinds.label('phone')} to get in touch`, 1);
    }
  }

  /* ── vehicle ──────────────────────────────────────────────────────────── */

  const _exit = new THREE.Vector3();

  /** Whichever ride is close enough to climb into, nearest first. */
  function nearestRide(pos) {
    let best = null, bestD = Infinity;
    for (const r of rides) {
      const d = pos.distanceTo(r.position);
      if (d < (RIDE_REACH[r.kind] ?? 5) && d < bestD) { best = r; bestD = d; }
    }
    return best;
  }

  const RIDE_HELP = {
    car: () => `${keybinds.label('forward')}/${keybinds.label('back')} throttle · `
      + `${keybinds.label('left')}/${keybinds.label('right')} steer · `
      + `${keybinds.label('jump')} handbrake`,
    plane: () => `${keybinds.label('throttleUp')}/${keybinds.label('throttleDown')} throttle · `
      + `${keybinds.label('forward')}/${keybinds.label('back')} pitch · `
      + `${keybinds.label('left')}/${keybinds.label('right')} roll`,
    heli: () => `${keybinds.label('throttleUp')}/${keybinds.label('throttleDown')} collective · `
      + `${keybinds.label('forward')}/${keybinds.label('back')} tilt · `
      + `${keybinds.label('left')}/${keybinds.label('right')} yaw`,
    boat: () => `${keybinds.label('forward')}/${keybinds.label('back')} throttle · `
      + `${keybinds.label('left')}/${keybinds.label('right')} rudder`,
  };
  const RIDE_ICON = { car: '⛭', plane: '✈', heli: '⌖', boat: '⛵' };
  const RIDE_TITLE = { car: 'In the car', plane: 'In the plane', heli: 'In the helicopter', boat: 'At the helm' };

  function enterRide(ride) {
    if (game.ride) return;
    if (ride === vehicle) { vehicle.cancelSummon(); game.summonState = 'idle'; }
    game.ride = ride;
    game.mode = ride.kind;
    player.setActive(false, ride.seat);
    ride.setOccupied(true);
    camera.setMode(ride.kind);
    camera.snapBehind(ride.heading());
    audio.carEnter();
    touch?.setDriving(true);
    hud.toast({
      icon: RIDE_ICON[ride.kind], title: RIDE_TITLE[ride.kind],
      sub: `${RIDE_HELP[ride.kind]()} · ${keybinds.label('enterCar')} to get out`,
    });
  }

  function exitRide() {
    const ride = game.ride;
    if (!ride) return;
    ride.exitPoint(_exit);
    game.ride = null;
    game.mode = 'foot';
    ride.setOccupied(false);
    player.setActive(true);
    player.respawn(_exit.x, _exit.z, Math.max(0.8, _exit.y));
    player.yaw = ride.heading() + Math.PI / 2;
    camera.setMode('foot');
    audio.carEnter();
    audio.engineState(false, 0, 0);
    hud.hideSpeedo();
    touch?.setDriving(false);
  }

  // Kept as named helpers: the pause menu, the phone and fast travel all reach
  // for "the car" specifically.
  function enterCar() { enterRide(vehicle); }
  function exitCar() { if (game.ride) exitRide(); }

  /* ── summon ───────────────────────────────────────────────────────────── */

  const _frustum = new THREE.Frustum();
  const _viewProj = new THREE.Matrix4();
  const _probe = new THREE.Vector3();
  const ROAD_LINES = Array.from({ length: 8 }, (_, k) => (k - 3.5) * 62);

  /**
   * A road spot the player cannot currently see, far enough away that the car
   * has room to build up a sensible approach. Falls back to the furthest
   * candidate if the camera happens to see the whole grid.
   */
  function hiddenRoadSpot(from) {
    _viewProj.multiplyMatrices(engine.camera.projectionMatrix, engine.camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_viewProj);

    const candidates = [];
    for (const line of ROAD_LINES) {
      for (const along of [-155, -93, -31, 31, 93, 155]) {
        candidates.push([line, along], [along, line]);
      }
    }

    let best = null, bestScore = -Infinity;
    for (const [x, z] of candidates) {
      if (Math.abs(x) > WORLD_EDGE - 12 || Math.abs(z) > WORLD_EDGE - 12) continue;
      const dist = Math.hypot(x - from.x, z - from.z);
      if (dist < 55 || dist > 190) continue;
      _probe.set(x, 1.2, z);
      const visible = _frustum.containsPoint(_probe);
      // Prefer out-of-shot and moderately distant.
      const score = (visible ? 0 : 1000) - Math.abs(dist - 95);
      if (score > bestScore) { bestScore = score; best = [x, z]; }
    }
    return best || [ROAD_LINES[1], ROAD_LINES[1]];
  }

  function callCar() {
    if (game.mode === 'car') {
      hud.toast({ icon: '⛭', title: 'You are already driving it' });
      return 'Driving';
    }
    const here = activePosition();
    if (game.summonState === 'driving') {
      hud.toast({ icon: '⛭', title: 'The car is already on its way', sub: 'Watch the radar.' });
      return 'On its way';
    }

    const near = here.distanceTo(vehicle.position) < 26;
    if (!near) {
      const [sx, sz] = hiddenRoadSpot(here);
      // Point it roughly at the player so it does not start with a U-turn.
      const yaw = Math.atan2(here.x - sx, here.z - sz);
      vehicle.respawn(sx, sz, yaw);
    }

    game.summonState = 'driving';
    vehicle.summon(() => activePosition(), (reason) => {
      game.summonState = 'arrived';
      if (reason === 'stuck' || reason === 'timeout') {
        // Never leave the player stranded: park it on the nearest kerb.
        const p = activePosition();
        const lx = ROAD_LINES.reduce((a, b) => (Math.abs(b - p.x) < Math.abs(a - p.x) ? b : a));
        const lz = ROAD_LINES.reduce((a, b) => (Math.abs(b - p.z) < Math.abs(a - p.z) ? b : a));
        const useX = Math.abs(p.x - lx) < Math.abs(p.z - lz);
        vehicle.respawn(useX ? lx : p.x + 6, useX ? p.z + 6 : lz, 0);
        hud.toast({ icon: '⛭', title: 'The car took a shortcut', sub: 'It got blocked, so it parked nearby instead.', tone: 'accent' });
      } else {
        audio.carEnter();
        hud.toast({
          icon: '⛭', tone: 'accent', title: 'Your ride is here',
          sub: `Press ${keybinds.label('enterCar')} to get in.`,
        });
      }
    });

    audio.ui();
    hud.toast({
      icon: '⛭', title: near ? 'Bringing the car round' : 'Car dispatched',
      sub: 'It is driving to you — follow the blip on the radar.',
    });
    return 'Calling…';
  }

  function respawnAtPlaza() {
    if (game.mode === 'car') exitCar();
    player.respawn(SPAWN.x, SPAWN.z, 1.4);
    camera.snapBehind(SPAWN.yaw);
  }

  function fastTravel(district) {
    closeOverlay();
    const [mx, mz] = district.marker;
    const away = 6.5;
    const dx = district.center[0] - mx, dz = district.center[1] - mz;
    const len = Math.hypot(dx, dz) || 1;
    const tx = mx - (dx / len) * away, tz = mz - (dz / len) * away;
    if (game.mode === 'car') exitCar();
    player.respawn(tx, tz, 1.6);
    player.yaw = Math.atan2(dx / len, dz / len);
    camera.snapBehind(player.yaw);
    if (game.waypoint?.name === district.name) clearWaypoint(true);
    hud.toast({
      icon: district.icon, title: `Travelled to ${district.name}`, tone: 'accent',
      sub: `Press ${keybinds.label('callCar')} to have the car brought over.`,
    });
    audio.ui();
  }

  const WAYPOINT_ARRIVE = 10;

  function setWaypoint(district) {
    closeOverlay();
    game.waypoint = { x: district.marker[0], z: district.marker[1], name: district.name, color: district.color };
    hud.toast({ icon: district.icon, title: `Waypoint set — ${district.name}`, tone: 'accent', sub: 'Follow the arrow on the radar and HUD.' });
    audio.ui();
  }

  function clearWaypoint(silent) {
    if (!game.waypoint) return;
    game.waypoint = null;
    hud.hideWaypoint();
    if (!silent) audio.uiBack();
  }
  hud.onClearWaypoint(() => clearWaypoint());

  /* ── input handling ───────────────────────────────────────────────────── */

  function handleKeys() {
    // The rebind dialog owns the keyboard while it is listening.
    if (keysUI.isListening) return;

    // Skill wheel is modal-while-held.
    if (input.pressed('skills') && !game.overlay && !game.photo) openOverlay('wheel');
    if (game.overlay === 'wheel') {
      if (!input.act('skills')) closeOverlay();
      if (input.rawPressed('ArrowRight')) wheel.step(1);
      if (input.rawPressed('ArrowLeft')) wheel.step(-1);
      for (let i = 1; i <= 6; i++) if (input.rawPressed(`Digit${i}`)) wheel.pick(i - 1);
      return;
    }

    // Phone gets first refusal on the arrow keys.
    if (game.overlay === 'phone') {
      for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'NumpadEnter']) {
        if (input.rawPressed(code) && phone.handleKey(code)) return;
      }
    }

    if (input.pressed('pause')) {
      if (game.photo) { exitPhoto(); return; }
      if (game.overlay) { audio.uiBack(); closeOverlay(); }
      else openOverlay('pause');
      return;
    }

    if (input.pressed('phone')) {
      if (game.overlay === 'phone') { audio.uiBack(); closeOverlay(); }
      else if (!game.overlay) openOverlay('phone');
      return;
    }

    if (input.pressed('map')) {
      if (game.overlay === 'map') { audio.uiBack(); closeOverlay(); }
      else if (!game.overlay) { audio.ui(); openOverlay('map'); }
      return;
    }

    if (input.pressed('backpack')) {
      if (game.overlay === 'backpack') { audio.uiBack(); closeOverlay(); }
      else if (!game.overlay) { audio.ui(); openOverlay('backpack'); }
      return;
    }

    if (input.pressed('photo')) {
      if (game.photo) exitPhoto();
      else if (!game.overlay) enterPhoto();
      return;
    }

    if (input.pressed('callCar') && !game.overlay && !game.photo) { callCar(); return; }

    if (game.overlay || game.photo) return;

    if (input.pressed('jump') && game.mode === 'foot') player.jump();

    if (input.pressed('enterCar')) {
      if (game.ride) exitRide();
      else {
        // Nothing within reach still summons the car, as it always has.
        const r = nearestRide(activePosition());
        if (r) enterRide(r);
        else callCar();
      }
    }

    if (input.pressed('flipCar') && game.mode === 'car') {
      if (vehicle.rightIfStuck()) hud.toast({ icon: '↻', title: 'Car righted' });
    }

    if (input.pressed('interact')) {
      const near = markers.nearestMarker(activePosition(), INTERACT_RADIUS);
      if (near) {
        discover(near);
        audio.ui();
        showDossier(near.district);
      }
    }
  }

  /** District dossier, with the live GitHub list spliced into the Project Yard. */
  function showDossier(district) {
    const content = district.dossier();
    if (district.id === 'yard') {
      content.body += reposDossierSection(repoResult.repos, repoResult);
    }
    dossier.show(content);
    openOverlay('dossier');
  }

  function enterPhoto() {
    game.photo = true;
    camera.enterPhoto();
    hud.hide();
    audio.ui();
    input.requestLock();
  }
  function exitPhoto() {
    game.photo = false;
    camera.exitPhoto();
    hud.show();
    audio.uiBack();
  }

  /* ── helpers ──────────────────────────────────────────────────────────── */

  const _active = new THREE.Vector3();
  const _threat = { x: 0, z: 0, speed: 0 };
  function activePosition() {
    if (game.ride) return _active.copy(game.ride.position);
    return _active.copy(player.position);
  }

  function updatePrompt() {
    if (game.overlay || game.photo) return;
    const pos = activePosition();
    const near = markers.nearestMarker(pos, INTERACT_RADIUS);
    if (near) {
      hud.prompt(keybinds.label('interact'), game.visited.has(near.district.id)
        ? `Re-read the ${near.district.name} file`
        : `Open the ${near.district.name} file`);
      return;
    }
    if (game.ride) {
      hud.prompt(keybinds.label('enterCar'), `Get out of ${RIDE_LABEL[game.ride.kind]}`);
      return;
    }
    const near2 = nearestRide(pos);
    if (near2) { hud.prompt(keybinds.label('enterCar'), `Get in ${RIDE_LABEL[near2.kind]}`); return; }
    if (game.summonState === 'driving') {
      const p = vehicle.summonProgress();
      hud.prompt(keybinds.label('callCar'), p ? `Car inbound — ${p.metres} m` : 'Car inbound…');
      return;
    }
    hud.hidePrompt();
  }

  /* ── loop ─────────────────────────────────────────────────────────────── */

  let last = performance.now();
  let elapsed = 0;
  let recoveriesSeen = 0;
  let cheatFade = 0;
  let running = true;

  /**
   * One-way adaptive quality. A portfolio has to behave on whatever machine a
   * visitor happens to have, and `navigator.hardwareConcurrency` is a poor
   * proxy for GPU fill rate — so measure the real frame time and step down if
   * it is genuinely bad. Any manual change in the pause menu switches this off.
   */
  const adapt = { frames: 0, accum: 0, steps: 0, cooldown: 3, disabled: false };
  const LADDER = ['high', 'medium', 'low'];

  function considerDowngrade(dt) {
    if (adapt.disabled || adapt.steps >= 2) return;
    if (adapt.cooldown > 0) { adapt.cooldown -= dt; return; }
    adapt.accum += dt;
    adapt.frames++;
    if (adapt.accum < 2.5) return;

    const avgMs = (adapt.accum / adapt.frames) * 1000;
    adapt.accum = 0;
    adapt.frames = 0;
    if (avgMs < 30) return;                       // ≥ ~33 fps is fine

    const next = LADDER[LADDER.indexOf(engine.qualityName) + 1];
    if (!next) { adapt.steps = 2; return; }
    adapt.steps++;
    adapt.cooldown = 4;
    settings.quality = next;
    engine.applyQuality(next);
    document.getElementById('set-quality').value = next;
    saveSettings();
    hud.toast({
      icon: '⚙', tone: 'accent',
      title: `Graphics lowered to ${next}`,
      sub: `Frames were taking ${Math.round(avgMs)} ms. Override it in the pause menu (${keybinds.label('pause')}).`,
    });
  }

  function frame(now) {
    // `running` goes false in disposeAll — keep rendering a torn-down world and
    // the next frame reads from a freed Rapier world.
    if (!running) return;
    requestAnimationFrame(frame);
    if (isOrientationBlocked()) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000) || 0;
    last = now;
    elapsed += dt;

    input.update();
    handleKeys();

    const playing = !game.overlay && !game.photo;

    /* ---- photo mode is its own little world ---- */
    if (game.photo) {
      camera.updatePhoto(dt, input);
      sky.update(dt, engine.camera.position);
      weather.update(dt, engine.camera.position);
      const n = sky.night;
      city.setNight(n);
      city.update(dt, elapsed, engine.camera.position);
      markers.update(dt, elapsed, engine.camera);
      shards.update(dt, elapsed);
      crowd.update(dt, engine.camera.position);
      skyTraffic.setNight(n);
      skyTraffic.update(dt, engine.camera.position);
      islands.update(dt, elapsed);
      train.setNight(n);
      train.update(dt);
      airfield.update(dt);
      airfield.setNight(n);
      engine.focusShadow(engine.camera.position.x, engine.camera.position.z);
      engine.render();
      input.endFrame();
      return;
    }

    if (playing) camera.applyLook(input.state.look);

    /* ---- simulation ---- */
    const rawMoveX = playing ? input.state.move.x : 0;
    const rawMoveY = playing ? input.state.move.y : 0;
    // The chase camera keeps facing the way the car is driving (camera.autoAlign,
    // main.js below) only while moving forward, so "screen right" lines up with
    // the car's own right while driving forward but stays fixed to wherever the
    // nose last pointed while reversing. The vehicle's own steering physics (and
    // the summon autopilot, which never goes through this cmd) do not know about
    // any of that — they just turn the nose toward +moveX in world terms. Mirror
    // the player's left/right input while driving forward so it matches the
    // continuously-realigned camera; leave reverse alone, since the frozen
    // camera already happens to agree with the unmirrored input there.
    const drivingForward = game.mode === 'car' && rawMoveY >= -0.05;
    const cmd = {
      moveX: drivingForward ? -rawMoveX : rawMoveX,
      moveY: rawMoveY,
      sprint: playing && input.state.sprint,
      camYaw: camera.yaw,
      handbrake: playing && input.act('jump'),
      // Aircraft read the raw stick: their chase camera does not re-align the
      // way the car's does, so the mirroring above would fight the controls.
      // Pitch is inverted so pulling back (S) raises the nose, as a stick does.
      airX: rawMoveX,
      airY: -rawMoveY,
      throttleUp: playing && input.act('throttleUp'),
      throttleDown: playing && input.act('throttleDown'),
    };
    const airCmd = {
      moveX: cmd.airX, moveY: cmd.airY,
      throttleUp: cmd.throttleUp, throttleDown: cmd.throttleDown,
    };
    const boatCmd = { moveX: rawMoveX, moveY: rawMoveY };

    physics.step(dt, (fdt) => {
      if (game.mode === 'foot') player.fixedUpdate(fdt, cmd);
      vehicle.fixedUpdate(fdt, cmd);
      plane.fixedUpdate(fdt, airCmd);
      heli.fixedUpdate(fdt, airCmd);
      boat.fixedUpdate(fdt, boatCmd);
    });
    physics.syncMeshes();
    props.update();

    player.render(dt, elapsed, camera);
    vehicle.render(dt, sky.night);
    plane.render(dt, sky.night);
    heli.render(dt, sky.night);
    boat.render(dt, sky.night);
    airfield.update(dt);
    airfield.setNight(sky.night);

    const driving = game.mode === 'car';
    const autoDriving = vehicle.state.auto.active;

    if (driving) {
      const v = vehicle.state;
      hud.speedo(v.kmh, v.gear);
      audio.engineState(true, v.rpm, v.throttle);
      if (v.lastImpactSpeed > 3) {
        camera.shake(clamp(v.lastImpactSpeed * 0.06, 0.05, 0.9));
        audio.crash(v.lastImpactSpeed);
      }
      // Ease the camera behind the car when the view stick is idle.
      if (playing && Math.abs(input.state.look.x) < 0.0005 && v.speed > 3.5 && cmd.moveY > 0.1) {
        camera.autoAlign(vehicle.heading(), 1.9, dt);
      }
    } else if (game.ride) {
      const r = game.ride, rs = r.state;
      if (r.kind === 'boat') {
        hud.instruments({ speed: rs.kmh, unit: 'km/h', alt: null, throttle: Math.abs(rs.throttle), warn: false });
      } else {
        hud.instruments({
          speed: rs.airspeed * 3.6, unit: 'km/h', alt: rs.altitude,
          throttle: rs.throttle, warn: rs.stalled && rs.altitude > 3,
        });
      }
      audio.engineState(true, rs.rpm, rs.throttle);
      // Keep the boom trailing the aircraft when the view stick is idle, so a
      // long flight does not end up looking sideways at your own tail.
      if (playing && Math.abs(input.state.look.x) < 0.0005 && r.kind !== 'boat') {
        camera.autoAlign(r.heading(), 1.1, dt);
      }
    } else {
      // The summoned car still needs an engine note while it drives itself in.
      audio.engineState(autoDriving, vehicle.state.rpm, vehicle.state.throttle * 0.6);
    }

    if (game.summonState === 'driving' && !autoDriving) game.summonState = 'arrived';

    const focus = activePosition();
    camera.update(dt, focus, {
      speed: driving ? Math.abs(vehicle.state.speed) : player.state.speed,
      distScale: driving ? 1 : (player.state.speed > 6 ? 1.08 : 1),
    });

    /* ---- world ---- */
    sky.update(dt, engine.camera.position);
    weather.update(dt, engine.camera.position);
    const night = sky.night;
    city.setNight(night);
    city.update(dt, elapsed, engine.camera.position);
    props.setNight(night);
    markers.setNight(night);
    markers.update(dt, elapsed, engine.camera);
    shards.setNight(night);
    shards.update(dt, elapsed);
    traffic.setNight(night);
    traffic.update(dt, focus);
    crowd.setNight(night);
    // Hand the crowd whatever the player is driving so it can flinch from it.
    _threat.x = focus.x;
    _threat.z = focus.z;
    _threat.speed = game.ride ? Math.abs(game.ride.state.speed ?? game.ride.state.airspeed ?? 0) : 0;
    crowd.update(dt, focus, game.ride ? _threat : null);
    skyTraffic.setNight(night);
    skyTraffic.update(dt, focus);
    islands.update(dt, elapsed);
    train.setNight(night);
    train.update(dt);
    engine.focusShadow(focus.x, focus.z);

    /* ---- interactions ---- */
    if (playing) {
      for (const m of markers.withinDiscovery(focus)) discover(m);
      for (const it of markers.collidingPickups(focus)) collect(it);
      for (const it of shards.collidingShards(focus)) collectShard(it);
    }
    updatePrompt();

    /* ---- hud ---- */
    hud.setClock(sky.clockString());
    phone.setTime(sky.clockString());

    if (game.waypoint) {
      const wp = game.waypoint;
      const dx = wp.x - focus.x, dz = wp.z - focus.z;
      const dist = Math.hypot(dx, dz);
      if (dist < WAYPOINT_ARRIVE) {
        hud.toast({ icon: '★', title: `Arrived — ${wp.name}`, tone: 'green' });
        clearWaypoint(true);
      } else {
        const facing = driving ? vehicle.heading() : player.yaw;
        hud.setWaypoint(wp.name, dist, angleDelta(facing, Math.atan2(dx, dz)));
      }
    }

    // Player and vehicle each pull themselves back in bounds on their own, so
    // recovery cannot depend on this loop; all that's left is telling the player
    // it happened rather than teleporting them silently.
    const totalRecoveries = player.state.recoveries
      + rides.reduce((n, r) => n + r.state.recoveries, 0);
    if (totalRecoveries !== recoveriesSeen) {
      recoveriesSeen = totalRecoveries;
      hud.toast({ icon: '⚑', title: 'Pulled you back in bounds', sub: 'You left the city limits.', tone: 'accent' });
    }

    radar.update(dt, focus, camera.yaw, {
      pickups: markers.items,
      shards: shards.blips(),
      driving,
      car: driving ? null : vehicle.position,
      carInbound: game.summonState === 'driving',
      waypoint: game.waypoint,
    });

    cheatFade += dt;
    if (cheatFade > 30) hud.fadeCheats(true);
    considerDowngrade(dt);

    engine.render();
    input.endFrame();
  }

  /* ── settings ─────────────────────────────────────────────────────────── */

  function loadSettings() {
    const base = {
      quality: guessQuality(), audio: true, invertY: false, sensitivity: 1,
      timeOfDay: 0.645, todMode: 'cycle', cycleSeconds: 900,
      weatherMode: 'seasonal', weatherCycleSeconds: 2200, weatherKind: 'clear',
      skin: 0,
    };
    try {
      return { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
    } catch { return base; }
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  }

  function guessQuality() {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    if (isTouchDevice() || mem <= 2 || cores <= 2) return 'low';
    if (mem <= 4 || cores <= 4) return 'medium';
    return 'high';
  }

  function wireSettings() {
    const q = document.getElementById('set-quality');
    const a = document.getElementById('set-audio');
    const iy = document.getElementById('set-inverty');
    const sn = document.getElementById('set-sens');
    const mode = document.getElementById('set-todmode');
    const speed = document.getElementById('set-todspeed');
    const tod = document.getElementById('set-tod');
    const wMode = document.getElementById('set-weathermode');
    const wSpeed = document.getElementById('set-weatherspeed');
    const wKind = document.getElementById('set-weatherkind');

    q.value = settings.quality;
    a.checked = settings.audio;
    iy.checked = settings.invertY;
    sn.value = settings.sensitivity;
    mode.value = settings.todMode;
    speed.value = String(settings.cycleSeconds);
    tod.value = settings.timeOfDay;
    wMode.value = settings.weatherMode;
    wSpeed.value = String(settings.weatherCycleSeconds);
    wKind.value = settings.weatherKind;

    /** Only show the row that the current day/night mode actually uses. */
    function syncTodRows() {
      for (const row of document.querySelectorAll('[data-tod]')) {
        row.hidden = row.dataset.tod !== settings.todMode;
      }
    }
    syncTodRows();

    /** Same idea for weather — a row can apply to more than one mode. */
    function syncWeatherRows() {
      for (const row of document.querySelectorAll('[data-weather]')) {
        row.hidden = !row.dataset.weather.split(',').includes(settings.weatherMode);
      }
    }
    syncWeatherRows();

    q.addEventListener('change', () => {
      settings.quality = q.value;
      engine.applyQuality(q.value);
      adapt.disabled = true;          // the player has taken the wheel
      saveSettings();
    });
    a.addEventListener('change', () => { settings.audio = a.checked; audio.setEnabled(a.checked); saveSettings(); });
    iy.addEventListener('change', () => { settings.invertY = iy.checked; input.state.invertY = iy.checked; saveSettings(); });
    sn.addEventListener('input', () => { settings.sensitivity = +sn.value; input.state.sensitivity = +sn.value; saveSettings(); });

    mode.addEventListener('change', () => {
      settings.todMode = mode.value;
      sky.setMode(mode.value);
      if (mode.value === 'fixed') sky.setTime(+tod.value);
      syncTodRows();
      saveSettings();
    });
    speed.addEventListener('change', () => {
      settings.cycleSeconds = +speed.value;
      sky.setCycleSeconds(+speed.value);
      saveSettings();
    });
    tod.addEventListener('input', () => {
      settings.timeOfDay = +tod.value;
      settings.todMode = 'fixed';
      mode.value = 'fixed';
      sky.setMode('fixed');
      sky.setTime(+tod.value);
      syncTodRows();
      saveSettings();
    });

    wMode.addEventListener('change', () => {
      settings.weatherMode = wMode.value;
      weather.setMode(wMode.value === 'manual' ? 'off' : wMode.value);
      if (wMode.value === 'manual') weather.setKind(wKind.value);
      syncWeatherRows();
      saveSettings();
    });
    wSpeed.addEventListener('change', () => {
      settings.weatherCycleSeconds = +wSpeed.value;
      weather.setCycleSeconds(+wSpeed.value);
      saveSettings();
    });
    wKind.addEventListener('change', () => {
      settings.weatherKind = wKind.value;
      weather.setKind(wKind.value);
      saveSettings();
    });
  }

  /* ── go ───────────────────────────────────────────────────────────────── */

  hud.setCounter('dist', 0, TOTAL_DISTRICTS);
  hud.setCounter('cert', 0, PICKUP_TOTALS.cert);
  hud.setCounter('pub', 0, PICKUP_TOTALS.pub);
  hud.setCounter('proj', 0, PICKUP_TOTALS.proj);
  hud.setCounter('repo', 0, TOTAL_SHARDS);
  hud.showRepoCounter(TOTAL_SHARDS > 0);
  hud.setXp(0);
  refreshObjective();

  loader.set(0.97, 'Compiling shaders');
  await nextFrame();
  crowd.prime(player.position);
  camera.update(0.016, activePosition(), { speed: 0, snap: true });
  city.setNight(sky.night);
  engine.renderer.compile(engine.scene, engine.camera);
  engine.render();

  await loader.waitForStart();

  audio.start();
  audio.setEnabled(settings.audio);
  loader.hide();
  document.body.classList.add('playing');
  hud.show();
  game.started = true;
  if (!touch) input.requestLock();

  hud.toast({
    icon: '★', tone: 'accent',
    title: `Welcome to ${profile.name.split(' ')[0]}'s city`,
    sub: `Nine districts, nine CV entries. Walk into a beam of light and press ${keybinds.label('interact')}.`,
  });
  if (TOTAL_SHARDS) {
    hud.toast({
      icon: '⑂', tone: 'pink',
      title: `${TOTAL_SHARDS} live GitHub ${TOTAL_SHARDS === 1 ? 'repo' : 'repos'} out on the streets`,
      sub: `Pulled from the API just now${repoResult.source === 'cache' ? ' (cached)' : ''}. Drive over the shards to collect them.`,
    });
  }

  last = performance.now();
  requestAnimationFrame(frame);

  /**
   * Teardown. Every subsystem has always exposed `dispose()`; nothing ever
   * called any of them, so a soft navigation left the whole world — GPU
   * buffers, canvas textures, the Rapier world, the audio graph — alive behind
   * the new page. `pagehide` rather than `unload` so it also fires when the
   * browser puts the page into its back/forward cache.
   */
  let disposed = false;
  function disposeAll() {
    if (disposed) return;
    disposed = true;
    running = false;
    for (const sys of [
      city, props, markers, traffic, crowd, shards, sky, weather, skyTraffic, islands, train, airfield,
      player, vehicle, plane, heli, boat, textures, audio, input, physics,
    ]) {
      try { sys?.dispose?.(); } catch (e) { console.warn('dispose failed', e); }
    }
    engine.dispose?.();
    engine.renderer.dispose();
  }
  window.addEventListener('pagehide', disposeAll);

  // Handy for tinkering in the console, and the surface the audit scripts read.
  window.__city = {
    disposeAll,
    THREE, engine, physics, audio, input, player, vehicle, camera, city, markers, props, traffic, crowd,
    shards, sky, weather, skyTraffic, islands, train, airfield, plane, heli, boat, rides,
    game, districts, districtById, keybinds, phone, enterRide, exitRide, nearestRide, HELIPADS,
    steerCal, repoResult, callCar, hiddenRoadSpot,
    /** Layout constants, so audits don't have to re-derive the grid. */
    consts: { CELL, BLOCK, ROAD, GRID, HALF, WORLD_EDGE, ROAD_HALF: ROAD / 2, CORE: BLOCK - 8 },
    /** Live counters for the leak soak: these must be flat over time. */
    stats() {
      const m = engine.renderer.info.memory;
      return {
        geometries: m.geometries, textures: m.textures,
        programs: engine.renderer.info.programs?.length ?? -1,
        bodies: physics.world.bodies.len(), colliders: physics.world.colliders.len(),
        meta: physics.meta.size, synced: physics.synced.length,
      };
    },
  };
}
