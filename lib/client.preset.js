window.__ModuleLoader__.load({
  id: '@onefl666/dsh-great-plan',
  chunk: 'client.preset.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ui = require('@onefl666/dsh-great-plan/client.ui.js');

    const BUILTINS = {
      chat: { name: 'preset.chat', description: 'preset.chatDescription' },
      standard: { name: 'preset.standard', description: 'preset.standardDescription' },
      ptc: { name: 'preset.ptc', description: 'preset.ptcDescription' },
      minimal: { name: 'preset.minimal', description: 'preset.minimalDescription' },
      cordis: { name: 'preset.cordis', description: 'preset.cordisDescription' },
    };

    function createPresetStore(ctx) {
      const store = ui.createStore({ status: 'idle', options: [], error: null });
      let inflight;

      async function load(force = false) {
        if (inflight !== undefined) return inflight;
        const state = store.getSnapshot();
        if (!force && state.status === 'ready') return undefined;
        store.set({ ...state, status: 'loading', error: null });
        inflight = (async () => {
          const presets = ctx.remote?.agentPresets;
          if (presets?.list === undefined) {
            store.set({ status: 'unavailable', options: [], error: null });
            return;
          }
          const result = await presets.list();
          if (!result.ok) {
            if (result.error.code === 'gateway/invocation-unavailable') {
              store.set({ status: 'unavailable', options: [], error: null });
              return;
            }
            store.set({ status: 'error', options: [], error: result.error.message });
            return;
          }
          const options = (result.value?.presets ?? [])
            .filter((preset) => preset.broken === undefined)
            .map((preset) => ({
              id: preset.id,
              name: preset.name,
              description: preset.description,
              isDefault: preset.isDefault === true,
            }));
          store.set({ status: options.length === 0 ? 'unavailable' : 'ready', options, error: null });
        })().catch((error) => {
          store.set({ status: 'error', options: [], error: ui.messageOf(error) });
        }).finally(() => {
          inflight = undefined;
        });
        return inflight;
      }

      return { store, load };
    }

    function presetDisplay(option, t) {
      const key = option === undefined ? undefined : BUILTINS[option.id]?.name;
      if (key !== undefined) return t(key);
      if (option?.name !== undefined && option.name !== '') return option.name;
      return option?.id ?? '';
    }

    function presetDescription(option, t) {
      if (option?.description !== undefined && option.description !== '') return option.description;
      const key = option === undefined ? undefined : BUILTINS[option.id]?.description;
      return key === undefined ? undefined : t(key);
    }

    function defaultPresetId(state) {
      return state.options.find((option) => option.isDefault === true)?.id;
    }

    function PresetOptions({ state, t, selectedId, onPick, onRetry }) {
      const options = state.options ?? [];
      const showLoading = state.status === 'loading' && options.length === 0;
      if (showLoading) return h(ui.Note, null, h(ui.Loading, null, t('preset.loading')));
      if (state.status === 'error' && options.length === 0) {
        return h('div', null,
          h(ui.ErrorText, null, t('preset.error', { message: state.error ?? '' })),
          h(ui.Button, { variant: 'ghost', onClick: onRetry }, t('preset.retry')),
        );
      }
      if (state.status === 'unavailable' || options.length === 0) return h(ui.Note, null, t('preset.unavailable'));
      return h('div', { className: 'gp-list', role: 'radiogroup', 'aria-label': t('preset.title') },
        state.status === 'error' ? h('div', null,
          h(ui.ErrorText, null, t('preset.error', { message: state.error ?? '' })),
          h(ui.Button, { variant: 'ghost', onClick: onRetry }, t('preset.retry')),
        ) : null,
        options.map((option) => {
          const selected = option.id === selectedId;
          return h(ui.ListRow, {
            key: option.id,
            title: presetDisplay(option, t),
            description: presetDescription(option, t),
            role: 'radio',
            checked: selected,
            selected,
            onClick: () => onPick(option.id),
          });
        }),
      );
    }

    return {
      createPresetStore,
      presetDisplay,
      presetDescription,
      defaultPresetId,
      PresetOptions,
    };
  },
});
