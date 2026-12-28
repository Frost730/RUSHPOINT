import type { MapId } from '../shared/types.js';

export interface SpatialCue {
  distance: number;
  pan: number;
  occluded: boolean;
  cutoff: number;
}

// Camera faces -Z at yaw zero. A source directly overhead has no lateral bias.
// Keep some signal in both ears and soften rear cues without muting them.
export function spatialCue(dx: number, dy: number, dz: number, yaw: number, occluded: boolean): SpatialCue {
  const distance = Math.hypot(dx, dy, dz);
  const inv = 1 / Math.max(0.25, distance);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const pan = (dx * cos - dz * sin) * inv * 0.9;
  const behind = Math.max(0, (dx * sin + dz * cos) * inv);
  const cutoff = Math.max(1450, 10000 - distance * 135) * (1 - behind * 0.46);
  return { distance, pan, occluded, cutoff };
}

interface Ambience {
  bodyHz: number;
  bodyQ: number;
  airHz: number;
  airGain: number;
  gustHz: number;
}

// Low, diffuse textures only. Avoid discrete transients that resemble footsteps.
export const MAP_AMBIENCE: Record<MapId, Ambience> = {
  'net-yard':       { bodyHz: 310, bodyQ: 0.9, airHz: 1100, airGain: 0.025, gustHz: 0.14 }, // open yard
  'monsoon-market': { bodyHz: 440, bodyQ: 0.8, airHz: 3200, airGain: 0.038, gustHz: 0.09 }, // fine rain
  'relay-ridge':    { bodyHz: 570, bodyQ: 1.6, airHz: 1900, airGain: 0.048, gustHz: 0.24 }, // ridge wind
  'saltport-yard':  { bodyHz: 215, bodyQ: 0.7, airHz: 1250, airGain: 0.052, gustHz: 0.18 }, // surf
  'saffron-kasbah': { bodyHz: 390, bodyQ: 1.2, airHz: 2450, airGain: 0.025, gustHz: 0.11 }, // dry breeze
  'drydock-six':    { bodyHz: 160, bodyQ: 2.8, airHz:  760, airGain: 0.044, gustHz: 0.07 }, // pumps
};

export function startAmbience(ctx: BaseAudioContext, output: AudioNode, map: MapId,
                              pink: AudioBuffer, white: AudioBuffer) {
  const preset = MAP_AMBIENCE[map];
  const bus = ctx.createGain();
  const now = ctx.currentTime;
  bus.gain.value = 0;
  bus.gain.setTargetAtTime(1, now, 0.35);
  bus.connect(output);
  // Different rates and slow, independent gain swells hide the short noise loops.
  function layer(buffer: AudioBuffer, hz: number, q: number, gain: number, rate: number, swellHz: number) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = q;
    const level = ctx.createGain();
    level.gain.value = gain;
    const swell = ctx.createOscillator();
    swell.frequency.value = swellHz;
    const depth = ctx.createGain();
    depth.gain.value = gain * 0.37;
    swell.connect(depth).connect(level.gain);
    source.connect(filter).connect(level).connect(bus);
    source.start(now, Math.random() * buffer.duration);
    swell.start(now);
    return [source, swell];
  }
  const nodes = [
    ...layer(pink, preset.bodyHz, preset.bodyQ, 0.115, 0.77, preset.gustHz),
    ...layer(white, preset.airHz, 1.1, preset.airGain, 0.93, preset.gustHz * 1.31),
  ];
  return {
    map,
    stop(immediate: boolean) {
      const t = ctx.currentTime;
      bus.gain.setTargetAtTime(0, t, 0.025);
      if (immediate) bus.disconnect();
      for (const node of nodes) node.stop(immediate ? t : t + 0.14);
    },
  };
}
