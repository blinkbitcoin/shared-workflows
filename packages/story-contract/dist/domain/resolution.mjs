export const ABSTAIN = { kind: 'abstain' };
const PENDING_REASONS = {
    unmatched: (step) => `no step matches: ${step.step}`,
    declined: (step) => `${step.detail} has no plan for: ${step.step}`,
    'unknown-text': (step) => `text not in app: "${step.detail}" (${step.step})`,
    'unknown-fixture': (step) => `fixture not available: ${step.detail} (${step.step})`,
    'unknown-screen': (step) => `${step.detail} (${step.step})`,
    'mid-scenario': (step) => `${step.detail} (${step.step})`,
    'unproven-absence': (step) => `${step.detail} (${step.step})`,
};
export const describePending = (step) => PENDING_REASONS[step.kind](step);
/** A step with its quoted text replaced, so `I tap "Send"` and `I tap "Back"` group together. */
export const normalizeStep = (step) => step.replace(/"[^"]*"/g, '"X"');
