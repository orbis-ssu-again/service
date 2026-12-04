import { contextKey, matchContext } from '../features/match-feedback/events.js';

export function currentProposal(state, pair) {
  const context = matchContext(pair);
  const delivery = state.automation?.deliveries[contextKey(context)];
  return delivery?.feedback_context ? delivery : null;
}
