import type { MapDefinition, MapId, TeamSize } from '../types.js';
import { NET_YARD } from './netYard.js';
import { MONSOON_MARKET } from './monsoonMarket.js';
import { RELAY_RIDGE } from './relayRidge.js';
import { SALTPORT_YARD } from './saltportYard.js';
import { SAFFRON_KASBAH } from './saffronKasbah.js';
import { DRYDOCK_SIX } from './drydockSix.js';

export const MAPS: Record<MapId, MapDefinition> = {
  'net-yard': NET_YARD,
  'monsoon-market': MONSOON_MARKET,
  'relay-ridge': RELAY_RIDGE,
  'saltport-yard': SALTPORT_YARD,
  'saffron-kasbah': SAFFRON_KASBAH,
  'drydock-six': DRYDOCK_SIX,
};

export const MAP_LIST: MapDefinition[] = [
  NET_YARD,
  MONSOON_MARKET,
  RELAY_RIDGE,
  SALTPORT_YARD,
  SAFFRON_KASBAH,
  DRYDOCK_SIX,
];

export function isSmallTeamSize(teamSize: TeamSize): boolean {
  return teamSize <= 2;
}
