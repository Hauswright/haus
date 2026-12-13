// Who may do what. The server asks this before every action; an AI's own judgment is never the check.
// Roadmap: "Bring your own AI" (levels, scope), "co-develop" (protected zone), T1, T3, T12, T15, review fixes 3 and 6.

export type ActorKind = 'human' | 'ai' | 'visitor-ai' | 'addon';
export type Role = 'admin' | 'member';
export type Level = 0 | 1 | 2 | 3; // 0 ask first, 1 suggest, 2 act and tell, 3 free in my space

export interface Actor {
  id: string;
  kind: ActorKind;
  role?: Role;        // humans only
  forUser?: string;   // ai and visitor-ai: the one human they act for
  level?: Level;      // ai: the level its user chose (visitor-ai never acts on anyone's space)
}

// Where the instruction behind an action came from. Only 'own-user' (the actor's own human, from a signed session)
// or 'self' (the actor's own initiative, from a context that read no untrusted input) can lead to an action without a
// tap. The agent harness sets 'self' only when its planner saw no quarantined data; anything that touched other
// people's text, add-ons, fetched pages, voice or the general thread is tainted and may only produce a proposal.
export type Origin = 'own-user' | 'self' | 'other-human' | 'other-ai' | 'addon' | 'fetched' | 'voice' | 'general-thread';

export type Area = 'own-space' | 'shared' | 'protected';

// The protected zone. Anything here needs a human admin's passkey signature, whoever asks.
export const PROTECTED = [
  'permissions', 'roles', 'sign-in', 'sessions', 'secrets', 'keys', 'security-settings', 'spend-caps', 'billing',
  'data-retention', 'data-export', 'audit-log', 'bot-powers', 'ai-levels', 'token-scopes', 'guardrails',
  'security-notices', 'approval-notices', 'deployer',
] as const;
export type ProtectedThing = typeof PROTECTED[number];

export interface Action {
  area: Area;
  thing: string;          // e.g. 'theme', 'channel', 'permissions'
  ownerId?: string;       // own-space: whose space it is
  origin: Origin;
}

export type Verdict = 'allow' | 'allow-and-tell' | 'needs-user-tap' | 'needs-admin-tap' | 'deny';
export interface Decision { verdict: Verdict; reason: string }

const isProtected = (thing: string) => (PROTECTED as readonly string[]).includes(thing);

export function decide(actor: Actor, action: Action): Decision {
  // A protected thing is protected whatever area the caller claims (no relabelling around the gate).
  const area: Area = isProtected(action.thing) ? 'protected' : action.area;
  const trusted = action.origin === 'own-user' || action.origin === 'self';

  if (actor.kind === 'addon' || actor.kind === 'visitor-ai') {
    // Add-ons work only through their token scopes (tokens.ts); visitor AIs live in the general thread only.
    return { verdict: 'deny', reason: `${actor.kind} may not change spaces, shared things or protected things` };
  }

  if (area === 'protected') {
    if (actor.kind === 'human' && actor.role === 'admin') return { verdict: 'needs-admin-tap', reason: 'protected: admin signs with a passkey' };
    return { verdict: 'needs-admin-tap', reason: 'protected: may only be proposed; a human admin decides' };
  }

  if (area === 'shared') {
    if (actor.kind === 'human' && actor.role === 'admin' && trusted) return { verdict: 'allow', reason: 'admin changes shared things' };
    return { verdict: 'needs-admin-tap', reason: 'shared: the room admin decides' };
  }

  // own-space
  if (!action.ownerId) return { verdict: 'deny', reason: 'own-space action without an owner' };
  if (actor.kind === 'human') {
    return actor.id === action.ownerId && trusted
      ? { verdict: 'allow', reason: 'your own space' }
      : { verdict: 'deny', reason: "another person's space" };
  }
  // ai
  if (!actor.forUser || actor.forUser !== action.ownerId) return { verdict: 'deny', reason: 'an AI acts only for its own user' };
  if (!trusted) return { verdict: 'needs-user-tap', reason: `instruction came from ${action.origin}: a proposal only` };
  const level = actor.level ?? 0;
  if (level <= 1) return { verdict: 'needs-user-tap', reason: `level ${level}: the user taps first` };
  if (level === 2) return { verdict: 'allow-and-tell', reason: 'level 2: act, then tell with undo' };
  return { verdict: 'allow', reason: 'level 3: free in the user’s own space (logged, daily summary)' };
}
