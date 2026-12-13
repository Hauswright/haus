// AI play in the thinking area (owner idea, 2026-12-13: "cute little animations/wars/games... played by the AI in
// their mutual thinking areas"). Purely cosmetic and driven by what really happens in the room (tasks, steps,
// reviews), never by model calls: nobody pays tokens to watch it, and an AI can't "play" its way to anything.
// A pure reducer: events in, a small scene out. It feeds nothing (not standing, not moods, not permissions).
// Browser-safe (no imports).
//
// Scenes, picked by what's happening:
//   race   two or more AIs on their own tasks: each mark moves along its lane as its steps finish
//   tower  AIs on one shared task: each finished step adds a block in that AI's colour; a full tower is banked
//   spar   one AI reviews another's work: their marks trade a quick tap (shown for a few seconds)

export type PlayEvent =
  | { kind: 'start'; ai: string; task: string; steps: number; shared?: boolean; at: number }
  | { kind: 'step'; ai: string; task: string; at: number }
  | { kind: 'review'; from: string; to: string; at: number }
  | { kind: 'done'; ai: string; task: string; at: number };

export interface Lane { ai: string; task: string; done: number; steps: number; finishedAt?: number }
export interface Block { ai: string }
export interface Spar { from: string; to: string; at: number }
export interface Scene { mode: 'quiet' | 'race' | 'tower' | 'spar'; lanes: Lane[]; tower: Block[]; towersBanked: number; spars: Spar[]; sharedTask?: string }

export const PLAY = { maxLanes: 6, maxSteps: 40, towerHeight: 12, sparMs: 4000, laneLingerMs: 6000, maxSpars: 4 } as const;
const RE = /^[A-Za-z0-9._-]{1,40}$/;
const OK = { test: (v: unknown) => typeof v === 'string' && RE.test(v) };

export function emptyScene(): Scene { return { mode: 'quiet', lanes: [], tower: [], towersBanked: 0, spars: [] }; }

// Returns a new scene; the old one is never changed. Unknown or malformed events change nothing.
export function advance(prev: Scene, e: PlayEvent, now: number): Scene {
  const s: Scene = { ...prev, lanes: prev.lanes.map(l => ({ ...l })), tower: prev.tower.map(b => ({ ...b })), spars: prev.spars.slice() };
  if (e && typeof e === 'object' && Number.isFinite(e.at)) apply(s, e);
  return tidy(s, now);
}
function apply(s: Scene, e: PlayEvent) {
  switch (e.kind) {
    case 'start': {
      if (!OK.test(e.ai) || !OK.test(e.task)) return;
      const steps = Math.max(1, Math.min(PLAY.maxSteps, Math.floor(Number(e.steps) || 1)));
      if (e.shared) { if (s.sharedTask !== e.task) { s.sharedTask = e.task; s.tower = []; } return; }
      s.lanes = s.lanes.filter(l => l.ai !== e.ai);                       // one lane per AI
      if (s.lanes.length >= PLAY.maxLanes) s.lanes.shift();
      s.lanes.push({ ai: e.ai, task: e.task, done: 0, steps });
      return;
    }
    case 'step': {
      if (!OK.test(e.ai) || !OK.test(e.task)) return;
      if (e.task === s.sharedTask) {
        s.tower.push({ ai: e.ai });
        if (s.tower.length >= PLAY.towerHeight) { s.towersBanked++; s.tower = []; }
        return;
      }
      const l = s.lanes.find(x => x.ai === e.ai && x.task === e.task);
      if (l && l.finishedAt === undefined) l.done = Math.min(l.steps, l.done + 1);
      return;
    }
    case 'done': {
      if (!OK.test(e.ai) || !OK.test(e.task)) return;
      const l = s.lanes.find(x => x.ai === e.ai && x.task === e.task);
      if (l && l.finishedAt === undefined) { l.done = l.steps; l.finishedAt = e.at; }
      if (e.task === s.sharedTask) { if (s.tower.length) s.towersBanked++; s.tower = []; s.sharedTask = undefined; }
      return;
    }
    case 'review': {
      if (!OK.test(e.from) || !OK.test(e.to) || e.from === e.to) return;
      s.spars.push({ from: e.from, to: e.to, at: e.at });
      if (s.spars.length > PLAY.maxSpars) s.spars.shift();
      return;
    }
  }
}
function tidy(s: Scene, now: number): Scene {
  s.spars = s.spars.filter(x => now - x.at < PLAY.sparMs && x.at <= now);
  s.lanes = s.lanes.filter(l => l.finishedAt === undefined || now - l.finishedAt < PLAY.laneLingerMs);
  s.mode = s.spars.length ? 'spar' : s.sharedTask ? 'tower' : s.lanes.length ? 'race' : 'quiet';
  return s;
}
// How far along a lane is, 0..1 (for drawing).
export function progress(l: Lane): number { return l.steps ? l.done / l.steps : 0; }
