import { createCompactCommand } from './plan-compaction.js';
import { registerPlanEvidenceSection } from './plan-evidence.js';
import { registerTuiIntegration } from './tui-integration.js';

export function apply(ctx, config) {
  const compactCommand = createCompactCommand({
    getProjections: () => ctx.get('sessionProjections'),
    getCompaction: (agent) => ctx.get('compaction'),
    getAgentPresets: () => ctx.get('agentPresets'),
    getBalancedAfter: async () => (await import('@deepseek-ai/dsh-compaction')).toolPairingBalancedAfter,
  });

  ctx.inject(['commands'], (scope) => {
    return scope.commands.register(compactCommand);
  });

  ctx.inject(['systemPrompt'], (scope) => registerPlanEvidenceSection({
    systemPrompt: scope.systemPrompt,
    getPlanMode: () => ctx.get('planMode'),
    getSessionProjections: () => ctx.get('sessionProjections'),
    getConfig: () => config,
  }));

  // The plugin ships its own Settings page, so no schema-derived page is offered.
  ctx.inject(['settings'], (scope) => {
    return scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber), 'great-plan: settings presentation');
  });

  // Optional dsh-TUI seams: absent services leave the Web/core behavior intact.
  registerTuiIntegration({ ctx, config, compactCommand });
}
