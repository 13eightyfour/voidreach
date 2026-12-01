// Voidreach's rule book: planet types, buildings, research, ships and
// defences. Shared by the server (which decides everything) and the browser
// (which only displays and predicts). Append new entries; never rename keys,
// because live saves refer to them.

export const HOUR = 3600000;
export const MIN = 60000;
export const DAY = 24 * HOUR;

export const MAX_PLAYERS = 8;
export const PLANET_COUNT = 1000;
export const RADIUS = 190;          // universe radius in map units
export const GAP = 6.5;             // a typical gap between neighbouring planets
export const TRAVEL_EXP = 1.3;      // leg time grows faster than distance, so hopping pays
export const FUEL_K = 5;            // gas per ship fuel point per GAP of distance
export const SHIELD_HOURS = 72;     // new-player protection
export const DORMANT_DAYS = 14;
export const ABANDON_DAYS = 30;
export const MAX_ROUNDS = 6;
export const RES = ['ore', 'crystal', 'gas'];

export const FACTIONS = [
  { name: 'Crimson', color: '#ff4d5e' },
  { name: 'Azure', color: '#3fa7ff' },
  { name: 'Verdant', color: '#3ee08f' },
  { name: 'Amber', color: '#ffb02e' },
  { name: 'Violet', color: '#b46bff' },
  { name: 'Cyan', color: '#2ee6e6' },
  { name: 'Rose', color: '#ff6fc8' },
  { name: 'Ivory', color: '#e6dcb4' },
];

// hab = Habitation research needed to colonise; rich = harvest multiplier;
// pop = population limit (millions) per unit of planet size.
export const PLANET_TYPES = {
  terran:   { name: 'Terran',      hab: 0, rich: 1.0, pop: 10,  bias: [1.0, 1.0, 1.0], color: '#4f9be8', atmos: 'Nitrogen–oxygen, breathable', temp: [5, 25] },
  ocean:    { name: 'Ocean',       hab: 1, rich: 1.2, pop: 7,   bias: [0.8, 1.0, 1.4], color: '#2d6fd6', atmos: 'Humid nitrogen–oxygen', temp: [0, 30] },
  jungle:   { name: 'Jungle',      hab: 1, rich: 1.2, pop: 7,   bias: [1.0, 1.2, 0.8], color: '#3fae5a', atmos: 'Dense and humid', temp: [22, 45] },
  desert:   { name: 'Desert',      hab: 2, rich: 1.6, pop: 3,   bias: [1.4, 0.8, 0.8], color: '#d9a55b', atmos: 'Thin, dry carbon dioxide', temp: [35, 80] },
  arctic:   { name: 'Arctic',      hab: 2, rich: 1.6, pop: 3,   bias: [0.8, 1.4, 1.0], color: '#cfe8f5', atmos: 'Thin and frigid', temp: [-90, -20] },
  barren:   { name: 'Barren rock', hab: 3, rich: 2.0, pop: 1,   bias: [1.5, 1.0, 0.4], color: '#8d8a86', atmos: 'None', temp: [-150, 120] },
  gasgiant: { name: 'Gas giant',   hab: 3, rich: 2.4, pop: 0.6, bias: [0.0, 0.3, 3.0], color: '#e0b27a', atmos: 'Hydrogen–helium, crushing', temp: [-180, -100] },
  toxic:    { name: 'Toxic',       hab: 4, rich: 3.0, pop: 0.6, bias: [0.8, 1.6, 1.2], color: '#a8d13a', atmos: 'Sulphuric acid clouds', temp: [200, 460] },
  volcanic: { name: 'Volcanic',    hab: 4, rich: 3.0, pop: 0.6, bias: [1.7, 0.8, 1.0], color: '#ff6a2b', atmos: 'Ash and sulphur dioxide', temp: [300, 900] },
  molten:   { name: 'Irradiated core world', hab: 5, rich: 4.0, pop: 0.4, bias: [1.6, 1.6, 1.0], color: '#ff3df0', atmos: 'Stripped by radiation', temp: [600, 1800] },
};
export const TYPE_KEYS = Object.keys(PLANET_TYPES);

// cost = [ore, crystal, gas] at level 1; min = build minutes at level 1.
export const BUILDINGS = {
  mine:      { name: 'Ore Mine',          group: 'Extraction', cost: [200, 60, 0],      min: 3,   grow: 1.5, desc: 'Digs ore. Output rises with level and planet richness.', notOn: ['gasgiant'] },
  crystal:   { name: 'Crystal Extractor', group: 'Extraction', cost: [240, 120, 0],     min: 4,   grow: 1.5, desc: 'Harvests crystal.', notOn: ['gasgiant'] },
  refinery:  { name: 'Gas Refinery',      group: 'Extraction', cost: [300, 150, 0],     min: 5,   grow: 1.5, desc: 'Refines gas, used as fuel and for weapons. On a gas giant it is an Orbital Skimmer.' },
  habitat:   { name: 'Habitat Domes',     group: 'Living',     cost: [600, 300, 100],   min: 8,   grow: 1.5, desc: 'Raises the population limit. Vital on harsh worlds.' },
  terraformer: { name: 'Terraformer',     group: 'Living',     cost: [80000, 60000, 30000], min: 720, grow: 2, max: 3, req: { tech: { habitation: 6 } }, desc: 'Softens the world: +50% population limit per level.' },
  storage:   { name: 'Storage Depot',     group: 'Logistics',  cost: [1000, 300, 0],    min: 6,   grow: 1.6, desc: 'Raises how much of each resource the planet can stockpile.' },
  spaceport: { name: 'Spaceport',         group: 'Logistics',  cost: [1500, 800, 300],  min: 15,  grow: 1.5, desc: 'Needed to start trade routes here. +10% freighter cargo per level.' },
  sensor:    { name: 'Sensor Array',      group: 'Logistics',  cost: [2000, 2000, 600], min: 20,  grow: 1.5, req: { tech: { sensors: 1 } }, desc: 'Warns of hostile fleets inbound to this planet once they come within range.' },
  shipyard:  { name: 'Shipyard',          group: 'Industry',   cost: [1200, 600, 200],  min: 12,  grow: 1.5, desc: 'Builds ships. Each level unlocks bigger classes and builds 15% faster.' },
  hub:       { name: 'Manufacturing Hub', group: 'Industry',   cost: [60000, 40000, 20000], min: 480, grow: 2, max: 5, req: { b: { shipyard: 5 }, tech: { construction: 4 } }, desc: 'Needed for Battleships and Dreadnoughts; +50% ship build speed per level. One per empire, plus one per 15 planets held.' },
  lab:       { name: 'Research Lab',      group: 'Science',    cost: [600, 1200, 300],  min: 10,  grow: 1.5, desc: 'Lab levels across the empire add up to speed research and unlock techs.' },
  pshield:   { name: 'Planetary Shield',  group: 'Defence',    cost: [8000, 8000, 2000], min: 60, grow: 1.5, req: { tech: { shields: 2 } }, desc: 'Soaks up damage aimed at the planet every battle round, then recharges.' },
};
export const BUILDING_KEYS = Object.keys(BUILDINGS);
export const MAX_LEVEL = 30;

export const TECHS = {
  propulsion:   { name: 'Propulsion',   cost: [800, 1200, 600],   min: 20, lab: 1, desc: '+10% fleet speed per level.' },
  weapons:      { name: 'Weapons',      cost: [1000, 1500, 300],  min: 25, lab: 1, desc: '+10% attack for ships and defences.' },
  armour:       { name: 'Armour',       cost: [1500, 500, 0],     min: 25, lab: 1, desc: '+10% hull.' },
  shields:      { name: 'Shields',      cost: [500, 2000, 500],   min: 30, lab: 2, desc: '+10% shields.' },
  habitation:   { name: 'Habitation',   cost: [1500, 1500, 800],  min: 30, lab: 1, desc: 'Each level lets colony ships settle a harsher planet type.' },
  extraction:   { name: 'Extraction',   cost: [1200, 1200, 200],  min: 30, lab: 2, desc: '+8% harvesting on every planet.' },
  logistics:    { name: 'Logistics',    cost: [1000, 800, 800],   min: 25, lab: 1, desc: '+10% cargo; refuelling stops 1.5 minutes shorter.' },
  construction: { name: 'Construction', cost: [1500, 1000, 300],  min: 30, lab: 2, desc: 'Buildings and defences go up 8% faster per level.' },
  sensors:      { name: 'Sensors',      cost: [600, 1500, 400],   min: 20, lab: 1, desc: 'Unlocks Sensor Arrays; +15% sensor range per level.' },
  command:      { name: 'Command',      cost: [3000, 3000, 1500], min: 45, lab: 3, desc: '+150 ships per mission per level.' },
};
export const TECH_KEYS = Object.keys(TECHS);

// atk/sh/hp per unit; speed relative (1 = freighter); fuel per GAP; yard = Shipyard level needed.
export const SHIPS = {
  scout:       { name: 'Scout',       cost: [300, 600, 150],      min: 4,   atk: 0,    sh: 5,    hp: 60,    speed: 3.0,  cargo: 0,    fuel: 0.3, yard: 1, civ: true, desc: 'Fastest ship. Scout missions reveal a planet\'s garrison and buildings.' },
  colony:      { name: 'Colony Ship', cost: [4000, 3000, 2000],   min: 60,  atk: 0,    sh: 20,   hp: 500,   speed: 0.8,  cargo: 1000, fuel: 4,   yard: 2, civ: true, desc: 'Settles an empty planet and is used up doing it.' },
  freighter:   { name: 'Freighter',   cost: [1500, 500, 300],     min: 15,  atk: 0,    sh: 10,   hp: 400,   speed: 1.0,  cargo: 5000, fuel: 1,   yard: 1, civ: true, desc: 'Runs trade routes and carries cargo.' },
  corvette:    { name: 'Corvette',    cost: [600, 250, 100],      min: 5,   atk: 30,   sh: 8,    hp: 150,   speed: 1.5,  cargo: 50,   fuel: 0.5, yard: 1, bonus: { battleship: 4, dreadnought: 3 }, desc: 'Cheap and fast. Swarms torpedo Battleships and Dreadnoughts.' },
  frigate:     { name: 'Frigate',     cost: [1600, 700, 250],     min: 12,  atk: 70,   sh: 25,   hp: 400,   speed: 1.3,  cargo: 100,  fuel: 1,   yard: 2, req: { weapons: 1 }, desc: 'The all-round backbone of early fleets.' },
  destroyer:   { name: 'Destroyer',   cost: [3800, 1600, 600],    min: 30,  atk: 160,  sh: 50,   hp: 900,   speed: 1.2,  cargo: 150,  fuel: 2,   yard: 3, req: { weapons: 3 }, bonus: { corvette: 3, frigate: 2 }, desc: 'Hunts Corvettes and Frigates.' },
  cruiser:     { name: 'Cruiser',     cost: [9000, 4500, 1500],   min: 75,  atk: 340,  sh: 150,  hp: 2200,  speed: 1.1,  cargo: 300,  fuel: 3,   yard: 4, req: { weapons: 5, shields: 3 }, bonus: { destroyer: 2.5, frigate: 1.5, bomber: 1.5 }, desc: 'Heavy shields. Hunts Destroyers.' },
  bomber:      { name: 'Bomber',      cost: [6000, 3000, 2500],   min: 60,  atk: 220,  sh: 50,   hp: 1400,  speed: 1.0,  cargo: 0,    fuel: 3,   yard: 4, req: { weapons: 4 }, vsDef: 4, vsShip: 0.4, desc: 'Smashes planetary defences; weak against ships.' },
  battleship:  { name: 'Battleship',  cost: [28000, 14000, 6000], min: 240, atk: 1100, sh: 450,  hp: 8000,  speed: 0.9,  cargo: 800,  fuel: 6,   yard: 5, hub: true, req: { weapons: 6, armour: 6, shields: 4 }, desc: 'Line-of-battle heavyweight. Needs a Manufacturing Hub.' },
  dreadnought: { name: 'Dreadnought', cost: [130000, 70000, 35000], min: 960, atk: 5500, sh: 2200, hp: 45000, speed: 0.75, cargo: 2000, fuel: 20, yard: 8, hub: true, req: { weapons: 9, armour: 9, command: 6 }, desc: 'A rare flagship. Needs a Manufacturing Hub and late research.' },
};
export const SHIP_KEYS = Object.keys(SHIPS);

export const DEFENCES = {
  laser:    { name: 'Laser Battery', cost: [1500, 500, 0],          min: 6,    atk: 70,   sh: 20,   hp: 250,    desc: 'Cheap, steady planetary guns.' },
  missile:  { name: 'Missile Silo',  cost: [3000, 1000, 500],       min: 12,   atk: 160,  sh: 35,   hp: 550,    req: { weapons: 2 }, desc: 'Heavier planetary battery.' },
  ion:      { name: 'Ion Cannon',    cost: [5000, 6000, 1500],      min: 25,   atk: 140,  sh: 250,  hp: 900,    req: { shields: 3 }, ion: true, desc: 'Its shots ignore ship shields.' },
  plasma:   { name: 'Plasma Turret', cost: [30000, 20000, 10000],   min: 120,  atk: 1300, sh: 300,  hp: 4500,   req: { weapons: 7, shields: 5 }, desc: 'Devastating heavy turret.' },
  fortress: { name: 'Orbital Fortress', cost: [220000, 120000, 60000], min: 1440, atk: 9000, sh: 4000, hp: 110000, req: { command: 5, armour: 8 }, max: 1, desc: 'A station that can hold off a fleet on its own. One per planet.' },
};
export const DEF_KEYS = Object.keys(DEFENCES);

export const unitDef = (k) => SHIPS[k] || DEFENCES[k];
