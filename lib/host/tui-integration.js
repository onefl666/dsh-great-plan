/**
 * Optional dsh-TUI integration registration.
 *
 * Every dsh-TUI service is optional: a Web-only composition, an older TUI
 * without scenes/settings, or a disabled integration must leave the core
 * prompt section and `/great-plan-compact` untouched.
 */

import { createTuiReviewController, TUI_SCENE_ID, TUI_SCENE_TITLE, TUI_SETTINGS_NS } from './tui-actions.js';
import { createGreatPlanScene } from './tui-scene.js';

const SETTINGS_FIELDS = [
  {
    path: ['enableTuiIntegration'],
    label: 'Enable dsh-TUI integration',
    descriptions: { zh: '启用 dsh-TUI 联动' },
    hint: 'Replace the native plan-review card with the Great Plan scene. Off by default; the native review remains available.',
    hintDescriptions: { zh: '用卓越计划场景替代原生计划审核卡。默认关闭；关闭时仍使用原生审核。' },
    kind: 'boolean',
  },
  {
    path: ['injectBrainstormingPrompt'],
    label: 'Inject brainstorming prompt',
    descriptions: { zh: '注入头脑风暴提示词' },
    hint: 'Ask the planner to clarify material ambiguities and use the Team-Lead workflow.',
    hintDescriptions: { zh: '要求规划者澄清关键歧义，并按 Team Lead 流程探索与起草。' },
    kind: 'boolean',
  },
  {
    path: ['injectUnlimitedBudgetPrompt'],
    label: 'Inject unlimited token budget prompt',
    descriptions: { zh: '注入 token 预算无上限提示词' },
    hint: 'Tell the planner not to cut investigation to save tokens.',
    hintDescriptions: { zh: '提示规划者不要为节省 token 而减少调研。' },
    kind: 'boolean',
  },
  {
    path: ['includeOriginalUserInstructions'],
    label: 'Include original user instructions',
    descriptions: { zh: '携带原始用户指令' },
    hint: 'Carry the user texts sent during the plan-mode episode into a fresh session.',
    hintDescriptions: { zh: '把 plan 模式期间的用户文本带入新会话。' },
    kind: 'boolean',
  },
  {
    path: ['includeMinimalRuntimeContext'],
    label: 'Include runtime context in Minimal mode',
    descriptions: { zh: '极简模式下附带运行环境' },
    hint: 'Add the workspace, platform, time, and cleared-context note for the Minimal preset.',
    hintDescriptions: { zh: '为极简预设附带工作区、平台、时间与清空说明。' },
    kind: 'boolean',
  },
];

/** Declarative TUI settings section over the plugin's own Config namespace. */
export function createTuiSettingsSection() {
  return {
    ns: TUI_SETTINGS_NS,
    title: 'Great Plan',
    descriptions: { zh: '卓越计划' },
    page: {
      id: 'great-plan',
      title: 'Great Plan',
      descriptions: { zh: '卓越计划' },
    },
    fields: SETTINGS_FIELDS.map((field) => ({ ...field, path: [...field.path] })),
  };
}

function warn(scope, message, error) {
  try {
    scope?.logger?.warn?.(`great-plan: ${message}: %o`, error);
  } catch {
    // Logging is best-effort during optional-service teardown.
  }
}

/**
 * Register the optional TUI scene, request listener, and settings section.
 *
 * @param {object} options
 * @param {object} options.ctx Host context.
 * @param {object} options.config live plugin Config.
 * @param {object} options.compactCommand the shared `/great-plan-compact` command.
 */
export function registerTuiIntegration({ ctx, config, compactCommand }) {
  ctx.inject(['tuiScenes'], (scope) => {
    let controller;
    let disposeScene;
    let disposeListener;
    try {
      const scenes = scope.tuiScenes;
      controller = createTuiReviewController({
        config,
        compactCommand,
        getAgents: () => ctx.get('agents'),
        openScene: () => scenes.open(TUI_SCENE_ID),
        closeScene: () => {
          try {
            if (scenes.active?.id === TUI_SCENE_ID) scenes.close();
          } catch {
            // The scene service may be withdrawing; teardown is best-effort.
          }
        },
      });
      disposeScene = scenes.register({
        id: TUI_SCENE_ID,
        title: TUI_SCENE_TITLE,
        component: createGreatPlanScene(controller),
      });
      if (typeof scope.on === 'function') {
        disposeListener = scope.on(
          'user-questions/request',
          (request, next) => controller.handleRequest(request, next),
          { prepend: true },
        );
      }
    } catch (error) {
      warn(scope, 'TUI scene registration failed; native plan review stays in use', error);
      try {
        disposeListener?.();
        disposeScene?.();
        controller?.dispose();
      } catch {
        // Ignore partial-registration cleanup failures.
      }
      return undefined;
    }
    const dispose = () => {
      try {
        disposeListener?.();
      } catch {
        // Ignore listener teardown failures.
      }
      try {
        disposeScene?.();
      } catch {
        // Ignore scene teardown failures.
      }
      try {
        controller?.dispose();
      } catch {
        // Ignore controller teardown failures.
      }
    };
    if (typeof scope.effect === 'function') {
      scope.effect(() => dispose, 'great-plan: TUI review scene');
      return undefined;
    }
    return dispose;
  });

  ctx.inject(['tuiSettingsSections'], (scope) => {
    let dispose;
    try {
      dispose = scope.tuiSettingsSections.register(createTuiSettingsSection());
    } catch (error) {
      warn(scope, 'TUI settings section registration failed', error);
      return undefined;
    }
    if (typeof scope.effect === 'function') {
      scope.effect(() => dispose, 'great-plan: TUI settings section');
      return undefined;
    }
    return dispose;
  });
}
